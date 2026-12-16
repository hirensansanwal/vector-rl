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
  // Sort display by episodeReturn descending so Pit-Wall Timing Tower reads like live F1 positions
  const ranked = [...cars].sort((a, b) => b.episodeReturn - a.episodeReturn);

  return (
    <div className="pitwall-panel rounded-sm flex flex-col overflow-hidden">
      <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between bg-white/[0.02]">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 bg-[#22C55E] rounded-full" />
          <span className="font-mono-tech text-[10px] font-bold tracking-widest uppercase text-[#F1EFEA]">
            TIMING TOWER // 8 AGENTS
          </span>
        </div>
        <span className="font-mono-tech text-[9px] text-[#8E8B84]">CLICK TO INSPECT</span>
      </div>

      <div className="grid grid-cols-[20px_54px_56px_48px_52px_48px_1fr] gap-1 px-2.5 py-1 border-b border-white/10 font-mono-tech text-[9px] text-[#8E8B84] uppercase">
        <span>P</span>
        <span>AGENT</span>
        <span>STATUS</span>
        <span className="text-right">SPD</span>
        <span className="text-right">SLIP β</span>
        <span className="text-right">LAP</span>
        <span className="text-right">RETURN</span>
      </div>

      <div className="divide-y divide-white/[0.05]">
        {ranked.map((car, idx) => {
          const isFocus = car.id === inspectedAgentId;
          const isDrift = Math.abs(car.beta) > PHYSICS.driftThreshold;
          const status = car.crashed ? 'CRASH' : isDrift ? 'DRIFT' : 'RUN';
          const statusColor = car.crashed
            ? 'text-[#FF4D1C] bg-[#FF4D1C]/15 border-[#FF4D1C]/40'
            : isDrift
            ? 'text-[#F59E0B] bg-[#F59E0B]/15 border-[#F59E0B]/40'
            : 'text-[#22C55E] bg-[#22C55E]/10 border-[#22C55E]/30';

          return (
            <button
              key={car.id}
              onClick={() => onSelectAgent(car.id)}
              className={`w-full text-left grid grid-cols-[20px_54px_56px_48px_52px_48px_1fr] gap-1 px-2.5 py-1 items-center font-mono-tech text-[10px] transition-colors ${
                isFocus
                  ? 'bg-white/[0.09] border-l-2'
                  : 'hover:bg-white/[0.04] border-l-2 border-l-transparent'
              }`}
              style={isFocus ? { borderLeftColor: car.color } : undefined}
            >
              <span className={idx === 0 ? 'text-[#C084FC] font-bold' : 'text-[#8E8B84]'}>
                {idx + 1}
              </span>
              <span className="flex items-center gap-1.5 font-semibold text-[#F1EFEA]">
                <span className="w-2 h-2 rounded-[1px] shrink-0" style={{ backgroundColor: car.color }} />
                {car.label}
              </span>
              <span>
                <span className={`inline-block px-1 py-[1px] text-[8px] border rounded-[1px] ${statusColor}`}>
                  {status}
                </span>
              </span>
              <span className="text-right text-[#F1EFEA]">{Math.round(car.vx)}</span>
              <span className={`text-right ${isDrift ? 'text-[#FF4D1C] font-semibold' : 'text-[#00E5FF]'}`}>
                {(car.beta * (180 / Math.PI)).toFixed(0)}°
              </span>
              <span className="text-right text-[#8E8B84]">{Math.round(car.lapProgress * 100)}%</span>
              <span
                className={`text-right font-semibold ${
                  car.episodeReturn >= 25
                    ? 'text-[#22C55E]'
                    : car.episodeReturn < 0
                    ? 'text-[#FF4D1C]'
                    : 'text-[#F1EFEA]'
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
