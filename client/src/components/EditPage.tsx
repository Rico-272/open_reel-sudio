import React, { useState } from 'react';
import { useEditor } from '../store/useEditor';
import { describeAsset, hasLocalFile } from '../engine/mediaLibrary';
import { audioEngine } from '../engine/AudioEngine';
import { Viewer } from './Viewer';
import { Inspector } from './Inspector';
import { Timeline } from './Timeline';
import { Btn } from './controls';
import { IconPlus, IconFilm, IconSearch } from './Icons';

/** Pool média compact (panneau gauche de la page Edit) : glisser-déposer vers la timeline. */
function MediaPoolCompact() {
  const snapshot = useEditor((s) => s.snapshot);
  const selectedMediaId = useEditor((s) => s.selectedMediaId);
  const [q, setQ] = useState('');
  const mediaFiltered = snapshot.media.filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()));

  const insertAtPlayhead = (mediaId: string) => {
    const st = useEditor.getState();
    const media = st.snapshot.media.find((m) => m.id === mediaId);
    if (!media) return;
    const kindWanted = media.kind === 'audio' ? 'audio' : 'video';
    const track = st.snapshot.tracks.find((t) => t.kind === kindWanted && !t.locked);
    if (!track) {
      window.alert(kindWanted === 'audio' ? 'Aucune piste audio disponible.' : 'Aucune piste vidéo disponible.');
      return;
    }
    const id = st.addClipFromMedia(track.id, mediaId, st.playhead);
    if (id) st.selectClip(id);
  };

  return (
    <aside className="media-bin">
      <div className="panel-title">Pool média <span className="bin-count">{snapshot.media.length}</span></div>
      {snapshot.media.length === 0 ? (
        <div className="bin-empty">
          <p className="muted">Aucun média dans ce projet. Chargez vos rushs locaux, ils restent sur votre ordinateur.</p>
          <Btn variant="primary" onClick={() => useEditor.getState().setPage('media')}><IconFilm size={14} /> Importer des médias</Btn>
        </div>
      ) : (
        <>
        <label className="media-search bin-search">
          <IconSearch size={13} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer le pool…" aria-label="Filtrer le pool média" />
        </label>
        {mediaFiltered.length === 0 && <p className="muted pad-s">Aucun média pour « {q} ».</p>}
        <ul className="bin-list">
          {mediaFiltered.map((m) => {
            const local = hasLocalFile(m.name);
            return (
              <li
                key={m.id}
                className={`bin-item ${selectedMediaId === m.id ? 'selected' : ''} ${local ? '' : 'offline'}`}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-openreel-media', m.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => useEditor.getState().selectMedia(m.id)}
                onDoubleClick={() => insertAtPlayhead(m.id)}
                title={local ? 'Glisser sur une piste, ou double-cliquer pour insérer à la tête de lecture' : 'Média non chargé localement : la page Média permet de le relier par nom de fichier'}
              >
                <span className={`media-kind ${m.kind}`}>{m.kind === 'audio' ? '♪' : m.kind === 'image' ? '▣' : '▶'}</span>
                <span className="bin-name">{m.name}</span>
                <span className="bin-meta muted">{describeAsset(m)}</span>
                {!local && <span className="bin-offline" title="Fichier local manquant">non chargé</span>}
                <Btn small variant="ghost" className="bin-add" onClick={(e) => { e.stopPropagation(); insertAtPlayhead(m.id); }} title="Insérer à la tête de lecture" aria-label="Insérer à la tête de lecture"><IconPlus size={13} /></Btn>
              </li>
            );
          })}
        </ul>
        </>
      )}
      <div className="bin-hint muted">
        Glissez un média sur la timeline ou double-cliquez-le. Reliez les médias « non chargés » via la page Média.
      </div>
    </aside>
  );
}

/**
 * Page Edit (Montage) : pool média · moniteur · inspecteur sur la rangée
 * supérieure, timeline multipiste en dessous.
 */
export function EditPage() {
  // Les contrôles de l'inspecteur passent par le store ; on force un rendu quand le snapshot change.
  useEditor((s) => s.snapshot);
  void audioEngine;
  return (
    <div className="page edit-page">
      <div className="edit-top">
        <MediaPoolCompact />
        <Viewer />
        <Inspector />
      </div>
      <Timeline />
    </div>
  );
}
