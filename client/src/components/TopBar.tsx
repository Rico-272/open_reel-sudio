import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useEditor } from '../store/useEditor';
import { formatTimecode } from '../utils/format';
import { Btn, Pill } from './controls';
import { IconUndo, IconRedo, IconLink } from './Icons';

interface MenuEntry {
  label?: string;
  hint?: string;
  onClick?: () => void;
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
  separator?: boolean;
}

function Menu({ label, entries, open, onToggle, onHover, onClose }: { label: string; entries: MenuEntry[]; open: boolean; onToggle: () => void; onHover: () => void; onClose: () => void }) {
  return (
    <div className={`menu-root${open ? ' open' : ''}`} onMouseEnter={onHover}>
      <button
        type="button"
        className="menu-trigger"
        aria-haspopup="true"
        aria-expanded={open}
        onMouseDown={(e) => { e.preventDefault(); onToggle(); }}
      >
        {label}
      </button>
      {open && (
        <div className="menu-dropdown" role="menu">
          {entries.map((e, i) => e.separator ? (
            <div key={`sep${i}`} className="menu-sep" role="separator" />
          ) : (
            <button
              key={e.label}
              type="button"
              role="menuitem"
              className={`menu-item${e.danger ? ' danger' : ''}${e.checked ? ' checked' : ''}`}
              disabled={e.disabled}
              onClick={() => { if (e.disabled) return; onClose(); e.onClick?.(); }}
            >
              <span className="menu-check">{e.checked ? '✓' : ''}</span>
              <span className="menu-label">{e.label}</span>
              {e.hint && <span className="menu-hint">{e.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Barre supérieure unique : identité, menus compacts (Projet, Édition,
 * Affichage, Collaboration, Aide), nom du projet, timecode et actions de session.
 */
export function TopBar() {
  const meta = useEditor((s) => s.snapshot.meta);
  const playhead = useEditor((s) => s.playhead);
  const user = useEditor((s) => s.user);
  const peers = useEditor((s) => s.peers);
  const session = useEditor((s) => s.session);
  const undoManager = useEditor((s) => s.undoManager);
  const updateMeta = useEditor((s) => s.updateMeta);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const createSession = useEditor((s) => s.createSession);
  const leaveSession = useEditor((s) => s.leaveSession);
  const closeSessionForAll = useEditor((s) => s.closeSessionForAll);
  const setUserName = useEditor((s) => s.setUserName);
  const goHome = useEditor((s) => s.goHome);
  const setJoinDialogOpen = useEditor((s) => s.setJoinDialogOpen);
  const page = useEditor((s) => s.page);
  const setPage = useEditor((s) => s.setPage);
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const snap = useEditor((s) => s.snap);
  const setSnap = useEditor((s) => s.setSnap);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const hostAutoShown = useRef<string | null>(null);

  const snapshot = useEditor((s) => s.snapshot);
  const canUndo = useMemo(() => undoManager.canUndo(), [undoManager, snapshot]);
  const canRedo = useMemo(() => undoManager.canRedo(), [undoManager, snapshot]);

  // À la création d'une session, l'hôte voit immédiatement le code à transmettre.
  useEffect(() => {
    if (session.status === 'connected' && session.isHost && session.roomId && hostAutoShown.current !== session.roomId) {
      hostAutoShown.current = session.roomId;
      setDialogOpen(true);
    }
  }, [session.status, session.isHost, session.roomId]);

  // Échap ferme menus et modales ; le bouton Aide de la barre du bas ouvre l'aide.
  useEffect(() => {
    const closeAll = () => { setOpenMenu(null); setDialogOpen(false); setHelpOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeAll(); };
    const onHelp = () => setHelpOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('openreel:escape', closeAll as EventListener);
    window.addEventListener('openreel:help', onHelp as EventListener);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('openreel:escape', closeAll as EventListener);
      window.removeEventListener('openreel:help', onHelp as EventListener);
    };
  }, []);

  const copyInvite = async () => {
    if (!session.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(session.inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const copySessionCode = async () => {
    if (!session.roomId) return;
    try {
      await navigator.clipboard.writeText(session.roomId);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setCopiedCode(false);
    }
  };

  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    } catch { /* plein écran refusé */ }
  };

  const menus: Array<{ label: string; entries: MenuEntry[] }> = [
    {
      label: 'Projet',
      entries: [
        { label: 'Gestionnaire de projets', hint: 'Accueil', onClick: goHome },
        { label: 'Renommer le projet…', onClick: () => setEditingName(true) },
        { separator: true },
        { label: 'Enregistrer', hint: 'auto', onClick: () => useEditor.getState().saveCurrentProject() },
        { separator: true },
        ...(session.status === 'connected'
          ? [
              { label: 'Fermer la session pour tous…', danger: true, onClick: () => { if (session.isHost) void closeSessionForAll(); else leaveSession(); } } as MenuEntry,
              { label: 'Quitter la session', onClick: leaveSession } as MenuEntry,
            ]
          : []),
      ],
    },
    {
      label: 'Édition',
      entries: [
        { label: 'Annuler', hint: 'Ctrl+Z', disabled: !canUndo, onClick: undo },
        { label: 'Rétablir', hint: 'Ctrl+Y', disabled: !canRedo, onClick: redo },
        { separator: true },
        { label: 'Outil sélection', hint: 'V', checked: tool === 'select', onClick: () => setTool('select') },
        { label: 'Outil lame', hint: 'B', checked: tool === 'blade', onClick: () => setTool('blade') },
        { separator: true },
        { label: 'Magnétisme', checked: snap, onClick: () => setSnap(!snap) },
      ],
    },
    {
      label: 'Affichage',
      entries: [
        { label: 'Média', hint: '1', checked: page === 'media', onClick: () => setPage('media') },
        { label: 'Montage', hint: '2', checked: page === 'edit', onClick: () => setPage('edit') },
        { label: 'Étalonnage', hint: '3', checked: page === 'color', onClick: () => setPage('color') },
        { label: 'Fairlight', hint: '4', checked: page === 'fairlight', onClick: () => setPage('fairlight') },
        { label: 'Livraison', hint: '5', checked: page === 'deliver', onClick: () => setPage('deliver') },
        { separator: true },
        { label: 'Plein écran', onClick: toggleFullscreen },
      ],
    },
    {
      label: 'Collaboration',
      entries: session.status === 'connected'
        ? [
            { label: 'Afficher le code de session', onClick: () => setDialogOpen(true) },
            { label: 'Copier le code', hint: session.roomId || '', onClick: () => void copySessionCode() },
            { separator: true },
            { label: session.isHost ? 'Fermer la session pour tous' : 'Quitter la session', danger: session.isHost, onClick: () => { if (session.isHost) void closeSessionForAll(); else leaveSession(); } },
          ]
        : [
            { label: 'Créer une session collaborative', hint: 'hôte', disabled: session.status === 'connecting', onClick: () => void createSession() },
            { label: 'Rejoindre avec un code…', hint: 'invité', onClick: () => { goHome(); setJoinDialogOpen(true); } },
          ],
    },
    {
      label: 'Aide',
      entries: [
        { label: 'Raccourcis clavier', hint: '?', onClick: () => setHelpOpen(true) },
        { label: 'À propos d\'OpenReel Studio', onClick: () => setHelpOpen(true) },
      ],
    },
  ];

  const cycleMenu = (dir: 1 | -1) => {
    if (!openMenu) return;
    const idx = menus.findIndex((m) => m.label === openMenu);
    const next = menus[(idx + dir + menus.length) % menus.length];
    setOpenMenu(next.label);
  };

  return (
    <header className="topbar">
      <div className="topbar-main">
        <div className="brand">
          <span className="brand-logo" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="24" height="24">
              <defs>
                <linearGradient id="orBrandGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#ffa64d" />
                  <stop offset="0.6" stopColor="#ff5f2e" />
                  <stop offset="1" stopColor="#d946ef" />
                </linearGradient>
              </defs>
              <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#orBrandGrad)" />
              <circle cx="16" cy="16" r="8.5" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="1.7" />
              <circle cx="16" cy="16" r="2.8" fill="#fff" />
            </svg>
          </span>
          <strong>OpenReel</strong>
          <span className="brand-sub">Studio</span>
        </div>

        <nav
          className="menubar"
          aria-label="Menu principal"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') { e.preventDefault(); cycleMenu(1); }
            if (e.key === 'ArrowLeft') { e.preventDefault(); cycleMenu(-1); }
          }}
        >
          {menus.map((m) => (
            <Menu
              key={m.label}
              label={m.label}
              entries={m.entries}
              open={openMenu === m.label}
              onToggle={() => setOpenMenu(openMenu === m.label ? null : m.label)}
              onHover={() => { if (openMenu && openMenu !== m.label) setOpenMenu(m.label); }}
              onClose={() => setOpenMenu(null)}
            />
          ))}
        </nav>

        <div className="topbar-center">
          <div className="project-name">
            {editingName ? (
              <input
                autoFocus
                value={meta.name}
                onChange={(e) => updateMeta({ name: e.target.value })}
                onBlur={() => setEditingName(false)}
                onKeyDown={(e) => e.key === 'Enter' && setEditingName(false)}
              />
            ) : (
              <button type="button" className="ghost-text" title="Renommer le projet" onClick={() => setEditingName(true)}>
                {meta.name}
              </button>
            )}
            <span className="meta-chip">{meta.width}×{meta.height}</span>
            <span className="meta-chip">{meta.fps} i/s</span>
          </div>
        </div>

        <div className="timecode" title="Timecode de la tête de lecture">{formatTimecode(playhead, meta.fps, true)}</div>

        <div className="topbar-actions">
          <button type="button" className="icon-btn topbar-ic" disabled={!canUndo} onClick={undo} title="Annuler (Ctrl+Z)" aria-label="Annuler">
            <IconUndo size={16} />
          </button>
          <button type="button" className="icon-btn topbar-ic" disabled={!canRedo} onClick={redo} title="Rétablir (Ctrl+Y)" aria-label="Rétablir">
            <IconRedo size={16} />
          </button>

          <label className="user-name" title="Votre nom visible par les autres monteurs">
            <span className="user-dot" style={{ background: user.color }} />
            <input
              value={user.name}
              onChange={(e) => setUserName(e.target.value)}
              maxLength={28}
              aria-label="Votre nom"
            />
          </label>

          {session.status === 'connected' && (
            <>
              <button type="button" className="peers" onClick={() => setDialogOpen(true)} title="Participants et code de session">
                <span className="peer self" style={{ background: user.color }} title={`${user.name} (vous)`}>
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                {peers.map((p) => (
                  <span key={p.id} className="peer" style={{ background: p.color }} title={p.name}>
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                ))}
                <Pill tone="ok">● en direct</Pill>
              </button>
              <Btn small onClick={() => setDialogOpen(true)} title="Afficher le code et le lien d'invitation"><IconLink size={14} /> Code</Btn>
            </>
          )}

          {session.status === 'idle' && (
            <Btn small variant="primary" onClick={() => void createSession()} title="Créer une salle sur le serveur de synchronisation et obtenir un code de session">
              <IconLink size={14} /> Collaborer
            </Btn>
          )}

          {session.status === 'error' && (
            <>
              <Pill tone="error">session indisponible</Pill>
              <Btn small variant="primary" onClick={() => void createSession()}>Réessayer</Btn>
            </>
          )}
        </div>
      </div>
      {openMenu && <div className="menu-backdrop" onClick={() => setOpenMenu(null)} />}

      {dialogOpen && session.status === 'connected' && (
        <div className="modal-backdrop" onClick={() => setDialogOpen(false)}>
          <div className="modal session-modal" onClick={(e) => e.stopPropagation()}>
            <div className="session-modal-head">
              <Pill tone="ok">● session en direct</Pill>
              <span className="muted small">{session.isHost ? 'Vous hébergez la session' : 'Vous êtes connecté à la session'}</span>
            </div>
            <h2>Code de session</h2>
            <p className="muted">
              Donnez ce code aux monteurs qui doivent vous rejoindre : ils l'entrent dans « Rejoindre une collaboration ».
              Ils chargent ensuite leurs propres copies des rushs (mêmes noms de fichiers). Seules la timeline et les curseurs sont synchronisées.
            </p>
            <div className="session-code-big" aria-label="Code de session">{session.roomId}</div>
            <div className="session-modal-actions">
              <Btn variant="primary" onClick={() => void copySessionCode()}>{copiedCode ? 'Code copié ✓' : 'Copier le code'}</Btn>
              <Btn onClick={() => void copyInvite()}>{copied ? 'Lien copié ✓' : "Copier le lien d'invitation"}</Btn>
            </div>
            <h3>Participants ({peers.length + 1})</h3>
            <ul className="peer-list">
              <li><span className="user-dot" style={{ background: user.color }} /> {user.name} (vous{session.isHost ? ', hôte' : ''})</li>
              {peers.map((p) => (
                <li key={p.id}>
                  <span className="user-dot" style={{ background: p.color }} /> {p.name}
                  {p.cursor?.time != null && <span className="muted"> · lecture à {formatTimecode(p.cursor.time, meta.fps)}</span>}
                </li>
              ))}
            </ul>
            <div className="modal-actions">
              {session.isHost && (
                <Btn variant="danger" onClick={() => { void closeSessionForAll().then(() => setDialogOpen(false)); }}>
                  Fermer la session pour tous
                </Btn>
              )}
              <Btn onClick={() => { leaveSession(); setDialogOpen(false); }}>Quitter la session</Btn>
              <Btn variant="primary" onClick={() => setDialogOpen(false)}>Continuer le montage</Btn>
            </div>
          </div>
        </div>
      )}

      {helpOpen && (
        <div className="modal-backdrop" onClick={() => setHelpOpen(false)}>
          <div className="modal help-modal" onClick={(e) => e.stopPropagation()}>
            <h2>OpenReel Studio</h2>
            <p className="muted">Monteur vidéo collaboratif open-source (MIT) inspiré de DaVinci Resolve : rendu WebGL, audio WebAudio, export ffmpeg.wasm et synchronisation Yjs. Vos médias restent locaux.</p>
            <h3>Raccourcis clavier</h3>
            <ul className="shortcut-list">
              <li><kbd>Espace</kbd><span>Lecture / pause</span></li>
              <li><kbd>V</kbd> / <kbd>A</kbd><span>Outil sélection</span></li>
              <li><kbd>B</kbd><span>Outil lame (couper au clic)</span></li>
              <li><kbd>Suppr</kbd><span>Supprimer le clip sélectionné</span></li>
              <li><kbd>←</kbd> / <kbd>→</kbd><span>Image par image (Maj : 1 seconde)</span></li>
              <li><kbd>Début</kbd> / <kbd>Fin</kbd><span>Début / fin de la timeline</span></li>
              <li><kbd>1</kbd> … <kbd>5</kbd><span>Changer de page (Média → Livraison)</span></li>
              <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd><span>Annuler / rétablir</span></li>
            </ul>
            <div className="modal-actions">
              <Btn variant="primary" onClick={() => setHelpOpen(false)}>Fermer</Btn>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
