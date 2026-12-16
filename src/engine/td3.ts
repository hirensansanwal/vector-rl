import { MLP, Rng } from './mlp.ts';
import type { QCurvePoint } from './types.ts';

export const STATE_DIM = 12;
export const ACTION_DIM = 2;
export const SA_DIM = STATE_DIM + ACTION_DIM;
export const BATCH_SIZE = 64;
export const BUFFER_CAPACITY = 16384;

export interface TrainStepResult {
  trained: boolean;
  criticLoss: number;
  meanTdError: number;
  meanQ: number;
  actorUpdated: boolean;
}

/**
 * Flat TypedArray Ring-Buffer Experience Replay (zero GC in hot loop).
 */
export class ReplayBuffer {
  readonly capacity: number;
  readonly states: Float32Array;
  readonly actions: Float32Array;
  readonly rewards: Float32Array;
  readonly nextStates: Float32Array;
  readonly dones: Float32Array;
  size = 0;
  private writePtr = 0;

  constructor(capacity = BUFFER_CAPACITY) {
    this.capacity = capacity;
    this.states = new Float32Array(capacity * STATE_DIM);
    this.actions = new Float32Array(capacity * ACTION_DIM);
    this.rewards = new Float32Array(capacity);
    this.nextStates = new Float32Array(capacity * STATE_DIM);
    this.dones = new Float32Array(capacity);
  }

  push(
    state: Float32Array,
    action: Float32Array,
    reward: number,
    nextState: Float32Array,
    done: boolean
  ): void {
    const idx = this.writePtr;
    this.states.set(state.subarray(0, STATE_DIM), idx * STATE_DIM);
    this.actions.set(action.subarray(0, ACTION_DIM), idx * ACTION_DIM);
    this.rewards[idx] = reward;
    this.nextStates.set(nextState.subarray(0, STATE_DIM), idx * STATE_DIM);
    this.dones[idx] = done ? 1.0 : 0.0;

    this.writePtr = (idx + 1) % this.capacity;
    if (this.size < this.capacity) {
      this.size++;
    }
  }

  clear(): void {
    this.size = 0;
    this.writePtr = 0;
  }
}

/**
 * Pure TypeScript Twin-Critic TD3-Lite Continuous Actor-Critic.
 * Zero ML dependencies.
 */
export class TD3Agent {
  actor: MLP;
  actorTarget: MLP;
  critic1: MLP;
  critic2: MLP;
  critic1Target: MLP;
  critic2Target: MLP;
  buffer: ReplayBuffer;
  rng: Rng;

  gamma = 0.965;
  tau = 0.015;
  lrActor = 1.2e-3;
  lrCritic = 2.5e-3;
  policyNoise = 0.12;
  noiseClip = 0.25;
  policyDelay = 2;
  updateCount = 0;

  // Pre-allocated batch scratch buffers
  private bStates = new Float32Array(BATCH_SIZE * STATE_DIM);
  private bActions = new Float32Array(BATCH_SIZE * ACTION_DIM);
  private bRewards = new Float32Array(BATCH_SIZE);
  private bNextStates = new Float32Array(BATCH_SIZE * STATE_DIM);
  private bDones = new Float32Array(BATCH_SIZE);
  private bSA = new Float32Array(BATCH_SIZE * SA_DIM);
  private bNextSA = new Float32Array(BATCH_SIZE * SA_DIM);
  private bTargets = new Float32Array(BATCH_SIZE);
  private bGradOut1 = new Float32Array(BATCH_SIZE);
  private bGradOut2 = new Float32Array(BATCH_SIZE);
  private bNegOne = new Float32Array(BATCH_SIZE);
  private bActorGrad = new Float32Array(BATCH_SIZE * ACTION_DIM);
  private qQuerySA = new Float32Array(SA_DIM);

  constructor(seed = 2025) {
    this.rng = new Rng(seed);
    this.buffer = new ReplayBuffer(BUFFER_CAPACITY);

    this.actor = new MLP([STATE_DIM, 24, 16, ACTION_DIM], 'tanh', BATCH_SIZE, this.rng, true);
    this.actorTarget = new MLP([STATE_DIM, 24, 16, ACTION_DIM], 'tanh', BATCH_SIZE, this.rng, true);
    this.actorTarget.copyFrom(this.actor);

    this.critic1 = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic2 = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic1Target = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic2Target = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic1Target.copyFrom(this.critic1);
    this.critic2Target.copyFrom(this.critic2);

    this.bNegOne.fill(-1.0 / BATCH_SIZE);
  }

  reset(seed = Math.floor(Math.random() * 1_000_000)): void {
    this.rng = new Rng(seed);
    this.buffer.clear();
    this.updateCount = 0;

    this.actor = new MLP([STATE_DIM, 24, 16, ACTION_DIM], 'tanh', BATCH_SIZE, this.rng, true);
    this.actorTarget = new MLP([STATE_DIM, 24, 16, ACTION_DIM], 'tanh', BATCH_SIZE, this.rng, true);
    this.actorTarget.copyFrom(this.actor);

    this.critic1 = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic2 = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic1Target = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic2Target = new MLP([SA_DIM, 32, 24, 1], 'linear', BATCH_SIZE, this.rng, false);
    this.critic1Target.copyFrom(this.critic1);
    this.critic2Target.copyFrom(this.critic2);
  }

  /**
   * Selects continuous action [steer, throttleRaw] in [-1, 1]^2 with optional Gaussian exploration.
   */
  selectAction(state: Float32Array, noiseStd: number, outAction: Float32Array): void {
    const mu = this.actor.forwardSingle(state);
    for (let i = 0; i < ACTION_DIM; i++) {
      let val = mu[i];
      if (noiseStd > 0) {
        val += this.rng.gaussian() * noiseStd;
      }
      outAction[i] = Math.max(-1, Math.min(1, val));
    }
  }

  /**
   * Evaluates Critic1 and Critic2 on a single (state, steer, throttleRaw) pair.
   */
  evaluateQ(state: Float32Array, steer: number, throttleRaw: number): { q1: number; q2: number; qMin: number } {
    this.qQuerySA.set(state.subarray(0, STATE_DIM), 0);
    this.qQuerySA[STATE_DIM] = steer;
    this.qQuerySA[STATE_DIM + 1] = throttleRaw;
    const q1 = this.critic1.forwardSingle(this.qQuerySA)[0];
    const q2 = this.critic2.forwardSingle(this.qQuerySA)[0];
    return { q1, q2, qMin: Math.min(q1, q2) };
  }

  /**
   * Sweeps steering [-1, +1] at current state & throttle to build live Q(s, a) oscilloscope curve.
   */
  evaluateQCurve(state: Float32Array, throttle: number, samples = 25): QCurvePoint[] {
    const throttleRaw = throttle * 2 - 1;
    const points: QCurvePoint[] = new Array(samples);
    for (let i = 0; i < samples; i++) {
      const steer = -1 + (2 * i) / (samples - 1);
      const { q1, q2, qMin } = this.evaluateQ(state, steer, throttleRaw);
      points[i] = { steer, q1, q2, qMin };
    }
    return points;
  }

  /**
   * Runs one TD3-Lite minibatch gradient update across Twin Critics and delayed Actor + Polyak targets.
   */
  trainStep(minBufferSize = 256): TrainStepResult {
    if (this.buffer.size < minBufferSize) {
      return { trained: false, criticLoss: 0, meanTdError: 0, meanQ: 0, actorUpdated: false };
    }

    const B = BATCH_SIZE;
    const buf = this.buffer;

    // 1. Sample uniform random minibatch
    for (let b = 0; b < B; b++) {
      const idx = Math.floor(this.rng.next() * buf.size);
      const sOff = idx * STATE_DIM;
      const aOff = idx * ACTION_DIM;
      this.bStates.set(buf.states.subarray(sOff, sOff + STATE_DIM), b * STATE_DIM);
      this.bActions.set(buf.actions.subarray(aOff, aOff + ACTION_DIM), b * ACTION_DIM);
      this.bRewards[b] = buf.rewards[idx];
      this.bNextStates.set(buf.nextStates.subarray(sOff, sOff + STATE_DIM), b * STATE_DIM);
      this.bDones[b] = buf.dones[idx];

      // Build current (s, a) input for online Critics
      this.bSA.set(this.bStates.subarray(b * STATE_DIM, (b + 1) * STATE_DIM), b * SA_DIM);
      this.bSA[b * SA_DIM + STATE_DIM] = this.bActions[b * ACTION_DIM];
      this.bSA[b * SA_DIM + STATE_DIM + 1] = this.bActions[b * ACTION_DIM + 1];
    }

    // 2. Target policy smoothing + Clipped Double-Q target
    const targetNextActions = this.actorTarget.forwardBatch(this.bNextStates, B);
    for (let b = 0; b < B; b++) {
      this.bNextSA.set(this.bNextStates.subarray(b * STATE_DIM, (b + 1) * STATE_DIM), b * SA_DIM);
      for (let a = 0; a < ACTION_DIM; a++) {
        const eps = Math.max(
          -this.noiseClip,
          Math.min(this.noiseClip, this.rng.gaussian() * this.policyNoise)
        );
        const smoothed = Math.max(-1, Math.min(1, targetNextActions[b * ACTION_DIM + a] + eps));
        this.bNextSA[b * SA_DIM + STATE_DIM + a] = smoothed;
      }
    }

    const q1Next = this.critic1Target.forwardBatch(this.bNextSA, B);
    const q2Next = this.critic2Target.forwardBatch(this.bNextSA, B);

    for (let b = 0; b < B; b++) {
      const minNextQ = Math.min(q1Next[b], q2Next[b]);
      this.bTargets[b] = this.bRewards[b] + this.gamma * (1 - this.bDones[b]) * minNextQ;
    }

    // 3. Critic1 & Critic2 Huber loss + Adam updates
    const q1Pred = this.critic1.forwardBatch(this.bSA, B);
    const q2Pred = this.critic2.forwardBatch(this.bSA, B);

    let totalLoss = 0;
    let totalAbsTd = 0;
    let totalQ = 0;
    const huberDelta = 5.0;

    for (let b = 0; b < B; b++) {
      const target = this.bTargets[b];
      const d1 = q1Pred[b] - target;
      const d2 = q2Pred[b] - target;
      const abs1 = Math.abs(d1);
      const abs2 = Math.abs(d2);

      const l1 = abs1 <= huberDelta ? 0.5 * d1 * d1 : huberDelta * (abs1 - 0.5 * huberDelta);
      const l2 = abs2 <= huberDelta ? 0.5 * d2 * d2 : huberDelta * (abs2 - 0.5 * huberDelta);
      totalLoss += 0.5 * (l1 + l2);
      totalAbsTd += 0.5 * (abs1 + abs2);
      totalQ += 0.5 * (q1Pred[b] + q2Pred[b]);

      this.bGradOut1[b] = (abs1 <= huberDelta ? d1 : huberDelta * Math.sign(d1)) / B;
      this.bGradOut2[b] = (abs2 <= huberDelta ? d2 : huberDelta * Math.sign(d2)) / B;
    }

    this.critic1.backwardBatch(this.bGradOut1, B, true);
    this.critic1.stepAdam(this.lrCritic, 1.0);

    this.critic2.backwardBatch(this.bGradOut2, B, true);
    this.critic2.stepAdam(this.lrCritic, 1.0);

    this.updateCount++;
    let actorUpdated = false;

    // 4. Delayed Actor Policy Gradient update + Polyak Target updates
    if (this.updateCount % this.policyDelay === 0) {
      const piActions = this.actor.forwardBatch(this.bStates, B);
      for (let b = 0; b < B; b++) {
        this.bSA.set(this.bStates.subarray(b * STATE_DIM, (b + 1) * STATE_DIM), b * SA_DIM);
        this.bSA[b * SA_DIM + STATE_DIM] = piActions[b * ACTION_DIM];
        this.bSA[b * SA_DIM + STATE_DIM + 1] = piActions[b * ACTION_DIM + 1];
      }

      this.critic1.forwardBatch(this.bSA, B);
      // Propagate -1/B from Q1 output back to action inputs (gradient ascent on Q1)
      const gradSA = this.critic1.backwardBatch(this.bNegOne, B, false);
      for (let b = 0; b < B; b++) {
        this.bActorGrad[b * ACTION_DIM] = gradSA[b * SA_DIM + STATE_DIM];
        this.bActorGrad[b * ACTION_DIM + 1] = gradSA[b * SA_DIM + STATE_DIM + 1];
      }

      this.actor.backwardBatch(this.bActorGrad, B, true);
      this.actor.stepAdam(this.lrActor, 1.0);

      this.actorTarget.polyakUpdateFrom(this.actor, this.tau);
      this.critic1Target.polyakUpdateFrom(this.critic1, this.tau);
      this.critic2Target.polyakUpdateFrom(this.critic2, this.tau);
      actorUpdated = true;
    }

    return {
      trained: true,
      criticLoss: totalLoss / B,
      meanTdError: totalAbsTd / B,
      meanQ: totalQ / B,
      actorUpdated,
    };
  }
}
