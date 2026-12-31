import React, { useEffect, useMemo, useState } from 'react';
import { useEditor } from '../store/useEditor';
import { Btn, Pill } from './controls';

/**
 * Gestionnaire de projets OpenReel Studio (écran d'accueil).
 * Inspiré du Project Manager de DaVinci Resolve : liste des projets locaux
 * (stockés dans le navigateur), création de projet, et collaboration par code.
 */

function formatRelative(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Aujourd'hui à ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Hier à ${time}`;
  return d.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function Logo() {
  return (
    <span className="home-logo" aria-hidden="true">
      <svg viewBox="0 0 48 48" width="40" height="40">
        <defs>
          <linearGradient id="orLogoGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff9a3d" />
            <stop offset="0.55" stopColor="#ff5f2e" />
            <stop offset="1" stopColor="#c026d3" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="44" height="44" rx="12" fill="url(#orLogoGrad)" />
        <circle cx="24" cy="24" r="14" fill="none" stroke="rgba(255,255,255,.85)" strokeWidth="2.2" />
        <circle cx="24" cy="24" r="4.2" fill="#fff" />
        <path d="M24 10v6M24 32v6M10 24h6M32 24h6" stroke="rgba(255,255,255,.85)" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function HomePage() {
  const projects = useEditor((s) => s.projects);
  const session = useEditor((s) => s.session);
  const user = useEditor((s) => s.user);
  const createProject = useEditor((s) => s.createProject);
  const openProject = useEditor((s) => s.openProject);
  const deleteProject = useEditor((s) => s.deleteProject);
  const renameProject = useEditor((s) => s.renameProject);
  const duplicateProject = useEditor((s) => s.duplicateProject);
  const enterStudio = useEditor((s) => s.enterStudio);
  const joinByCode = useEditor((s) => s.joinByCode);
  const leaveSession = useEditor((s) => s.leaveSession);
  const setUserName = useEditor((s) => s.setUserName);
  const joinDialogOpen = useEditor((s) => s.joinDialogOpen);
  const setJoinDialogOpen = useEditor((s) => s.setJoinDialogOpen);

  const [modal, setModal] = useState<'new' | 'join' | null>(null);
  const [newName, setNewName] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [sessionModal, setSessionModal] = useState(false);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const showJoin = modal === 'join' || joinDialogOpen;
  const closeModals = () => { setModal(null); setJoinDialogOpen(false); setCodeError(''); };

  // Dès qu'une session est connectée (hôte ou invité arrivé par le code), on affiche le code.
  useEffect(() => {
    if (session.status === 'connected') {
      setSessionModal(true);
      setModal(null);
      setJoinDialogOpen(false);
    }
  }, [session.status, setJoinDialogOpen]);

  const pendingDeleteProject = useMemo(
    () => projects.find((p) => p.id === pendingDelete) || null,
    [projects, pendingDelete],
  );

  const submitNew = () => {
    const name = newName.trim() || 'Nouveau projet';
    createProject(name);
    setNewName('');
    setModal(null);
  };

  const submitJoin = async () => {
    setCodeError('');
    if (!code.trim()) { setCodeError('Saisissez le code à 12 caractères donné par l\'hôte.'); return; }
    const ok = await joinByCode(code);
    if (!ok) setCodeError('Code invalide : vérifiez les caractères (lettres et chiffres) ou collez le lien d\'invitation.');
    else { setCode(''); setModal(null); }
  };

  const copyCode = async () => {
    if (!session.roomId) return;
    try { await navigator.clipboard.writeText(session.roomId); setCopied('code'); setTimeout(() => setCopied(null), 2000); } catch { /* ignore */ }
  };
  const copyLink = async () => {
    if (!session.inviteUrl) return;
    try { await navigator.clipboard.writeText(session.inviteUrl); setCopied('link'); setTimeout(() => setCopied(null), 2000); } catch { /* ignore */ }
  };

  return (
    <div className="home">
      <header className="home-header">
        <div className="home-brand">
          <Logo />
          <div>
            <h1>OpenReel <span>Studio</span></h1>
            <p>Gestionnaire de projets — montage vidéo collaboratif dans le navigateur</p>
          </div>
        </div>
        <div className="home-user">
          <span className="user-dot" style={{ background: user.color }} />
          <label>
            <span className="home-user-label">Monteur</span>
            <input value={user.name} maxLength={28} onChange={(e) => setUserName(e.target.value)} aria-label="Votre nom de monteur" />
          </label>
        </div>
      </header>

      <section className="home-hero">
        <button type="button" className="home-action primary" onClick={() => { setNewName(''); setModal('new'); }}>
          <span className="home-action-icon">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          </span>
          <span className="home-action-text">
            <strong>Nouveau projet</strong>
            <small>Créer un espace de montage personnel</small>
          </span>
        </button>
        <button type="button" className="home-action" onClick={() => { setCode(''); setCodeError(''); setModal('join'); }}>
          <span className="home-action-icon">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></svg>
          </span>
          <span className="home-action-text">
            <strong>Rejoindre une collaboration</strong>
            <small>Entrer le code de session fourni par l'hôte</small>
          </span>
        </button>
        {session.status === 'connected' && (
          <button type="button" className="home-action live" onClick={() => enterStudio()}>
            <span className="home-action-icon">
              <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 3l14 9-14 9V3z" /></svg>
            </span>
            <span className="home-action-text">
              <strong>Reprendre la session en cours</strong>
              <small>Code <code>{session.roomId}</code> · {session.isHost ? 'vous êtes l\'hôte' : 'invité'}</small>
            </span>
          </button>
        )}
      </section>

      <section className="home-projects">
        <div className="home-projects-head">
          <h2>Mes projets <span className="count-badge">{projects.length}</span></h2>
          <span className="muted small">Sauvegardés automatiquement dans ce navigateur — les médias restent sur votre poste.</span>
        </div>

        {projects.length === 0 ? (
          <div className="home-empty">
            <p>Aucun projet pour l'instant.</p>
            <Btn variant="primary" onClick={() => { setNewName(''); setModal('new'); }}>Créer mon premier projet</Btn>
          </div>
        ) : (
          <ul className="project-grid">
            {projects.map((p) => (
              <li key={p.id} className={`project-card${renamingId === p.id ? ' renaming' : ''}`}>
                <button type="button" className="project-thumb" onClick={() => openProject(p.id)} title="Ouvrir le projet">
                  <span className="project-thumb-ribbon">
                    <svg viewBox="0 0 64 40" width="86" height="54" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="5" width="58" height="30" rx="4" /><path d="M3 12h58M3 28h58" opacity=".55" /><path d="M27 15l12 5-12 5z" fill="currentColor" stroke="none" /></svg>
                  </span>
                  <span className="project-badges">
                    <span className="project-badge">{p.clipCount} plan{p.clipCount > 1 ? 's' : ''}</span>
                    <span className="project-badge">{p.mediaCount} média{p.mediaCount > 1 ? 's' : ''}</span>
                  </span>
                </button>
                <div className="project-body">
                  {renamingId === p.id ? (
                    <form className="project-rename" onSubmit={(e) => { e.preventDefault(); renameProject(p.id, renameValue); setRenamingId(null); }}>
                      <input autoFocus value={renameValue} onChange={(e) => setRenameValue(e.target.value)} maxLength={60} aria-label="Nouveau nom du projet" />
                      <Btn small variant="primary" type="submit">OK</Btn>
                      <Btn small variant="ghost" onClick={() => setRenamingId(null)}>Annuler</Btn>
                    </form>
                  ) : (
                    <button type="button" className="project-name" onClick={() => openProject(p.id)} title="Ouvrir le projet">{p.name}</button>
                  )}
                  <span className="project-meta">Modifié {formatRelative(p.updatedAt)}</span>
                </div>
                <div className="project-actions">
                  <Btn small variant="primary" onClick={() => openProject(p.id)}>Ouvrir</Btn>
                  <button type="button" className="icon-btn" title="Renommer" aria-label="Renommer" onClick={() => { setRenamingId(p.id); setRenameValue(p.name); }}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                  </button>
                  <button type="button" className="icon-btn" title="Dupliquer" aria-label="Dupliquer le projet" onClick={() => duplicateProject(p.id)}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
                  </button>
                  <button type="button" className="icon-btn danger" title="Supprimer" aria-label="Supprimer le projet" onClick={() => setPendingDelete(p.id)}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /><path d="M10 11v5M14 11v5" /></svg>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="home-footer">
        <span>OpenReel Studio · open-source (MIT) · </span>
        <a href="https://github.com/Rico-272/open_reel-sudio" target="_blank" rel="noreferrer">Code source sur GitHub</a>
        <span className="home-footer-sep">·</span>
        <span>Vos rushs ne quittent jamais votre ordinateur.</span>
      </footer>

      {/* ---------- Nouveau projet ---------- */}
      {modal === 'new' && (
        <div className="modal-backdrop" onClick={closeModals}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Nouveau projet</h2>
            <p className="muted">Donnez un nom à votre espace de montage. Vous pourrez le renommer à tout moment.</p>
            <form onSubmit={(e) => { e.preventDefault(); submitNew(); }} className="home-form">
              <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ex. Film de vacances, Clip du bal…" maxLength={60} aria-label="Nom du projet" />
              <div className="modal-actions">
                <Btn variant="ghost" onClick={closeModals}>Annuler</Btn>
                <Btn variant="primary" type="submit">Créer le projet</Btn>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------- Rejoindre par code ---------- */}
      {showJoin && (
        <div className="modal-backdrop" onClick={closeModals}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Rejoindre une collaboration</h2>
            <p className="muted">
              Demandez le <strong>code de session</strong> à la personne qui héberge le projet (12 caractères, affichés dans son menu
              « Collaboration »). Vous pouvez aussi coller le lien d'invitation complet.
            </p>
            <form onSubmit={(e) => { e.preventDefault(); void submitJoin(); }} className="home-form">
              <input
                autoFocus
                className="code-input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Ex. 3f9a2c7b1d4e"
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
                aria-label="Code de session"
              />
              {codeError && <p className="form-error">{codeError}</p>}
              <div className="modal-actions">
                <Btn variant="ghost" onClick={closeModals}>Annuler</Btn>
                <Btn variant="primary" type="submit">Rejoindre la session</Btn>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------- Code de session (hôte ou invité connecté) ---------- */}
      {sessionModal && session.status === 'connected' && session.roomId && (
        <div className="modal-backdrop" onClick={() => setSessionModal(false)}>
          <div className="modal session-modal" onClick={(e) => e.stopPropagation()}>
            <div className="session-modal-head">
              <Pill tone="ok">● session en direct</Pill>
              <span className="muted small">{session.isHost ? 'Vous hébergez la session' : 'Vous êtes connecté à la session'}</span>
            </div>
            <h2>Code de session</h2>
            <p className="muted">Transmettez ce code (ou le lien) aux monteurs qui doivent rejoindre le projet :</p>
            <div className="session-code-big" aria-label="Code de session">{session.roomId}</div>
            <div className="session-modal-actions">
              <Btn variant="primary" onClick={() => void copyCode()}>{copied === 'code' ? 'Code copié ✓' : 'Copier le code'}</Btn>
              <Btn onClick={() => void copyLink()}>{copied === 'link' ? 'Lien copié ✓' : "Copier le lien d'invitation"}</Btn>
            </div>
            <div className="modal-actions">
              {session.isHost && (
                <Btn variant="danger" onClick={() => { void leaveSession(); setSessionModal(false); }}>Fermer la session</Btn>
              )}
              {!session.isHost && (
                <Btn variant="ghost" onClick={() => { leaveSession(); setSessionModal(false); }}>Quitter la session</Btn>
              )}
              <Btn onClick={() => setSessionModal(false)}>Continuer</Btn>
              <Btn variant="primary" onClick={() => { setSessionModal(false); enterStudio(); }}>Ouvrir l'éditeur</Btn>
            </div>
          </div>
        </div>
      )}

      {/* ---------- Confirmation de suppression ---------- */}
      {pendingDeleteProject && (
        <div className="modal-backdrop" onClick={() => setPendingDelete(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Supprimer « {pendingDeleteProject.name} » ?</h2>
            <p className="muted">Le projet sera retiré de ce navigateur. Cette action est définitive.</p>
            <div className="modal-actions">
              <Btn variant="ghost" onClick={() => setPendingDelete(null)}>Annuler</Btn>
              <Btn variant="danger" onClick={() => { deleteProject(pendingDeleteProject.id); setPendingDelete(null); }}>Supprimer</Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
