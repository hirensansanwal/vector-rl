import React, { useEffect, useRef, useState } from 'react';
import { PHYSICS } from '../engine/physics.ts';
import {
  buildTrack,
  hasSelfIntersection,
  resampleStrokeForTrack,
  validateCustomTrackPoints,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../engine/track.ts';
import type { CarState, ReplaySnapshot, SkidSegment, TrackData, Vec2 } from '../engine/types.ts';

interface CircuitCanvasProps {
  track: TrackData;
  cars: CarState[];
  skidMarks: SkidSegment[];
  ghostTrails: { pts: Vec2[]; alpha: number }[];
  inspectedAgentId: number;
  scrubSnapshot: ReplaySnapshot | null;
  trackPenActive: boolean;
  showAllLidar: boolean;
  timeScale: number;
  manualOverrideActive: boolean;
  onSelectAgent: (id: number) => void;
  onCommitCustomTrack: (newTrack: TrackData) => void;
  onCancelTrackPen: () => void;
}

interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

function computeTransform(width: number, height: number): ViewportTransform {
  const pad = 22;
  const availW = Math.max(100, width - pad * 2);
  const availH = Math.max(100, height - pad * 2);
  const scale = Math.min(availW / WORLD_WIDTH, availH / WORLD_HEIGHT);
  const offsetX = (width - WORLD_WIDTH * scale) * 0.5;
  const offsetY = (height - WORLD_HEIGHT * scale) * 0.5;
  return { scale, offsetX, offsetY };
}

export const CircuitCanvas: React.FC<CircuitCanvasProps> = ({
  track,
  cars,
  skidMarks,
  ghostTrails,
  inspectedAgentId,
  scrubSnapshot,
  trackPenActive,
  showAllLidar,
  timeScale,
  manualOverrideActive,
  onSelectAgent,
  onCommitCustomTrack,
  onCancelTrackPen,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [drawPoints, setDrawPoints] = useState<Vec2[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawError, setDrawError] = useState<string | null>(null);

  // Store latest props in ref for smooth synchronous paint calls
  const stateRef = useRef({
    track,
    cars,
    skidMarks,
    ghostTrails,
    inspectedAgentId,
    scrubSnapshot,
    trackPenActive,
    showAllLidar,
    drawPoints,
    isDrawing,
    drawError,
  });

  stateRef.current = {
    track,
    cars,
    skidMarks,
    ghostTrails,
    inspectedAgentId,
    scrubSnapshot,
    trackPenActive,
    showAllLidar,
    drawPoints,
    isDrawing,
    drawError,
  };

  useEffect(() => {
    if (!trackPenActive) {
      setDrawPoints([]);
      setIsDrawing(false);
      setDrawError(null);
    }
  }, [trackPenActive]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    const render = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = canvas.width / dpr;
        const h = canvas.height / dpr;
        ctx.save();
        ctx.scale(dpr, dpr);
        drawScene(ctx, w, h, stateRef.current);
        ctx.restore();
      }
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const toWorld = (clientX: number, clientY: number): Vec2 => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    const tf = computeTransform(rect.width, rect.height);
    return {
      x: Math.max(30, Math.min(WORLD_WIDTH - 30, (lx - tf.offsetX) / tf.scale)),
      y: Math.max(30, Math.min(WORLD_HEIGHT - 30, (ly - tf.offsetY) / tf.scale)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toWorld(e.clientX, e.clientY);

    if (trackPenActive) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDrawing(true);
      setDrawError(null);
      setDrawPoints([pt]);
      return;
    }

    // Click to select nearest car on track
    const activeCars = scrubSnapshot ? scrubSnapshot.cars : cars;
    let bestId = -1;
    let bestDist = 34;
    for (const c of activeCars) {
      const d = Math.hypot(c.x - pt.x, c.y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        bestId = c.id;
      }
    }
    if (bestId >= 0) {
      onSelectAgent(bestId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!trackPenActive || !isDrawing) return;
    const pt = toWorld(e.clientX, e.clientY);
    setDrawPoints((prev) => {
      if (prev.length === 0) return [pt];
      const last = prev[prev.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) < 14) return prev;
      const next = [...prev, pt];
      const sampled = resampleStrokeForTrack(next, 48);
      if (sampled.length >= 4 && hasSelfIntersection(sampled, false)) {
        setDrawError('CROSSING DETECTED — KEEP LOOP NON-SELF-INTERSECTING');
      } else {
        setDrawError(null);
      }
      return next;
    });
  };

  const handlePointerUp = () => {
    if (!trackPenActive || !isDrawing) return;
    setIsDrawing(false);
    const sampled = resampleStrokeForTrack(drawPoints, 54);
    const check = validateCustomTrackPoints(sampled);
    if (!check.valid) {
      setDrawError(check.reason ?? 'Invalid circuit loop.');
      return;
    }
    const customTrack = buildTrack(
      `custom-${Date.now()}`,
      'CUSTOM // SKETCH CIRCUIT',
      'USER PEN',
      sampled,
      46,
      180
    );
    setDrawPoints([]);
    setDrawError(null);
    onCommitCustomTrack(customTrack);
  };

  const activeCars = scrubSnapshot ? scrubSnapshot.cars : cars;
  const focusedCar = activeCars[scrubSnapshot ? scrubSnapshot.inspectedAgentId : inspectedAgentId] ?? activeCars[0];

  return (
    <div ref={containerRef} className="relative w-full h-full bg-[#08080A] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={`block w-full h-full ${trackPenActive ? 'cursor-crosshair' : 'cursor-pointer'}`}
      />

      {/* Top-Left Floating Pit-Wall HUD Card for Inspected Agent */}
      {focusedCar && (
        <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5">
          <div className="pitwall-panel px-3 py-2 rounded-sm flex items-center gap-3 border-l-2" style={{ borderLeftColor: focusedCar.color }}>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono-tech text-[11px] font-bold tracking-wider" style={{ color: focusedCar.color }}>
                  {focusedCar.label}
                </span>
                <span className="text-[10px] font-mono-tech px-1.5 py-0.5 bg-white/5 border border-white/10 text-[#F1EFEA]/80">
                  {scrubSnapshot
                    ? scrubSnapshot.isCrashFrame
                      ? 'CRASH FRAME LOCK'
                      : 'REPLAY INSPECT'
                    : manualOverrideActive
                    ? 'MANUAL OVERRIDE'
                    : Math.abs(focusedCar.beta) > PHYSICS.driftThreshold
                    ? 'SLIP DRIFT'
                    : 'AUTONOMOUS'}
                </span>
              </div>
              <div className="mt-1 grid grid-cols-4 gap-3 font-mono-tech text-[10px]">
                <div>
                  <span className="text-[#8E8B84] block text-[9px]">SPEED</span>
                  <span className="text-[#F1EFEA] font-semibold">{Math.round(focusedCar.vx)} u/s</span>
                </div>
                <div>
                  <span className="text-[#8E8B84] block text-[9px]">SLIP β</span>
                  <span className={Math.abs(focusedCar.beta) > PHYSICS.driftThreshold ? 'text-[#FF4D1C] font-semibold' : 'text-[#00E5FF]'}>
                    {(focusedCar.beta * (180 / Math.PI)).toFixed(1)}°
                  </span>
                </div>
                <div>
                  <span className="text-[#8E8B84] block text-[9px]">Q(s,a)</span>
                  <span className="text-[#22C55E] font-semibold">{focusedCar.lastQValue.toFixed(2)}</span>
                </div>
                <div>
                  <span className="text-[#8E8B84] block text-[9px]">TD |δ|</span>
                  <span className={focusedCar.lastTdError > 1.2 ? 'text-[#FF4D1C] font-semibold' : 'text-[#F59E0B]'}>
                    {focusedCar.lastTdError.toFixed(3)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {timeScale < 0.5 && (
            <div className="px-2.5 py-1 bg-[#FF4D1C]/15 border border-[#FF4D1C]/60 text-[#FF4D1C] font-mono-tech text-[10px] tracking-widest uppercase w-fit flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF4D1C] animate-pulse" />
              0.25× BULLET-TIME X-RAY ACTIVE (HOLD SPACE)
            </div>
          )}
        </div>
      )}

      {/* Top-Right Track Identifier Badge */}
      <div className="pointer-events-none absolute top-3 right-3 pitwall-panel px-2.5 py-1.5 rounded-sm text-right">
        <div className="font-mono-tech text-[9px] text-[#8E8B84] tracking-widest">{track.code}</div>
        <div className="font-mono-tech text-[11px] font-semibold text-[#F1EFEA] tracking-wider">{track.name}</div>
        <div className="font-mono-tech text-[9px] text-[#00E5FF]">
          LEN {Math.round(track.totalLength)}m · W {track.halfWidth * 2}m
        </div>
      </div>

      {/* Track Pen Overlay Prompt */}
      {trackPenActive && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 pitwall-panel px-4 py-2 rounded-sm border-[#FF4D1C]/60 flex items-center gap-3 z-10">
          <div className="w-2 h-2 rounded-full bg-[#FF4D1C] animate-ping" />
          <div className="font-mono-tech text-[11px]">
            <span className="text-[#F1EFEA] font-semibold">TRACK PEN ACTIVE: </span>
            <span className={drawError ? 'text-[#FF4D1C]' : 'text-[#00E5FF]'}>
              {drawError ?? 'Click & drag a wide closed circuit loop on the grid. Release to deploy cars.'}
            </span>
          </div>
          <button
            onClick={onCancelTrackPen}
            className="px-2 py-0.5 text-[10px] font-mono-tech border border-white/20 hover:border-white/50 text-[#F1EFEA]"
          >
            ESC / CANCEL
          </button>
        </div>
      )}
    </div>
  );
};

function drawScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: {
    track: TrackData;
    cars: CarState[];
    skidMarks: SkidSegment[];
    ghostTrails: { pts: Vec2[]; alpha: number }[];
    inspectedAgentId: number;
    scrubSnapshot: ReplaySnapshot | null;
    trackPenActive: boolean;
    showAllLidar: boolean;
    drawPoints: Vec2[];
    isDrawing: boolean;
    drawError: string | null;
  }
): void {
  // 1. Deep Obsidian background
  ctx.fillStyle = '#08080A';
  ctx.fillRect(0, 0, width, height);

  const tf = computeTransform(width, height);

  // Subtle screen-space radial vignette
  const grad = ctx.createRadialGradient(width * 0.5, height * 0.5, 80, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
  grad.addColorStop(0, 'rgba(18, 22, 32, 0.28)');
  grad.addColorStop(1, 'rgba(8, 8, 10, 0.85)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(tf.offsetX, tf.offsetY);
  ctx.scale(tf.scale, tf.scale);

  // 2. Precision CAD coordinate grid
  drawWorldGrid(ctx);

  // 3. Track asphalt surface & illuminated double-rail walls
  drawTrack(ctx, state.track);

  // 4. Fading crashed ghost trajectories
  for (const g of state.ghostTrails) {
    if (g.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(g.pts[0].x, g.pts[0].y);
    for (let i = 1; i < g.pts.length; i++) {
      ctx.lineTo(g.pts[i].x, g.pts[i].y);
    }
    ctx.strokeStyle = `rgba(155, 151, 142, ${g.alpha * 0.45})`;
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 5. Real rear-axle drift skid marks
  for (let i = 0; i < state.skidMarks.length; i++) {
    const s = state.skidMarks[i];
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    const hot = Math.min(1, Math.abs(s.beta) * 2.1);
    ctx.strokeStyle =
      hot > 0.45
        ? `rgba(255, 77, 28, ${s.alpha * 0.65})`
        : `rgba(241, 239, 234, ${s.alpha * 0.42})`;
    ctx.lineWidth = 2.1;
    ctx.stroke();
  }

  // 6. Active cars (live or scrubbed snapshot)
  const activeCars = state.scrubSnapshot ? state.scrubSnapshot.cars : state.cars;
  const focusId = state.scrubSnapshot ? state.scrubSnapshot.inspectedAgentId : state.inspectedAgentId;

  // Draw LiDAR fans first (under car bodies)
  for (const car of activeCars) {
    const isFocus = car.id === focusId;
    if (!isFocus && !state.showAllLidar) continue;

    const distances = 'lidar' in car ? car.lidar.distances : car.lidarDistances;
    const hitX = 'lidar' in car ? car.lidar.hitX : car.hitX;
    const hitY = 'lidar' in car ? car.lidar.hitY : car.hitY;

    for (let r = 0; r < 9; r++) {
      const dNorm = distances[r];
      const hx = hitX[r];
      const hy = hitY[r];
      const danger = dNorm < 0.34;

      ctx.beginPath();
      ctx.moveTo(car.x, car.y);
      ctx.lineTo(hx, hy);

      if (isFocus) {
        ctx.strokeStyle = danger
          ? 'rgba(255, 77, 28, 0.85)'
          : 'rgba(0, 229, 255, 0.48)';
        ctx.lineWidth = danger ? 1.6 : 1.15;
      } else {
        ctx.strokeStyle = danger
          ? 'rgba(255, 77, 28, 0.25)'
          : 'rgba(241, 239, 234, 0.10)';
        ctx.lineWidth = 0.75;
      }
      ctx.stroke();

      // Laser hit point dot
      ctx.beginPath();
      ctx.arc(hx, hy, isFocus ? (danger ? 3.2 : 2.2) : 1.3, 0, Math.PI * 2);
      ctx.fillStyle = isFocus
        ? danger
          ? '#FF4D1C'
          : '#00E5FF'
        : 'rgba(241, 239, 234, 0.35)';
      ctx.fill();
    }
  }

  // Draw car bodies & vector overlays
  for (const car of activeCars) {
    const isFocus = car.id === focusId;
    drawCar(ctx, car, isFocus);
  }

  // 7. Track Pen user sketch preview
  if (state.trackPenActive && state.drawPoints.length > 1) {
    const sampled = resampleStrokeForTrack(state.drawPoints, 46);
    const bad = Boolean(state.drawError) || (sampled.length >= 4 && hasSelfIntersection(sampled, false));

    ctx.beginPath();
    ctx.moveTo(state.drawPoints[0].x, state.drawPoints[0].y);
    for (let i = 1; i < state.drawPoints.length; i++) {
      ctx.lineTo(state.drawPoints[i].x, state.drawPoints[i].y);
    }
    ctx.strokeStyle = bad ? 'rgba(255, 77, 28, 0.9)' : 'rgba(0, 229, 255, 0.85)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Closing ghost line back to start
    const first = state.drawPoints[0];
    const last = state.drawPoints[state.drawPoints.length - 1];
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(first.x, first.y);
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = bad ? 'rgba(255, 77, 28, 0.65)' : 'rgba(241, 239, 234, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(first.x, first.y, 7, 0, Math.PI * 2);
    ctx.strokeStyle = '#F1EFEA';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawWorldGrid(ctx: CanvasRenderingContext2D): void {
  const minor = 40;
  const major = 160;

  ctx.lineWidth = 0.6;
  ctx.strokeStyle = 'rgba(241, 239, 234, 0.035)';
  ctx.beginPath();
  for (let x = 0; x <= WORLD_WIDTH; x += minor) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, WORLD_HEIGHT);
  }
  for (let y = 0; y <= WORLD_HEIGHT; y += minor) {
    ctx.moveTo(0, y);
    ctx.lineTo(WORLD_WIDTH, y);
  }
  ctx.stroke();

  ctx.lineWidth = 0.9;
  ctx.strokeStyle = 'rgba(241, 239, 234, 0.08)';
  ctx.beginPath();
  for (let x = 0; x <= WORLD_WIDTH; x += major) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, WORLD_HEIGHT);
  }
  for (let y = 0; y <= WORLD_HEIGHT; y += major) {
    ctx.moveTo(0, y);
    ctx.lineTo(WORLD_WIDTH, y);
  }
  ctx.stroke();

  // Crosshair ticks at major intersections + coordinate indices
  ctx.fillStyle = 'rgba(241, 239, 234, 0.22)';
  ctx.font = '500 9px "JetBrains Mono", monospace';
  for (let x = major; x < WORLD_WIDTH; x += major) {
    ctx.fillText(String(x).padStart(4, '0'), x + 4, 12);
  }
  for (let y = major; y < WORLD_HEIGHT; y += major) {
    ctx.fillText(String(y).padStart(4, '0'), 4, y - 4);
  }
}

function drawTrack(ctx: CanvasRenderingContext2D, track: TrackData): void {
  const m = track.centerline.length;
  if (m < 3) return;

  // Asphalt ribbon fill via even-odd outer + inner polygon
  ctx.beginPath();
  ctx.moveTo(track.outerWall[0].x, track.outerWall[0].y);
  for (let i = 1; i < m; i++) ctx.lineTo(track.outerWall[i].x, track.outerWall[i].y);
  ctx.closePath();

  ctx.moveTo(track.innerWall[0].x, track.innerWall[0].y);
  for (let i = m - 1; i >= 0; i--) ctx.lineTo(track.innerWall[i].x, track.innerWall[i].y);
  ctx.closePath();

  ctx.fillStyle = 'rgba(20, 24, 33, 0.82)';
  ctx.fill('evenodd');

  // Subtle centerline racing spline with tick marks
  ctx.beginPath();
  ctx.moveTo(track.centerline[0].x, track.centerline[0].y);
  for (let i = 1; i < m; i++) ctx.lineTo(track.centerline[i].x, track.centerline[i].y);
  ctx.closePath();
  ctx.strokeStyle = 'rgba(241, 239, 234, 0.14)';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 10]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Sector gates (S1, S2, S3)
  track.sectorIndices.forEach((idx, sIdx) => {
    const inner = track.innerWall[idx];
    const outer = track.outerWall[idx];
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y);
    ctx.lineTo(outer.x, outer.y);
    if (sIdx === 0) {
      // Start/Finish Gantry in Vermilion + Bone
      ctx.strokeStyle = '#FF4D1C';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#FF4D1C';
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText('START/FIN', outer.x + 6, outer.y - 4);
    } else {
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.32)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.65)';
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.fillText(`S${sIdx + 1}`, outer.x + 5, outer.y - 3);
    }
  });

  // Illuminated double-rail inner & outer track boundaries
  const strokeLoop = (pts: Vec2[], color: string, lw: number, glow = false) => {
    ctx.save();
    if (glow) {
      ctx.shadowColor = 'rgba(241, 239, 234, 0.35)';
      ctx.shadowBlur = 8;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.restore();
  };

  strokeLoop(track.outerWall, 'rgba(241, 239, 234, 0.86)', 2.0, true);
  strokeLoop(track.innerWall, 'rgba(241, 239, 234, 0.86)', 2.0, true);
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  car: {
    id: number;
    label: string;
    color: string;
    x: number;
    y: number;
    theta: number;
    vx: number;
    vy: number;
    steer: number;
    throttle: number;
    beta: number;
    crashed: boolean;
  },
  isFocus: boolean
): void {
  ctx.save();
  ctx.translate(car.x, car.y);

  // If inspected, draw heading vs velocity vectors in world-rotated frame before local car body
  if (isFocus) {
    // Inspection reticle
    ctx.beginPath();
    ctx.arc(0, 0, 21, 0, Math.PI * 2);
    ctx.strokeStyle = car.crashed ? '#FF4D1C' : 'rgba(0, 229, 255, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // World velocity vector arrow
    const cosT = Math.cos(car.theta);
    const sinT = Math.sin(car.theta);
    const wx = car.vx * cosT - car.vy * sinT;
    const wy = car.vx * sinT + car.vy * cosT;
    const speed = Math.hypot(wx, wy);
    if (speed > 10) {
      const vLen = Math.min(48, speed * 0.22);
      const vxEnd = (wx / speed) * vLen;
      const vyEnd = (wy / speed) * vLen;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(vxEnd, vyEnd);
      ctx.strokeStyle = Math.abs(car.beta) > PHYSICS.driftThreshold ? '#FF4D1C' : '#00E5FF';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(vxEnd, vyEnd, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = Math.abs(car.beta) > PHYSICS.driftThreshold ? '#FF4D1C' : '#00E5FF';
      ctx.fill();
    }
  }

  // Rotate to car heading
  ctx.rotate(car.theta);

  if (car.crashed) {
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.strokeStyle = '#FF4D1C';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Front steerable wheels
  const wheelAngle = car.steer * PHYSICS.maxSteer;
  for (const wy of [-5.8, 5.8]) {
    ctx.save();
    ctx.translate(6.2, wy);
    ctx.rotate(wheelAngle);
    ctx.fillStyle = '#F1EFEA';
    ctx.fillRect(-2.4, -1.2, 4.8, 2.4);
    ctx.restore();
  }

  // Rear wheels
  for (const wy of [-5.8, 5.8]) {
    ctx.fillStyle = Math.abs(car.beta) > PHYSICS.driftThreshold ? '#FF4D1C' : '#9B978E';
    ctx.fillRect(-8.4, wy - 1.3, 4.8, 2.6);
  }

  // Chassis silhouette (tapered F1 nose + rear wing)
  ctx.beginPath();
  ctx.moveTo(10.5, 0);
  ctx.lineTo(4.5, -4.2);
  ctx.lineTo(-8.5, -4.6);
  ctx.lineTo(-10.0, -3.2);
  ctx.lineTo(-10.0, 3.2);
  ctx.lineTo(-8.5, 4.6);
  ctx.lineTo(4.5, 4.2);
  ctx.closePath();

  ctx.fillStyle = car.crashed ? '#FF4D1C' : '#141720';
  ctx.fill();
  ctx.strokeStyle = isFocus ? '#F1EFEA' : car.color;
  ctx.lineWidth = isFocus ? 1.8 : 1.3;
  ctx.stroke();

  // Accent stripe / cockpit
  ctx.fillStyle = car.color;
  ctx.fillRect(-3.5, -2.0, 7.5, 4.0);

  // Rear exhaust glow scaled by throttle
  if (car.throttle > 0.2 && !car.crashed) {
    ctx.beginPath();
    ctx.moveTo(-10.2, -2);
    ctx.lineTo(-10.2 - car.throttle * 7, 0);
    ctx.lineTo(-10.2, 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 77, 28, 0.85)';
    ctx.fill();
  }

  ctx.restore();

  // Crisp agent tag
  ctx.fillStyle = isFocus ? '#F1EFEA' : car.color;
  ctx.font = isFocus ? '700 10px "JetBrains Mono", monospace' : '600 9px "JetBrains Mono", monospace';
  ctx.fillText(car.label, car.x + 12, car.y - 10);
}
