/**
 * Store Zustand d'OpenReel Studio.
 * ---------------------------------
 * Le document Yjs est la source de vérité ; le store n'en garde qu'un
 * snapshot immuable (snapshot) relu à chaque transaction, plus l'état d'UI
 * local (page active, tête de lecture, zoom, outil, sélection).
 *
 * Toutes les modifications passent par les actions ci-dessous → fonctions de
 * collab/doc.ts → transaction Yjs. En session, le WebSocket Render diffuse la
 * transaction et les autres moniteurs voient le changement instantanément.
 */
import { create } from 'zustand';
import * as Y from 'yjs';
import type { WebsocketProvider } from 'y-websocket';
import type {
  Clip,
  EditorPage,
  Grade,
  Keyframe,
  MediaAsset,
  PeerCursor,
  PeerUser,
  ProjectMeta,
  ProjectSnapshot,
  Track,
  TrackKind,
  Transform,
} from '../types/project';
import * as docApi from '../collab/doc';
import { LOCAL_ORIGIN, readSnapshot, snapshotDuration } from '../collab/doc';
import {
  DEFAULT_SERVER_URL,
  buildInviteUrl,
  closeRoomOnServer,
  connectToRoom,
  createRoomOnServer,
  loadLocalUser,
  publishCursor,
  readInviteFromUrl,
  readPeers,
  saveLocalUser,
  type LocalUser,
  type RoomConnection,
  type SessionInfo,
} from '../collab/session';
import { applyImportedTimeline, type ImportedTimeline } from '../utils/resolveParser';
import { colorFromString } from '../utils/format';

export type Tool = 'select' | 'blade';

export interface SessionState {
  status: 'idle' | 'connecting' | 'connected' | 'error';
  phase: string; // message affiché pendant le réveil Render
  roomId: string | null;
  inviteUrl: string | null;
  isHost: boolean;
  error: string | null;
  /** Fin de vie de la salle (epoch ms) renvoyée par le serveur. */
  expiresAt: number | null;
}

export interface EditorState {
  doc: Y.Doc;
  snapshot: ProjectSnapshot;
  undoManager: Y.UndoManager;
  duration: number;

  // --- UI locale (non partagée) ---
  page: EditorPage;
  playhead: number;
  playing: boolean;
  zoom: number; // pixels par seconde sur la timeline
  tool: Tool;
  snap: boolean;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  selectedMediaId: string | null;
  user: LocalUser;
  peers: PeerUser[];
  session: SessionState;

  // --- UI ---
  setPage(page: EditorPage): void;
  setPlayhead(time: number): void;
  setPlaying(playing: boolean): void;
  setZoom(zoom: number): void;
  setTool(tool: Tool): void;
  setSnap(snap: boolean): void;
  selectClip(clipId: string | null): void;
  selectTrack(trackId: string | null): void;
  selectMedia(mediaId: string | null): void;
  setUserName(name: string): void;

  // --- Projet ---
  updateMeta(patch: Partial<ProjectMeta>): void;

  // --- Pistes ---
  addTrack(kind: TrackKind): string;
  removeTrack(trackId: string): void;
  updateTrack(trackId: string, patch: Partial<Pick<Track, 'name' | 'muted' | 'hidden' | 'locked' | 'volume' | 'pan' | 'eq'>>): void;

  // --- Médias ---
  addMedia(assets: MediaAsset[]): void;
  removeMedia(mediaId: string): void;

  // --- Clips ---
  addClipFromMedia(trackId: string, mediaId: string, atTime?: number): string | null;
  updateClip(clipId: string, patch: Partial<Clip>): void;
  removeClip(clipId: string): void;
  moveClip(clipId: string, start: number, trackId?: string): void;
  trimClip(clipId: string, edge: 'start' | 'end', newTime: number): void;
  splitClip(clipId: string, time: number): string | null;
  duplicateClip(clipId: string): string | null;
  setClipGrade(clipId: string, grade: Grade): void;
  setClipTransform(clipId: string, transform: Partial<Transform>): void;
  addKeyframe(clipId: string, kf: Omit<Keyframe, 'id'>): string | null;
  removeKeyframe(clipId: string, keyframeId: string): void;

  // --- Historique ---
  undo(): void;
  redo(): void;

  // --- Import / export ---
  importTimeline(imported: ImportedTimeline, mode: 'replace' | 'append'): { addedClips: number; createdMedia: number; warnings: string[] };

  // --- Session collaborative ---
  createSession(): Promise<void>;
  joinSession(roomId: string, serverUrl: string): Promise<void>;
  joinFromUrl(): Promise<boolean>;
  leaveSession(): void;
  closeSessionForAll(): Promise<void>;
  setCursor(cursor: PeerCursor): void;
}

/* ------------------------------------------------------------------ */
/* Initialisation                                                     */
/* ------------------------------------------------------------------ */

const doc = docApi.createProjectDoc();
docApi.seedDocIfEmpty(doc);

const undoManager = new Y.UndoManager(
  [doc.getMap('meta'), doc.getArray('media'), doc.getArray('tracks')],
  { trackedOrigins: new Set([LOCAL_ORIGIN]), captureTimeout: 600 },
);

let connection: RoomConnection | null = null;
let sessionInfo: SessionInfo | null = null;

const idleSession: SessionState = {
  status: 'idle',
  phase: '',
  roomId: null,
  inviteUrl: null,
  isHost: false,
  error: null,
  expiresAt: null,
};

export const useEditor = create<EditorState>((set, get) => ({
  doc,
  snapshot: readSnapshot(doc),
  undoManager,
  duration: snapshotDuration(readSnapshot(doc)),

  page: 'media',
  playhead: 0,
  playing: false,
  zoom: 60,
  tool: 'select',
  snap: true,
  selectedClipId: null,
  selectedTrackId: null,
  selectedMediaId: null,
  user: loadLocalUser(),
  peers: [],
  session: idleSession,

  /* ---------------- UI ---------------- */
  setPage: (page) => set({ page }),
  setPlayhead: (time) => set({ playhead: Math.max(0, time) }),
  setPlaying: (playing) => set({ playing }),
  setZoom: (zoom) => set({ zoom: Math.min(400, Math.max(8, zoom)) }),
  setTool: (tool) => set({ tool }),
  setSnap: (snap) => set({ snap }),
  selectClip: (selectedClipId) => set({ selectedClipId }),
  selectTrack: (selectedTrackId) => set({ selectedTrackId }),
  selectMedia: (selectedMediaId) => set({ selectedMediaId }),
  setUserName: (name) => {
    const user = { ...get().user, name: name.trim() || 'Monteur', color: colorFromString(get().user.id) };
    saveLocalUser(user);
    set({ user });
    if (connection) {
      connection.awareness.setLocalStateField('user', { id: user.id, name: user.name, color: user.color });
    }
  },

  /* ---------------- Projet ---------------- */
  updateMeta: (patch) => docApi.setMeta(doc, patch),

  /* ---------------- Pistes ---------------- */
  addTrack: (kind) => docApi.addTrack(doc, kind),
  removeTrack: (trackId) => docApi.removeTrack(doc, trackId),
  updateTrack: (trackId, patch) => docApi.updateTrack(doc, trackId, patch),

  /* ---------------- Médias ---------------- */
  addMedia: (assets) => docApi.addMediaAssets(doc, assets),
  removeMedia: (mediaId) => docApi.removeMediaAsset(doc, mediaId),

  /* ---------------- Clips ---------------- */
  addClipFromMedia: (trackId, mediaId, atTime) => {
    const snap = get().snapshot;
    const media = snap.media.find((m) => m.id === mediaId);
    if (!media) return null;
    const track = snap.tracks.find((t) => t.id === trackId);
    if (!track) return null;
    let start = atTime;
    if (start === undefined) {
      const end = track.clips.reduce((mx, c) => Math.max(mx, c.start + c.duration), 0);
      start = end;
    }
    const id = docApi.addClipFromMedia(doc, { trackId, media, start });
    if (id) set({ selectedClipId: id, selectedTrackId: trackId });
    return id;
  },
  updateClip: (clipId, patch) => docApi.updateClip(doc, clipId, patch),
  removeClip: (clipId) => {
    docApi.removeClip(doc, clipId);
    if (get().selectedClipId === clipId) set({ selectedClipId: null });
  },
  moveClip: (clipId, start, trackId) => docApi.moveClip(doc, clipId, start, trackId),
  trimClip: (clipId, edge, newTime) => docApi.trimClip(doc, clipId, edge, newTime),
  splitClip: (clipId, time) => docApi.splitClipAt(doc, clipId, time),
  duplicateClip: (clipId) => docApi.duplicateClip(doc, clipId),
  setClipGrade: (clipId, grade) => docApi.updateClip(doc, clipId, { grade }),
  setClipTransform: (clipId, transform) => {
    const loc = docApi.locateClip(doc, clipId);
    if (!loc) return;
    const current = docApi.mapToClip(loc.clipMap).transform;
    docApi.updateClip(doc, clipId, { transform: { ...current, ...transform } });
  },
  addKeyframe: (clipId, kf) => docApi.addKeyframe(doc, clipId, kf),
  removeKeyframe: (clipId, keyframeId) => docApi.removeKeyframe(doc, clipId, keyframeId),

  /* ---------------- Historique ---------------- */
  undo: () => {
    undoManager.undo();
    set({ snapshot: readSnapshot(doc), duration: snapshotDuration(readSnapshot(doc)) });
  },
  redo: () => {
    undoManager.redo();
    set({ snapshot: readSnapshot(doc), duration: snapshotDuration(readSnapshot(doc)) });
  },

  /* ---------------- Import ---------------- */
  importTimeline: (imported, mode) => {
    const current = get().snapshot;
    const result = applyImportedTimeline(current, imported, { mode });
    docApi.replaceProject(doc, result.project);
    set({ snapshot: readSnapshot(doc), selectedClipId: null });
    return { addedClips: result.addedClips, createdMedia: result.createdMedia, warnings: result.warnings };
  },

  /* ---------------- Session ---------------- */
  createSession: async () => {
    if (get().session.status === 'connecting') return;
    set({ session: { ...idleSession, status: 'connecting', phase: 'Préparation…' } });
    try {
      const info = await createRoomOnServer(DEFAULT_SERVER_URL, get().snapshot.meta.name, (phase, detail) => {
        set((s) => ({ session: { ...s.session, phase: detail || (phase === 'creating' ? 'Création de la salle…' : 'Réveil du serveur…') } }));
      });
      sessionInfo = info;
      openConnection(info.roomId, DEFAULT_SERVER_URL, true, info);
    } catch (err) {
      set((s) => ({ session: { ...s.session, status: 'error', error: (err as Error).message || 'Échec de création.' } }));
    }
  },

  joinSession: async (roomId, serverUrl) => {
    if (get().session.status === 'connecting') return;
    set({ session: { ...idleSession, status: 'connecting', phase: 'Connexion à la salle…' } });
    try {
      openConnection(roomId, serverUrl, false, null);
    } catch (err) {
      set((s) => ({ session: { ...s.session, status: 'error', error: (err as Error).message || 'Connexion impossible.' } }));
    }
  },

  joinFromUrl: async () => {
    const invite = readInviteFromUrl();
    if (!invite) return false;
    await get().joinSession(invite.roomId, invite.serverUrl);
    return true;
  },

  leaveSession: () => {
    if (connection) {
      connection.destroy();
      connection = null;
    }
    sessionInfo = null;
    set({ session: idleSession, peers: [] });
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('room');
      url.searchParams.delete('s');
      window.history.replaceState({}, '', url.toString());
    } catch { /* ignore */ }
  },

  closeSessionForAll: async () => {
    if (!sessionInfo?.hostToken) return;
    await closeRoomOnServer(sessionInfo.wsUrl.replace(/^ws/, 'http').replace(/\/[^/]*$/, ''), sessionInfo.roomId, sessionInfo.hostToken);
    get().leaveSession();
  },

  setCursor: (cursor) => {
    if (connection) publishCursor(connection.awareness, cursor);
  },
}));

/* ------------------------------------------------------------------ */
/* Connexion WebSocket + abonnements                                   */
/* ------------------------------------------------------------------ */

function openConnection(roomId: string, serverUrl: string, isHost: boolean, info: SessionInfo | null): void {
  if (connection) {
    connection.destroy();
    connection = null;
  }
  const user = useEditor.getState().user;
  const conn = connectToRoom(roomId, serverUrl, doc, user);
  connection = conn;

  const inviteUrl = buildInviteUrl(roomId, serverUrl);
  useEditor.setState({
    session: {
      status: 'connecting',
      phase: 'Connexion au serveur de synchronisation…',
      roomId,
      inviteUrl,
      isHost,
      error: null,
      expiresAt: info?.expiresAt ?? sessionInfo?.expiresAt ?? null,
    },
  });

  const provider: WebsocketProvider = conn.provider;
  provider.on('status', (event: { status: string }) => {
    if (event.status === 'connected') {
      useEditor.setState((s) => ({
        session: { ...s.session, status: s.session.status === 'connected' ? 'connected' : 'connecting', phase: 'Synchronisation du document…' },
      }));
    }
  });
  provider.on('sync', (isSynced: boolean) => {
    if (isSynced) {
      useEditor.setState((s) => ({ session: { ...s.session, status: 'connected', phase: '', error: null } }));
    }
  });
  provider.on('connection-close', (event: CloseEvent | null) => {
    if (event && event.code === 4404) {
      useEditor.setState((s) => ({
        session: { ...s.session, status: 'error', error: 'Salle introuvable (expirée ou fermée). Demandez un nouveau lien.' },
      }));
    }
  });
  provider.on('connection-error', () => {
    // Erreur transitoire : le provider retente tout seul. On n'écrase pas un état connecté.
    useEditor.setState((s) => (s.session.status === 'connected' ? s : { session: { ...s.session, status: 'error', error: 'Serveur de synchronisation injoignable. Reconnexion automatique…' } }));
  });

  const refreshPeers = () => {
    useEditor.setState({ peers: readPeers(conn.awareness, useEditor.getState().user.id) });
  };
  conn.awareness.on('change', refreshPeers);
  provider.on('sync', refreshPeers);
  refreshPeers();
}

/* Abonnement principal : toute transaction Yjs (locale ou distante) rafraîchit le snapshot. */
doc.on('update', () => {
  const snapshot = readSnapshot(doc);
  const selected = useEditor.getState().selectedClipId;
  const stillExists = selected ? snapshot.tracks.some((t) => t.clips.some((c) => c.id === selected)) : false;
  useEditor.setState({
    snapshot,
    duration: snapshotDuration(snapshot),
    selectedClipId: stillExists ? selected : null,
  });
});

/* Auto-connexion si l'URL contient ?room=… (lien d'invitation). */
if (typeof window !== 'undefined' && readInviteFromUrl()) {
  setTimeout(() => { void useEditor.getState().joinFromUrl(); }, 50);
}

/* Aides exportées pour les composants. */
export function findClipInSnapshot(snapshot: ProjectSnapshot, clipId: string | null): { clip: Clip; track: Track } | null {
  if (!clipId) return null;
  for (const track of snapshot.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  return null;
}

export function findMediaInSnapshot(snapshot: ProjectSnapshot, mediaId: string): MediaAsset | undefined {
  return snapshot.media.find((m) => m.id === mediaId);
}

export function totalDuration(snapshot: ProjectSnapshot): number {
  return snapshotDuration(snapshot);
}
