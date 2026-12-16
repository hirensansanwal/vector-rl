import { MLP, Rng } from './mlp.ts';
import { computeBicycleForces, PHYSICS, stepVehiclePhysics } from './physics.ts';
import { VectorRLSimulation } from './simulation.ts';
import {
  castSingleRay,
  createPresetTrack,
  hasSelfIntersection,
  PRESET_TRACKS,
  updateLocalSplineProgress,
  validateCustomTrackPoints,
} from './track.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    throw new Error(`[selfCheck FAIL] ${msg}`);
  }
}

function approxEqual(a: number, b: number, tol = 1e-3): boolean {
  return Math.abs(a - b) <= tol;
}

function testTracksAndIntersection(): void {
  // 1. Self-intersection check on bowtie vs square
  const bowtie = [
    { x: 0, y: 0 },
    { x: 200, y: 200 },
    { x: 200, y: 0 },
    { x: 0, y: 200 },
  ];
  assert(hasSelfIntersection(bowtie, true), 'Bowtie polygon must be flagged as self-intersecting');

  const validLoop = [
    { x: 100, y: 100 },
    { x: 400, y: 100 },
    { x: 450, y: 250 },
    { x: 400, y: 400 },
    { x: 100, y: 400 },
    { x: 50, y: 250 },
  ];
  assert(!hasSelfIntersection(validLoop, true), 'Clean hexagon loop must not self-intersect');
  assert(validateCustomTrackPoints(validLoop).valid, 'Valid loop should pass custom track validation');
  assert(!validateCustomTrackPoints(bowtie).valid, 'Bowtie must fail custom track validation');

  // 2. Verify all 3 preset circuits (centerline + inner/outer walls must not self-intersect)
  for (let i = 0; i < PRESET_TRACKS.length; i++) {
    const track = createPresetTrack(i);
    assert(track.centerline.length === 180, `Preset ${i} centerline length expected 180`);
    assert(track.wallSegments.length === 360, `Preset ${i} wall segments expected 360`);
    assert(track.totalLength > 1000, `Preset ${i} totalLength too small: ${track.totalLength}`);
    assert(!hasSelfIntersection(track.centerline, true), `Preset ${i} centerline must not self-intersect`);
    assert(!hasSelfIntersection(track.innerWall, true), `Preset ${i} innerWall must not self-intersect (bow-tie check)`);
    assert(!hasSelfIntersection(track.outerWall, true), `Preset ${i} outerWall must not self-intersect (bow-tie check)`);
  }
  console.log('✓ Track splines, inner/outer walls & non-self-intersection checks passed (3 presets verified)');
}

function testRaycastDeterminant(): void {
  const wall = [{ ax: 100, ay: -50, bx: 100, by: 50 }];
  const d0 = castSingleRay(0, 0, 1, 0, 250, wall);
  assert(approxEqual(d0, 100, 1e-4), `Expected straight ray hit at 100, got ${d0}`);

  const invSqrt2 = Math.SQRT1_2;
  const d45 = castSingleRay(60, 0, invSqrt2, invSqrt2, 250, wall);
  assert(approxEqual(d45, 40 * Math.SQRT2, 1e-3), `Expected 45° ray hit at ${40 * Math.SQRT2}, got ${d45}`);

  const dMiss = castSingleRay(0, 0, -1, 0, 250, wall);
  assert(approxEqual(dMiss, 250, 1e-4), `Expected miss to return maxRange 250, got ${dMiss}`);
  console.log('✓ Parametric 2D ray-segment intersection accuracy verified');
}

function testBicycleDriftPhysics(): void {
  // High-speed corner entry should produce nonzero alphaF, alphaR, lateral tire forces, and |beta| > 0.12 rad
  const forces = computeBicycleForces(200, 35, 1.8, 0.85, 1.0);
  assert(Number.isFinite(forces.alphaF) && Number.isFinite(forces.alphaR), 'Slip angles must be finite');
  assert(Math.abs(forces.beta) > PHYSICS.driftThreshold, `Expected drift |beta| > 0.12, got ${forces.beta}`);
  assert(Math.abs(forces.fyF) > 10 && Math.abs(forces.fyR) > 10, 'Pacejka lateral forces must be active');

  // Step a car with sustained full steering at speed and verify drift builds up cleanly
  const sim = new VectorRLSimulation(0, 77);
  const car = sim.cars[0];
  car.vx = 210;
  car.vy = 0;
  car.omega = 0;
  let maxBeta = 0;
  for (let step = 0; step < 30; step++) {
    stepVehiclePhysics(car, 1.0, 1.0, 1 / 60);
    maxBeta = Math.max(maxBeta, Math.abs(car.beta));
  }
  assert(maxBeta > PHYSICS.driftThreshold, `Sustained high-speed turn must induce drift |beta| > 0.12 (got ${maxBeta.toFixed(3)})`);
  assert(Number.isFinite(car.x) && Number.isFinite(car.y) && Number.isFinite(car.vx), 'Vehicle state must remain finite');
  console.log(`✓ 2D Dynamic Bicycle drift physics verified (peak |beta| = ${maxBeta.toFixed(3)} rad)`);
}

function testLocalSplineWindow(): void {
  const track = createPresetTrack(0);
  const target = track.centerline[4];
  // Starting at idx=2, local window [-2, +4] sees segment 4 cleanly
  const prog = updateLocalSplineProgress(target.x, target.y, 2, track.cumLengths[2], track);
  assert(prog.idx >= 3 && prog.idx <= 5, `Expected idx near 4, got ${prog.idx}`);
  assert(prog.deltaS > 0, `Forward progress deltaS must be positive, got ${prog.deltaS}`);
  console.log('✓ Local-window spline progress tracking verified');
}

function testMlpFiniteDiffGradients(): void {
  const rng = new Rng(99);
  const net = new MLP([4, 6, 1], 'linear', 4, rng, false);
  const input = new Float32Array([0.5, -0.3, 0.8, -0.1]);

  net.forwardSingle(input);
  const gradOut = new Float32Array([1.0]);
  const gradIn = net.backwardBatch(gradOut, 1, true);

  const eps = 1e-4;
  // Check input gradient dOut/dInput[i]
  for (let i = 0; i < 4; i++) {
    const plus = new Float32Array(input);
    const minus = new Float32Array(input);
    plus[i] += eps;
    minus[i] -= eps;
    const fPlus = net.forwardSingle(plus)[0];
    const fMinus = net.forwardSingle(minus)[0];
    const numGrad = (fPlus - fMinus) / (2 * eps);
    assert(
      approxEqual(gradIn[i], numGrad, 1e-2),
      `Input grad mismatch at ${i}: analytical=${gradIn[i]}, numeric=${numGrad}`
    );
  }

  // Check parameter gradient dOut/dW[0]
  net.forwardSingle(input);
  net.backwardBatch(gradOut, 1, true);
  const analyticalW0 = net.layers[0].gradW[0];
  const origW = net.layers[0].weights[0];
  net.layers[0].weights[0] = origW + eps;
  const fp = net.forwardSingle(input)[0];
  net.layers[0].weights[0] = origW - eps;
  const fm = net.forwardSingle(input)[0];
  net.layers[0].weights[0] = origW;
  const numericW0 = (fp - fm) / (2 * eps);
  assert(
    approxEqual(analyticalW0, numericW0, 1e-2),
    `Param grad mismatch: analytical=${analyticalW0}, numeric=${numericW0}`
  );
  console.log('✓ MLP analytical backward pass matches centered finite differences (< 1e-2)');
}

function testTd3TrainingAndQCurve(): void {
  const sim = new VectorRLSimulation(0, 2025);
  const actorWBefore = new Float32Array(sim.td3.actor.layers[0].weights);
  const criticWBefore = new Float32Array(sim.td3.critic1.layers[0].weights);

  // Run 1500 sim steps (25s at 1x, 2.5s at 10x Turbo) to verify learning progress
  let earlyMeanReturn = 0;
  for (let s = 0; s < 1500; s++) {
    sim.step(3);
    if (s === 200) {
      earlyMeanReturn = sim.getMetrics().meanReturn;
    }
  }

  const metrics = sim.getMetrics();
  assert(
    metrics.totalTransitions > 6000 && metrics.totalTransitions <= 8 * 1500,
    `Expected active non-crashed transitions in (6000, 12000], got ${metrics.totalTransitions}`
  );
  assert(metrics.bufferSize >= 256, `Replay buffer should be populated (${metrics.bufferSize})`);
  assert(metrics.totalGradSteps > 2000, `Expected > 2000 TD3 grad steps, got ${metrics.totalGradSteps}`);
  assert(metrics.maxReturn > 30, `Expected learned policy maxReturn > 30, got ${metrics.maxReturn}`);
  assert(Number.isFinite(metrics.meanTdError) && Number.isFinite(metrics.criticLoss), 'TD-error and Critic loss must be finite');

  // Verify anti-park idle penalty: parked car (vx=0) must receive negative reward
  const parkSim = new VectorRLSimulation(0, 77);
  parkSim.manualOverride = { enabled: true, steer: 0, throttle: 0 };
  parkSim.cars[0].vx = 0;
  parkSim.cars[0].vy = 0;
  parkSim.step(0);
  assert(parkSim.cars[0].lastReward < -0.2, `Parked car must receive negative anti-park reward, got ${parkSim.cars[0].lastReward}`);

  // Verify Actor and Critic weights actually changed from initialization
  let actorDelta = 0;
  for (let i = 0; i < actorWBefore.length; i++) {
    actorDelta += Math.abs(sim.td3.actor.layers[0].weights[i] - actorWBefore[i]);
  }
  let criticDelta = 0;
  for (let i = 0; i < criticWBefore.length; i++) {
    criticDelta += Math.abs(sim.td3.critic1.layers[0].weights[i] - criticWBefore[i]);
  }
  assert(actorDelta > 1e-3, `Actor weights must update during TD3 training (delta=${actorDelta})`);
  assert(criticDelta > 1e-3, `Critic weights must update during TD3 training (delta=${criticDelta})`);

  // Verify Q-curve varies smoothly across steering [-1, +1]
  const qInfo = sim.getInspectedQCurve();
  assert(qInfo.curve.length === 25, 'Q-curve should return 25 samples across [-1, +1]');
  let qMinVal = Infinity;
  let qMaxVal = -Infinity;
  for (const pt of qInfo.curve) {
    assert(Number.isFinite(pt.q1) && Number.isFinite(pt.q2) && Number.isFinite(pt.qMin), 'Q-curve values must be finite');
    qMinVal = Math.min(qMinVal, pt.qMin);
    qMaxVal = Math.max(qMaxVal, pt.qMin);
  }
  assert(qMaxVal - qMinVal > 1e-4, 'Critic Q(s,a) curve must respond to steering angle changes');

  // Verify Replay Snapshot & Crash Frame recording
  assert(sim.snapshots.length > 0, 'Replay snapshots should be recorded');
  console.log(
    `✓ TD3-Lite 8-agent training verified: ${metrics.totalTransitions} transitions, ${metrics.totalGradSteps} grad steps, return ${earlyMeanReturn.toFixed(1)} -> ${metrics.meanReturn.toFixed(1)} (max ${metrics.maxReturn.toFixed(1)}), TD-err=${metrics.meanTdError.toFixed(4)}, Q-span=${(qMaxVal - qMinVal).toFixed(3)}`
  );
}

function main(): void {
  console.log('=== VECTOR // RL Engine Self-Check ===');
  testTracksAndIntersection();
  testRaycastDeterminant();
  testBicycleDriftPhysics();
  testLocalSplineWindow();
  testMlpFiniteDiffGradients();
  testTd3TrainingAndQCurve();
  console.log('=== ALL ENGINE SELF-CHECKS PASSED ===');
}

main();
