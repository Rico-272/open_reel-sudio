import React, { useEffect, useRef, useState } from 'react';
import type { MediaAsset } from '../types/project';
import { useEditor } from '../store/useEditor';
import {
  describeAsset,
  getLocalEntry,
  hasLocalFile,
  registerLocalFiles,
  unregisterLocalFile,
} from '../engine/mediaLibrary';
import {
  detectTimelineFormat,
  parseEDL,
  parseFCPXML,
  projectToImported,
  readDRP,
  summarizeImport,
  type ImportedTimeline,
} from '../utils/resolveParser';
import { formatBytes } from '../utils/format';
import { Btn, Pill } from './controls';

/** Parcours récursif d'un dossier File System Access. */
async function collectFilesFromDirectory(dir: FileSystemDirectoryHandle): Promise<File[]> {
  const out: File[] = [];
  for await (const [, handle] of dir.entries()) {
    if (handle.kind === 'file') {
      try {
        out.push(await (handle as FileSystemFileHandle).getFile());
      } catch { /* fichier inaccessible */ }
    } else if (handle.kind === 'directory') {
      try {
        out.push(...(await collectFilesFromDirectory(handle as FileSystemDirectoryHandle)));
      } catch { /* dossier inaccessible */ }
    }
  }
  return out;
}

interface ImportFeedback {
  tone: 'ok' | 'warn' | 'error';
  lines: string[];
}

/**
 * Page Média : gestion des rushs locaux (File System Access API — aucun
 * envoi serveur), pool du projet et échange DaVinci Resolve (import
 * FCPXML / EDL / DRP / JSON OpenReel).
 */
export function MediaPage() {
  const snapshot = useEditor((s) => s.snapshot);
  const selectedMediaId = useEditor((s) => s.selectedMediaId);
  const inputFilesRef = useRef<HTMLInputElement | null>(null);
  const inputImportRef = useRef<HTMLInputElement | null>(null);
  const inputRelinkRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>('');
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [tick, setTick] = useState(0); // force le rafraîchissement des statuts locaux

  useEffect(() => { setTick((t) => t + 1); }, [snapshot.media.length]);

  const registerAndAdd = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setMessage(`Analyse de ${files.length} fichier(s)…`);
    try {
      const assets = await registerLocalFiles(files);
      const existingNames = new Set(useEditor.getState().snapshot.media.map((m) => m.name.toLowerCase()));
      const fresh = assets.filter((a) => !existingNames.has(a.name.toLowerCase()));
      if (fresh.length > 0) {
        useEditor.getState().addMedia(fresh);
        useEditor.getState().selectMedia(fresh[0].id);
      }
      setMessage(
        assets.length === 0
          ? 'Aucun fichier média reconnu (vidéo, audio ou image attendus).'
          : `${assets.length} fichier(s) local(aux) enregistré(s), ${fresh.length} ajouté(s) au projet.`,
      );
      setTick((t) => t + 1);
    } catch (err) {
      setMessage(`Erreur : ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const openDirectory = async () => {
    if (!window.showDirectoryPicker) {
      inputFilesRef.current?.click();
      return;
    }
    try {
      const dir = await window.showDirectoryPicker({ mode: 'read', id: 'openreel-rushes' } as never);
      setBusy(true);
      setMessage(`Lecture du dossier « ${dir.name} »…`);
      const files = await collectFilesFromDirectory(dir);
      await registerAndAdd(files);
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') setMessage(`Dossier illisible : ${(err as Error).message}`);
      setBusy(false);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Import DaVinci Resolve / OpenReel                                    */
  /* ------------------------------------------------------------------ */

  const doImport = (tl: ImportedTimeline, filename: string, prebuiltProject?: unknown) => {
    if (!tl.clips.length && !prebuiltProject) {
      setFeedback({ tone: 'warn', lines: [`« ${filename} » : aucune timeline exploitable.`] });
      return;
    }
    const hasContent = useEditor.getState().duration > 0.01 || useEditor.getState().snapshot.media.length > 0;
    let mode: 'replace' | 'append' = 'replace';
    if (hasContent) {
      const replace = window.confirm(
        `${filename}\n${tl.clips.length} clip(s) — ${summarizeImport(tl)}\n\nOK = remplacer la timeline actuelle\nAnnuler = ajouter à la suite`,
      );
      mode = replace ? 'replace' : 'append';
    }
    const res = useEditor.getState().importTimeline(tl, mode);
    const lines = [
      `Import réussi depuis « ${filename} » (${tl.sourceFormat.toUpperCase()}) : ${res.addedClips} clip(s) ajouté(s), ${res.createdMedia} média(s) créé(s).`,
      ...tl.warnings.map((w) => `⚠ ${w}`),
      ...(res.warnings.length ? res.warnings.map((w) => `⚠ ${w}`) : []),
    ];
    if (mode === 'append') lines.push('Les clips ont été ajoutés à la suite de la timeline existante.');
    if (res.createdMedia > 0) lines.push('Des médias sont « non chargés » : cliquez « Relier les médias manquants » et choisissez les fichiers locaux de même nom.');
    setFeedback({ tone: tl.warnings.length ? 'warn' : 'ok', lines: Array.from(new Set(lines)) });
    setTick((t) => t + 1);
  };

  const handleImportFile = async (file: File) => {
    setFeedback(null);
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.drp') || lower.endsWith('.zip')) {
        const buf = new Uint8Array(await file.arrayBuffer());
        const res = readDRP(buf, file.name.replace(/\.[^.]+$/, ''));
        if (res.timelines.length === 0) {
          setFeedback({ tone: 'error', lines: [`${file.name} : archive lue (${res.entries.length} entrées) mais aucune timeline exploitable.`, ...res.warnings] });
          return;
        }
        doImport(res.timelines[0], file.name);
        return;
      }
      const text = await file.text();
      const fmt = detectTimelineFormat(text, file.name);
      if (fmt === 'fcpxml') {
        doImport(parseFCPXML(text, file.name.replace(/\.[^.]+$/, '')), file.name);
        return;
      }
      if (fmt === 'edl') {
        doImport(parseEDL(text, file.name.replace(/\.[^.]+$/, '')), file.name);
        return;
      }
      if (lower.endsWith('.json')) {
        const parsed = JSON.parse(text) as { meta?: unknown; tracks?: unknown };
        if (parsed && parsed.meta && Array.isArray(parsed.tracks)) {
          const tl = projectToImported(parsed as never, 'json');
          tl.name = file.name.replace(/\.json$/i, '');
          doImport(tl, file.name, parsed);
          return;
        }
      }
      setFeedback({ tone: 'error', lines: [`Format non reconnu pour « ${file.name} ». Attendu : .fcpxml, .xml, .edl, .drp ou .json OpenReel.`] });
    } catch (err) {
      setFeedback({ tone: 'error', lines: [`Échec de l’import de « ${file.name} » : ${(err as Error).message}`] });
    }
  };

  /* ------------------------------------------------------------------ */
  /* Rendu                                                               */
  /* ------------------------------------------------------------------ */

  const selected: MediaAsset | undefined = snapshot.media.find((m) => m.id === selectedMediaId);
  const selectedEntry = selected ? getLocalEntry(selected.name) : undefined;
  const missing = snapshot.media.filter((m) => !hasLocalFile(m.name));
  void tick;

  return (
    <div className="page media-page">
      <div className="media-col">
        <div className="panel-title">Rushs locaux — stockés sur votre disque</div>
        <div
          className={`dropzone ${dragOver ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void registerAndAdd(Array.from(e.dataTransfer.files)); }}
        >
          <p>Déposez ici des vidéos, images ou audios, ou :</p>
          <div className="row gap">
            <Btn variant="primary" disabled={busy} onClick={() => void openDirectory()}>📁 Ouvrir un dossier…</Btn>
            <Btn disabled={busy} onClick={() => inputFilesRef.current?.click()}>Choisir des fichiers…</Btn>
          </div>
          <p className="muted small">
            File System Access API : les fichiers restent en local et ne sont jamais téléversés. En session, chaque monteur charge sa propre copie des rushs.
          </p>
          <input
            ref={inputFilesRef}
            type="file"
            multiple
            hidden
            accept="video/*,audio/*,image/*,.mp4,.mov,.webm,.mkv,.m4v,.mp3,.wav,.m4a,.flac,.ogg,.png,.jpg,.jpeg,.webp,.gif"
            onChange={(e) => { const files = Array.from(e.target.files || []); e.target.value = ''; void registerAndAdd(files); }}
          />
        </div>
        {message && <p className="inline-msg">{message}</p>}

        {selected ? (
          <div className="media-preview">
            <div className="panel-subtitle">{selected.name}</div>
            {selectedEntry ? (
              selected.kind === 'video' ? (
                <video src={selectedEntry.url} controls />
              ) : selected.kind === 'audio' ? (
                <audio src={selectedEntry.url} controls />
              ) : (
                <img src={selectedEntry.url} alt={selected.name} />
              )
            ) : (
              <p className="muted">Fichier local non chargé : utilisez « Relier les médias » sur la droite.</p>
            )}
            <div className="muted small">
              {describeAsset(selected)} · {(selectedEntry ? formatBytes(selectedEntry.file.size) : '—')}
            </div>
            <div className="row gap">
              <Btn small onClick={() => { const st = useEditor.getState(); st.setPage('edit'); const t = st.snapshot.tracks.find((tr) => tr.kind === (selected.kind === 'audio' ? 'audio' : 'video')); if (t) { const id = st.addClipFromMedia(t.id, selected.id, st.playhead); if (id) st.selectClip(id); } }}>Insérer sur la timeline à la tête de lecture</Btn>
            </div>
          </div>
        ) : (
          <p className="muted pad-s">Sélectionnez un média pour le prévisualiser.</p>
        )}
      </div>

      <div className="media-col">
        <div className="panel-title">
          Médias du projet ({snapshot.media.length})
          {missing.length > 0 && <Pill tone="warn">{missing.length} non chargé(s)</Pill>}
        </div>

        <div className="row gap wrap">
          <Btn small disabled={missing.length === 0} onClick={() => inputRelinkRef.current?.click()} title="Choisir les fichiers locaux de même nom pour les médias non chargés">
            Relier les médias manquants ({missing.length})
          </Btn>
          <input
            ref={inputRelinkRef}
            type="file"
            multiple
            hidden
            onChange={(e) => { const files = Array.from(e.target.files || []); e.target.value = ''; void registerAndAdd(files); }}
          />
          <button type="button" className="btn small" onClick={() => setTick((t) => t + 1)}>Rafraîchir les statuts</button>
        </div>

        {snapshot.media.length === 0 ? (
          <p className="muted pad-s">Aucun média au projet. Ouvrez un dossier ou déposez des fichiers à gauche.</p>
        ) : (
          <ul className="project-media-list">
            {snapshot.media.map((m) => {
              const local = hasLocalFile(m.name);
              return (
                <li key={m.id} className={`${selectedMediaId === m.id ? 'selected' : ''} ${local ? '' : 'offline'}`} onClick={() => useEditor.getState().selectMedia(m.id)}>
                  <span className={`media-kind ${m.kind}`}>{m.kind === 'audio' ? '♪' : m.kind === 'image' ? '▣' : '▶'}</span>
                  <span className="pm-name">{m.name}</span>
                  <span className="muted small">{describeAsset(m)}</span>
                  <Pill tone={local ? 'ok' : 'warn'}>{local ? 'local ✓' : 'à relier'}</Pill>
                  <button
                    type="button"
                    className="mini danger"
                    title="Retirer du projet (le fichier local reste sur le disque)"
                    onClick={(e) => {
                      e.stopPropagation();
                      useEditor.getState().removeMedia(m.id);
                      if (!useEditor.getState().snapshot.media.some((x) => x.id === m.id)) { /* rien */ }
                    }}
                  >✕</button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="resolve-card">
          <div className="panel-subtitle">Échange DaVinci Resolve</div>
          <p className="muted small">
            Importez une timeline exportée de Resolve : <strong>FCPXML</strong> (.fcpxml/.xml), <strong>EDL CMX3600</strong> (.edl), archive <strong>.drp</strong> (ZIP contenant des XML) ou projet JSON OpenReel. Les médias sont reliés par nom de fichier.
          </p>
          <div className="row gap wrap">
            <Btn variant="primary" small onClick={() => inputImportRef.current?.click()}>Importer FCPXML / EDL / DRP…</Btn>
            <input
              ref={inputImportRef}
              type="file"
              hidden
              accept=".fcpxml,.xml,.edl,.drp,.zip,.json"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handleImportFile(f); }}
            />
          </div>
          {feedback && (
            <div className={`feedback ${feedback.tone}`}>
              {feedback.lines.map((l, i) => <div key={i}>{l}</div>)}
            </div>
          )}
          <p className="muted small">
            Note honnête : un .drp natif de Resolve est un binaire propriétaire non documenté, illisible ici. Pour un aller-retour fiable, exportez la timeline en FCPXML depuis Resolve (Fichier → Exporter → Timeline) et réimportez le FCPXML produit par OpenReel de la même façon.
          </p>
        </div>
      </div>
    </div>
  );
}

export default MediaPage;
