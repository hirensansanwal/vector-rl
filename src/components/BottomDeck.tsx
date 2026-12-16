import React from 'react';
import { AlertTriangle, Play, SkipBack, SkipForward, Sliders } from 'lucide-react';
import type { ManualOverrideState } from '../engine/simulation.ts';
import type { QCurvePoint, ReplaySnapshot, SimulationMetrics, SparklinePoint } from '../engine/types.ts';
import { TelemetrySparklines } from './TelemetrySparklines.tsx';

interface BottomDeckProps {
  sparklines: SparklinePoint[];
  metrics: SimulationMetrics;
  manualOverride: ManualOverrideState;
  qCurveInfo: { curve: QCurvePoint[]; actorSteer: number; activeSteer: number };
  snapshots: ReplaySnapshot[];
  scrubIndex: number | null;
  onChangeManualOverride: (next: ManualOverrideState) => void;
  onScrubChange: (idx: number | null) => void;
}

export const BottomDeck: React.FC<BottomDeckProps> = ({
  sparklines,
  metrics,
  manualOverride,
  qCurveInfo,
  snapshots,
  scrubIndex,
  onChangeManualOverride,
  onScrubChange,
}) => {
  // Compute Q at Actor vs Q at Manual Override for instant Q-collapse readout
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
    <footer className="h-[132px] px-3 py-2 border-t border-white/15 bg-[#0A0B10] grid grid-cols-[1.35fr_340px_390px] gap-2.5 shrink-0 select-none">
      {/* Left: Dual Sparklines (Episode Return + TD Error) */}
      <TelemetrySparklines sparklines={sparklines} metrics={metrics} />

      {/* Center: Manual Steering Override & Q-Collapse Proof */}
      <div
        className={`pitwall-panel rounded-sm px-2.5 py-1.5 flex flex-col justify-between ${
          manualOverride.enabled ? 'border-[#FF4D1C]/70' : ''
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-[#FF4D1C]" />
            <span className="font-mono-tech text-[10px] font-bold tracking-wider uppercase text-[#F1EFEA]">
              MANUAL STEER OVERRIDE
            </span>
          </div>
          <button
            onClick={() =>
              onChangeManualOverride({ ...manualOverride, enabled: !manualOverride.enabled })
            }
            className={`px-2 py-0.5 font-mono-tech text-[9.5px] font-bold border rounded-[1px] transition-colors ${
              manualOverride.enabled
                ? 'bg-[#FF4D1C] text-[#08080A] border-[#FF4D1C]'
                : 'bg-white/[0.04] text-[#8E8B84] border-white/15 hover:text-[#F1EFEA]'
            }`}
          >
            {manualOverride.enabled ? 'OVERRIDE ON' : 'AUTO PILOT'}
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 font-mono-tech text-[9.5px]">
            <span className="w-11 text-[#8E8B84]">STEER</span>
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
              className="pitwall-slider flex-1"
            />
            <span className="w-11 text-right text-[#F1EFEA]">
              {(manualOverride.enabled ? manualOverride.steer : qCurveInfo.actorSteer).toFixed(2)}
            </span>
          </div>

          <div className="flex items-center gap-2 font-mono-tech text-[9.5px]">
            <span className="w-11 text-[#8E8B84]">THROT</span>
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
              className="pitwall-slider flex-1"
            />
            <span className="w-11 text-right text-[#22C55E]">
              {Math.round(manualOverride.throttle * 100)}%
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between font-mono-tech text-[9px] border-t border-white/10 pt-1">
          <span className="text-[#8E8B84]">KEYS: A/D STEER</span>
          <span className={qCollapse < -0.15 ? 'text-[#FF4D1C] font-bold' : 'text-[#00E5FF]'}>
            Q(μ) {qActor.toFixed(2)} → Q(ACT) {qActive.toFixed(2)} (
            {qCollapse >= 0 ? '+' : ''}
            {qCollapse.toFixed(2)})
          </span>
        </div>
      </div>

      {/* Right: Replay Buffer Crash-Frame Scrubber */}
      <div
        className={`pitwall-panel rounded-sm px-2.5 py-1.5 flex flex-col justify-between ${
          scrubIndex !== null ? 'border-[#00E5FF]/70' : ''
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span className="font-mono-tech text-[10px] font-bold tracking-wider uppercase text-[#F1EFEA]">
              CRASH-FRAME SCRUBBER
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => jumpCrash(-1)}
              title="Jump to previous crash frame"
              className="px-1.5 py-0.5 font-mono-tech text-[9px] bg-white/[0.04] border border-white/15 hover:border-[#FF4D1C] text-[#F1EFEA] flex items-center gap-0.5"
            >
              <SkipBack className="w-2.5 h-2.5" />
              CRASH
            </button>
            <button
              onClick={() => jumpCrash(1)}
              title="Jump to next crash frame"
              className="px-1.5 py-0.5 font-mono-tech text-[9px] bg-white/[0.04] border border-white/15 hover:border-[#FF4D1C] text-[#F1EFEA] flex items-center gap-0.5"
            >
              <SkipForward className="w-2.5 h-2.5" />
            </button>
            {scrubIndex !== null && (
              <button
                onClick={() => onScrubChange(null)}
                className="px-1.5 py-0.5 font-mono-tech text-[9px] font-bold bg-[#00E5FF] text-[#08080A] flex items-center gap-0.5"
              >
                <Play className="w-2.5 h-2.5 fill-current" />
                LIVE
              </button>
            )}
          </div>
        </div>

        {/* Scrubber Track + Crash Tick Markers */}
        <div className="relative py-1">
          <input
            type="range"
            min={0}
            max={Math.max(0, snapshots.length - 1)}
            value={scrubIndex ?? Math.max(0, snapshots.length - 1)}
            onChange={(e) => onScrubChange(parseInt(e.target.value, 10))}
            className="pitwall-slider w-full relative z-10"
          />
          <div className="relative h-2 w-full mt-0.5 bg-white/[0.04]">
            {snapshots.map((s, idx) =>
              s.isCrashFrame ? (
                <button
                  key={`${s.simStep}-${idx}`}
                  onClick={() => onScrubChange(idx)}
                  title={`Crash frame at step ${s.simStep}`}
                  className="absolute top-0 bottom-0 w-1 bg-[#FF4D1C] hover:bg-[#F1EFEA]"
                  style={{
                    left: `${snapshots.length > 1 ? (idx / (snapshots.length - 1)) * 100 : 0}%`,
                  }}
                />
              ) : null
            )}
          </div>
        </div>

        {/* Frame Telemetry Summary */}
        <div className="flex items-center justify-between font-mono-tech text-[9px] border-t border-white/10 pt-1">
          {currentSnap ? (
            <>
              <span className={currentSnap.isCrashFrame ? 'text-[#FF4D1C] font-bold' : 'text-[#00E5FF]'}>
                {currentSnap.isCrashFrame ? '● CRASH' : '● FRAME'} #{currentSnap.simStep}
              </span>
              <span className="text-[#8E8B84]">
                TD <span className="text-[#FF4D1C]">{currentSnap.tdError.toFixed(3)}</span>
              </span>
              <span className="text-[#8E8B84]">
                Q <span className="text-[#22C55E]">{currentSnap.qPred.toFixed(2)}</span> / y{' '}
                <span className="text-[#F1EFEA]">{currentSnap.qTarget.toFixed(2)}</span>
              </span>
            </>
          ) : (
            <>
              <span className="text-[#22C55E] font-semibold">● LIVE STREAM ({snapshots.length} BUF)</span>
              <span className="text-[#8E8B84]">DRAG TIMELINE TO FREEZE & INSPECT</span>
            </>
          )}
        </div>
      </div>
    </footer>
  );
};
