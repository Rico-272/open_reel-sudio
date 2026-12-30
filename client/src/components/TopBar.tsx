import React, { useMemo, useState } from 'react';
import { useEditor } from '../store/useEditor';
import { formatTimecode } from '../utils/format';
import { Btn, Pill } from './controls';

/**
 * Barre supérieure : identité du projet, timecode, historique, session.
 * Le bouton « Créer une session collaborative » appelle le serveur Render
 * (cold start géré par l'écran de chargement global).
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
  const [dialogOpen, setDialogOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editingName, setEditingName] = useState(false);

  const canUndo = useMemo(() => undoManager.canUndo(), [undoManager, useEditor((s) => s.snapshot)]);
  const canRedo = useMemo(() => undoManager.canRedo(), [undoManager, useEditor((s) => s.snapshot)]);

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

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-dot" />
        <strong>OpenReel</strong>
        <span className="brand-sub">Studio</span>
      </div>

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

      <div className="timecode">{formatTimecode(playhead, meta.fps, true)}</div>

      <div className="topbar-actions">
        <Btn small variant="ghost" disabled={!canUndo} onClick={undo} title="Annuler (Ctrl+Z)">↶ Annuler</Btn>
        <Btn small variant="ghost" disabled={!canRedo} onClick={redo} title="Rétablir (Ctrl+Y)">↷ Rétablir</Btn>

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
            <button type="button" className="peers" onClick={() => setDialogOpen(true)} title="Participants">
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
            <Btn small onClick={() => setDialogOpen(true)}>Lien d’invitation</Btn>
          </>
        )}

        {session.status === 'idle' && (
          <Btn small variant="primary" onClick={() => void createSession()} title="Créer une salle sur le serveur de synchronisation">
            Créer une session collaborative
          </Btn>
        )}

        {session.status === 'error' && (
          <>
            <Pill tone="error">session indisponible</Pill>
            <Btn small variant="primary" onClick={() => void createSession()}>Réessayer</Btn>
          </>
        )}
      </div>

      {dialogOpen && session.status === 'connected' && (
        <div className="modal-backdrop" onClick={() => setDialogOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Session collaborative</h2>
            <p className="muted">
              Salle <code>{session.roomId}</code> — les monteurs rejoignent avec ce lien, puis chargent leurs propres
              copies des rushs (même nom de fichier). Seules la timeline et les curseurs sont synchronisées.
            </p>
            <div className="invite-row">
              <input readOnly value={session.inviteUrl || ''} onFocus={(e) => e.currentTarget.select()} />
              <Btn variant="primary" onClick={() => void copyInvite()}>{copied ? 'Lien copié ✓' : 'Copier le lien'}</Btn>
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
                  Fermer la salle pour tous
                </Btn>
              )}
              <Btn onClick={() => { leaveSession(); setDialogOpen(false); }}>Quitter la session</Btn>
              <Btn variant="primary" onClick={() => setDialogOpen(false)}>Continuer le montage</Btn>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
