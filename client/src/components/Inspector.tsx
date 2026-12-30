import React from 'react';
import type { Clip, KeyframeProperty, Transition, TransitionType } from '../types/project';
import { findClipInSnapshot, useEditor } from '../store/useEditor';
import { GRADE_PRESETS } from '../engine/colorShader';
import { clamp, formatTimecode } from '../utils/format';
import { Btn, SliderField } from './controls';

const KF_PROPS: Array<{ prop: KeyframeProperty; label: string }> = [
  { prop: 'opacity', label: 'Opacité' },
  { prop: 'scale', label: 'Échelle' },
  { prop: 'x', label: 'Position X' },
  { prop: 'y', label: 'Position Y' },
  { prop: 'rotation', label: 'Rotation' },
  { prop: 'volume', label: 'Volume' },
];

/**
 * Inspecteur de propriétés (panneau droit de la page Edit).
 * Chaque modification écrit dans le document Yjs (donc visible par tous).
 * Le bouton ◆ pose une image clé sur la propriété au temps courant.
 */
export function Inspector() {
  const snapshot = useEditor((s) => s.snapshot);
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const playhead = useEditor((s) => s.playhead);
  const fps = snapshot.meta.fps;
  const found = findClipInSnapshot(snapshot, selectedClipId);

  if (!found) {
    return (
      <aside className="inspector">
        <div className="panel-title">Inspecteur</div>
        <p className="muted pad">
          Sélectionnez un clip dans la timeline pour régler sa position, son échelle, sa rotation, son opacité,
          ses transitions, son audio et ses images clés.
        </p>
        <p className="muted pad">
          Astuce : double-cliquez un clip pour ouvrir directement la page Étalonnage sur ce plan.
        </p>
      </aside>
    );
  }

  const { clip, track } = found;
  const st = useEditor.getState();
  const local = clamp(playhead - clip.start, 0, clip.duration);

  const patch = (p: Partial<Clip>) => st.updateClip(clip.id, p);
  const setTransform = (p: Partial<Clip['transform']>) => st.setClipTransform(clip.id, p);

  const addKf = (prop: KeyframeProperty, value: number) => {
    st.addKeyframe(clip.id, { property: prop, time: local, value, easing: 'linear' });
  };

  const hasKfAt = (prop: KeyframeProperty) =>
    clip.keyframes.some((k) => k.property === prop && Math.abs(k.time - local) < 0.02);

  const KfBtn = ({ prop, value }: { prop: KeyframeProperty; value: number }) => (
    <button
      type="button"
      className={`kf-btn ${hasKfAt(prop) ? 'active' : ''}`}
      title={`Poser une image clé « ${prop} » à ${local.toFixed(2)} s (valeur ${value.toFixed(2)})`}
      onClick={() => addKf(prop, value)}
    >
      ◆
    </button>
  );

  const setTransition = (which: 'transitionIn' | 'transitionOut', type: TransitionType | 'none', duration: number) => {
    const tr: Transition | null = type === 'none' ? null : { type, duration: clamp(duration, 0.05, Math.min(5, clip.duration)) };
    patch({ [which]: tr } as Partial<Clip>);
  };

  const applyPreset = (id: string) => {
    const preset = GRADE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    st.setClipGrade(clip.id, JSON.parse(JSON.stringify(preset.grade)));
  };

  return (
    <aside className="inspector">
      <div className="panel-title">
        Inspecteur <span className="muted">· {track.name}</span>
      </div>
      <div className="insp-clip-head">
        <span className="clip-swatch" style={{ background: clip.color }} />
        <input
          className="clip-label-input"
          value={clip.label || clip.mediaName}
          onChange={(e) => patch({ label: e.target.value })}
          aria-label="Étiquette du clip"
        />
      </div>
      <div className="insp-meta muted">
        {clip.mediaName} · {clip.duration.toFixed(2)} s · entrée {formatTimecode(clip.inPoint, fps)}
      </div>

      <div className="insp-actions">
        <Btn small onClick={() => { const id = st.duplicateClip(clip.id); if (id) st.selectClip(id); }}>Dupliquer</Btn>
        <Btn small variant="danger" onClick={() => st.removeClip(clip.id)}>Supprimer</Btn>
      </div>

      <details open className="insp-section">
        <summary>Transformer</summary>
        <div className="insp-row">
          <SliderField label="Position X (%)" value={clip.transform.x} min={-100} max={100} step={0.5} precision={1} onChange={(v) => setTransform({ x: v })} />
          <KfBtn prop="x" value={clip.transform.x} />
        </div>
        <div className="insp-row">
          <SliderField label="Position Y (%)" value={clip.transform.y} min={-100} max={100} step={0.5} precision={1} onChange={(v) => setTransform({ y: v })} />
          <KfBtn prop="y" value={clip.transform.y} />
        </div>
        <div className="insp-row">
          <SliderField label="Échelle" value={clip.transform.scale} min={0.1} max={4} step={0.01} precision={2} onChange={(v) => setTransform({ scale: v })} />
          <KfBtn prop="scale" value={clip.transform.scale} />
        </div>
        <div className="insp-row">
          <SliderField label="Rotation (°)" value={clip.transform.rotation} min={-180} max={180} step={1} precision={0} onChange={(v) => setTransform({ rotation: v })} />
          <KfBtn prop="rotation" value={clip.transform.rotation} />
        </div>
      </details>

      <details open className="insp-section">
        <summary>Composite</summary>
        <div className="insp-row">
          <SliderField label="Opacité" value={clip.opacity} min={0} max={1} step={0.01} precision={2} onChange={(v) => patch({ opacity: v })} />
          <KfBtn prop="opacity" value={clip.opacity} />
        </div>
      </details>

      <details open className="insp-section">
        <summary>Transitions</summary>
        <div className="trans-grid">
          <label>
            Entrée
            <select value={clip.transitionIn?.type || 'none'} onChange={(e) => setTransition('transitionIn', e.target.value as TransitionType | 'none', clip.transitionIn?.duration ?? 0.5)}>
              <option value="none">Aucune</option>
              <option value="fade">Fondu au noir</option>
              <option value="dipBlack">Dip to black</option>
              <option value="dissolve">Fondu enchaîné</option>
            </select>
          </label>
          <label>
            Durée (s)
            <input type="number" min={0.05} max={5} step={0.05} disabled={!clip.transitionIn} value={clip.transitionIn?.duration ?? 0.5} onChange={(e) => setTransition('transitionIn', clip.transitionIn?.type || 'fade', Number(e.target.value))} />
          </label>
          <label>
            Sortie
            <select value={clip.transitionOut?.type || 'none'} onChange={(e) => setTransition('transitionOut', e.target.value as TransitionType | 'none', clip.transitionOut?.duration ?? 0.5)}>
              <option value="none">Aucune</option>
              <option value="fade">Fondu au noir</option>
              <option value="dipBlack">Dip to black</option>
              <option value="dissolve">Fondu enchaîné</option>
            </select>
          </label>
          <label>
            Durée (s)
            <input type="number" min={0.05} max={5} step={0.05} disabled={!clip.transitionOut} value={clip.transitionOut?.duration ?? 0.5} onChange={(e) => setTransition('transitionOut', clip.transitionOut?.type || 'fade', Number(e.target.value))} />
          </label>
        </div>
      </details>

      <details open className="insp-section">
        <summary>Audio du clip</summary>
        <div className="insp-row">
          <SliderField label="Volume" value={clip.volume} min={0} max={2} step={0.01} precision={2} onChange={(v) => patch({ volume: v })} />
          <KfBtn prop="volume" value={clip.volume} />
        </div>
        <SliderField label="Panoramique" value={clip.pan} min={-1} max={1} step={0.01} precision={2} onChange={(v) => patch({ pan: v })} />
        <SliderField label="Fondu entrée (s)" value={clip.fadeIn} min={0} max={Math.min(5, clip.duration)} step={0.05} precision={2} onChange={(v) => patch({ fadeIn: v })} />
        <SliderField label="Fondu sortie (s)" value={clip.fadeOut} min={0} max={Math.min(5, clip.duration)} step={0.05} precision={2} onChange={(v) => patch({ fadeOut: v })} />
      </details>

      <details open className="insp-section">
        <summary>Étalonnage rapide</summary>
        <div className="preset-grid">
          {GRADE_PRESETS.map((p) => (
            <button key={p.id} type="button" className="preset-btn" onClick={() => applyPreset(p.id)}>{p.label}</button>
          ))}
        </div>
        <div className="insp-actions">
          <Btn small onClick={() => applyPreset('neutral')}>Réinitialiser</Btn>
          <Btn small variant="primary" onClick={() => { st.setPlayhead(clip.start); st.setPage('color'); }}>Page Étalonnage →</Btn>
        </div>
      </details>

      <details open className="insp-section">
        <summary>Images clés ({clip.keyframes.length})</summary>
        {clip.keyframes.length === 0 ? (
          <p className="muted pad-s">Aucune image clé. Placez la tête de lecture dans le clip puis cliquez un bouton ◆.</p>
        ) : (
          <ul className="kf-list">
            {[...clip.keyframes].sort((a, b) => a.time - b.time || a.property.localeCompare(b.property)).map((k) => (
              <li key={k.id}>
                <button type="button" className="kf-goto" onClick={() => { st.setPlayhead(clip.start + k.time); st.setCursor({ time: clip.start + k.time, trackId: track.id, clipId: clip.id, page: 'edit' }); }} title="Aller à cette image clé">
                  {formatTimecode(clip.start + k.time, fps)}
                </button>
                <span className="kf-prop">{k.property}</span>
                <span className="kf-val">{k.value.toFixed(2)}</span>
                <button type="button" className="mini danger" onClick={() => st.removeKeyframe(clip.id, k.id)} title="Supprimer">✕</button>
              </li>
            ))}
          </ul>
        )}
      </details>
    </aside>
  );
}
