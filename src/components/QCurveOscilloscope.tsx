import React, { useEffect, useRef } from 'react';
import type { QCurvePoint } from '../engine/types.ts';

interface QCurveOscilloscopeProps {
  curve: QCurvePoint[];
  actorSteer: number;
  activeSteer: number;
  manualOverrideEnabled: boolean;
}

export const QCurveOscilloscope: React.FC<QCurveOscilloscopeProps> = ({
  curve,
  actorSteer,
  activeSteer,
  manualOverrideEnabled,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const dataRef = useRef({ curve, actorSteer, activeSteer, manualOverrideEnabled });
  dataRef.current = { curve, actorSteer, activeSteer, manualOverrideEnabled };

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
        drawQCurve(ctx, w, h, dataRef.current);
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

  let qPeak = -Infinity;
  let qAtActive = 0;
  if (curve.length > 0) {
    for (const pt of curve) {
      if (pt.qMin > qPeak) qPeak = pt.qMin;
    }
    const idx = Math.max(
      0,
      Math.min(curve.length - 1, Math.round(((activeSteer + 1) * 0.5) * (curve.length - 1)))
    );
    qAtActive = curve[idx].qMin;
  } else {
    qPeak = 0;
  }
  const qDrop = Math.max(0, qPeak - qAtActive);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-200">
          Critic Q(s, a) Steering Curve
        </span>
        <span className="font-mono-tech text-[10px] text-slate-400">
          Peak <strong className="text-[#34D399]">{qPeak.toFixed(2)}</strong> · Δ{' '}
          <strong className={qDrop > 0.2 ? 'text-[#F43F5E]' : 'text-[#818CF8]'}>
            -{qDrop.toFixed(2)}
          </strong>
        </span>
      </div>

      <p className="text-[10.5px] text-slate-400 leading-snug">
        Predicted return across steering angles [-1 left .. +1 right]; drops near walls.
      </p>

      <div ref={containerRef} className="h-[156px] w-full proving-subcard rounded-md overflow-hidden">
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>
    </div>
  );
};

function drawQCurve(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  data: {
    curve: QCurvePoint[];
    actorSteer: number;
    activeSteer: number;
    manualOverrideEnabled: boolean;
  }
): void {
  ctx.fillStyle = '#0B101B';
  ctx.fillRect(0, 0, w, h);

  const padL = 34;
  const padR = 12;
  const padT = 12;
  const padB = 22;
  const plotW = Math.max(20, w - padL - padR);
  const plotH = Math.max(20, h - padT - padB);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (let i = 0; i <= 3; i++) {
    const y = padT + (i / 3) * plotH;
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
  }
  ctx.stroke();

  const zeroX = padL + plotW * 0.5;
  ctx.beginPath();
  ctx.moveTo(zeroX, padT);
  ctx.lineTo(zeroX, padT + plotH);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.setLineDash([3, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  const { curve } = data;
  if (curve.length < 2) return;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of curve) {
    minY = Math.min(minY, pt.q1, pt.q2, pt.qMin);
    maxY = Math.max(maxY, pt.q1, pt.q2, pt.qMin);
  }
  const span = Math.max(0.25, maxY - minY);
  minY -= span * 0.16;
  maxY += span * 0.16;

  const toX = (steer: number) => padL + ((steer + 1) * 0.5) * plotW;
  const toY = (val: number) => padT + plotH - ((val - minY) / (maxY - minY)) * plotH;

  ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
  ctx.font = '500 8.5px "IBM Plex Mono", monospace';
  ctx.fillText(maxY.toFixed(1), 4, padT + 6);
  ctx.fillText(minY.toFixed(1), 4, padT + plotH);
  ctx.fillText('-1L', padL, h - 6);
  ctx.fillText('0', zeroX - 3, h - 6);
  ctx.fillText('+1R', padL + plotW - 18, h - 6);

  // Soft emerald area fill
  ctx.beginPath();
  ctx.moveTo(toX(curve[0].steer), padT + plotH);
  for (const pt of curve) ctx.lineTo(toX(pt.steer), toY(pt.qMin));
  ctx.lineTo(toX(curve[curve.length - 1].steer), padT + plotH);
  ctx.closePath();
  const areaGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  areaGrad.addColorStop(0, 'rgba(16, 185, 129, 0.22)');
  areaGrad.addColorStop(1, 'rgba(16, 185, 129, 0.02)');
  ctx.fillStyle = areaGrad;
  ctx.fill();

  const drawTrace = (pick: (p: QCurvePoint) => number, color: string, width: number, dash: number[]) => {
    ctx.beginPath();
    ctx.moveTo(toX(curve[0].steer), toY(pick(curve[0])));
    for (let i = 1; i < curve.length; i++) ctx.lineTo(toX(curve[i].steer), toY(pick(curve[i])));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  drawTrace((p) => p.q1, 'rgba(129, 140, 248, 0.38)', 1.0, [2, 2]);
  drawTrace((p) => p.q2, 'rgba(148, 163, 184, 0.28)', 1.0, [2, 2]);
  drawTrace((p) => p.qMin, '#10B981', 2.0, []);

  // Actor policy cursor
  const actorX = toX(data.actorSteer);
  ctx.beginPath();
  ctx.moveTo(actorX, padT);
  ctx.lineTo(actorX, padT + plotH);
  ctx.strokeStyle = 'rgba(129, 140, 248, 0.8)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Active / Override marker
  const activeX = toX(data.activeSteer);
  const idx = Math.max(
    0,
    Math.min(curve.length - 1, Math.round(((data.activeSteer + 1) * 0.5) * (curve.length - 1)))
  );
  const activeY = toY(curve[idx].qMin);

  if (data.manualOverrideEnabled) {
    ctx.beginPath();
    ctx.moveTo(activeX, padT);
    ctx.lineTo(activeX, padT + plotH);
    ctx.strokeStyle = '#F43F5E';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(activeX, activeY, 4, 0, Math.PI * 2);
  ctx.fillStyle = data.manualOverrideEnabled ? '#F43F5E' : '#34D399';
  ctx.fill();
  ctx.strokeStyle = '#0B101B';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
