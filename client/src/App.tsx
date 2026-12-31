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
import { IconFilm, IconScissors, IconColor, IconWave, IconArrowUp, IconExport, IconFullscreen, IconHelp } from './components/Icons';

const PAGES: Array<{ id: EditorPage; label: string; title: string; accent: string; Icon: (p: { size?: number }) => JSX.Element }> = [
  { id: 'media', label: 'Média', title: 'Rushs locaux, pool du projet, import Resolve', accent: '#4ea1ff', Icon: IconFilm },
  { id: 'edit', label: 'Montage', title: 'Timeline multipiste, lame, aimant, inspecteur', accent: '#ff7a1a', Icon: IconScissors },
  { id: 'color', label: 'Étalonnage', title: 'Roues Lift/Gamma/Gain, courbes RVB, oscilloscopes', accent: '#7c8cff', Icon: IconColor },
  { id: 'fairlight', label: 'Fairlight', title: 'Mixeur audio, pan, EQ 3 bandes', accent: '#2ecc71', Icon: IconWave },
  { id: 'deliver', label: 'Livraison', title: 'Rendu ffmpeg.wasm et exports pour DaVinci Resolve', accent: '#ffb020', Icon: IconArrowUp },
];

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function toggleFullscreen(): void {
  try {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  } catch { /* plein écran refusé */ }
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
      if (e.key === 'Escape') {
        // Échap ferme les menus et modales ouverts (les composants concernés écoutent aussi).
        window.dispatchEvent(new CustomEvent('openreel:escape'));
        return;
      }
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
        <span className="tabs-logo" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="22" height="22">
            <defs>
              <linearGradient id="orTabsGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#ffa64d" />
                <stop offset="0.6" stopColor="#ff5f2e" />
                <stop offset="1" stopColor="#d946ef" />
              </linearGradient>
            </defs>
            <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#orTabsGrad)" />
            <circle cx="16" cy="16" r="8.5" fill="none" stroke="rgba(255,255,255,.9)" strokeWidth="1.7" />
            <circle cx="16" cy="16" r="2.8" fill="#fff" />
          </svg>
        </span>
        <div className="tabs-center">
          {PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`page-tab ${page === p.id ? 'active' : ''}`}
              style={{ ['--page-accent' as string]: p.accent } as React.CSSProperties}
              title={p.title}
              onClick={() => setPage(p.id)}
            >
              <span className="page-icon"><p.Icon size={19} /></span>
              <span className="page-label">{p.label}</span>
            </button>
          ))}
        </div>
        <div className="tabs-actions">
          <button type="button" className="tab-action" onClick={() => setPage('deliver')} title="Aller à la page Livraison">
            <IconExport size={15} /> <span>Exporter</span>
          </button>
          <button type="button" className="tab-action icon" onClick={toggleFullscreen} title="Plein écran" aria-label="Plein écran">
            <IconFullscreen size={16} />
          </button>
          <button type="button" className="tab-action icon" onClick={() => window.dispatchEvent(new CustomEvent('openreel:help'))} title="Raccourcis clavier et aide" aria-label="Aide">
            <IconHelp size={16} />
          </button>
        </div>
      </nav>

      {overlays}
    </div>
  );
}
