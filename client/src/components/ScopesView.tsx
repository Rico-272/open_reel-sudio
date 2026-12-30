import React, { useEffect, useRef } from 'react';
import { drawParade, drawWaveform } from '../engine/scopes';

interface ScopesViewProps {
  /** Canvas WebGL du moniteur (source des pixels). */
  source: HTMLCanvasElement | null;
  showParade?: boolean;
}

/**
 * Oscilloscopes temps réel (Waveform + Parade RVB), rafraîchis à ~15 i/s à
 * partir du canvas de rendu. Aucun coût GPU supplémentaire : lecture 2D.
 */
export function ScopesView({ source, showParade = true }: ScopesViewProps) {
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const paradeRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!source) return;
    let last = 0;
    let raf = 0;
    const loop = (ts: number) => {
      if (ts - last > 65) {
        last = ts;
        if (waveRef.current) drawWaveform(waveRef.current, source);
        if (showParade && paradeRef.current) drawParade(paradeRef.current, source);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [source, showParade]);

  return (
    <div className="scopes">
      <div className="scope-box">
        <div className="scope-title">Waveform · luminance</div>
        <canvas ref={waveRef} width={380} height={130} className="scope-canvas" />
      </div>
      {showParade && (
        <div className="scope-box">
          <div className="scope-title">Parade RVB</div>
          <canvas ref={paradeRef} width={380} height={130} className="scope-canvas" />
        </div>
      )}
    </div>
  );
}
