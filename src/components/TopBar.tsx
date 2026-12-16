import React from 'react';
import { Activity, Eye, PenTool, RotateCcw, Zap } from 'lucide-react';
import { PRESET_TRACKS } from '../engine/track.ts';
import type { SimulationMetrics } from '../engine/types.ts';

interface TopBarProps {
  activeTrackId: string;
  trackPenActive: boolean;
  timeScale: number;
  showAllLidar: boolean;
  metrics: SimulationMetrics;
  onSelectPreset: (idx: number) => void;
  onToggleTrackPen: () => void;
  onSetTimeScale: (scale: number) => void;
  onToggleAllLidar: () => void;
  onWipeBrain: () => void;
}

const SPEED_OPTIONS = [
  { label: '0.25× SLOW', value: 0.25 },
  { label: '1× LIVE', value: 1 },
  { label: '5× FAST', value: 5 },
  { label: '10× TURBO', value: 10 },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTrackId,
  trackPenActive,
  timeScale,
  showAllLidar,
  metrics,
  onSelectPreset,
  onToggleTrackPen,
  onSetTimeScale,
  onToggleAllLidar,
  onWipeBrain,
}) => {
  const bufPct = Math.round((metrics.bufferSize / metrics.bufferCapacity) * 100);

  return (
    <header className="h-12 px-3 border-b border-white/15 bg-[#0A0B10] flex items-center justify-between gap-2 shrink-0 select-none">
      {/* Brand + Engine Spec */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-2.5 h-6 bg-[#FF4D1C] rounded-[1px] shadow-[0_0_12px_rgba(255,77,28,0.6)]" />
          <div>
            <div className="flex items-center gap-2 leading-none">
              <span className="font-bold tracking-tight text-[15px] text-[#F1EFEA]">
                VECTOR <span className="text-[#FF4D1C]">//</span> RL
              </span>
              <span className="font-mono-tech text-[9px] px-1.5 py-0.5 bg-[#00E5FF]/10 border border-[#00E5FF]/35 text-[#00E5FF] rounded-[1px]">
                TD3-LITE · 0 ML LIBS
              </span>
            </div>
            <div className="font-mono-tech text-[9px] text-[#8E8B84] tracking-widest mt-0.5">
              8-AGENT DYNAMIC BICYCLE DRIFT TELEMETRY
            </div>
          </div>
        </div>

        {/* Circuit Presets + Track Pen */}
        <div className="h-7 w-px bg-white/10 mx-1" />
        <div className="flex items-center gap-1">
          {PRESET_TRACKS.map((t, idx) => {
            const active = !trackPenActive && activeTrackId === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onSelectPreset(idx)}
                className={`px-2 py-1 font-mono-tech text-[10px] border rounded-[1px] transition-colors ${
                  active
                    ? 'bg-[#F1EFEA] text-[#08080A] border-[#F1EFEA] font-bold'
                    : 'bg-white/[0.03] text-[#F1EFEA]/80 border-white/10 hover:border-white/30'
                }`}
              >
                {t.code}
              </button>
            );
          })}

          <button
            onClick={onToggleTrackPen}
            className={`ml-1 px-2.5 py-1 font-mono-tech text-[10px] border rounded-[1px] flex items-center gap-1.5 transition-colors ${
              trackPenActive
                ? 'bg-[#FF4D1C] text-[#08080A] border-[#FF4D1C] font-bold shadow-[0_0_12px_rgba(255,77,28,0.5)]'
                : 'bg-[#FF4D1C]/10 text-[#FF4D1C] border-[#FF4D1C]/45 hover:bg-[#FF4D1C]/20'
            }`}
          >
            <PenTool className="w-3 h-3" />
            {trackPenActive ? 'DRAWING...' : 'TRACK PEN'}
          </button>
        </div>
      </div>

      {/* Center: Time Dilation Controls */}
      <div className="flex items-center gap-1 bg-black/50 p-0.5 border border-white/10 rounded-[1px]">
        {SPEED_OPTIONS.map((opt) => {
          const active = Math.abs(timeScale - opt.value) < 0.05;
          return (
            <button
              key={opt.value}
              onClick={() => onSetTimeScale(opt.value)}
              className={`px-2 py-1 font-mono-tech text-[10px] rounded-[1px] flex items-center gap-1 transition-colors ${
                active
                  ? opt.value < 0.5
                    ? 'bg-[#00E5FF] text-[#08080A] font-bold'
                    : opt.value >= 5
                    ? 'bg-[#FF4D1C] text-[#08080A] font-bold'
                    : 'bg-[#F1EFEA] text-[#08080A] font-bold'
                  : 'text-[#8E8B84] hover:text-[#F1EFEA]'
              }`}
            >
              {opt.value >= 5 && <Zap className="w-2.5 h-2.5" />}
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Right: Live Engine Telemetry + Actions */}
      <div className="flex items-center gap-3">
        <div className="hidden xl:flex items-center gap-3 font-mono-tech text-[10px]">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#22C55E]" />
            <div>
              <span className="text-[#8E8B84] text-[8.5px] block leading-none">RATE</span>
              <span className="text-[#F1EFEA] font-semibold">{metrics.transitionsPerSec} tr/s</span>
            </div>
          </div>
          <div>
            <span className="text-[#8E8B84] text-[8.5px] block leading-none">GRAD STEPS</span>
            <span className="text-[#00E5FF] font-semibold">{metrics.totalGradSteps.toLocaleString()}</span>
          </div>
          <div className="w-24">
            <div className="flex justify-between text-[8.5px] leading-none mb-1">
              <span className="text-[#8E8B84]">REPLAY</span>
              <span className="text-[#F1EFEA]">{bufPct}%</span>
            </div>
            <div className="h-1.5 bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#00E5FF] transition-all duration-150"
                style={{ width: `${bufPct}%` }}
              />
            </div>
          </div>
          <div>
            <span className="text-[#8E8B84] text-[8.5px] block leading-none">CRASHES</span>
            <span className="text-[#FF4D1C] font-semibold">{metrics.crashCount}</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onToggleAllLidar}
            title="Toggle all 8 LiDAR fans vs inspected car only"
            className={`px-2 py-1 font-mono-tech text-[10px] border rounded-[1px] flex items-center gap-1 transition-colors ${
              showAllLidar
                ? 'bg-[#00E5FF]/15 border-[#00E5FF]/50 text-[#00E5FF]'
                : 'bg-white/[0.03] border-white/10 text-[#8E8B84] hover:text-[#F1EFEA]'
            }`}
          >
            <Eye className="w-3 h-3" />
            8× LIDAR
          </button>

          <button
            onClick={onWipeBrain}
            className="px-2.5 py-1 font-mono-tech text-[10px] border border-[#FF4D1C]/60 bg-[#FF4D1C]/12 hover:bg-[#FF4D1C] hover:text-[#08080A] text-[#FF4D1C] font-semibold rounded-[1px] flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            WIPE BRAIN
          </button>
        </div>
      </div>
    </header>
  );
};
