import type { CarState } from './types.ts';

export const PHYSICS = {
  vMax: 240,
  omegaMax: 5.5,
  maxSteer: 0.56,
  lf: 8.0,
  lr: 8.0,
  m: 1.0,
  iz: 36.0,
  muFzF: 255.0,
  muFzR: 215.0,
  cAlphaF: 4.2,
  cAlphaR: 3.3,
  maxAccel: 350.0,
  brakeDecel: 120.0,
  dragLinear: 0.92,
  dragQuad: 0.0022,
  eps: 14.0,
  carRadius: 6.5,
  driftThreshold: 0.12,
} as const;

export interface BicycleForces {
  alphaF: number;
  alphaR: number;
  beta: number;
  fyF: number;
  fyR: number;
  dvx: number;
  dvy: number;
  domega: number;
}

/**
 * Computes 2D Dynamic Bicycle tire slip angles (alpha_f, alpha_r), body slip angle (beta),
 * Pacejka-lite lateral tire forces (tanh saturation), and body-frame accelerations.
 */
export function computeBicycleForces(
  vx: number,
  vy: number,
  omega: number,
  steerCmd: number,
  throttleCmd: number
): BicycleForces {
  const delta = Math.max(-1, Math.min(1, steerCmd)) * PHYSICS.maxSteer;
  const throttle = Math.max(0, Math.min(1, throttleCmd));

  const absVx = Math.abs(vx) + PHYSICS.eps;
  const alphaF = Math.atan2(vy + PHYSICS.lf * omega, absVx) - delta;
  const alphaR = Math.atan2(vy - PHYSICS.lr * omega, absVx);
  const beta = Math.atan2(vy, absVx);

  // Pacejka-lite lateral tire saturation curves
  const fyF = -PHYSICS.muFzF * Math.tanh(PHYSICS.cAlphaF * alphaF);
  const fyR = -PHYSICS.muFzR * Math.tanh(PHYSICS.cAlphaR * alphaR);

  const cosDelta = Math.cos(delta);
  const aDrive = throttle * PHYSICS.maxAccel - (1 - throttle) * PHYSICS.brakeDecel * (vx > 8 ? 0.35 : 0.0);
  const drag = PHYSICS.dragLinear * vx + PHYSICS.dragQuad * vx * Math.abs(vx);

  const dvx = aDrive - drag + vy * omega;
  const dvy = (fyF * cosDelta + fyR) / PHYSICS.m - vx * omega;
  const domega = (PHYSICS.lf * fyF * cosDelta - PHYSICS.lr * fyR) / PHYSICS.iz;

  return { alphaF, alphaR, beta, fyF, fyR, dvx, dvy, domega };
}

/**
 * Integrates one full simulation tick `dt` (split into 2 substeps for stiff tire stability).
 */
export function stepVehiclePhysics(car: CarState, steerCmd: number, throttleCmd: number, dt = 1 / 60): void {
  const clampedSteer = Math.max(-1, Math.min(1, steerCmd));
  const clampedThrottle = Math.max(0, Math.min(1, throttleCmd));
  car.steer = clampedSteer;
  car.throttle = clampedThrottle;

  const subSteps = 2;
  const h = dt / subSteps;

  let lastForces: BicycleForces | null = null;

  for (let s = 0; s < subSteps; s++) {
    const f = computeBicycleForces(car.vx, car.vy, car.omega, clampedSteer, clampedThrottle);
    lastForces = f;

    car.vx = Math.max(0, Math.min(PHYSICS.vMax, car.vx + f.dvx * h));
    car.vy = Math.max(-PHYSICS.vMax, Math.min(PHYSICS.vMax, car.vy + f.dvy * h));
    car.omega = Math.max(-PHYSICS.omegaMax, Math.min(PHYSICS.omegaMax, car.omega + f.domega * h));

    // Damp lateral/yaw residual at near-zero speed so parked cars settle cleanly
    if (car.vx < 3 && clampedThrottle < 0.05) {
      car.vy *= 0.85;
      car.omega *= 0.85;
    }

    const cosT = Math.cos(car.theta);
    const sinT = Math.sin(car.theta);
    const worldVx = car.vx * cosT - car.vy * sinT;
    const worldVy = car.vx * sinT + car.vy * cosT;

    car.x += worldVx * h;
    car.y += worldVy * h;
    car.theta += car.omega * h;
  }

  // Wrap theta to [-PI, PI]
  if (car.theta > Math.PI) car.theta -= Math.PI * 2;
  if (car.theta < -Math.PI) car.theta += Math.PI * 2;

  if (lastForces) {
    car.alphaF = lastForces.alphaF;
    car.alphaR = lastForces.alphaR;
    car.beta = Math.atan2(car.vy, Math.abs(car.vx) + PHYSICS.eps);
    car.fyF = lastForces.fyF;
    car.fyR = lastForces.fyR;
  }
}

/**
 * Returns world coordinates of the rear left and rear right tires for slip skid mark rendering.
 */
export function getRearWheelPositions(car: CarState): {
  left: { x: number; y: number };
  right: { x: number; y: number };
} {
  const cosT = Math.cos(car.theta);
  const sinT = Math.sin(car.theta);
  const rearOffset = -PHYSICS.lr;
  const halfTrack = 4.5;

  const rx = car.x + cosT * rearOffset;
  const ry = car.y + sinT * rearOffset;

  const perpX = -sinT * halfTrack;
  const perpY = cosT * halfTrack;

  return {
    left: { x: rx - perpX, y: ry - perpY },
    right: { x: rx + perpX, y: ry + perpY },
  };
}
