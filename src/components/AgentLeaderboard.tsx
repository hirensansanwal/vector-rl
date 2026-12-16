import React from 'react';
import { PHYSICS } from '../engine/physics.ts';
import type { CarState, TelemetryFrameCar } from '../engine/types.ts';

interface AgentLeaderboardProps {
  cars: (CarState | TelemetryFrameCar)[];
  inspectedAgentId: number;
  onSelectAgent: (id: number) => void;
}

export const AgentLeaderboard: React.FC<AgentLeaderboardProps> = ({
  cars,
  inspectedAgentId,
  onSelectAgent,
}) => {
  const ranked = [...cars].sort((a, b) => b.episodeReturn - a.episodeReturn);

  return (
    <div className="flex flex-col border-b border-slate-800/90">
      <div className="px-3.5 py-2.5 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-100 tracking-tight">
          Fleet Telemetry
        </span>
        <span className="font-mono-tech text-[10px] text-slate-400">8 Shared-Policy Agents</span>
      </div>

      <div className="grid grid-cols-[20px_56px_54px_48px_48px_1fr] gap-1 px-3.5 pb-1.5 font-mono-tech text-[9.5px] text-slate-500 uppercase">
        <span>#</span>
        <span>Agent</span>
        <span>State</span>
        <span className="text-right">Spd</span>
        <span className="text-right">Slip</span>
        <span className="text-right">Return</span>
      </div>

      <div className="divide-y divide-slate-800/50 pb-1">
        {ranked.map((car, idx) => {
          const isFocus = car.id === inspectedAgentId;
          const isDrift = Math.abs(car.beta) > PHYSICS.driftThreshold;
          const status = car.crashed ? 'CRASH' : isDrift ? 'DRIFT' : 'TRACK';
          const statusCls = car.crashed
            ? 'text-[#F43F5E]'
            : isDrift
            ? 'text-[#818CF8]'
            : 'text-[#34D399]';

          return (
            <button
              key={car.id}
              onClick={() => onSelectAgent(car.id)}
              className={`w-full text-left grid grid-cols-[20px_56px_54px_48px_48px_1fr] gap-1 px-3.5 py-1.5 items-center font-mono-tech text-[11px] transition-colors ${
                isFocus
                  ? 'bg-[#10B981]/12 border-l-2 border-l-[#10B981]'
                  : 'hover:bg-slate-800/35 border-l-2 border-l-transparent'
              }`}
            >
              <span className="text-slate-500">{idx + 1}</span>
              <span className="flex items-center gap-1.5 font-medium text-slate-200">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isFocus ? '#10B981' : car.color }}
                />
                {car.label}
              </span>
              <span className={`text-[10px] font-medium ${statusCls}`}>{status}</span>
              <span className="text-right text-slate-300">{Math.round(car.vx)}</span>
              <span className="text-right text-slate-400">
                {Math.abs(car.beta * (180 / Math.PI)).toFixed(0)}°
              </span>
              <span
                className={`text-right font-semibold ${
                  car.episodeReturn >= 25
                    ? 'text-[#34D399]'
                    : car.episodeReturn < 0
                    ? 'text-[#F43F5E]'
                    : 'text-slate-200'
                }`}
              >
                {car.episodeReturn >= 0 ? '+' : ''}
                {car.episodeReturn.toFixed(1)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
