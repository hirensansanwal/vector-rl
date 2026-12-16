import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Play, SkipBack, SkipForward, Sliders, X } from 'lucide-react';
import { computeBicycleForces, PHYSICS } from '../engine/physics.ts';
import type { ManualOverrideState } from '../engine/simulation.ts';
import {
  buildTrack,
  hasSelfIntersection,
  resampleStrokeForTrack,
  validateCustomTrackPoints,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../engine/track.ts';
import type {
  CarState,
  QCurvePoint,
  ReplaySnapshot,
  SkidSegment,
  TrackData,
  Vec2,
} from '../engine/types.ts';

interface CircuitCanvasProps {
  track: TrackData;
  cars: CarState[];
  skidMarks: SkidSegment[];
  ghostTrails: { pts: Vec2[]; alpha: number }[];
  inspectedAgentId: number;
  scrubSnapshot: ReplaySnapshot | null;
  snapshots: ReplaySnapshot[];
  scrubIndex: number | null;
  trackPenActive: boolean;
  showAllLidar: boolean;
  timeScale: number;
  manualOverride: ManualOverrideState;
  qCurveInfo: { curve: QCurvePoint[]; actorSteer: number; activeSteer: number };
  onSelectAgent: (id: number) => void;
  onCommitCustomTrack: (newTrack: TrackData) => void;
  onCancelTrackPen: () => void;
  onChangeManualOverride: (next: ManualOverrideState) => void;
  onScrubChange: (idx: number | null) => void;
}

interface ViewportTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

function computeTransform(width: number, height: number): ViewportTransform {
  const pad = 28;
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
  snapshots,
  scrubIndex,
  trackPenActive,
  showAllLidar,
  timeScale,
  manualOverride,
  qCurveInfo,
  onSelectAgent,
  onCommitCustomTrack,
  onCancelTrackPen,
  onChangeManualOverride,
  onScrubChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [drawPoints, setDrawPoints] = useState<Vec2[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [overrideDrawerOpen, setOverrideDrawerOpen] = useState(false);
  const [replayDrawerOpen, setReplayDrawerOpen] = useState(false);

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
    if (manualOverride.enabled) {
      setOverrideDrawerOpen(true);
    }
  }, [manualOverride.enabled]);

  useEffect(() => {
    if (scrubIndex !== null) {
      setReplayDrawerOpen(true);
    }
  }, [scrubIndex]);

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
        setDrawError('Crossing detected — keep the circuit loop non-self-intersecting.');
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
      'Custom Sketch Circuit',
      'CUSTOM',
      sampled,
      44,
      180
    );
    setDrawPoints([]);
    setDrawError(null);
    onCommitCustomTrack(customTrack);
  };

  const pickQAtSteer = (steer: number): number => {
    const c = qCurveInfo.curve;
    if (c.length === 0) return 0;
    const idx = Math.max(0, Math.min(c.length - 1, Math.round(((steer + 1) * 0.5) * (c.length - 1))));
    return c[idx].qMin;
  };
  const qActor = pickQAtSteer(qCurveInfo.actorSteer);
  const qActive = pickQAtSteer(qCurveInfo.activeSteer);
  const qCollapse = qActive - qActor;

  const currentSnap = scrubIndex !== null ? snapshots[scrubIndex] ?? null : null;

  const jumpCrash = (dir: -1 | 1) => {
    if (snapshots.length === 0) return;
    const start = scrubIndex ?? snapshots.length - 1;
    if (dir === -1) {
      for (let i = start - 1; i >= 0; i--) {
        if (snapshots[i].isCrashFrame) {
          onScrubChange(i);
          return;
        }
      }
      onScrubChange(0);
    } else {
      for (let i = start + 1; i < snapshots.length; i++) {
        if (snapshots[i].isCrashFrame) {
          onScrubChange(i);
          return;
        }
      }
      onScrubChange(null);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full h-full bg-[#0B101B] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={`block w-full h-full ${trackPenActive ? 'cursor-crosshair' : 'cursor-pointer'}`}
      />

      {/* Quiet Top-Left Proving Ground Cue */}
      <div className="pointer-events-none absolute top-3.5 left-4 flex items-center gap-2.5">
        <span className="font-mono-tech text-[10px] tracking-wider uppercase text-slate-400 bg-[#0F1623]/85 border border-slate-700/60 px-2.5 py-1 rounded-md backdrop-blur-sm">
          {track.name} · {Math.round(track.totalLength)}m
        </span>
        {timeScale < 0.5 && (
          <span className="font-mono-tech text-[10px] tracking-wider uppercase text-[#34D399] bg-[#10B981]/15 border border-[#10B981]/50 px-2.5 py-1 rounded-md backdrop-blur-sm">
            0.25× Slow-Mo Inspector (Space)
          </span>
        )}
        {scrubSnapshot && (
          <span className="font-mono-tech text-[10px] tracking-wider uppercase text-[#F43F5E] bg-[#F43F5E]/15 border border-[#F43F5E]/50 px-2.5 py-1 rounded-md backdrop-blur-sm">
            Replay Frozen · Frame #{scrubSnapshot.simStep}
          </span>
        )}
      </div>

      {/* Track Pen Interactive Banner */}
      {trackPenActive && (
        <div className="absolute top-3.5 left-1/2 -translate-x-1/2 proving-card px-4 py-2 rounded-lg flex items-center gap-3 z-20 shadow-xl">
          <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
          <span className="text-xs text-slate-200">
            <strong className="text-white font-semibold">Draw Track:</strong>{' '}
            <span className={drawError ? 'text-[#F43F5E]' : 'text-[#34D399]'}>
              {drawError ?? 'Click & drag a closed loop on the proving ground. Release to deploy.'}
            </span>
          </span>
          <button
            onClick={onCancelTrackPen}
            className="text-xs font-mono-tech px-2 py-0.5 rounded border border-slate-600 text-slate-300 hover:text-white hover:border-slate-400"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Bottom-Left Compact Floating Pill Toggles + Expandable Overlays */}
      <div className="absolute bottom-4 left-4 z-20 flex flex-col items-start gap-2">
        {/* Expanded Manual Override Overlay */}
        {overrideDrawerOpen && (
          <div className="proving-card w-[300px] p-3 rounded-lg shadow-2xl space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-3.5 h-3.5 text-[#10B981]" />
                <span className="text-xs font-semibold text-slate-100">Manual Steering Override</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() =>
                    onChangeManualOverride({ ...manualOverride, enabled: !manualOverride.enabled })
                  }
                  className={`px-2 py-0.5 font-mono-tech text-[10px] font-semibold rounded transition-colors ${
                    manualOverride.enabled
                      ? 'bg-[#10B981] text-[#05100C]'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  {manualOverride.enabled ? 'ACTIVE' : 'AUTO'}
                </button>
                <button
                  onClick={() => setOverrideDrawerOpen(false)}
                  className="text-slate-400 hover:text-white p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 font-mono-tech text-[11px]">
                <span className="w-12 text-slate-400">Steer</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={manualOverride.enabled ? manualOverride.steer : qCurveInfo.actorSteer}
                  onChange={(e) =>
                    onChangeManualOverride({
                      ...manualOverride,
                      enabled: true,
                      steer: parseFloat(e.target.value),
                    })
                  }
                  className="proving-slider flex-1"
                />
                <span className="w-11 text-right text-slate-100">
                  {(manualOverride.enabled ? manualOverride.steer : qCurveInfo.actorSteer).toFixed(2)}
                </span>
              </div>

              <div className="flex items-center gap-2 font-mono-tech text-[11px]">
                <span className="w-12 text-slate-400">Throt</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={manualOverride.throttle}
                  onChange={(e) =>
                    onChangeManualOverride({
                      ...manualOverride,
                      enabled: true,
                      throttle: parseFloat(e.target.value),
                    })
                  }
                  className="proving-slider flex-1"
                />
                <span className="w-11 text-right text-[#34D399]">
                  {Math.round(manualOverride.throttle * 100)}%
                </span>
              </div>
            </div>

            <div className="pt-1.5 border-t border-slate-800 flex items-center justify-between font-mono-tech text-[10px]">
              <span className="text-slate-400">Keys: A / D steer</span>
              <span className={qCollapse < -0.15 ? 'text-[#F43F5E] font-semibold' : 'text-[#34D399]'}>
                Q(μ) {qActor.toFixed(2)} → {qActive.toFixed(2)} ({qCollapse >= 0 ? '+' : ''}
                {qCollapse.toFixed(2)})
              </span>
            </div>
          </div>
        )}

        {/* Expanded Crash Replay Scrubber Overlay */}
        {replayDrawerOpen && (
          <div className="proving-card w-[340px] p-3 rounded-lg shadow-2xl space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-[#F43F5E]" />
                <span className="text-xs font-semibold text-slate-100">Crash Frame Scrubber</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => jumpCrash(-1)}
                  className="px-1.5 py-0.5 font-mono-tech text-[10px] bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200 flex items-center gap-0.5"
                >
                  <SkipBack className="w-2.5 h-2.5" />
                  Crash
                </button>
                <button
                  onClick={() => jumpCrash(1)}
                  className="px-1.5 py-0.5 font-mono-tech text-[10px] bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200 flex items-center gap-0.5"
                >
                  <SkipForward className="w-2.5 h-2.5" />
                </button>
                {scrubIndex !== null && (
                  <button
                    onClick={() => onScrubChange(null)}
                    className="px-2 py-0.5 font-mono-tech text-[10px] font-semibold bg-[#10B981] text-[#05100C] rounded flex items-center gap-0.5"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" />
                    Live
                  </button>
                )}
                <button
                  onClick={() => setReplayDrawerOpen(false)}
                  className="text-slate-400 hover:text-white p-0.5 ml-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="relative py-1">
              <input
                type="range"
                min={0}
                max={Math.max(0, snapshots.length - 1)}
                value={scrubIndex ?? Math.max(0, snapshots.length - 1)}
                onChange={(e) => onScrubChange(parseInt(e.target.value, 10))}
                className="proving-slider w-full"
              />
              <div className="relative h-1.5 w-full mt-1 bg-slate-800/80 rounded-full overflow-hidden">
                {snapshots.map((s, idx) =>
                  s.isCrashFrame ? (
                    <button
                      key={`${s.simStep}-${idx}`}
                      onClick={() => onScrubChange(idx)}
                      title={`Crash at step ${s.simStep}`}
                      className="absolute top-0 bottom-0 w-1 bg-[#F43F5E] hover:bg-white"
                      style={{
                        left: `${snapshots.length > 1 ? (idx / (snapshots.length - 1)) * 100 : 0}%`,
                      }}
                    />
                  ) : null
                )}
              </div>
            </div>

            <div className="flex items-center justify-between font-mono-tech text-[10px] text-slate-400">
              {currentSnap ? (
                <>
                  <span className={currentSnap.isCrashFrame ? 'text-[#F43F5E] font-semibold' : 'text-[#34D399]'}>
                    {currentSnap.isCrashFrame ? 'Crash' : 'Frame'} #{currentSnap.simStep}
                  </span>
                  <span>
                    TD |δ| <strong className="text-[#F43F5E]">{currentSnap.tdError.toFixed(3)}</strong>
                  </span>
                  <span>
                    Q <strong className="text-[#34D399]">{currentSnap.qPred.toFixed(2)}</strong>
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[#34D399]">Live ({snapshots.length} frames buffered)</span>
                  <span>Drag slider to inspect crashes</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Pill Toggle Row */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setOverrideDrawerOpen((v) => !v)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 border backdrop-blur-md transition-colors ${
              manualOverride.enabled || overrideDrawerOpen
                ? 'bg-[#10B981]/20 border-[#10B981]/60 text-[#34D399]'
                : 'bg-[#0F1623]/90 border-slate-700/70 text-slate-300 hover:text-white hover:border-slate-500'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Manual Override
            {manualOverride.enabled && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
            )}
          </button>

          <button
            onClick={() => setReplayDrawerOpen((v) => !v)}
            className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 border backdrop-blur-md transition-colors ${
              scrubIndex !== null || replayDrawerOpen
                ? 'bg-[#F43F5E]/15 border-[#F43F5E]/60 text-[#FDA4AF]'
                : 'bg-[#0F1623]/90 border-slate-700/70 text-slate-300 hover:text-white hover:border-slate-500'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Crash Replay
            {scrubIndex !== null && <span className="w-1.5 h-1.5 rounded-full bg-[#F43F5E]" />}
          </button>
        </div>
      </div>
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
  // 1. Deep architectural midnight navy-slate ground
  ctx.fillStyle = '#0B101B';
  ctx.fillRect(0, 0, width, height);

  const tf = computeTransform(width, height);

  ctx.save();
  ctx.translate(tf.offsetX, tf.offsetY);
  ctx.scale(tf.scale, tf.scale);

  // 2. Subtle architectural proving-ground coordinate grid
  drawWorldGrid(ctx);

  // 3. Matte tarmac ribbon (#121A2B) + #CBD5E1 curbs + dashed centerline
  drawTrack(ctx, state.track);

  // 4. Fading ghost trajectories
  for (const g of state.ghostTrails) {
    if (g.pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(g.pts[0].x, g.pts[0].y);
    for (let i = 1; i < g.pts.length; i++) ctx.lineTo(g.pts[i].x, g.pts[i].y);
    ctx.strokeStyle = `rgba(148, 163, 184, ${g.alpha * 0.25})`;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 5. Subtle translucent slate-gray/rubber drift skid marks
  for (let i = 0; i < state.skidMarks.length; i++) {
    const s = state.skidMarks[i];
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    ctx.strokeStyle = `rgba(148, 163, 184, ${s.alpha * 0.28})`;
    ctx.lineWidth = 2.0;
    ctx.stroke();
  }

  const activeCars = state.scrubSnapshot ? state.scrubSnapshot.cars : state.cars;
  const focusId = state.scrubSnapshot ? state.scrubSnapshot.inspectedAgentId : state.inspectedAgentId;

  // 6. Soft Periwinkle 9-beam LiDAR fans (#818CF8, 1px crisp)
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
      const nearWall = dNorm < 0.24;

      ctx.beginPath();
      ctx.moveTo(car.x, car.y);
      ctx.lineTo(hx, hy);
      ctx.strokeStyle = isFocus
        ? nearWall
          ? 'rgba(244, 63, 94, 0.52)'
          : 'rgba(129, 140, 248, 0.36)'
        : 'rgba(129, 140, 248, 0.09)';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      if (isFocus) {
        ctx.beginPath();
        ctx.arc(hx, hy, nearWall ? 2.6 : 1.9, 0, Math.PI * 2);
        ctx.fillStyle = nearWall ? '#F43F5E' : '#818CF8';
        ctx.fill();
      }
    }
  }

  // 7. Projected live steering trajectory arc ahead of the inspected car's nose
  const focusedCar = activeCars.find((c) => c.id === focusId) ?? activeCars[0];
  if (focusedCar && !focusedCar.crashed) {
    drawProjectedTrajectoryArc(ctx, focusedCar);
  }

  // 8. Draw all 8 autonomous vehicles
  for (const car of activeCars) {
    drawCar(ctx, car, car.id === focusId);
  }

  // 9. Floating Waymo-style spatial tag above inspected vehicle
  if (focusedCar) {
    drawWaymoSpatialTag(ctx, focusedCar);
  }

  // 10. Track Pen live sketch preview
  if (state.trackPenActive && state.drawPoints.length > 1) {
    const sampled = resampleStrokeForTrack(state.drawPoints, 46);
    const bad = Boolean(state.drawError) || (sampled.length >= 4 && hasSelfIntersection(sampled, false));

    ctx.beginPath();
    ctx.moveTo(state.drawPoints[0].x, state.drawPoints[0].y);
    for (let i = 1; i < state.drawPoints.length; i++) {
      ctx.lineTo(state.drawPoints[i].x, state.drawPoints[i].y);
    }
    ctx.strokeStyle = bad ? 'rgba(244, 63, 94, 0.9)' : 'rgba(52, 211, 153, 0.9)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const first = state.drawPoints[0];
    const last = state.drawPoints[state.drawPoints.length - 1];
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(first.x, first.y);
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = bad ? 'rgba(244, 63, 94, 0.6)' : 'rgba(203, 213, 225, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(first.x, first.y, 7, 0, Math.PI * 2);
    ctx.strokeStyle = '#34D399';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  ctx.restore();
}

function drawWorldGrid(ctx: CanvasRenderingContext2D): void {
  const step = 80;
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
  ctx.beginPath();
  for (let x = 0; x <= WORLD_WIDTH; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, WORLD_HEIGHT);
  }
  for (let y = 0; y <= WORLD_HEIGHT; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(WORLD_WIDTH, y);
  }
  ctx.stroke();
}

function drawTrack(ctx: CanvasRenderingContext2D, track: TrackData): void {
  const m = track.centerline.length;
  if (m < 3) return;

  // Matte tarmac ribbon (#121A2B)
  ctx.beginPath();
  ctx.moveTo(track.outerWall[0].x, track.outerWall[0].y);
  for (let i = 1; i < m; i++) ctx.lineTo(track.outerWall[i].x, track.outerWall[i].y);
  ctx.closePath();

  ctx.moveTo(track.innerWall[0].x, track.innerWall[0].y);
  for (let i = m - 1; i >= 0; i--) ctx.lineTo(track.innerWall[i].x, track.innerWall[i].y);
  ctx.closePath();

  ctx.fillStyle = '#121A2B';
  ctx.fill('evenodd');

  // Subtle dashed centerline
  ctx.beginPath();
  ctx.moveTo(track.centerline[0].x, track.centerline[0].y);
  for (let i = 1; i < m; i++) ctx.lineTo(track.centerline[i].x, track.centerline[i].y);
  ctx.closePath();
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.16)';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([7, 10]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Clean start/finish gate
  const s0Inner = track.innerWall[0];
  const s0Outer = track.outerWall[0];
  ctx.beginPath();
  ctx.moveTo(s0Inner.x, s0Inner.y);
  ctx.lineTo(s0Outer.x, s0Outer.y);
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.75)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Clean #CBD5E1 architectural curbs
  const strokeLoop = (pts: Vec2[]) => {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.72)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  };

  strokeLoop(track.outerWall);
  strokeLoop(track.innerWall);
}

function drawProjectedTrajectoryArc(
  ctx: CanvasRenderingContext2D,
  car: {
    x: number;
    y: number;
    theta: number;
    vx: number;
    vy: number;
    omega: number;
    steer: number;
    throttle: number;
  }
): void {
  let px = car.x;
  let py = car.y;
  let pTheta = car.theta;
  let pVx = Math.max(60, car.vx);
  let pVy = car.vy;
  let pOmega = car.omega;

  const pts: Vec2[] = [{ x: px, y: py }];
  const dt = 0.032;

  for (let i = 0; i < 16; i++) {
    const f = computeBicycleForces(pVx, pVy, pOmega, car.steer, car.throttle);
    pVx = Math.max(0, Math.min(PHYSICS.vMax, pVx + f.dvx * dt));
    pVy = Math.max(-PHYSICS.vMax, Math.min(PHYSICS.vMax, pVy + f.dvy * dt));
    pOmega = Math.max(-PHYSICS.omegaMax, Math.min(PHYSICS.omegaMax, pOmega + f.domega * dt));
    const cosT = Math.cos(pTheta);
    const sinT = Math.sin(pTheta);
    px += (pVx * cosT - pVy * sinT) * dt;
    py += (pVx * sinT + pVy * cosT) * dt;
    pTheta += pOmega * dt;
    pts.push({ x: px, y: py });
  }

  // Soft translucent corridor ribbon
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.20)';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Crisp glowing emerald spine
  const grad = ctx.createLinearGradient(pts[0].x, pts[0].y, pts[pts.length - 1].x, pts[pts.length - 1].y);
  grad.addColorStop(0, 'rgba(52, 211, 153, 0.95)');
  grad.addColorStop(1, 'rgba(16, 185, 129, 0.08)');
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.strokeStyle = grad;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.lineCap = 'butt';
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
    steer: number;
    beta: number;
    crashed: boolean;
  },
  isFocus: boolean
): void {
  ctx.save();
  ctx.translate(car.x, car.y);

  if (isFocus) {
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.strokeStyle = car.crashed ? 'rgba(244, 63, 94, 0.85)' : 'rgba(52, 211, 153, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  ctx.rotate(car.theta);

  // Front steerable wheels
  const wheelAngle = car.steer * PHYSICS.maxSteer;
  for (const wy of [-5.4, 5.4]) {
    ctx.save();
    ctx.translate(6.0, wy);
    ctx.rotate(wheelAngle);
    ctx.fillStyle = isFocus ? '#E2E8F0' : '#94A3B8';
    ctx.fillRect(-2.2, -1.1, 4.4, 2.2);
    ctx.restore();
  }

  // Rear wheels
  for (const wy of [-5.4, 5.4]) {
    ctx.fillStyle = Math.abs(car.beta) > PHYSICS.driftThreshold ? '#CBD5E1' : '#64748B';
    ctx.fillRect(-8.0, wy - 1.1, 4.4, 2.2);
  }

  // Sleek autonomous prototype body
  ctx.beginPath();
  ctx.roundRect(-9.5, -4.4, 19.5, 8.8, 3);
  ctx.fillStyle = car.crashed ? '#F43F5E' : isFocus ? '#10B981' : '#1E293B';
  ctx.fill();
  ctx.strokeStyle = car.crashed ? '#FDA4AF' : isFocus ? '#A7F3D0' : car.color;
  ctx.lineWidth = isFocus ? 1.6 : 1.1;
  ctx.stroke();

  // Windshield visor
  ctx.fillStyle = isFocus ? '#064E3B' : '#0F172A';
  ctx.fillRect(1.5, -2.6, 4.2, 5.2);

  ctx.restore();

  if (!isFocus) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
    ctx.font = '500 8.5px "IBM Plex Mono", monospace';
    ctx.fillText(car.label, car.x + 11, car.y - 8);
  }
}

function drawWaymoSpatialTag(
  ctx: CanvasRenderingContext2D,
  car: {
    label: string;
    x: number;
    y: number;
    vx: number;
    beta: number;
    crashed: boolean;
  }
): void {
  const slipDeg = Math.abs(car.beta * (180 / Math.PI)).toFixed(0);
  const text = `${car.label} · ${Math.round(car.vx)} u/s · SLIP ${slipDeg}°`;

  ctx.font = '600 10px "IBM Plex Mono", monospace';
  const metrics = ctx.measureText(text);
  const padX = 8;
  const boxW = metrics.width + padX * 2;
  const boxH = 20;

  const boxX = Math.max(12, Math.min(WORLD_WIDTH - boxW - 12, car.x - boxW * 0.5));
  const boxY = Math.max(12, car.y - 42);

  // Leader line
  ctx.beginPath();
  ctx.moveTo(car.x, car.y - 16);
  ctx.lineTo(car.x, boxY + boxH);
  ctx.strokeStyle = car.crashed ? 'rgba(244, 63, 94, 0.75)' : 'rgba(52, 211, 153, 0.65)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Pill background
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 4);
  ctx.fillStyle = 'rgba(15, 22, 35, 0.92)';
  ctx.fill();
  ctx.strokeStyle = car.crashed ? '#F43F5E' : '#10B981';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = car.crashed ? '#FDA4AF' : '#E2E8F0';
  ctx.fillText(text, boxX + padX, boxY + 13.5);
}
