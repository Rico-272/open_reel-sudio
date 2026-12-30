import React, { useEffect, useRef } from 'react';
import type { CurvePoint } from '../types/project';
import { evaluateCurve } from '../engine/colorShader';

interface CurveEditorProps {
  points: CurvePoint[];
  color: string;
  onChange: (points: CurvePoint[]) => void;
}

const W = 280;
const H = 220;
const PAD = 14;

/**
 * Éditeur de courbes RVB (page Color).
 * - clic sur la grille : ajoute un point et le fait glisser ;
 * - glisser un point existant : le déplace (x borné par ses voisins) ;
 * - double-clic sur un point intérieur : le supprime ;
 * - les points extrêmes (x=0 et x=1) restent en place en x.
 */
export function CurveEditor({ points, color, onChange }: CurveEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragIndex = useRef<number | null>(null);
  const ptsRef = useRef<CurvePoint[]>(points);
  ptsRef.current = points;

  const toCanvas = (p: CurvePoint): [number, number] => [PAD + p[0] * (W - PAD * 2), H - PAD - p[1] * (H - PAD * 2)];
  const fromCanvas = (x: number, y: number): CurvePoint => [
    Math.max(0, Math.min(1, (x - PAD) / (W - PAD * 2))),
    Math.max(0, Math.min(1, (H - PAD - y) / (H - PAD * 2))),
  ];

  // Dessin.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0b0e13';
    ctx.fillRect(0, 0, W, H);

    // Grille.
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const gx = PAD + (i / 4) * (W - PAD * 2);
      const gy = PAD + (i / 4) * (H - PAD * 2);
      ctx.beginPath(); ctx.moveTo(gx, PAD); ctx.lineTo(gx, H - PAD); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(PAD, gy); ctx.lineTo(W - PAD, gy); ctx.stroke();
    }
    // Diagonale neutre.
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(PAD, H - PAD); ctx.lineTo(W - PAD, PAD); ctx.stroke();
    ctx.setLineDash([]);

    // Courbe échantillonnée.
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i <= 200; i++) {
      const x = i / 200;
      const y = evaluateCurve(points, x);
      const [cx, cy] = toCanvas([x, y]);
      if (i === 0) ctx.moveTo(cx, cy); else ctx.lineTo(cx, cy);
    }
    ctx.stroke();

    // Points de contrôle.
    for (const p of points) {
      const [cx, cy] = toCanvas(p);
      ctx.fillStyle = '#0b0e13';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, color]);

  const nearestPoint = (x: number, y: number): number => {
    let best = -1;
    let bestD = 11;
    ptsRef.current.forEach((p, i) => {
      const [cx, cy] = toCanvas(p);
      const d = Math.hypot(cx - x, cy - y);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  };

  const eventPos = (e: React.PointerEvent | PointerEvent): [number, number] => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * W, ((e.clientY - rect.top) / rect.height) * H];
  };

  const startDrag = (index: number) => {
    dragIndex.current = index;
    const onMove = (ev: PointerEvent) => {
      const idx = dragIndex.current;
      if (idx === null) return;
      const [x, y] = eventPos(ev);
      const pts = [...ptsRef.current].map((p) => [...p] as CurvePoint).sort((a, b) => a[0] - b[0]);
      const [nx0, ny] = fromCanvas(x, y);
      const isFirst = idx === 0 || pts[idx][0] <= 0.0001;
      const isLast = idx === pts.length - 1 || pts[idx][0] >= 0.9999;
      let nx = nx0;
      if (isFirst) nx = 0;
      else if (isLast) nx = 1;
      else nx = Math.max(pts[idx - 1][0] + 0.01, Math.min(pts[idx + 1][0] - 0.01, nx));
      pts[idx] = [nx, ny];
      ptsRef.current = pts;
      onChange(pts);
    };
    const onUp = () => {
      dragIndex.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const [x, y] = eventPos(e);
    const sorted = [...ptsRef.current].sort((a, b) => a[0] - b[0]);
    const hit = nearestPoint(x, y);
    if (hit >= 0) {
      startDrag(hit);
      return;
    }
    // Ajout d'un point sur la courbe.
    const [nx, ny] = fromCanvas(x, y);
    const next = [...sorted.map((p) => [...p] as CurvePoint), [nx, ny] as CurvePoint].sort((a, b) => a[0] - b[0]);
    ptsRef.current = next;
    onChange(next);
    startDrag(next.findIndex((p) => p[0] === nx && p[1] === ny));
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * W;
    const y = ((e.clientY - rect.top) / rect.height) * H;
    const sorted = [...ptsRef.current].sort((a, b) => a[0] - b[0]);
    const hit = nearestPoint(x, y);
    if (hit > 0 && hit < sorted.length - 1) {
      const next = sorted.filter((_, i) => i !== hit);
      ptsRef.current = next;
      onChange(next);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      width={W}
      height={H}
      className="curve-canvas"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      title="Cliquer pour ajouter un point, glisser pour le déplacer, double-cliquer pour le supprimer"
    />
  );
}
