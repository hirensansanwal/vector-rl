import { getRearWheelPositions, PHYSICS, stepVehiclePhysics } from './physics.ts';
import { STATE_DIM, TD3Agent } from './td3.ts';
import {
  castLidarFan,
  checkTrackCollision,
  createPresetTrack,
  updateLocalSplineProgress,
} from './track.ts';
import type {
  CarState,
  NeuralSnapshot,
  QCurvePoint,
  ReplaySnapshot,
  SimulationMetrics,
  SkidSegment,
  SparklinePoint,
  TelemetryFrameCar,
  TrackData,
} from './types.ts';

export const AGENT_COUNT = 8;

export const AGENT_COLORS = [
  '#FF4D1C', // AG-01 Signal Vermilion
  '#00E5FF', // AG-02 Telemetry Cyan
  '#22C55E', // AG-03 Acid Lime
  '#F59E0B', // AG-04 Amber Caution
  '#C084FC', // AG-05 Sector Purple
  '#38BDF8', // AG-06 Sky Blue
  '#F472B6', // AG-07 Telemetry Rose
  '#F1EFEA', // AG-08 Gallery Bone
];

export interface ManualOverrideState {
  enabled: boolean;
  steer: number; // [-1, 1]
  throttle: number; // [0, 1]
}

export class VectorRLSimulation {
  track: TrackData;
  td3: TD3Agent;
  cars: CarState[] = [];
  skidMarks: SkidSegment[] = [];
  ghostTrails: { pts: { x: number; y: number }[]; alpha: number }[] = [];
  sparklines: SparklinePoint[] = [];
  snapshots: ReplaySnapshot[] = [];

  inspectedAgentId = 0;
  manualOverride: ManualOverrideState = {
    enabled: false,
    steer: 0,
    throttle: 0.85,
  };

  simStep = 0;
  totalTransitions = 0;
  totalGradSteps = 0;
  episodeCount = 0;
  crashCount = 0;

  private recentReturns: number[] = [];
  private lastMeanTdError = 0;
  private lastCriticLoss = 0;
  private transitionsWindowCount = 0;
  private lastRateCheckMs = Date.now();
  private transitionsPerSec = 0;

  // Reusable observation buffer
  private obsScratch = new Float32Array(STATE_DIM);
  private actionScratch = new Float32Array(2);

  constructor(presetIndex = 0, seed = 2025) {
    this.track = createPresetTrack(presetIndex);
    this.td3 = new TD3Agent(seed);
    this.initCars(true);
    this.recordSnapshot(false, null, 0, 0, 0, 0);
  }

  private createCar(id: number, spawnIdx: number): CarState {
    const m = this.track.centerline.length;
    const idx = ((spawnIdx % m) + m) % m;
    const curr = this.track.centerline[idx];
    const next = this.track.centerline[(idx + 1) % m];
    const theta = Math.atan2(next.y - curr.y, next.x - curr.x);
    const nx = -Math.sin(theta);
    const ny = Math.cos(theta);
    const lateralOffset = ((id % 2 === 0 ? -1 : 1) * ((id % 3) + 1) * 4.5);

    const car: CarState = {
      id,
      label: `AG-0${id + 1}`,
      color: AGENT_COLORS[id % AGENT_COLORS.length],
      x: curr.x + nx * lateralOffset,
      y: curr.y + ny * lateralOffset,
      theta,
      vx: 78,
      vy: 0,
      omega: 0,
      steer: 0,
      throttle: 0.75,
      alphaF: 0,
      alphaR: 0,
      beta: 0,
      fyF: 0,
      fyR: 0,
      trackIdx: idx,
      prevS: this.track.cumLengths[idx],
      distanceDriven: 0,
      lapProgress: idx / m,
      lapsCompleted: 0,
      episodeReturn: 0,
      lastReward: 0,
      lastTdError: 0,
      lastQValue: 0,
      stepCount: 0,
      crashed: false,
      crashTimer: 0,
      bestReturn: 0,
      lidar: {
        distances: new Float32Array(9),
        hitX: new Float32Array(9),
        hitY: new Float32Array(9),
      },
      prevState: new Float32Array(STATE_DIM),
      prevAction: new Float32Array(2),
      hasPrev: false,
      rearLeftPrev: null,
      rearRightPrev: null,
      trail: [{ x: curr.x + nx * lateralOffset, y: curr.y + ny * lateralOffset }],
    };

    castLidarFan(
      car.x,
      car.y,
      car.theta,
      this.track,
      car.lidar.distances,
      car.lidar.hitX,
      car.lidar.hitY
    );
    this.fillObservation(car, car.prevState);
    return car;
  }

  private initCars(staggerAroundTrack: boolean): void {
    const m = this.track.centerline.length;
    this.cars = [];
    for (let i = 0; i < AGENT_COUNT; i++) {
      const spawnIdx = staggerAroundTrack ? Math.floor((i * m) / AGENT_COUNT) : (i * 2) % m;
      this.cars.push(this.createCar(i, spawnIdx));
    }
  }

  private respawnCar(car: CarState): void {
    if (car.trail.length > 4) {
      this.ghostTrails.push({ pts: car.trail.slice(-70), alpha: 0.45 });
      if (this.ghostTrails.length > 18) this.ghostTrails.shift();
    }

    const m = this.track.centerline.length;
    // AG-01 and AG-02 always benchmark from start gantry; AG-03..08 respawn slightly upstream of crash
    const spawnIdx =
      car.id < 2 ? (car.id * 2) % m : ((car.trackIdx - 14) % m + m) % m;

    const fresh = this.createCar(car.id, spawnIdx);
    fresh.bestReturn = car.bestReturn;
    fresh.lapsCompleted = car.lapsCompleted;
    this.cars[car.id] = fresh;
  }

  private fillObservation(car: CarState, out: Float32Array): void {
    for (let r = 0; r < 9; r++) {
      out[r] = car.lidar.distances[r];
    }
    out[9] = car.vx / PHYSICS.vMax;
    out[10] = car.vy / PHYSICS.vMax;
    out[11] = car.omega / PHYSICS.omegaMax;
  }

  setTrack(track: TrackData, keepWeights = true): void {
    this.track = track;
    this.skidMarks = [];
    this.ghostTrails = [];
    if (!keepWeights) {
      this.wipeBrain();
      return;
    }
    this.initCars(true);
    this.snapshots = [];
    this.recordSnapshot(false, null, 0, 0, 0, 0);
  }

  wipeBrain(): void {
    this.td3.reset(Math.floor(Math.random() * 1_000_000));
    this.simStep = 0;
    this.totalTransitions = 0;
    this.totalGradSteps = 0;
    this.episodeCount = 0;
    this.crashCount = 0;
    this.recentReturns = [];
    this.sparklines = [];
    this.skidMarks = [];
    this.ghostTrails = [];
    this.snapshots = [];
    this.lastMeanTdError = 0;
    this.lastCriticLoss = 0;
    this.initCars(true);
    this.recordSnapshot(false, null, 0, 0, 0, 0);
  }

  /**
   * Advances simulation by 1 physics + RL tick (dt = 1/60 s).
   */
  step(trainUpdatesPerStep = 1): void {
    this.simStep++;
    const m = this.track.centerline.length;
    const isWarmup = this.td3.buffer.size < 256;
    const decay = Math.max(0.055, 0.24 * Math.exp(-this.totalGradSteps / 3500));

    let crashHappenedAgent: number | null = null;
    let crashTd = 0;
    let crashQPred = 0;
    let crashQTarget = 0;
    let crashReward = 0;

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];

      if (car.crashed) {
        car.crashTimer--;
        if (car.crashTimer <= 0) {
          this.respawnCar(car);
        }
        continue;
      }

      this.fillObservation(car, this.obsScratch);

      let steerCmd = 0;
      let throttleCmd = 0.7;
      let actionRaw0 = 0;
      let actionRaw1 = 0.4;

      const isOverridden = this.manualOverride.enabled && car.id === this.inspectedAgentId;
      if (isOverridden) {
        steerCmd = this.manualOverride.steer;
        throttleCmd = this.manualOverride.throttle;
        actionRaw0 = steerCmd;
        actionRaw1 = throttleCmd * 2 - 1;
      } else if (isWarmup) {
        // Temporally correlated sweep per agent so warmup explores sustained left/right arcs
        const sweep = Math.sin(this.simStep * 0.09 + car.id * 1.1) * 0.72;
        actionRaw0 = Math.max(-1, Math.min(1, sweep + this.td3.rng.gaussian() * 0.22));
        actionRaw1 = Math.max(-1, Math.min(1, 0.5 + this.td3.rng.gaussian() * 0.22));
        steerCmd = actionRaw0;
        throttleCmd = 0.5 * (actionRaw1 + 1);
      } else {
        // AG-01 runs low exploration; AG-02..06 moderate; AG-07..08 act as counterfactual scouts
        const noiseStd =
          car.id === 0
            ? 0.03
            : car.id >= 6
            ? 0.30 + 0.12 * (car.id - 6)
            : decay * (0.7 + 0.16 * car.id);
        this.td3.selectAction(this.obsScratch, noiseStd, this.actionScratch);
        actionRaw0 = this.actionScratch[0];
        actionRaw1 = this.actionScratch[1];
        steerCmd = actionRaw0;
        throttleCmd = 0.5 * (actionRaw1 + 1);
      }

      // Store state & action before physics integration
      car.prevState.set(this.obsScratch);
      car.prevAction[0] = actionRaw0;
      car.prevAction[1] = actionRaw1;
      car.hasPrev = true;

      // Integrate 2D Dynamic Bicycle Physics
      stepVehiclePhysics(car, steerCmd, throttleCmd, 1 / 60);

      // Update rear-axle drift skid marks when |beta| > 0.12 rad
      const wheels = getRearWheelPositions(car);
      if (Math.abs(car.beta) > PHYSICS.driftThreshold && car.vx > 35 && car.rearLeftPrev && car.rearRightPrev) {
        const intensity = Math.min(1, (Math.abs(car.beta) - PHYSICS.driftThreshold) * 3.5);
        this.skidMarks.push(
          {
            x1: car.rearLeftPrev.x,
            y1: car.rearLeftPrev.y,
            x2: wheels.left.x,
            y2: wheels.left.y,
            alpha: intensity,
            beta: car.beta,
          },
          {
            x1: car.rearRightPrev.x,
            y1: car.rearRightPrev.y,
            x2: wheels.right.x,
            y2: wheels.right.y,
            alpha: intensity,
            beta: car.beta,
          }
        );
        if (this.skidMarks.length > 1600) {
          this.skidMarks.splice(0, this.skidMarks.length - 1600);
        }
      }
      car.rearLeftPrev = wheels.left;
      car.rearRightPrev = wheels.right;

      if (this.simStep % 2 === 0) {
        car.trail.push({ x: car.x, y: car.y });
        if (car.trail.length > 90) car.trail.shift();
      }

      // Update local-window spline progress & check wall collision
      const prevIdx = car.trackIdx;
      const prog = updateLocalSplineProgress(car.x, car.y, car.trackIdx, car.prevS, this.track);
      car.trackIdx = prog.idx;
      car.prevS = prog.s;
      car.lapProgress = car.trackIdx / m;
      if (prevIdx > m * 0.85 && car.trackIdx < m * 0.15 && prog.deltaS > 0) {
        car.lapsCompleted++;
      }

      const crashed = checkTrackCollision(car.x, car.y, prog.dCenter, PHYSICS.carRadius, this.track);

      // Cast updated 9-beam LiDAR fan
      castLidarFan(
        car.x,
        car.y,
        car.theta,
        this.track,
        car.lidar.distances,
        car.lidar.hitX,
        car.lidar.hitY
      );
      this.fillObservation(car, this.obsScratch);

      // Anti-park dense spline reward
      const progressReward = 0.16 * prog.deltaS;
      const speedBonus = 0.22 * (car.vx / PHYSICS.vMax);
      const centerPenalty = 0.20 * (prog.dCenter / this.track.halfWidth);
      const idlePenalty = car.vx < 0.15 * PHYSICS.vMax ? 0.45 : 0.0;
      const crashPenalty = crashed ? 8.0 : 0.0;
      const reward = progressReward + speedBonus - centerPenalty - idlePenalty - crashPenalty;

      car.lastReward = reward;
      car.episodeReturn += reward;
      car.distanceDriven += Math.max(0, prog.deltaS);
      car.stepCount++;

      // Evaluate live Critic Q and instant 1-step TD-error for this car
      const qCurr = this.td3.evaluateQ(car.prevState, actionRaw0, actionRaw1);
      const nextMu = this.td3.actorTarget.forwardSingle(this.obsScratch);
      const qNext = this.td3.evaluateQ(this.obsScratch, nextMu[0], nextMu[1]);
      const tdTarget = reward + (crashed ? 0 : this.td3.gamma * qNext.qMin);
      const tdErr = tdTarget - qCurr.qMin;
      car.lastQValue = qCurr.qMin;
      car.lastTdError = Math.abs(tdErr);

      // Push transition to shared Replay Buffer (skip manual override crashes? Actually even manual override teaches Critics what hits walls!)
      this.td3.buffer.push(car.prevState, car.prevAction, reward, this.obsScratch, crashed);
      this.totalTransitions++;
      this.transitionsWindowCount++;

      // Timeout episode after 1800 steps (30s clean driving) to log episodic return cleanly
      const timedOut = !crashed && car.stepCount >= 1800;

      if (crashed || timedOut) {
        car.bestReturn = Math.max(car.bestReturn, car.episodeReturn);
        this.recentReturns.push(car.episodeReturn);
        if (this.recentReturns.length > 16) this.recentReturns.shift();
        this.episodeCount++;

        if (crashed) {
          this.crashCount++;
          car.crashed = true;
          car.crashTimer = 8; // brief visual flash before respawn
          if (crashHappenedAgent === null || car.id === this.inspectedAgentId) {
            crashHappenedAgent = car.id;
            crashTd = car.lastTdError;
            crashQPred = qCurr.qMin;
            crashQTarget = tdTarget;
            crashReward = reward;
          }
        } else {
          this.respawnCar(car);
        }
      }
    }

    // Fade skid marks & ghost trails gently
    for (let s = this.skidMarks.length - 1; s >= 0; s--) {
      this.skidMarks[s].alpha -= 0.0008;
      if (this.skidMarks[s].alpha <= 0.02) {
        this.skidMarks.splice(s, 1);
      }
    }
    for (let g = this.ghostTrails.length - 1; g >= 0; g--) {
      this.ghostTrails[g].alpha -= 0.004;
      if (this.ghostTrails[g].alpha <= 0.02) {
        this.ghostTrails.splice(g, 1);
      }
    }

    // Run TD3-Lite gradient updates
    for (let u = 0; u < trainUpdatesPerStep; u++) {
      const res = this.td3.trainStep(256);
      if (res.trained) {
        this.totalGradSteps++;
        this.lastMeanTdError = this.lastMeanTdError * 0.85 + res.meanTdError * 0.15;
        this.lastCriticLoss = this.lastCriticLoss * 0.85 + res.criticLoss * 0.15;
      }
    }

    // Update transitions/sec meter every 400ms
    const now = Date.now();
    const elapsedMs = now - this.lastRateCheckMs;
    if (elapsedMs >= 400) {
      this.transitionsPerSec = Math.round((this.transitionsWindowCount * 1000) / elapsedMs);
      this.transitionsWindowCount = 0;
      this.lastRateCheckMs = now;
    }

    // Record sparkline telemetry every 12 sim steps
    if (this.simStep % 12 === 0) {
      const stats = this.getReturnStats();
      this.sparklines.push({
        step: this.simStep,
        meanReturn: stats.mean,
        maxReturn: stats.max,
        tdError: this.lastMeanTdError,
        criticLoss: this.lastCriticLoss,
      });
      if (this.sparklines.length > 140) {
        this.sparklines.shift();
      }
    }

    // Record Replay Snapshot on crashes or every 3 steps for crash-frame scrubbing
    if (crashHappenedAgent !== null) {
      this.recordSnapshot(true, crashHappenedAgent, crashTd, crashQPred, crashQTarget, crashReward);
    } else if (this.simStep % 3 === 0) {
      const insp = this.cars[this.inspectedAgentId] ?? this.cars[0];
      this.recordSnapshot(
        false,
        null,
        insp.lastTdError,
        insp.lastQValue,
        insp.lastQValue + insp.lastReward,
        insp.lastReward
      );
    }
  }

  private recordSnapshot(
    isCrashFrame: boolean,
    crashAgentId: number | null,
    tdError: number,
    qPred: number,
    qTarget: number,
    reward: number
  ): void {
    const targetId = crashAgentId ?? this.inspectedAgentId;
    const insp = this.cars[targetId] ?? this.cars[0];
    this.fillObservation(insp, this.obsScratch);
    const mu = this.td3.actor.forwardSingle(this.obsScratch);
    const l1 = this.td3.actor.layers[0];
    const l2 = this.td3.actor.layers[1];
    const qCurve = this.td3.evaluateQCurve(this.obsScratch, insp.throttle, 25);

    const frameCars: TelemetryFrameCar[] = this.cars.map((c) => ({
      id: c.id,
      label: c.label,
      color: c.color,
      x: c.x,
      y: c.y,
      theta: c.theta,
      vx: c.vx,
      vy: c.vy,
      omega: c.omega,
      steer: c.steer,
      throttle: c.throttle,
      beta: c.beta,
      episodeReturn: c.episodeReturn,
      lapProgress: c.lapProgress,
      crashed: c.crashed,
      lastTdError: c.lastTdError,
      lastQValue: c.lastQValue,
      lidarDistances: Array.from(c.lidar.distances),
      hitX: Array.from(c.lidar.hitX),
      hitY: Array.from(c.lidar.hitY),
    }));

    const snap: ReplaySnapshot = {
      simStep: this.simStep,
      episode: this.episodeCount,
      isCrashFrame,
      crashAgentId,
      inspectedAgentId: targetId,
      tdError,
      qPred,
      qTarget,
      reward,
      cars: frameCars,
      qCurve,
      actorSteer: mu[0],
      actorInputs: Array.from(this.obsScratch),
      actorH1: Array.from(l1.act.subarray(0, l1.outDim)),
      actorH2: Array.from(l2.act.subarray(0, l2.outDim)),
      actorOutputs: [mu[0], 0.5 * (mu[1] + 1)],
    };

    this.snapshots.push(snap);
    // Keep up to 180 snapshots, prioritizing keeping crash frames by trimming oldest non-crash frames first
    if (this.snapshots.length > 180) {
      const nonCrashIdx = this.snapshots.findIndex((s) => !s.isCrashFrame);
      if (nonCrashIdx >= 0) {
        this.snapshots.splice(nonCrashIdx, 1);
      } else {
        this.snapshots.shift();
      }
    }
  }

  private getReturnStats(): { mean: number; max: number } {
    if (this.recentReturns.length === 0) {
      let sum = 0;
      let max = -Infinity;
      for (const c of this.cars) {
        sum += c.episodeReturn;
        if (c.episodeReturn > max) max = c.episodeReturn;
      }
      return { mean: sum / this.cars.length, max };
    }
    let sum = 0;
    let max = -Infinity;
    for (const r of this.recentReturns) {
      sum += r;
      if (r > max) max = r;
    }
    return { mean: sum / this.recentReturns.length, max };
  }

  getInspectedNeuralSnapshot(): NeuralSnapshot {
    const car = this.cars[this.inspectedAgentId] ?? this.cars[0];
    this.fillObservation(car, this.obsScratch);
    const out = this.td3.actor.forwardSingle(this.obsScratch);

    const l0 = this.td3.actor.layers[0];
    const l1 = this.td3.actor.layers[1];
    const l2 = this.td3.actor.layers[2];

    const extractMatrix = (weights: Float32Array, outDim: number, inDim: number): number[][] => {
      const rows: number[][] = [];
      for (let o = 0; o < outDim; o++) {
        const row: number[] = [];
        for (let i = 0; i < inDim; i++) {
          row.push(weights[o * inDim + i]);
        }
        rows.push(row);
      }
      return rows;
    };

    return {
      inputs: Array.from(this.obsScratch),
      h1: Array.from(l0.act.subarray(0, l0.outDim)),
      h2: Array.from(l1.act.subarray(0, l1.outDim)),
      outputs: [out[0], 0.5 * (out[1] + 1)],
      w1Summary: extractMatrix(l0.weights, l0.outDim, l0.inDim),
      w2Summary: extractMatrix(l1.weights, l1.outDim, l1.inDim),
      w3Summary: extractMatrix(l2.weights, l2.outDim, l2.inDim),
    };
  }

  getInspectedQCurve(): { curve: QCurvePoint[]; actorSteer: number; activeSteer: number } {
    const car = this.cars[this.inspectedAgentId] ?? this.cars[0];
    this.fillObservation(car, this.obsScratch);
    const mu = this.td3.actor.forwardSingle(this.obsScratch);
    const throttle = this.manualOverride.enabled ? this.manualOverride.throttle : car.throttle;
    const curve = this.td3.evaluateQCurve(this.obsScratch, throttle, 25);
    return {
      curve,
      actorSteer: mu[0],
      activeSteer: this.manualOverride.enabled ? this.manualOverride.steer : car.steer,
    };
  }

  getMetrics(): SimulationMetrics {
    const stats = this.getReturnStats();
    return {
      simStep: this.simStep,
      totalTransitions: this.totalTransitions,
      totalGradSteps: this.totalGradSteps,
      episodeCount: this.episodeCount,
      bufferSize: this.td3.buffer.size,
      bufferCapacity: this.td3.buffer.capacity,
      meanReturn: stats.mean,
      maxReturn: stats.max,
      meanTdError: this.lastMeanTdError,
      criticLoss: this.lastCriticLoss,
      transitionsPerSec: this.transitionsPerSec,
      crashCount: this.crashCount,
    };
  }
}
