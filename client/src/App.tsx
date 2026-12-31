import React, { useEffect } from 'react';
import type { EditorPage } from './types/project';
import { useEditor } from './store/useEditor';
import { audioEngine } from './engine/AudioEngine';
import { TopBar } from './components/TopBar';
import { HomePage } from './components/HomePage';
import { MediaPage } from './components/MediaPage';
import { EditPage } from './components/EditPage';
import { ColorPage } from './components/ColorPage';
import { FairlightPage } from './components/FairlightPage';
import { DeliverPage } from './components/DeliverPage';
import { togglePlayback } from './components/Viewer';
import { Btn } from './components/controls';

const PAGES: Array<{ id: EditorPage; label: string; icon: string; title: string }> = [
  { id: 'media', label: 'Média', icon: '▤', title: 'Rushs locaux, pool du projet, import Resolve' },
  { id: 'edit', label: 'Montage', icon: '✂', title: 'Timeline multipiste, lame, aimant, inspecteur' },
  { id: 'color', label: 'Étalonnage', icon: '◐', title: 'Roues Lift/Gamma/Gain, courbes RVB, oscilloscopes' },
  { id: 'fairlight', label: 'Fairlight', icon: '♪', title: 'Mixeur audio, pan, EQ 3 bandes' },
  { id: 'deliver', label: 'Livraison', icon: '⬆', title: 'Rendu ffmpeg.wasm et exports pour DaVinci Resolve' },
];

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/** Écran de chargement pendant le réveil de Render (cold start) ou la connexion. */
function ColdStartOverlay() {
  const session = useEditor((s) => s.session);
  const leaveSession = useEditor((s) => s.leaveSession);
  const isHostPending = !session.roomId;
  return (
    <div className="overlay">
      <div className="overlay-card">
        <div className="spinner" />
        <h2>{isHostPending ? 'Création de la session collaborative' : 'Connexion à la session'}</h2>
        <p className="overlay-phase">{session.phase || 'Veuillez patienter…'}</p>
        <ul className="overlay-steps">
          <li>Le serveur de synchronisation Render (offre gratuite) s’endort après inactivité : le premier appel peut prendre 30 à 60 s. Les suivants sont immédiats.</li>
          <li>Seuls la timeline (JSON/CRDT Yjs) et les curseurs transitent. Vos vidéos ne sont jamais envoyées.</li>
          <li>L’écran se fermera tout seul dès que la salle sera prête{isHostPending ? ' et affichera le code de session à partager' : ''}.</li>
        </ul>
        <Btn variant="ghost" onClick={leaveSession}>Annuler</Btn>
      </div>
    </div>
  );
}

export default function App() {
  const screen = useEditor((s) => s.screen);
  const page = useEditor((s) => s.page);
  const setPage = useEditor((s) => s.setPage);
  const session = useEditor((s) => s.session);

  // Raccourcis clavier globaux (hors champs de saisie, uniquement dans l'éditeur).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const st = useEditor.getState();
      if (st.screen !== 'studio') return;
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo(); else st.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); return; }
      if (mod) return;

      if (['1', '2', '3', '4', '5'].includes(e.key)) {
        st.setPage(PAGES[Number(e.key) - 1].id);
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          void togglePlayback();
          break;
        case 'b':
        case 'B':
          st.setTool('blade');
          break;
        case 'v':
        case 'V':
        case 'a':
        case 'A':
          st.setTool('select');
          break;
        case 'Delete':
        case 'Backspace':
          if (st.selectedClipId) { e.preventDefault(); st.removeClip(st.selectedClipId); }
          break;
        case 'ArrowLeft': {
          e.preventDefault();
          const step = e.shiftKey ? 1 : 1 / st.snapshot.meta.fps;
          const t = Math.max(0, st.playhead - step);
          st.setPlayhead(t);
          audioEngine.seek(st.snapshot, t);
          break;
        }
        case 'ArrowRight': {
          e.preventDefault();
          const step = e.shiftKey ? 1 : 1 / st.snapshot.meta.fps;
          const t = Math.min(Math.max(0, st.duration), st.playhead + step);
          st.setPlayhead(t);
          audioEngine.seek(st.snapshot, t);
          break;
        }
        case 'Home':
          e.preventDefault();
          st.setPlayhead(0);
          audioEngine.seek(st.snapshot, 0);
          break;
        case 'End':
          e.preventDefault();
          st.setPlayhead(st.duration);
          audioEngine.seek(st.snapshot, st.duration);
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const renderPage = () => {
    switch (page) {
      case 'media': return <MediaPage />;
      case 'edit': return <EditPage />;
      case 'color': return <ColorPage />;
      case 'fairlight': return <FairlightPage />;
      case 'deliver': return <DeliverPage />;
      default: return null;
    }
  };

  const overlays = (
    <>
      {session.status === 'connecting' && <ColdStartOverlay />}
      {session.status === 'error' && session.error && (
        <div className="toast error" role="alert">
          <span>Session : {session.error}</span>
          <button type="button" className="toast-close" onClick={() => useEditor.setState((s) => ({ session: { ...s.session, status: s.session.roomId ? 'idle' : 'error', error: null } }))}>Fermer</button>
        </div>
      )}
    </>
  );

  if (screen === 'home') {
    return (
      <div className="app app-home">
        <HomePage />
        {overlays}
      </div>
    );
  }

  return (
    <div className="app">
      <TopBar />
      <main className="app-main">{renderPage()}</main>

      <nav className="page-tabs" aria-label="Pages de travail">
        {PAGES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`page-tab ${page === p.id ? 'active' : ''}`}
            title={p.title}
            onClick={() => setPage(p.id)}
          >
            <span className="page-icon">{p.icon}</span>
            <span className="page-label">{p.label}</span>
          </button>
        ))}
        <span className="tabs-hint muted">Espace : lecture · B : lame · V : sélection · Suppr : supprimer le clip · Ctrl+Z : annuler</span>
      </nav>

      {overlays}
    </div>
  );
}
