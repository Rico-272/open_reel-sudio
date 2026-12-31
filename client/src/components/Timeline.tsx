import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { Clip, Track } from '../types/project';
import { useEditor } from '../store/useEditor';
import { audioEngine } from '../engine/AudioEngine';
import { hasLocalFile } from '../engine/mediaLibrary';
import { formatDuration, formatTimecode, round } from '../utils/format';
import { Btn } from './controls';
import { IconEye, IconEyeOff, IconLock, IconMagnet, IconPlus, IconScissors, IconChevronRight } from './Icons';

const HEADER_W = 150;
const RULER_H = 30;

function rowHeight(kind: 'video' | 'audio'): number {
  return kind === 'video' ? 56 : 48;
}

function pickStep(zoom: number): number {
  const steps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  // Un pas dont l'étiquette (>= 70 px) reste lisible.
  for (const s of steps) if (s * zoom >= 70) return s;
  return steps[steps.length - 1];
}

interface DragState {
  clipId: string;
  start: number;
  trackId: string;
}
interface TrimState {
  clipId: string;
  edge: 'start' | 'end';
  time: number;
}

/**
 * Timeline multipiste de la page Edit.
 * ---------------------------------------------------------------
 *  - piste vidéo / audio, entêtes collantes (M mute, H masquer, L verrou) ;
 *  - clips déplaçables (poignée = corps), rognables (poignées gauche/droite) ;
 *  - outil Lame : clic sur un clip = coupe à la position pointée ;
 *  - aimant : cale les positions sur l'image (1/fps) et sur les bords voisins ;
 *  - glisser-déposer d'un média du pool directement sur une piste ;
 *  - tête de lecture et curseurs des autres monteurs (Yjs awareness).
 */
export function Timeline() {
  const snapshot = useEditor((s) => s.snapshot);
  const tracks = snapshot.tracks;
  const duration = useEditor((s) => s.duration);
  const zoom = useEditor((s) => s.zoom);
  const playhead = useEditor((s) => s.playhead);
  const tool = useEditor((s) => s.tool);
  const snap = useEditor((s) => s.snap);
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const selectedTrackId = useEditor((s) => s.selectedTrackId);
  const peers = useEditor((s) => s.peers);
  const fps = snapshot.meta.fps;

  const [drag, setDrag] = useState<DragState | null>(null);
  const [trim, setTrim] = useState<TrimState | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const contentDuration = Math.max(duration + 4, 20);
  const totalWidth = Math.max(contentDuration * zoom, 600);

  const snapTime = useCallback(
    (t: number): number => {
      const clamped = Math.max(0, t);
      if (!snap) return round(clamped, 3);
      return round(Math.round(clamped * fps) / fps, 6);
    },
    [snap, fps],
  );

  const setPlayheadFromClientX = useCallback(
    (clientX: number) => {
      const inner = scrollRef.current?.querySelector('.tl-lane') as HTMLElement | null;
      if (!inner) return;
      const rect = inner.getBoundingClientRect();
      const t = Math.max(0, Math.min(contentDuration, (clientX - rect.left) / zoom));
      const st = useEditor.getState();
      st.setPlayhead(t);
      audioEngine.seek(st.snapshot, t);
      st.setCursor({ time: t, trackId: null, clipId: st.selectedClipId, page: 'edit' });
    },
    [zoom, contentDuration],
  );

  const beginScrub = (e: React.PointerEvent) => {
    e.preventDefault();
    setPlayheadFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => setPlayheadFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /* ------------------------------------------------------------------ */
  /* Clips : déplacement, lame, rognage                                  */
  /* ------------------------------------------------------------------ */

  const beginClipPointerDown = (e: React.PointerEvent, clip: Clip, track: Track) => {
    if (e.button !== 0) return;
    const st = useEditor.getState();
    if (track.locked) return;

    if (tool === 'blade') {
      e.stopPropagation();
      const lane = (e.currentTarget as HTMLElement).closest('.tl-lane') as HTMLElement | null;
      if (!lane) return;
      const rect = lane.getBoundingClientRect();
      const t = snapTime((e.clientX - rect.left) / zoom);
      const rightId = st.splitClip(clip.id, t);
      if (rightId) st.selectClip(rightId);
      return;
    }

    e.stopPropagation();
    st.selectClip(clip.id);
    st.selectTrack(track.id);
    st.setCursor({ time: st.playhead, trackId: track.id, clipId: clip.id, page: 'edit' });

    const startX = e.clientX;
    const origStart = clip.start;
    let previewStart = clip.start;
    let previewTrackId = track.id;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      let ns = origStart + dx / zoom;
      // Aimant au bord des clips voisins de la piste cible (ou 0).
      const targetTrack = tracks.find((t) => t.id === previewTrackId);
      if (snap && targetTrack) {
        const edges = targetTrack.clips
          .filter((c) => c.id !== clip.id)
          .flatMap((c) => [c.start, c.start + c.duration]);
        edges.push(0);
        const tolerance = 8 / zoom; // 8 px
        for (const edge of [...edges, edge0(edges)]) {
          if (edge === undefined) continue;
          if (Math.abs(ns - edge) < tolerance) { ns = edge; break; }
          if (Math.abs(ns + clip.duration - edge) < tolerance) { ns = edge - clip.duration; break; }
        }
      }
      previewStart = Math.max(0, snap ? Math.round(ns * fps) / fps : Math.round(ns * 1000) / 1000);

      const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-track-id]') as HTMLElement | null;
      if (under?.dataset.trackId) {
        const tt = tracks.find((t) => t.id === under.dataset.trackId);
        if (tt && tt.kind === track.kind && !tt.locked) previewTrackId = tt.id;
      }
      setDrag({ clipId: clip.id, start: previewStart, trackId: previewTrackId });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDrag(null);
      if (moved) {
        const cur = useEditor.getState();
        cur.moveClip(clip.id, previewStart, previewTrackId !== track.id ? previewTrackId : undefined);
        cur.setCursor({ time: cur.playhead, trackId: previewTrackId, clipId: clip.id, page: 'edit' });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const beginTrim = (e: React.PointerEvent, clip: Clip, edge: 'start' | 'end') => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const origStart = clip.start;
    const origEnd = clip.start + clip.duration;
    let previewTime = edge === 'start' ? origStart : origEnd;

    const onMove = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / zoom;
      const raw = (edge === 'start' ? origStart : origEnd) + dt;
      previewTime = Math.max(0, snap ? Math.round(raw * fps) / fps : Math.round(raw * 1000) / 1000);
      setTrim({ clipId: clip.id, edge, time: previewTime });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setTrim(null);
      useEditor.getState().trimClip(clip.id, edge, previewTime);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /* ------------------------------------------------------------------ */
  /* Glisser-déposer depuis le pool média                                */
  /* ------------------------------------------------------------------ */

  const onLaneDrop = (e: React.DragEvent, track: Track) => {
    e.preventDefault();
    if (track.locked) return;
    const mediaId = e.dataTransfer.getData('application/x-openreel-media');
    if (!mediaId) return;
    const st = useEditor.getState();
    const media = st.snapshot.media.find((m) => m.id === mediaId);
    if (!media) return;
    const compatible = (track.kind === 'video' && media.kind !== 'audio') || (track.kind === 'audio' && media.kind === 'audio');
    if (!compatible) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const t = snapTime((e.clientX - rect.left) / zoom);
    const id = st.addClipFromMedia(track.id, mediaId, t);
    if (id) st.selectClip(id);
  };

  /* ------------------------------------------------------------------ */
  /* Rendu                                                               */
  /* ------------------------------------------------------------------ */

  const step = pickStep(zoom);
  const ticks = useMemo(() => {
    const arr: number[] = [];
    for (let t = 0; t <= contentDuration + step; t += step) arr.push(round(t, 4));
    return arr;
  }, [step, contentDuration]);

  const removeTrack = (track: Track) => {
    const st = useEditor.getState();
    if (track.clips.length > 0 && !window.confirm(`Supprimer « ${track.name} » et ses ${track.clips.length} clip(s) ?`)) return;
    st.removeTrack(track.id);
  };

  const zoomAroundPlayhead = (factor: number) => {
    const st = useEditor.getState();
    st.setZoom(st.zoom * factor);
  };

  return (
    <section className="timeline-panel">
      <div className="timeline-toolbar">
        <div className="tl-tools">
          <Btn small active={tool === 'select'} onClick={() => useEditor.getState().setTool('select')} title="Outil sélection (V)"><IconChevronRight size={13} /> Sélection</Btn>
          <Btn small active={tool === 'blade'} onClick={() => useEditor.getState().setTool('blade')} title="Outil lame (B) : cliquer un clip pour le couper"><IconScissors size={13} /> Lame</Btn>
          <button type="button" className="tp-toggle" disabled title="Outil Ripple (à venir)">Ripple</button>
          <button type="button" className="tp-toggle" disabled title="Outil Roll (à venir)">Roll</button>
          <button type="button" className="tp-toggle" disabled title="Outil Slip (à venir)">Slip</button>
          <button type="button" className="tp-toggle" disabled title="Outil Slide (à venir)">Slide</button>
          <button type="button" className={`btn small tp-snap${snap ? ' active' : ''}`} onClick={() => useEditor.getState().setSnap(!snap)} title="Aimant : cale sur les images et les bords des clips" aria-pressed={snap}><IconMagnet size={14} /> Aimant</button>
          {selectedClipId && (
            <Btn small variant="danger" onClick={() => useEditor.getState().removeClip(selectedClipId)} title="Supprimer le clip sélectionné (Suppr)">Supprimer le clip</Btn>
          )}
        </div>
        <div className="tl-meta">
          <span className="muted tl-duration">Durée : {formatDuration(duration)}</span>
          <Btn small onClick={() => useEditor.getState().addTrack('video')} title="Ajouter une piste vidéo"><IconPlus size={12} /> Piste vidéo</Btn>
          <Btn small onClick={() => useEditor.getState().addTrack('audio')} title="Ajouter une piste audio"><IconPlus size={12} /> Piste audio</Btn>
          <div className="tl-zoom" title="Zoom de la timeline">
            <Btn small onClick={() => zoomAroundPlayhead(0.8)} title="Dézoomer" aria-label="Dézoomer">−</Btn>
            <input type="range" min={10} max={300} step={5} value={Math.round(zoom)} onChange={(e) => useEditor.getState().setZoom(Number(e.target.value))} aria-label="Zoom en pixels par seconde" />
            <Btn small onClick={() => zoomAroundPlayhead(1.25)} title="Zoomer" aria-label="Zoomer">+</Btn>
            <span className="zoom-value">{Math.round(zoom)} px/s</span>
          </div>
        </div>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-inner" style={{ width: HEADER_W + totalWidth }}>
          {/* Règle temporelle */}
          <div className="tl-ruler-row" style={{ height: RULER_H }}>
            <div className="tl-corner" style={{ width: HEADER_W }}>Timeline</div>
            <div className="tl-ruler" style={{ width: totalWidth }} onPointerDown={beginScrub}>
              {ticks.map((t) => (
                <div key={t} className="tl-tick" style={{ left: t * zoom }}>
                  <span>{step >= 1 ? formatDuration(t) : `${t.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}s`}</span>
                </div>
              ))}
              {peers.map((p) =>
                p.cursor?.time != null ? (
                  <div key={p.id} className="tl-peer-head" style={{ left: p.cursor.time * zoom, background: p.color }} title={p.name}>
                    {p.name}
                  </div>
                ) : null,
              )}
            </div>
          </div>

          {/* Pistes */}
          {tracks.map((track, ti) => (
            <div key={track.id} className={`tl-row ${track.kind}`} style={{ height: rowHeight(track.kind) }}>
              <div className={`tl-header ${selectedTrackId === track.id ? 'selected' : ''}`} style={{ width: HEADER_W }}>
                <div className="tl-header-name" title={track.name}>
                  <span className={`track-tag ${track.kind}`}>{track.kind === 'video' ? 'V' : 'A'}{tracks.slice(0, ti + 1).filter((x) => x.kind === track.kind).length}</span>
                  <span className="tl-header-title">{track.name}</span>
                </div>
                <div className="tl-header-btns">
                  <button type="button" className={`mini ${track.muted ? 'on' : ''}`} title={track.muted ? 'Réactiver le son' : 'Couper le son (muet)'} aria-label="Muet" aria-pressed={track.muted} onClick={() => useEditor.getState().updateTrack(track.id, { muted: !track.muted })}>M</button>
                  <button type="button" className={`mini ${track.hidden ? 'on' : ''}`} title={track.hidden ? 'Afficher à l’image' : 'Masquer à l’image'} aria-label="Visibilité" aria-pressed={track.hidden} onClick={() => useEditor.getState().updateTrack(track.id, { hidden: !track.hidden })}>{track.hidden ? <IconEyeOff size={13} /> : <IconEye size={13} />}</button>
                  <button type="button" className={`mini ${track.locked ? 'on' : ''}`} title={track.locked ? 'Déverrouiller la piste' : 'Verrouiller la piste'} aria-label="Verrouiller" aria-pressed={track.locked} onClick={() => useEditor.getState().updateTrack(track.id, { locked: !track.locked })}><IconLock size={12} /></button>
                  <button type="button" className="mini danger" title="Supprimer la piste" aria-label="Supprimer la piste" onClick={() => removeTrack(track)}>✕</button>
                </div>
              </div>

              <div
                className={`tl-lane ${track.kind} ${track.locked ? 'locked' : ''}`}
                data-track-id={track.id}
                style={{ width: totalWidth }}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
                onDrop={(e) => onLaneDrop(e, track)}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    useEditor.getState().selectClip(null);
                    useEditor.getState().selectTrack(track.id);
                    setPlayheadFromClientX(e.clientX);
                  }
                }}
              >
                {track.clips.map((clip) => {
                  let start = clip.start;
                  let dur = clip.duration;
                  if (drag && drag.clipId === clip.id) start = drag.start;
                  if (trim && trim.clipId === clip.id) {
                    if (trim.edge === 'start') {
                      const end = clip.start + clip.duration;
                      start = Math.min(trim.time, end - 0.05);
                      dur = end - start;
                    } else {
                      dur = Math.max(0.05, trim.time - clip.start);
                    }
                  }
                  const selected = selectedClipId === clip.id;
                  const missing = !hasLocalFile(clip.mediaName) && clip.kind !== 'image'
                    ? !hasLocalFile(clip.mediaName)
                    : !hasLocalFile(clip.mediaName);
                  const gradeTouched =
                    clip.grade.saturation !== 1 || clip.grade.contrast !== 1 || clip.grade.temperature !== 0 ||
                    clip.grade.lift.some((v) => Math.abs(v) > 1e-4) || clip.grade.gain.some((v) => Math.abs(v - 1) > 1e-4) ||
                    clip.grade.gamma.some((v) => Math.abs(v - 1) > 1e-4);
                  return (
                    <div
                      key={clip.id}
                      className={`tl-clip ${clip.kind} ${selected ? 'selected' : ''} ${missing ? 'missing' : ''}`}
                      style={{
                        left: start * zoom,
                        width: Math.max(6, dur * zoom),
                        background: `linear-gradient(180deg, ${clip.color}cc, ${clip.color}66)`,
                        borderColor: selected ? '#ffffff' : clip.color,
                      }}
                      title={`${clip.mediaName}\n${formatDuration(clip.duration)} · entrée ${formatTimecode(clip.inPoint, fps)}${missing ? '\n⚠ média local non chargé' : ''}`}
                      onPointerDown={(e) => beginClipPointerDown(e, clip, track)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        const st = useEditor.getState();
                        st.setPlayhead(clip.start);
                        st.setPage('color');
                        st.selectClip(clip.id);
                      }}
                    >
                      {clip.transitionIn && <span className="clip-transition in" style={{ width: Math.min(dur, clip.transitionIn.duration) * zoom }} />}
                      {clip.transitionOut && <span className="clip-transition out" style={{ width: Math.min(dur, clip.transitionOut.duration) * zoom }} />}
                      <span className="clip-label">
                        {clip.kind === 'audio' ? '♪ ' : clip.kind === 'image' ? '▣ ' : '▶ '}
                        {clip.label || clip.mediaName}
                      </span>
                      <span className="clip-badges">
                        {gradeTouched && <span className="clip-badge" title="Plan étalonné">CC</span>}
                        {clip.keyframes.length > 0 && <span className="clip-badge" title={`${clip.keyframes.length} image(s) clé`}>◆{clip.keyframes.length}</span>}
                        {clip.opacity < 0.999 && <span className="clip-badge">{Math.round(clip.opacity * 100)}%</span>}
                      </span>
                      {clip.keyframes.map((k) => (
                        <span key={k.id} className="clip-keyframe" style={{ left: k.time * zoom }} title={`${k.property} @ ${k.time.toFixed(2)}s = ${k.value}`} />
                      ))}
                      <span className="trim-handle left" onPointerDown={(e) => beginTrim(e, clip, 'start')} />
                      <span className="trim-handle right" onPointerDown={(e) => beginTrim(e, clip, 'end')} />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Tête de lecture */}
          <div className="tl-playhead" style={{ left: HEADER_W + playhead * zoom }}>
            <span className="tl-playhead-head" />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Premier bord (0) — évite un tableau vide dans la recherche d'aimant. */
function edge0(edges: number[]): number {
  return edges.length ? 0 : 0;
}
