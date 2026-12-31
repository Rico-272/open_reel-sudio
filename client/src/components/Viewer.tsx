import React, { useEffect, useRef, useState } from 'react';
import { useEditor } from '../store/useEditor';
import { FrameRenderer } from '../engine/WebGLRenderer';
import { audioEngine } from '../engine/AudioEngine';
import { formatTimecode } from '../utils/format';
import { IconFirst, IconPrev, IconPlay, IconPause, IconNext, IconLast } from './Icons';

/** Bascule lecture / pause, utilisée par le transport et la barre d'espace. */
export async function togglePlayback(): Promise<void> {
  const st = useEditor.getState();
  if (st.playing) {
    audioEngine.pause();
    st.setPlaying(false);
    return;
  }
  let from = st.playhead;
  if (st.duration > 0 && from >= st.duration - 0.03) from = 0;
  st.setPlayhead(from);
  st.setPlaying(true);
  try {
    await audioEngine.play(st.snapshot, from);
  } catch (err) {
    console.warn('[viewer] lecture impossible', err);
    st.setPlaying(false);
  }
}

export interface ViewerProps {
  /** Reçoit le canvas WebGL (pour les oscilloscopes de la page Color). */
  onCanvas?: (canvas: HTMLCanvasElement) => void;
  showTransport?: boolean;
  /** Largeur de rendu interne du canvas (le CSS l'adapte au conteneur). */
  baseWidth?: number;
  /** Affiche l'image sans étalonnage (comparaison avant/après). */
  bypassGrade?: boolean;
}

/**
 * Moniteur de programme : canvas WebGL alimenté par FrameRenderer.
 * La boucle de rendu lit le store à chaque requestAnimationFrame ; le temps
 * vient d'AudioEngine (horloge AudioContext) pendant la lecture.
 */
export function Viewer({ onCanvas, showTransport = true, baseWidth = 960, bypassGrade = false }: ViewerProps) {
  const bypassRef = useRef(bypassGrade);
  bypassRef.current = bypassGrade;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<FrameRenderer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const playhead = useEditor((s) => s.playhead);
  const playing = useEditor((s) => s.playing);
  const duration = useEditor((s) => s.duration);
  const meta = useEditor((s) => s.snapshot.meta);

  // Instanciation du moteur WebGL.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: FrameRenderer | null = null;
    try {
      renderer = new FrameRenderer(canvas);
      rendererRef.current = renderer;
      onCanvas?.(canvas);
    } catch (err) {
      setError((err as Error).message || 'WebGL indisponible');
    }
    return () => {
      renderer?.dispose();
      rendererRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Taille du canvas calée sur le format du projet.
  useEffect(() => {
    const r = rendererRef.current;
    if (!r) return;
    const ratio = (meta.height || 1080) / (meta.width || 1920);
    r.setSize(baseWidth, Math.round(baseWidth * ratio));
  }, [meta.width, meta.height, baseWidth]);

  // Boucle de rendu.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const st = useEditor.getState();
      const r = rendererRef.current;
      if (r) r.drawFrame(st.snapshot, st.playhead, { bypassGrade: bypassRef.current });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Branchement du transport audio sur le store.
  useEffect(() => {
    audioEngine.onTime = (t) => useEditor.getState().setPlayhead(t);
    audioEngine.onEnded = () => useEditor.getState().setPlaying(false);
    return () => {
      audioEngine.onTime = null;
      audioEngine.onEnded = null;
      if (audioEngine.isPlaying) {
        audioEngine.pause();
        useEditor.getState().setPlaying(false);
      }
    };
  }, []);

  // À l'arrêt, cale les vidéos/audios sur la tête de lecture (image fixe correcte).
  useEffect(() => {
    if (!playing) audioEngine.scrub(useEditor.getState().snapshot, playhead);
  }, [playhead, playing, useEditor((s) => s.snapshot)]);

  const seekBy = (delta: number) => {
    const st = useEditor.getState();
    const t = Math.max(0, Math.min(Math.max(0, st.duration), st.playhead + delta));
    st.setPlayhead(t);
    audioEngine.seek(st.snapshot, t);
    st.setCursor({ time: t, trackId: null, clipId: st.selectedClipId, page: 'edit' });
  };

  return (
    <div className="viewer">
      <div className="viewer-stage">
        {error ? (
          <div className="viewer-error">Rendu WebGL impossible : {error}</div>
        ) : (
          <canvas ref={canvasRef} className="viewer-canvas" />
        )}
      </div>
      {showTransport && (
        <div className="transport">
          <button type="button" className="tp-btn" onClick={() => seekBy(-10)} title="Reculer de 10 secondes" aria-label="Reculer de 10 secondes"><IconFirst size={16} /></button>
          <button type="button" className="tp-btn" onClick={() => seekBy(-1 / meta.fps)} title="Image précédente" aria-label="Image précédente"><IconPrev size={16} /></button>
          <button type="button" className="tp-btn play" onClick={() => void togglePlayback()} title="Lecture / pause (Espace)" aria-label={playing ? 'Pause' : 'Lecture'}>
            {playing ? <IconPause size={20} /> : <IconPlay size={20} />}
          </button>
          <button type="button" className="tp-btn" onClick={() => seekBy(1 / meta.fps)} title="Image suivante" aria-label="Image suivante"><IconNext size={16} /></button>
          <button type="button" className="tp-btn" onClick={() => seekBy(10)} title="Avancer de 10 secondes" aria-label="Avancer de 10 secondes"><IconLast size={16} /></button>
          <span className="transport-tc">{formatTimecode(playhead, meta.fps)}</span>
          <span className="transport-sep">/</span>
          <span className="transport-total">{formatTimecode(duration, meta.fps)}</span>
        </div>
      )}
    </div>
  );
}
