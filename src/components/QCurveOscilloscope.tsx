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
  let qLow = Infinity;
  let qAtActive = 0;
  if (curve.length > 0) {
    for (const pt of curve) {
      if (pt.qMin > qPeak) qPeak = pt.qMin;
      if (pt.qMin < qLow) qLow = pt.qMin;
    }
    const idx = Math.max(
      0,
      Math.min(curve.length - 1, Math.round(((activeSteer + 1) * 0.5) * (curve.length - 1)))
    );
    qAtActive = curve[idx].qMin;
  } else {
    qPeak = 0;
    qLow = 0;
  }
  const qDrop = Math.max(0, qPeak - qAtActive);

  return (
    <div className="pitwall-panel rounded-sm flex flex-col overflow-hidden">
      <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between bg-white/[0.02]">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 bg-[#00E5FF] rounded-full" />
          <span className="font-mono-tech text-[10px] font-bold tracking-widest uppercase text-[#F1EFEA]">
            CRITIC Q(s, a) STEERING CURVE
          </span>
        </div>
        <div className="flex items-center gap-2 font-mono-tech text-[9px]">
          <span className="text-[#8E8B84]">
            PEAK <span className="text-[#22C55E]">{qPeak.toFixed(2)}</span>
          </span>
          <span className="text-[#8E8B84]">
            ΔQ{' '}
            <span className={qDrop > 0.25 ? 'text-[#FF4D1C] font-bold' : 'text-[#00E5FF]'}>
              -{qDrop.toFixed(2)}
            </span>
          </span>
        </div>
      </div>

      <div ref={containerRef} className="relative h-[168px] w-full bg-[#08080A]">
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>

      <div className="px-2.5 py-1 border-t border-white/10 flex items-center justify-between font-mono-tech text-[9px] text-[#8E8B84] bg-white/[0.015]">
        <span>
          <span className="text-[#00E5FF]">■</span> μ(s) {actorSteer >= 0 ? '+' : ''}
          {actorSteer.toFixed(2)}
        </span>
        <span>
          <span className={manualOverrideEnabled ? 'text-[#FF4D1C]' : 'text-[#22C55E]'}>■</span>{' '}
          {manualOverrideEnabled ? 'OVERRIDE' : 'EXEC'} {activeSteer >= 0 ? '+' : ''}
          {activeSteer.toFixed(2)}
        </span>
        <span>SPAN {(qPeak - qLow).toFixed(2)}</span>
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
  ctx.fillStyle = '#08090D';
  ctx.fillRect(0, 0, w, h);

  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 22;
  const plotW = Math.max(20, w - padL - padR);
  const plotH = Math.max(20, h - padT - padB);

  // Subtle oscilloscope grid
  ctx.strokeStyle = 'rgba(241, 239, 234, 0.06)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = padT + (i / 4) * plotH;
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
  }
  for (let i = 0; i <= 4; i++) {
    const x = padL + (i / 4) * plotW;
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
  }
  ctx.stroke();

  // Centerline steer = 0
  const zeroX = padL + plotW * 0.5;
  ctx.beginPath();
  ctx.moveTo(zeroX, padT);
  ctx.lineTo(zeroX, padT + plotH);
  ctx.strokeStyle = 'rgba(241, 239, 234, 0.16)';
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

  // Y-axis numeric labels
  ctx.fillStyle = 'rgba(241, 239, 234, 0.45)';
  ctx.font = '500 8.5px "JetBrains Mono", monospace';
  ctx.fillText(maxY.toFixed(1), 4, padT + 6);
  ctx.fillText(((maxY + minY) * 0.5).toFixed(1), 4, padT + plotH * 0.5 + 3);
  ctx.fillText(minY.toFixed(1), 4, padT + plotH);

  // X-axis steer ticks
  ctx.fillText('-1.0L', padL, h - 6);
  ctx.fillText('0.0', zeroX - 8, h - 6);
  ctx.fillText('+1.0R', padL + plotW - 26, h - 6);

  // Area under min(Q1, Q2)
  ctx.beginPath();
  ctx.moveTo(toX(curve[0].steer), padT + plotH);
  for (const pt of curve) {
    ctx.lineTo(toX(pt.steer), toY(pt.qMin));
  }
  ctx.lineTo(toX(curve[curve.length - 1].steer), padT + plotH);
  ctx.closePath();
  const areaGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  areaGrad.addColorStop(0, 'rgba(34, 197, 94, 0.22)');
  areaGrad.addColorStop(1, 'rgba(255, 77, 28, 0.03)');
  ctx.fillStyle = areaGrad;
  ctx.fill();

  // Q1 & Q2 individual faint traces
  const drawTrace = (pick: (p: QCurvePoint) => number, color: string, width: number, dash: number[]) => {
    ctx.beginPath();
    ctx.moveTo(toX(curve[0].steer), toY(pick(curve[0])));
    for (let i = 1; i < curve.length; i++) {
      ctx.lineTo(toX(curve[i].steer), toY(pick(curve[i])));
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  drawTrace((p) => p.q1, 'rgba(0, 229, 255, 0.35)', 1.0, [2, 2]);
  drawTrace((p) => p.q2, 'rgba(192, 132, 252, 0.35)', 1.0, [2, 2]);
  drawTrace((p) => p.qMin, '#22C55E', 2.0, []);

  // Actor Policy Cursor
  const actorX = toX(data.actorSteer);
  ctx.beginPath();
  ctx.moveTo(actorX, padT);
  ctx.lineTo(actorX, padT + plotH);
  ctx.strokeStyle = '#00E5FF';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Active / Override Cursor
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
    ctx.strokeStyle = '#FF4D1C';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(activeX, activeY, 4, 0, Math.PI * 2);
  ctx.fillStyle = data.manualOverrideEnabled ? '#FF4D1C' : '#F1EFEA';
  ctx.fill();
  ctx.strokeStyle = '#08080A';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
