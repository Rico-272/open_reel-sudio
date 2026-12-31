import React, { useEffect, useMemo, useState } from 'react';
import { useEditor } from '../store/useEditor';
import type { ProjectSummary } from '../store/useEditor';
import { Btn, Pill } from './controls';
import { IconPlus, IconLink, IconTrash, IconCopy, IconPencil, IconFilm, IconScissors, IconColor, IconWave, IconArrowUp, IconChevronRight } from './Icons';

function formatDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function newDefaultName(count: number): string {
  return count === 0 ? 'Mon premier projet' : `Projet ${count + 1}`;
}

const STEPS = [
  { Icon: IconFilm, title: '1 · Média', text: 'Importez vos rushs depuis votre disque (ils ne quittent jamais votre machine).' },
  { Icon: IconScissors, title: '2 · Montage', text: 'Assemblez les clips sur une timeline multipiste : lame, aimant, glisser-déposer.' },
  { Icon: IconColor, title: '3 · Étalonnage', text: 'Réglez les roues Lift/Gamma/Gain, courbes et LUT avec oscilloscopes en direct.' },
  { Icon: IconWave, title: '4 · Fairlight', text: 'Mixez le son : volume, panoramique, EQ 3 bandes et vumètres par piste.' },
  { Icon: IconArrowUp, title: '5 · Livraison', text: 'Exportez en MP4/WebM et générez des fichiers FCPXML, EDL ou OpenReel DRP.' },
];

export function HomePage() {
  const projects = useEditor((s) => s.projects);
  const screen = useEditor((s) => s.screen);
  const joinDialogOpen = useEditor((s) => s.joinDialogOpen);
  const setJoinDialogOpen = useEditor((s) => s.setJoinDialogOpen);
  const createProject = useEditor((s) => s.createProject);
  const openProject = useEditor((s) => s.openProject);
  const deleteProject = useEditor((s) => s.deleteProject);
  const renameProject = useEditor((s) => s.renameProject);
  const duplicateProject = useEditor((s) => s.duplicateProject);
  const joinByCode = useEditor((s) => s.joinByCode);
  const joinFromUrl = useEditor((s) => s.joinFromUrl);
  const session = useEditor((s) => s.session);

  const [name, setName] = useState('');
  const [width, setWidth] = useState(1920);
  const [height, setHeight] = useState(1080);
  const [fps, setFps] = useState(30);
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => { if (joinDialogOpen) setJoinOpen(true); }, [joinDialogOpen]);
  useEffect(() => {
    if (session.status === 'error' && session.error) setJoinError(session.error);
  }, [session.status, session.error]);

  const sorted = useMemo(() => [...projects].sort((a, b) => b.updatedAt - a.updatedAt), [projects]);
  const defaultName = useMemo(() => newDefaultName(projects.length), [projects.length]);

  const startCreate = () => {
    setName(defaultName);
    setCreating(true);
  };

  const submitCreate = () => {
    const finalName = name.trim() || defaultName;
    const id = createProject(finalName);
    // Applique le format choisi au nouveau projet actif.
    try {
      useEditor.getState().updateMeta({ width, height, fps });
      useEditor.getState().saveCurrentProject();
      if (id) useEditor.getState().enterStudio();
    } catch { /* le projet reste créé avec les réglages par défaut */ }
    setCreating(false);
    setName('');
  };

  const submitRename = (p: ProjectSummary) => {
    const v = renameValue.trim();
    if (v) renameProject(p.id, v);
    setRenamingId(null);
  };

  const submitJoin = async () => {
    setJoinError(null);
    const ok = await joinByCode(joinCode).catch(() => false);
    if (!ok) setJoinError('Code ou lien invalide. Vérifiez le code à 12 caractères reçu de l’hôte.');
    else { setJoinDialogOpen(false); setJoinOpen(false); }
  };

  const submitJoinUrl = async () => {
    setJoinError(null);
    const ok = await joinFromUrl().catch(() => false);
    if (!ok) setJoinError('Aucun lien d’invitation valide dans l’adresse de la page.');
    else { setJoinDialogOpen(false); setJoinOpen(false); }
  };

  return (
    <div className="home">
      <div className="home-inner">
        <header className="home-hero">
          <div className="home-brand">
            <span className="brand-logo big" aria-hidden="true">
              <svg viewBox="0 0 32 32" width="44" height="44">
                <defs>
                  <linearGradient id="orHomeGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#ffa64d" />
                    <stop offset="0.6" stopColor="#ff5f2e" />
                    <stop offset="1" stopColor="#d946ef" />
                  </linearGradient>
                </defs>
                <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#orHomeGrad)" />
                <circle cx="16" cy="16" r="8.5" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="1.7" />
                <circle cx="16" cy="16" r="2.8" fill="#fff" />
              </svg>
            </span>
            <div>
              <h1>OpenReel <span className="accent-text">Studio</span></h1>
              <p className="home-tagline">Monteur vidéo collaboratif, open-source et 100 % dans votre navigateur — inspiré de DaVinci Resolve.</p>
            </div>
          </div>
          <div className="home-badges">
            <Pill tone="info">Open source · MIT</Pill>
            <Pill tone="ok">Vos médias restent locaux</Pill>
            <Pill tone="warn">Collaboration par code de session</Pill>
          </div>
        </header>

        <section className="home-actions">
          <div className="home-action-main">
            {!creating ? (
              <button type="button" className="btn primary big-cta" onClick={startCreate}>
                <IconPlus size={18} /> Nouveau projet
              </button>
            ) : (
              <form className="create-form" onSubmit={(e) => { e.preventDefault(); submitCreate(); }}>
                <label className="create-field grow">
                  <span>Nom du projet</span>
                  <input autoFocus value={name} maxLength={60} placeholder={defaultName} onChange={(e) => setName(e.target.value)} />
                </label>
                <label className="create-field">
                  <span>Format</span>
                  <select value={`${width}x${height}`} onChange={(e) => { const [w, h] = e.target.value.split('x').map(Number); setWidth(w); setHeight(h); }}>
                    <option value="1280x720">1280 × 720 (HD 720p)</option>
                    <option value="1920x1080">1920 × 1080 (Full HD)</option>
                    <option value="3840x2160">3840 × 2160 (UHD 4K)</option>
                  </select>
                </label>
                <label className="create-field">
                  <span>Images / s</span>
                  <select value={fps} onChange={(e) => setFps(Number(e.target.value))}>
                    {[24, 25, 30, 50, 60].map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </label>
                <div className="create-buttons">
                  <Btn variant="ghost" onClick={() => setCreating(false)}>Annuler</Btn>
                  <button type="submit" className="btn primary big-cta"><IconPlus size={16} /> Créer le projet</button>
                </div>
              </form>
            )}
          </div>
          <div className="home-action-side">
            <button type="button" className="btn big-cta ghost-cta" onClick={() => { setJoinOpen(true); setJoinError(null); }}>
              <IconLink size={17} /> Rejoindre une collaboration
            </button>
            <span className="muted small">Avec un code de session à 12 caractères ou un lien d’invitation</span>
          </div>
        </section>

        {joinOpen && (
          <section className="join-panel">
            <div className="join-head">
              <h2><IconLink size={16} /> Rejoindre une session collaborative</h2>
              <button type="button" className="icon-btn" onClick={() => { setJoinOpen(false); setJoinDialogOpen(false); }} aria-label="Fermer le panneau de connexion">✕</button>
            </div>
            <p className="muted">
              Saisissez le code affiché chez l’hôte, ou collez le lien d’invitation complet. Vous devrez importer vos propres copies des mêmes rushs (mêmes noms de fichiers) pour voir l’image.
            </p>
            <form className="join-form" onSubmit={(e) => { e.preventDefault(); void submitJoin(); }}>
              <input
                autoFocus
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Ex. a1b2c3d4e5f6 ou https://…/?room=…&s=…"
                aria-label="Code de session ou lien d'invitation"
              />
              <Btn variant="primary" type="submit" disabled={session.status === 'connecting' || joinCode.trim().length < 4}>
                {session.status === 'connecting' ? 'Connexion…' : 'Rejoindre'}
              </Btn>
              <Btn onClick={() => void submitJoinUrl()} disabled={session.status === 'connecting'} title="Utilise le lien présent dans l’adresse de la page">
                Lien de la page
              </Btn>
            </form>
            {session.status === 'connecting' && session.phase && <p className="muted small">{session.phase}</p>}
            {joinError && <p className="join-error" role="alert">{joinError}</p>}
          </section>
        )}

        <section className="home-projects">
          <div className="home-section-head">
            <h2>Mes projets <span className="count-badge">{projects.length}</span></h2>
            <span className="muted small">Enregistrés automatiquement dans ce navigateur (localStorage) — rien n’est envoyé sur un serveur.</span>
          </div>

          {sorted.length === 0 ? (
            <div className="home-empty">
              <IconFilm size={28} />
              <h3>Aucun projet pour l’instant</h3>
              <p className="muted">Créez votre premier projet pour importer des rushs et monter sur la timeline. Tout reste sur votre ordinateur.</p>
              <button type="button" className="btn primary big-cta" onClick={startCreate}><IconPlus size={16} /> Créer mon premier projet</button>
            </div>
          ) : (
            <ul className="project-list">
              {sorted.map((p) => (
                <li key={p.id} className="project-row">
                  {renamingId === p.id ? (
                    <form className="rename-form" onSubmit={(e) => { e.preventDefault(); submitRename(p); }}>
                      <input autoFocus value={renameValue} maxLength={60} onChange={(e) => setRenameValue(e.target.value)} aria-label="Nouveau nom du projet" />
                      <Btn variant="primary" small type="submit">Valider</Btn>
                      <Btn small onClick={() => setRenamingId(null)}>Annuler</Btn>
                    </form>
                  ) : (
                    <>
                      <button type="button" className="project-open" onClick={() => openProject(p.id)} title={`Ouvrir « ${p.name} »`}>
                        <span className="project-thumb" aria-hidden="true">
                          <IconFilm size={18} />
                        </span>
                        <span className="project-info">
                          <span className="project-title">{p.name}</span>
                          <span className="project-sub muted">
                            Modifié le {formatDate(p.updatedAt)} · {p.trackCount} piste{p.trackCount > 1 ? 's' : ''} · {p.clipCount} clip{p.clipCount > 1 ? 's' : ''} · {p.mediaCount} média{p.mediaCount > 1 ? 's' : ''}
                          </span>
                        </span>
                        <span className="project-open-cta"><IconChevronRight size={16} /> Ouvrir</span>
                      </button>
                      <div className="project-actions">
                        <button type="button" className="btn small action-btn" onClick={() => { setRenamingId(p.id); setRenameValue(p.name); }} title="Renommer le projet">
                          <IconPencil size={13} /> Renommer
                        </button>
                        <button type="button" className="btn small action-btn" onClick={() => { duplicateProject(p.id); }} title="Créer une copie de ce projet">
                          <IconCopy size={13} /> Dupliquer
                        </button>
                        {confirmDeleteId === p.id ? (
                          <>
                            <button type="button" className="btn small danger action-btn" onClick={() => { deleteProject(p.id); setConfirmDeleteId(null); }} title="Confirmer la suppression définitive">
                              <IconTrash size={13} /> Confirmer
                            </button>
                            <button type="button" className="btn small action-btn" onClick={() => setConfirmDeleteId(null)}>Annuler</button>
                          </>
                        ) : (
                          <button type="button" className="btn small danger action-btn" onClick={() => setConfirmDeleteId(p.id)} title="Supprimer le projet">
                            <IconTrash size={13} /> Supprimer
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="home-steps">
          <h2>Un flux de travail en 5 pages</h2>
          <div className="steps-grid">
            {STEPS.map((s) => (
              <div key={s.title} className="step-card">
                <span className="step-icon"><s.Icon size={20} /></span>
                <strong>{s.title}</strong>
                <p className="muted">{s.text}</p>
              </div>
            ))}
          </div>
        </section>

        <footer className="home-foot muted small">
          OpenReel Studio · licence MIT · React 18 + TypeScript + Vite · synchronisation Yjs (serveur Render) · ffmpeg.wasm · aucun envoi de médias.
          {screen === 'studio' ? '' : ''}
        </footer>
      </div>
    </div>
  );
}
