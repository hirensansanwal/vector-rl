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
      if (retCanvasRef.current) drawSparkline(retCanvasRef.current, pts, 'return');
      if (tdCanvasRef.current) drawSparkline(tdCanvasRef.current, pts, 'td');
      rafId = requestAnimationFrame(paint);
    };
    rafId = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0">
      {/* Episode Return */}
      <div className="flex flex-col gap-1.5 flex-1 min-h-0">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-200">Episode Return</span>
          <span className="font-mono-tech text-[10px] text-slate-400">
            Mean{' '}
            <strong className="text-[#34D399]">
              {metrics.meanReturn >= 0 ? '+' : ''}
              {metrics.meanReturn.toFixed(1)}
            </strong>{' '}
            · Peak <strong className="text-slate-200">{metrics.maxReturn.toFixed(1)}</strong>
          </span>
        </div>
        <p className="text-[10.5px] text-slate-400 leading-snug">
          Total spline progress reward per run; climbs as agents learn corners.
        </p>
        <div className="flex-1 min-h-[120px] proving-subcard rounded-md overflow-hidden">
          <canvas ref={retCanvasRef} className="w-full h-full block" />
        </div>
      </div>

      {/* TD-Error & Critic Huber Loss */}
      <div className="flex flex-col gap-1.5 flex-1 min-h-0">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-200">
            TD-Error |δ| &amp; Critic Loss
          </span>
          <span className="font-mono-tech text-[10px] text-slate-400">
            |δ| <strong className="text-[#F43F5E]">{metrics.meanTdError.toFixed(3)}</strong> · Loss{' '}
            <strong className="text-[#818CF8]">{metrics.criticLoss.toFixed(3)}</strong>
          </span>
        </div>
        <p className="text-[10.5px] text-slate-400 leading-snug">
          Bellman prediction surprise; spikes when cars crash or adapt to drawn turns.
        </p>
        <div className="flex-1 min-h-[120px] proving-subcard rounded-md overflow-hidden">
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

  ctx.fillStyle = '#0B101B';
  ctx.fillRect(0, 0, cw, ch);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, ch * 0.5);
  ctx.lineTo(cw, ch * 0.5);
  ctx.stroke();

  if (pts.length < 2) {
    ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.fillText('Sampling replay buffer...', 10, ch * 0.5 + 3);
    ctx.restore();
    return;
  }

  const padY = 10;
  const plotH = Math.max(10, ch - padY * 2);

  if (mode === 'return') {
    let minV = 0;
    let maxV = 10;
    for (const p of pts) {
      minV = Math.min(minV, p.meanReturn);
      maxV = Math.max(maxV, p.maxReturn, p.meanReturn);
    }
    const span = Math.max(5, maxV - minV);
    const toY = (v: number) => padY + plotH - ((v - minV) / span) * plotH;

    const zy = toY(0);
    ctx.beginPath();
    ctx.moveTo(0, zy);
    ctx.lineTo(cw, zy);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Peak line
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].maxReturn);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Mean fill + emerald curve
    ctx.beginPath();
    ctx.moveTo(0, zy);
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      ctx.lineTo(x, toY(pts[i].meanReturn));
    }
    ctx.lineTo(cw, zy);
    ctx.closePath();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].meanReturn);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 2.0;
    ctx.stroke();
  } else {
    let maxV = 0.5;
    for (const p of pts) {
      maxV = Math.max(maxV, p.tdError, p.criticLoss);
    }
    const toY = (v: number) => padY + plotH - (Math.max(0, v) / maxV) * plotH;

    // Huber loss in periwinkle
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].criticLoss);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // TD-Error in crimson
    ctx.beginPath();
    ctx.moveTo(0, ch - padY);
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      ctx.lineTo(x, toY(pts[i].tdError));
    }
    ctx.lineTo(cw, ch - padY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(244, 63, 94, 0.15)';
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = (i / (pts.length - 1)) * cw;
      const y = toY(pts[i].tdError);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#F43F5E';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  ctx.restore();
}
