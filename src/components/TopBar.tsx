import React from 'react';
import { PenTool, RotateCcw } from 'lucide-react';
import { PRESET_TRACKS } from '../engine/track.ts';
import type { SimulationMetrics } from '../engine/types.ts';

interface TopBarProps {
  activeTrackId: string;
  trackPenActive: boolean;
  timeScale: number;
  metrics: SimulationMetrics;
  onSelectPreset: (idx: number) => void;
  onToggleTrackPen: () => void;
  onSetTimeScale: (scale: number) => void;
  onWipeBrain: () => void;
}

const PRESET_LABELS: Record<string, string> = {
  'monza-chicane': 'Monza',
  'suzuka-hairpin': 'Hairpin',
  'interlagos-drift': 'Figure-8',
};

const SPEED_OPTIONS = [
  { label: '0.25x', value: 0.25 },
  { label: '1x', value: 1 },
  { label: '5x', value: 5 },
  { label: '10x', value: 10 },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTrackId,
  trackPenActive,
  timeScale,
  metrics,
  onSelectPreset,
  onToggleTrackPen,
  onSetTimeScale,
  onWipeBrain,
}) => {
  return (
    <header className="h-[52px] px-4 border-b border-slate-800/90 bg-[#0F1623] flex items-center justify-between gap-4 shrink-0 select-none">
      {/* Left: Brand + Circuit Pills */}
      <div className="flex items-center gap-5">
        <div className="flex items-center gap-2.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#10B981] shadow-[0_0_10px_rgba(16,185,129,0.75)]" />
          <div className="flex items-baseline gap-2">
            <span className="font-semibold tracking-tight text-sm text-slate-100">
              VECTOR <span className="text-[#10B981]">//</span> RL
            </span>
            <span className="font-mono-tech text-[10px] text-slate-400 hidden lg:inline">
              TD3 Proving Ground
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 bg-[#0B101B] p-1 rounded-lg border border-slate-800">
          {PRESET_TRACKS.map((t, idx) => {
            const active = !trackPenActive && activeTrackId === t.id;
            return (
              <button
                key={t.id}
                onClick={() => onSelectPreset(idx)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  active
                    ? 'bg-slate-200 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {PRESET_LABELS[t.id] ?? t.code}
              </button>
            );
          })}
          <button
            onClick={onToggleTrackPen}
            className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors ${
              trackPenActive
                ? 'bg-[#10B981] text-[#05100C] font-semibold'
                : 'text-[#34D399] hover:bg-[#10B981]/10'
            }`}
          >
            <PenTool className="w-3 h-3" />
            Draw Track
          </button>
        </div>
      </div>

      {/* Center: Speed Selector + Reset Brain */}
      <div className="flex items-center gap-2.5">
        <div className="flex items-center gap-1 bg-[#0B101B] p-1 rounded-lg border border-slate-800">
          {SPEED_OPTIONS.map((opt) => {
            const active = Math.abs(timeScale - opt.value) < 0.05;
            return (
              <button
                key={opt.value}
                onClick={() => onSetTimeScale(opt.value)}
                className={`px-2.5 py-1 font-mono-tech text-[11px] rounded-md transition-colors ${
                  active
                    ? 'bg-[#10B981] text-[#05100C] font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          onClick={onWipeBrain}
          className="px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white border border-slate-700/80 hover:border-slate-500 rounded-lg flex items-center gap-1.5 transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
          Reset Brain
        </button>
      </div>

      {/* Right: 3 Clean Borderless Tabular KPIs */}
      <div className="flex items-center gap-6 font-mono-tech">
        <div className="text-right">
          <span className="text-[9px] uppercase tracking-wider text-slate-400 block leading-none">
            Episodes
          </span>
          <span className="text-xs font-semibold text-slate-100">{metrics.episodeCount}</span>
        </div>
        <div className="text-right">
          <span className="text-[9px] uppercase tracking-wider text-slate-400 block leading-none">
            Best Return
          </span>
          <span className="text-xs font-semibold text-[#34D399]">
            {metrics.maxReturn >= 0 ? '+' : ''}
            {metrics.maxReturn.toFixed(1)}
          </span>
        </div>
        <div className="text-right">
          <span className="text-[9px] uppercase tracking-wider text-slate-400 block leading-none">
            Trans/s
          </span>
          <span className="text-xs font-semibold text-[#818CF8]">
            {metrics.transitionsPerSec.toLocaleString()}
          </span>
        </div>
      </div>
    </header>
  );
};
