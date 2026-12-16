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
  'vx',
  'vy',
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
    <div className="flex flex-col gap-1.5 flex-1 min-h-0">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-200">Actor Policy Synapses</span>
        <span className="font-mono-tech text-[10px] text-[#818CF8]">12 → 24 → 16 → 2</span>
      </div>

      <p className="text-[10.5px] text-slate-400 leading-snug">
        Live 9-beam LiDAR &amp; velocity inputs driving continuous steering and throttle.
      </p>

      <div ref={containerRef} className="flex-1 min-h-[168px] w-full proving-subcard rounded-md overflow-hidden">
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
  ctx.fillStyle = '#0B101B';
  ctx.fillRect(0, 0, w, h);

  const layers = [snap.inputs, snap.h1, snap.h2, snap.outputs];
  const weights = [snap.w1Summary, snap.w2Summary, snap.w3Summary];

  const padL = 36;
  const padR = 54;
  const padY = 14;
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

  // Draw weighted synapses colored in Emerald (excitatory) & Periwinkle/Crimson (inhibitory)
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
        if (mag < 0.045) continue;

        const alpha = Math.min(0.82, mag * 0.9);
        ctx.beginPath();
        ctx.moveTo(srcPos[i].x, srcPos[i].y);
        ctx.lineTo(dstPos[o].x, dstPos[o].y);
        ctx.strokeStyle =
          signal >= 0
            ? `rgba(16, 185, 129, ${alpha})`
            : `rgba(129, 140, 248, ${alpha})`;
        ctx.lineWidth = Math.min(1.6, 0.35 + mag * 1.25);
        ctx.stroke();
      }
    }
  }

  for (let l = 0; l < layers.length; l++) {
    const acts = layers[l];
    const pts = pos[l];
    const r = l === 1 ? 2.5 : l === 2 ? 3.0 : l === 3 ? 4.8 : 3.2;

    for (let i = 0; i < pts.length; i++) {
      const val = acts[i];
      const mag = Math.min(1, Math.abs(val));
      const p = pts[i];

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);

      if (l === 0 && i < 9) {
        ctx.fillStyle = val < 0.25 ? '#F43F5E' : `rgba(129, 140, 248, ${0.28 + val * 0.72})`;
      } else {
        ctx.fillStyle =
          val >= 0
            ? `rgba(52, 211, 153, ${0.22 + mag * 0.78})`
            : `rgba(129, 140, 248, ${0.22 + mag * 0.78})`;
      }
      ctx.fill();

      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 0.6;
      ctx.stroke();

      if (l === 0) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        ctx.font = '500 8px "IBM Plex Mono", monospace';
        ctx.fillText(INPUT_LABELS[i] ?? '', 4, p.y + 3);
      }

      if (l === 3) {
        const label = i === 0 ? 'STEER' : 'THROT';
        ctx.fillStyle = '#CBD5E1';
        ctx.font = '600 8.5px "IBM Plex Mono", monospace';
        ctx.fillText(label, p.x + 8, p.y - 2);
        ctx.fillStyle = i === 0 ? '#818CF8' : '#34D399';
        ctx.fillText(`${val >= 0 && i === 0 ? '+' : ''}${val.toFixed(2)}`, p.x + 8, p.y + 8);
      }
    }
  }
}
