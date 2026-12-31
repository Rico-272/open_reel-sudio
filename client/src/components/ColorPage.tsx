import React, { useEffect, useState } from 'react';
import type { CurvePoint, Grade, RGB } from '../types/project';
import { findClipInSnapshot, useEditor } from '../store/useEditor';
import { GRADE_PRESETS } from '../engine/colorShader';
import { ColorWheel } from './ColorWheel';
import { CurveEditor } from './CurveEditor';
import { ScopesView } from './ScopesView';
import { Viewer } from './Viewer';
import { Btn, SliderField } from './controls';
import { IconColor } from './Icons';

type CurveKey = 'master' | 'r' | 'g' | 'b';

/** Grade neutre de secours affiché quand aucun plan n'est sélectionné (outils grisés). */
const EMPTY_GRADE: Grade = JSON.parse(JSON.stringify(GRADE_PRESETS[0].grade)) as Grade;
const CURVE_TABS: Array<{ key: CurveKey; label: string; color: string }> = [
  { key: 'master', label: 'Maître', color: '#e5e7eb' },
  { key: 'r', label: 'Rouge', color: '#ff5c5c' },
  { key: 'g', label: 'Vert', color: '#5cff8a' },
  { key: 'b', label: 'Bleu', color: '#5c9dff' },
];

/**
 * Page Color (étalonnage) — inspirée de la page éponyme de DaVinci Resolve.
 * Le plan sélectionné est étalonné en direct : chaque réglage met à jour le
 * grade du clip dans le document Yjs, et le shader WebGL du moniteur
 * ainsi que les oscilloscopes suivent immédiatement.
 */
export function ColorPage() {
  const snapshot = useEditor((s) => s.snapshot);
  const selectedClipId = useEditor((s) => s.selectedClipId);
  const playhead = useEditor((s) => s.playhead);
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [curveTab, setCurveTab] = useState<CurveKey>('master');
  const [compare, setCompare] = useState(false);
  const found = findClipInSnapshot(snapshot, selectedClipId);
  const clipId = found?.clip.id;

  // Cale la tête de lecture dans le plan sélectionné pour afficher une image juste.
  useEffect(() => {
    if (!found) return;
    const { clip } = found;
    if (playhead < clip.start || playhead >= clip.start + clip.duration) {
      useEditor.getState().setPlayhead(clip.start + Math.min(0.05, clip.duration / 2));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId]);

  const hasClip = !!found;
  const clip = found?.clip ?? null;
  const grade: Grade = clip ? clip.grade : EMPTY_GRADE;
  const st = useEditor.getState();
  const update = (patch: Partial<Grade>) => { if (clip) st.setClipGrade(clip.id, { ...grade, ...patch }); };

  const setWheel = (key: 'lift' | 'gamma' | 'gain', value: RGB) => update({ [key]: value } as Partial<Grade>);
  const resetWheel = (key: 'lift' | 'gamma' | 'gain') => {
    const neutral: RGB = key === 'lift' ? [0, 0, 0] : [1, 1, 1];
    update({ [key]: neutral } as Partial<Grade>);
  };
  const curvePoints = grade.curves[curveTab] as CurvePoint[];
  const setCurve = (points: CurvePoint[]) => update({ curves: { ...grade.curves, [curveTab]: points } });
  const activeCurve = CURVE_TABS.find((t) => t.key === curveTab)!;

  return (
    <div className={`page color-page ${hasClip ? '' : 'no-clip'}`}>
      {!hasClip && (
        <div className="color-banner" role="status">
          <span className="color-banner-icon"><IconColor size={17} /></span>
          <span className="color-banner-text">
            <strong>Aucun plan sélectionné.</strong> Sélectionnez un plan dans la timeline pour l’étalonner : les outils ci-dessous restent visibles mais grisés.
          </span>
          <Btn variant="primary" small onClick={() => st.setPage('edit')}>Aller à Montage</Btn>
        </div>
      )}
      <div className="color-body">
      <div className="color-left">
        <Viewer
          onCanvas={setSourceCanvas}
          baseWidth={960}
          showTransport
          bypassGrade={compare}
        />
        <div className="color-compare-row">
          <span className="muted">
            {clip ? <>Plan : <strong>{clip.label || clip.mediaName}</strong> · {clip.duration.toFixed(2)} s · {clip.duration > 0 ? 'prêt à étalonner' : ''}</> : 'Aperçu — aucun plan sélectionné'}
          </span>
          <Btn small active={compare} disabled={!hasClip} onClick={() => setCompare((c2) => !c2)} title="Afficher l’image sans étalonnage (avant/après)">
            {compare ? 'Avant (sans étalonnage)' : 'Avant / après'}
          </Btn>
        </div>
        {compare && (
          <p className="muted pad-s">Le mode « Avant » est une case à cocher d’aperçu : décochez-la pour revoir le grade. Pour comparer côte à côte, dupliquez le clip.</p>
        )}
        <ScopesView source={sourceCanvas} />
      </div>

      <aside className={`color-right ${hasClip ? '' : 'is-disabled'}`} aria-disabled={!hasClip}>
        <div className="panel-title">
          Étalonnage — {clip ? (clip.label || clip.mediaName) : 'aucun plan'}
          <Btn small disabled={!hasClip} onClick={() => { if (clip) st.setClipGrade(clip.id, JSON.parse(JSON.stringify(GRADE_PRESETS[0].grade))); }}>Tout réinitialiser</Btn>
        </div>

        <div className="wheels-row">
          <ColorWheel label="Lift" value={grade.lift} base={[0, 0, 0]} range={0.3} onChange={(v) => setWheel('lift', v)} onReset={() => resetWheel('lift')} />
          <ColorWheel label="Gamma" value={grade.gamma} base={[1, 1, 1]} range={0.5} onChange={(v) => setWheel('gamma', v)} onReset={() => resetWheel('gamma')} />
          <ColorWheel label="Gain" value={grade.gain} base={[1, 1, 1]} range={0.5} onChange={(v) => setWheel('gain', v)} onReset={() => resetWheel('gain')} />
        </div>

        <div className="color-sliders">
          <SliderField label="Contraste" value={grade.contrast} min={0.5} max={2} step={0.01} precision={2} onChange={(v) => update({ contrast: v })} />
          <SliderField label="Saturation" value={grade.saturation} min={0} max={2} step={0.01} precision={2} onChange={(v) => update({ saturation: v })} />
          <SliderField label="Température" value={grade.temperature} min={-1} max={1} step={0.01} precision={2} onChange={(v) => update({ temperature: v })} />
        </div>

        <div className="color-presets">
          {GRADE_PRESETS.map((p) => (
            <button key={p.id} type="button" className="preset-btn" disabled={!hasClip} onClick={() => { if (clip) st.setClipGrade(clip.id, JSON.parse(JSON.stringify(p.grade))); }}>
              {p.label}
            </button>
          ))}
        </div>

        <div className="curves-panel">
          <div className="curves-head">
            <span className="panel-subtitle">Courbes RVB</span>
            <div className="curve-tabs">
              {CURVE_TABS.map((t) => (
                <button key={t.key} type="button" className={`curve-tab ${curveTab === t.key ? 'active' : ''}`} style={{ color: t.color }} onClick={() => setCurveTab(t.key)}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <CurveEditor points={curvePoints} color={activeCurve.color} onChange={setCurve} />
          <div className="curves-actions">
            <Btn small onClick={() => setCurve([[0, 0], [1, 1]])}>Courbe neutre</Btn>
            <span className="muted small">Clic : ajouter · glisser : déplacer · double-clic : supprimer</span>
          </div>
        </div>
      </aside>
      </div>
    </div>
  );
}
