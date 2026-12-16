import React, { useEffect, useRef } from 'react';
import type { NeuralSnapshot } from '../engine/types.ts';

interface NeuralNetPanelProps {
  snapshot: NeuralSnapshot;
}

const INPUT_LABELS = [
  'L-75°',
  'L-56°',
  'L-37°',
  'L-19°',
  'L 0°',
  'L+19°',
  'L+37°',
  'L+56°',
  'L+75°',
  'VX',
  'VY',
  'ω',
];

export const NeuralNetPanel: React.FC<NeuralNetPanelProps> = ({ snapshot }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const snapRef = useRef(snapshot);
  snapRef.current = snapshot;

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
        drawNeuralNet(ctx, w, h, snapRef.current);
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

  return (
    <div className="pitwall-panel rounded-sm flex flex-col flex-1 min-h-0 overflow-hidden">
      <div className="px-2.5 py-1.5 border-b border-white/10 flex items-center justify-between bg-white/[0.02]">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 bg-[#FF4D1C] rounded-full" />
          <span className="font-mono-tech text-[10px] font-bold tracking-widest uppercase text-[#F1EFEA]">
            ACTOR POLICY SYNAPSES
          </span>
        </div>
        <span className="font-mono-tech text-[9px] text-[#00E5FF]">12 → 24 → 16 → 2</span>
      </div>

      <div ref={containerRef} className="relative flex-1 min-h-[150px] w-full bg-[#08090D]">
        <canvas ref={canvasRef} className="block w-full h-full" />
      </div>
    </div>
  );
};

function drawNeuralNet(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  snap: NeuralSnapshot
): void {
  ctx.fillStyle = '#08090D';
  ctx.fillRect(0, 0, w, h);

  const layers = [snap.inputs, snap.h1, snap.h2, snap.outputs];
  const weights = [snap.w1Summary, snap.w2Summary, snap.w3Summary];

  const padL = 38;
  const padR = 54;
  const padY = 12;
  const usableW = Math.max(40, w - padL - padR);
  const usableH = Math.max(40, h - padY * 2);

  const xs = [
    padL,
    padL + usableW * 0.36,
    padL + usableW * 0.70,
    padL + usableW,
  ];

  const getPositions = (count: number, x: number): { x: number; y: number }[] => {
    const pts: { x: number; y: number }[] = [];
    const span = count === 2 ? usableH * 0.42 : usableH;
    const top = padY + (usableH - span) * 0.5;
    for (let i = 0; i < count; i++) {
      const y = count === 1 ? padY + usableH * 0.5 : top + (i / (count - 1)) * span;
      pts.push({ x, y });
    }
    return pts;
  };

  const pos = layers.map((arr, idx) => getPositions(arr.length, xs[idx]));

  // Draw weighted synapses colored by live activation * weight
  for (let l = 0; l < weights.length; l++) {
    const wMat = weights[l];
    const srcActs = layers[l];
    const srcPos = pos[l];
    const dstPos = pos[l + 1];

    for (let o = 0; o < dstPos.length; o++) {
      const row = wMat[o];
      if (!row) continue;
      for (let i = 0; i < srcPos.length; i++) {
        const signal = srcActs[i] * row[i];
        const mag = Math.abs(signal);
        if (mag < 0.04) continue;

        const alpha = Math.min(0.85, mag * 0.95);
        ctx.beginPath();
        ctx.moveTo(srcPos[i].x, srcPos[i].y);
        ctx.lineTo(dstPos[o].x, dstPos[o].y);
        ctx.strokeStyle =
          signal >= 0
            ? `rgba(0, 229, 255, ${alpha})`
            : `rgba(255, 77, 28, ${alpha})`;
        ctx.lineWidth = Math.min(1.8, 0.35 + mag * 1.4);
        ctx.stroke();
      }
    }
  }

  // Draw layer headers
  ctx.fillStyle = 'rgba(241, 239, 234, 0.38)';
  ctx.font = '500 8px "JetBrains Mono", monospace';
  ctx.fillText('OBS(12)', xs[0] - 14, 9);
  ctx.fillText('H1(24)', xs[1] - 14, 9);
  ctx.fillText('H2(16)', xs[2] - 14, 9);
  ctx.fillText('ACT(2)', xs[3] - 14, 9);

  // Draw nodes + labels
  for (let l = 0; l < layers.length; l++) {
    const acts = layers[l];
    const pts = pos[l];
    const r = l === 1 ? 2.6 : l === 2 ? 3.1 : l === 3 ? 4.8 : 3.4;

    for (let i = 0; i < pts.length; i++) {
      const val = acts[i];
      const mag = Math.min(1, Math.abs(val));
      const p = pts[i];

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);

      if (l === 0 && i < 9) {
        // LiDAR ray input: low distance = danger vermilion, clear = cyan
        ctx.fillStyle = val < 0.34 ? '#FF4D1C' : `rgba(0, 229, 255, ${0.25 + val * 0.75})`;
      } else {
        ctx.fillStyle =
          val >= 0
            ? `rgba(0, 229, 255, ${0.22 + mag * 0.78})`
            : `rgba(255, 77, 28, ${0.22 + mag * 0.78})`;
      }
      ctx.fill();

      ctx.strokeStyle = 'rgba(241, 239, 234, 0.45)';
      ctx.lineWidth = 0.7;
      ctx.stroke();

      if (l === 0) {
        ctx.fillStyle = 'rgba(241, 239, 234, 0.58)';
        ctx.font = '500 8px "JetBrains Mono", monospace';
        ctx.fillText(INPUT_LABELS[i] ?? '', 4, p.y + 3);
      }

      if (l === 3) {
        const label = i === 0 ? 'STEER' : 'THROT';
        ctx.fillStyle = '#F1EFEA';
        ctx.font = '600 8.5px "JetBrains Mono", monospace';
        ctx.fillText(label, p.x + 8, p.y - 2);
        ctx.fillStyle = i === 0 ? '#00E5FF' : '#22C55E';
        ctx.fillText(`${val >= 0 && i === 0 ? '+' : ''}${val.toFixed(2)}`, p.x + 8, p.y + 8);
      }
    }
  }
}
