import React, { useEffect, useRef } from 'react';
import type { SimulationMetrics, SparklinePoint } from '../engine/types.ts';

interface TelemetrySparklinesProps {
  sparklines: SparklinePoint[];
  metrics: SimulationMetrics;
}

export const TelemetrySparklines: React.FC<TelemetrySparklinesProps> = ({
  sparklines,
  metrics,
}) => {
  const retCanvasRef = useRef<HTMLCanvasElement>(null);
  const tdCanvasRef = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef(sparklines);
  dataRef.current = sparklines;

  useEffect(() => {
    let rafId = 0;
    const paint = () => {
      const pts = dataRef.current;
      if (retCanvasRef.current) {
        drawSparkline(retCanvasRef.current, pts, 'return');
      }
      if (tdCanvasRef.current) {
        drawSparkline(tdCanvasRef.current, pts, 'td');
      }
      rafId = requestAnimationFrame(paint);
    };
    rafId = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className="pitwall-panel rounded-sm px-2.5 py-1.5 flex gap-2.5 h-full min-w-0">
      {/* Episode Return Sparkline */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex items-center justify-between font-mono-tech text-[9px] mb-1">
          <span className="text-[#8E8B84] tracking-wider uppercase">
            EPISODE RETURN <span className="text-[#00E5FF]">MEAN</span> / <span className="text-[#22C55E]">PEAK</span>
          </span>
          <div className="flex items-center gap-2">
            <span className="text-[#00E5FF] font-bold">
              {metrics.meanReturn >= 0 ? '+' : ''}
              {metrics.meanReturn.toFixed(1)}
            </span>
            <span className="text-[#22C55E]">
              {metrics.maxReturn >= 0 ? '+' : ''}
              {metrics.maxReturn.toFixed(1)}
            </span>
          </div>
        </div>
        <div className="flex-1 min-h-0 pitwall-subpanel rounded-[1px] overflow-hidden">
          <canvas ref={retCanvasRef} className="w-full h-full block" />
        </div>
      </div>

      {/* TD-Error & Critic Loss Sparkline */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex items-center justify-between font-mono-tech text-[9px] mb-1">
          <span className="text-[#8E8B84] tracking-wider uppercase">
            TD-ERR <span className="text-[#FF4D1C]">|δ|</span> / <span className="text-[#F59E0B]">HUBER</span>
          </span>
          <div className="flex items-center gap-2">
            <span className="text-[#FF4D1C] font-bold">{metrics.meanTdError.toFixed(3)}</span>
            <span className="text-[#F59E0B]">{metrics.criticLoss.toFixed(3)}</span>
          </div>
        </div>
        <div className="flex-1 min-h-0 pitwall-subpanel rounded-[1px] overflow-hidden">
          <canvas ref={tdCanvasRef} className="w-full h-full block" />
        </div>
      </div>
    </div>
  );
};

function drawSparkline(
  canvas: HTMLCanvasElement,
  pts: SparklinePoint[],
  mode: 'return' | 'td'
): void {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.floor(rect.width * dpr);
  const h = Math.floor(rect.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  const cw = rect.width;
  const ch = rect.height;

  ctx.fillStyle = '#07080B';
  ctx.fillRect(0, 0, cw, ch);

  // Grid lines
  ctx.strokeStyle = 'rgba(241, 239, 234, 0.05)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, ch * 0.5);
  ctx.lineTo(cw, ch * 0.5);
  ctx.moveTo(cw * 0.5, 0);
  ctx.lineTo(cw * 0.5, ch);
  ctx.stroke();

  if (pts.length < 2) {
    ctx.fillStyle = 'rgba(241, 239, 234, 0.28)';
    ctx.font = '500 9px "JetBrains Mono", monospace';
    ctx.fillText('SAMPLING BUFFER...', 8, ch * 0.5 + 3);
    ctx.restore();
    return;
  }

  const padY = 6;
  const plotH = Math.max(8, ch - padY * 2);

  if (mode === 'return') {
    let minV = 0;
    let maxV = 10;
    for (const p of pts) {
      minV = Math.min(minV, p.meanReturn);
      maxV = Math.max(maxV, p.maxReturn, p.meanReturn);
    }
    const span = Math.max(5, maxV - minV);
    const toY = (v: number) => padY + plotH - ((v - minV) / span) * plotH;

    // Zero baseline
    const zy = toY(0);
    ctx.beginPath();
    ctx.moveTo(0, zy);
    ctx.lineTo(cw, zy);
    ctx.strokeStyle = 'rgba(241, 239, 234, 0.18)';
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Peak Return trace
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].maxReturn);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Mean Return fill + trace
    ctx.beginPath();
    ctx.moveTo(0, zy);
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      ctx.lineTo(x, toY(pts[i].meanReturn));
    }
    ctx.lineTo(cw, zy);
    ctx.closePath();
    ctx.fillStyle = 'rgba(0, 229, 255, 0.12)';
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].meanReturn);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#00E5FF';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  } else {
    let maxV = 0.5;
    for (const p of pts) {
      maxV = Math.max(maxV, p.tdError, p.criticLoss);
    }
    const toY = (v: number) => padY + plotH - (Math.max(0, v) / maxV) * plotH;

    // Huber Loss trace
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].criticLoss);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // TD-Error fill + trace
    ctx.beginPath();
    ctx.moveTo(0, ch - padY);
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      ctx.lineTo(x, toY(pts[i].tdError));
    }
    ctx.lineTo(cw, ch - padY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 77, 28, 0.16)';
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].tdError);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#FF4D1C';
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }

  ctx.restore();
}
