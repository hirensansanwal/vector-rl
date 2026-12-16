export interface Vec2 {
  x: number;
  y: number;
}

export interface WallSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface TrackData {
  id: string;
  name: string;
  code: string;
  halfWidth: number;
  controlPoints: Vec2[];
  centerline: Vec2[];
  innerWall: Vec2[];
  outerWall: Vec2[];
  wallSegments: WallSegment[];
  segLengths: Float32Array;
  cumLengths: Float32Array;
  totalLength: number;
  sectorIndices: [number, number, number];
}

export interface LidarResult {
  distances: Float32Array; // Normalized [0, 1], length 9
  hitX: Float32Array; // World hit X, length 9
  hitY: Float32Array; // World hit Y, length 9
}

export interface SkidSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number; // intensity [0..1]
  beta: number;
}

export interface CarState {
  id: number;
  label: string;
  color: string;
  x: number;
  y: number;
  theta: number;
  vx: number;
  vy: number;
  omega: number;
  steer: number; // [-1, 1]
  throttle: number; // [0, 1]
  alphaF: number;
  alphaR: number;
  beta: number;
  fyF: number;
  fyR: number;
  trackIdx: number;
  prevS: number;
  distanceDriven: number;
  lapProgress: number; // [0, 1]
  lapsCompleted: number;
  episodeReturn: number;
  lastReward: number;
  lastTdError: number;
  lastQValue: number;
  stepCount: number;
  crashed: boolean;
  crashTimer: number; // frames remaining in visual crash flash before respawn
  bestReturn: number;
  lidar: LidarResult;
  prevState: Float32Array; // dim 12
  prevAction: Float32Array; // dim 2 (normalized [-1, 1]^2)
  hasPrev: boolean;
  rearLeftPrev: Vec2 | null;
  rearRightPrev: Vec2 | null;
  trail: Vec2[];
}

export interface QCurvePoint {
  steer: number;
  q1: number;
  q2: number;
  qMin: number;
}

export interface NeuralSnapshot {
  inputs: number[]; // 12
  h1: number[]; // 24
  h2: number[]; // 16
  outputs: number[]; // 2
  w1Summary: number[][]; // sampled or full weights for synapse visualization
  w2Summary: number[][];
  w3Summary: number[][];
}

export interface TelemetryFrameCar {
  id: number;
  label: string;
  color: string;
  x: number;
  y: number;
  theta: number;
  vx: number;
  vy: number;
  omega: number;
  steer: number;
  throttle: number;
  beta: number;
  episodeReturn: number;
  lapProgress: number;
  crashed: boolean;
  lastTdError: number;
  lastQValue: number;
  lidarDistances: number[];
  hitX: number[];
  hitY: number[];
}

export interface ReplaySnapshot {
  simStep: number;
  episode: number;
  isCrashFrame: boolean;
  crashAgentId: number | null;
  inspectedAgentId: number;
  tdError: number;
  qPred: number;
  qTarget: number;
  reward: number;
  cars: TelemetryFrameCar[];
  qCurve: QCurvePoint[];
  actorSteer: number;
  actorInputs: number[];
  actorH1: number[];
  actorH2: number[];
  actorOutputs: number[];
}

export interface SparklinePoint {
  step: number;
  meanReturn: number;
  maxReturn: number;
  tdError: number;
  criticLoss: number;
}

export interface SimulationMetrics {
  simStep: number;
  totalTransitions: number;
  totalGradSteps: number;
  episodeCount: number;
  bufferSize: number;
  bufferCapacity: number;
  meanReturn: number;
  maxReturn: number;
  meanTdError: number;
  criticLoss: number;
  transitionsPerSec: number;
  crashCount: number;
}
