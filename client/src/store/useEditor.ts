/**
 * Store Zustand d'OpenReel Studio.
 * ---------------------------------
 * Le document Yjs est la source de vérité ; le store n'en garde qu'un
 * snapshot immuable (snapshot) relu à chaque transaction, plus l'état d'UI
 * local (page active, tête de lecture, zoom, outil, sélection).
 *
 * Le store gère aussi le gestionnaire de projets : chaque projet est
 * sauvegardé dans le stockage local du navigateur (localStorage), et un
 * projet peut être ouvert, créé, dupliqué, renommé ou supprimé. Les médias
 * restent locaux : seul le JSON du projet (timeline, réglages) est conservé.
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
import { createTrack, defaultMeta, uid } from '../utils/defaults';

export type Tool = 'select' | 'blade';
export type AppScreen = 'home' | 'studio';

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

/** Résumé d'un projet affiché dans le gestionnaire de projets. */
export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  clipCount: number;
  mediaCount: number;
  trackCount: number;
}

interface StoredProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  snapshot: ProjectSnapshot;
}

export interface EditorState {
  doc: Y.Doc;
  snapshot: ProjectSnapshot;
  undoManager: Y.UndoManager;
  duration: number;

  // --- Gestionnaire de projets ---
  screen: AppScreen;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  joinDialogOpen: boolean;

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

  // --- Projets ---
  goHome(): void;
  enterStudio(): void;
  setJoinDialogOpen(open: boolean): void;
  createProject(name: string): string;
  openProject(id: string): void;
  deleteProject(id: string): void;
  renameProject(id: string, name: string): void;
  duplicateProject(id: string): string | null;
  saveCurrentProject(): void;

  // --- Projet actif ---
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
  joinByCode(input: string): Promise<boolean>;
  joinFromUrl(): Promise<boolean>;
  leaveSession(): void;
  closeSessionForAll(): Promise<void>;
  setCursor(cursor: PeerCursor): void;
}

/* ------------------------------------------------------------------ */
/* Persistance des projets (localStorage)                              */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = 'openreel:projects:v2';
const ACTIVE_KEY = 'openreel:active-project';

type ProjectStoreMap = Record<string, StoredProject>;

function loadProjectStore(): ProjectStoreMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        const out: ProjectStoreMap = {};
        for (const [id, rec] of Object.entries(parsed as Record<string, StoredProject>)) {
          if (rec && typeof rec === 'object' && rec.snapshot && rec.snapshot.meta) {
            out[id] = rec;
          }
        }
        return out;
      }
    }
  } catch { /* stockage indisponible ou corrompu */ }
  return {};
}

function persistProjectStore(map: ProjectStoreMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch { /* quota dépassé : on garde le projet en mémoire */ }
}

function summarizeProject(rec: StoredProject): ProjectSummary {
  const tracks = rec.snapshot.tracks || [];
  return {
    id: rec.id,
    name: rec.name || rec.snapshot.meta.name || 'Projet sans titre',
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    clipCount: tracks.reduce((n, t) => n + (t.clips ? t.clips.length : 0), 0),
    mediaCount: (rec.snapshot.media || []).length,
    trackCount: tracks.length,
  };
}

function listProjects(map: ProjectStoreMap): ProjectSummary[] {
  return Object.values(map)
    .map(summarizeProject)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Projet vierge : deux pistes (une vidéo, une audio), aucun média. */
function blankSnapshot(name: string, withTracks = true): ProjectSnapshot {
  const meta = defaultMeta();
  meta.name = name.trim() || 'Projet sans titre';
  meta.createdAt = Date.now();
  return {
    meta,
    media: [],
    tracks: withTracks ? [createTrack('video', 1), createTrack('audio', 1)] : [],
  };
}

/* ------------------------------------------------------------------ */
/* Cycle de vie du document Yjs                                        */
/* ------------------------------------------------------------------ */

function makeUndoManager(d: Y.Doc): Y.UndoManager {
  return new Y.UndoManager([d.getMap('meta'), d.getArray('media'), d.getArray('tracks')], {
    trackedOrigins: new Set([LOCAL_ORIGIN]),
    captureTimeout: 600,
  });
}

let projectsStore: ProjectStoreMap = loadProjectStore();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let connection: RoomConnection | null = null;
let sessionInfo: SessionInfo | null = null;

// Projet actif au démarrage : celui mémorisé, sinon le plus récent, sinon un projet neuf.
let bootstrapId: string | null = null;
try { bootstrapId = localStorage.getItem(ACTIVE_KEY); } catch { /* ignore */ }
if (!bootstrapId || !projectsStore[bootstrapId]) {
  const existing = listProjects(projectsStore);
  if (existing.length > 0) {
    bootstrapId = existing[0].id;
  } else {
    bootstrapId = uid('prj');
    const snap0 = blankSnapshot('Mon premier projet');
    projectsStore[bootstrapId] = {
      id: bootstrapId,
      name: snap0.meta.name,
      createdAt: snap0.meta.createdAt,
      updatedAt: Date.now(),
      snapshot: snap0,
    };
    persistProjectStore(projectsStore);
  }
  try { localStorage.setItem(ACTIVE_KEY, bootstrapId); } catch { /* ignore */ }
}

const startDoc = docApi.createProjectDoc();
docApi.replaceProject(startDoc, projectsStore[bootstrapId].snapshot, 'openreel-load');
const startUndo = makeUndoManager(startDoc);
const startSnapshot = readSnapshot(startDoc);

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
  doc: startDoc,
  snapshot: startSnapshot,
  undoManager: startUndo,
  duration: snapshotDuration(startSnapshot),

  screen: 'home',
  projects: listProjects(projectsStore),
  activeProjectId: bootstrapId,
  joinDialogOpen: false,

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

  /* ---------------- Gestionnaire de projets ---------------- */
  goHome: () => {
    get().saveCurrentProject();
    set({ screen: 'home', playing: false, projects: listProjects(projectsStore) });
  },

  enterStudio: () => set({ screen: 'studio' }),
  setJoinDialogOpen: (joinDialogOpen) => set({ joinDialogOpen }),

  saveCurrentProject: () => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const st = get();
    const id = st.activeProjectId;
    if (!id) return;
    const rec = projectsStore[id];
    if (!rec) return;
    rec.snapshot = st.snapshot;
    rec.name = st.snapshot.meta.name || rec.name;
    rec.updatedAt = Date.now();
    persistProjectStore(projectsStore);
    set({ projects: listProjects(projectsStore) });
  },

  createProject: (name) => {
    get().saveCurrentProject();
    if (connection) get().leaveSession();
    const id = uid('prj');
    const snap = blankSnapshot(name);
    projectsStore[id] = { id, name: snap.meta.name, createdAt: snap.meta.createdAt, updatedAt: Date.now(), snapshot: snap };
    persistProjectStore(projectsStore);
    try { localStorage.setItem(ACTIVE_KEY, id); } catch { /* ignore */ }
    swapDoc(snap);
    set({
      activeProjectId: id,
      projects: listProjects(projectsStore),
      screen: 'studio',
      page: 'media',
      session: idleSession,
      peers: [],
    });
    return id;
  },

  openProject: (id) => {
    const rec = projectsStore[id];
    if (!rec) return;
    get().saveCurrentProject();
    if (connection) get().leaveSession();
    try { localStorage.setItem(ACTIVE_KEY, id); } catch { /* ignore */ }
    swapDoc(rec.snapshot);
    set({
      activeProjectId: id,
      projects: listProjects(projectsStore),
      screen: 'studio',
      page: 'media',
      session: idleSession,
      peers: [],
    });
  },

  deleteProject: (id) => {
    const wasActive = get().activeProjectId === id;
    if (wasActive && connection) get().leaveSession();
    delete projectsStore[id];
    if (Object.keys(projectsStore).length === 0) {
      const nid = uid('prj');
      const snap = blankSnapshot('Mon premier projet');
      projectsStore[nid] = { id: nid, name: snap.meta.name, createdAt: snap.meta.createdAt, updatedAt: Date.now(), snapshot: snap };
      if (wasActive) {
        swapDoc(snap);
        set({ activeProjectId: nid });
        try { localStorage.setItem(ACTIVE_KEY, nid); } catch { /* ignore */ }
      }
    } else if (wasActive) {
      const next = listProjects(projectsStore)[0];
      swapDoc(projectsStore[next.id].snapshot);
      set({ activeProjectId: next.id });
      try { localStorage.setItem(ACTIVE_KEY, next.id); } catch { /* ignore */ }
    }
    persistProjectStore(projectsStore);
    set({ projects: listProjects(projectsStore) });
  },

  renameProject: (id, name) => {
    const rec = projectsStore[id];
    const clean = name.trim();
    if (!rec || !clean) return;
    rec.name = clean;
    rec.snapshot.meta.name = clean;
    rec.updatedAt = Date.now();
    persistProjectStore(projectsStore);
    if (get().activeProjectId === id) docApi.setMeta(get().doc, { name: clean });
    set({ projects: listProjects(projectsStore) });
  },

  duplicateProject: (id) => {
    const rec = projectsStore[id];
    if (!rec) return null;
    const copy: StoredProject = JSON.parse(JSON.stringify(rec)) as StoredProject;
    const nid = uid('prj');
    copy.id = nid;
    copy.name = `${rec.name} (copie)`;
    copy.snapshot.meta.name = copy.name;
    copy.createdAt = Date.now();
    copy.updatedAt = Date.now();
    projectsStore[nid] = copy;
    persistProjectStore(projectsStore);
    set({ projects: listProjects(projectsStore) });
    return nid;
  },

  /* ---------------- Projet actif ---------------- */
  updateMeta: (patch) => docApi.setMeta(get().doc, patch),

  /* ---------------- Pistes ---------------- */
  addTrack: (kind) => docApi.addTrack(get().doc, kind),
  removeTrack: (trackId) => docApi.removeTrack(get().doc, trackId),
  updateTrack: (trackId, patch) => docApi.updateTrack(get().doc, trackId, patch),

  /* ---------------- Médias ---------------- */
  addMedia: (assets) => docApi.addMediaAssets(get().doc, assets),
  removeMedia: (mediaId) => docApi.removeMediaAsset(get().doc, mediaId),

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
    const id = docApi.addClipFromMedia(get().doc, { trackId, media, start });
    if (id) set({ selectedClipId: id, selectedTrackId: trackId });
    return id;
  },
  updateClip: (clipId, patch) => docApi.updateClip(get().doc, clipId, patch),
  removeClip: (clipId) => {
    docApi.removeClip(get().doc, clipId);
    if (get().selectedClipId === clipId) set({ selectedClipId: null });
  },
  moveClip: (clipId, start, trackId) => docApi.moveClip(get().doc, clipId, start, trackId),
  trimClip: (clipId, edge, newTime) => docApi.trimClip(get().doc, clipId, edge, newTime),
  splitClip: (clipId, time) => docApi.splitClipAt(get().doc, clipId, time),
  duplicateClip: (clipId) => docApi.duplicateClip(get().doc, clipId),
  setClipGrade: (clipId, grade) => docApi.updateClip(get().doc, clipId, { grade }),
  setClipTransform: (clipId, transform) => {
    const d = get().doc;
    const loc = docApi.locateClip(d, clipId);
    if (!loc) return;
    const current = docApi.mapToClip(loc.clipMap).transform;
    docApi.updateClip(d, clipId, { transform: { ...current, ...transform } });
  },
  addKeyframe: (clipId, kf) => docApi.addKeyframe(get().doc, clipId, kf),
  removeKeyframe: (clipId, keyframeId) => docApi.removeKeyframe(get().doc, clipId, keyframeId),

  /* ---------------- Historique ---------------- */
  undo: () => {
    get().undoManager.undo();
    const snapshot = readSnapshot(get().doc);
    set({ snapshot, duration: snapshotDuration(snapshot) });
  },
  redo: () => {
    get().undoManager.redo();
    const snapshot = readSnapshot(get().doc);
    set({ snapshot, duration: snapshotDuration(snapshot) });
  },

  /* ---------------- Import ---------------- */
  importTimeline: (imported, mode) => {
    const current = get().snapshot;
    const result = applyImportedTimeline(current, imported, { mode });
    docApi.replaceProject(get().doc, result.project);
    set({ snapshot: readSnapshot(get().doc), selectedClipId: null });
    return { addedClips: result.addedClips, createdMedia: result.createdMedia, warnings: result.warnings };
  },

  /* ---------------- Session ---------------- */
  createSession: async () => {
    if (get().session.status === 'connecting') return;
    get().saveCurrentProject();
    set({ screen: 'studio', session: { ...idleSession, status: 'connecting', phase: 'Préparation…' } });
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
    get().saveCurrentProject();
    if (connection) {
      connection.destroy();
      connection = null;
    }
    sessionInfo = null;
    // On repart d'un document local vide : le contenu de la salle remplace tout,
    // et aucun ancien projet local ne vient polluer la timeline partagée.
    const snap = blankSnapshot(`Session ${roomId}`, false);
    const id = uid('prj');
    projectsStore[id] = { id, name: snap.meta.name, createdAt: Date.now(), updatedAt: Date.now(), snapshot: snap };
    persistProjectStore(projectsStore);
    try { localStorage.setItem(ACTIVE_KEY, id); } catch { /* ignore */ }
    swapDoc(snap);
    set({
      activeProjectId: id,
      projects: listProjects(projectsStore),
      screen: 'studio',
      page: 'media',
      joinDialogOpen: false,
      session: { ...idleSession, status: 'connecting', phase: 'Connexion à la session…', roomId, isHost: false },
    });
    try {
      openConnection(roomId, serverUrl, false, null);
    } catch (err) {
      set((s) => ({ session: { ...s.session, status: 'error', error: (err as Error).message || 'Connexion impossible.' } }));
    }
  },

  joinByCode: async (input) => {
    const parsed = parseJoinCode(input);
    if (!parsed) return false;
    await get().joinSession(parsed.roomId, parsed.serverUrl);
    return true;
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
    get().saveCurrentProject();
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
/* Code de session : 12 caractères hexadécimaux, ou lien d'invitation  */
/* ------------------------------------------------------------------ */

export function parseJoinCode(input: string): { roomId: string; serverUrl: string } | null {
  const raw = input.trim();
  if (!raw) return null;
  // Lien d'invitation complet collé par l'utilisateur.
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const room = url.searchParams.get('room');
      if (room) return { roomId: room.trim().toLowerCase(), serverUrl: (url.searchParams.get('s') || DEFAULT_SERVER_URL).replace(/\/+$/, '') };
    } catch { /* pas une URL valide */ }
  }
  const code = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (code.length < 6) return null;
  return { roomId: code, serverUrl: DEFAULT_SERVER_URL };
}

/* ------------------------------------------------------------------ */
/* Connexion WebSocket + abonnements                                   */
/* ------------------------------------------------------------------ */

function openConnection(roomId: string, serverUrl: string, isHost: boolean, info: SessionInfo | null): void {
  if (connection) {
    connection.destroy();
    connection = null;
  }
  const user = useEditor.getState().user;
  const conn = connectToRoom(roomId, serverUrl, useEditor.getState().doc, user);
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
        session: { ...s.session, status: 'error', error: 'Code de session introuvable (salle expirée ou fermée). Vérifiez le code ou demandez-en un nouveau.' },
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

/* ------------------------------------------------------------------ */
/* Sauvegarde automatique + rattachement du document courant           */
/* ------------------------------------------------------------------ */

function scheduleSave(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { useEditor.getState().saveCurrentProject(); } catch { /* ignore */ }
  }, 400);
}

function attachDoc(d: Y.Doc): void {
  d.on('update', () => {
    const st = useEditor.getState();
    if (st.doc !== d) return;
    const snapshot = readSnapshot(d);
    const selected = st.selectedClipId;
    const stillExists = selected ? snapshot.tracks.some((t) => t.clips.some((c) => c.id === selected)) : false;
    useEditor.setState({
      snapshot,
      duration: snapshotDuration(snapshot),
      selectedClipId: stillExists ? selected : null,
    });
    scheduleSave();
  });
}

/** Remplace le document courant par un nouveau Y.Doc chargé avec ce snapshot. */
function swapDoc(snapshot: ProjectSnapshot | null): Y.Doc {
  const old = useEditor.getState().doc;
  const next = docApi.createProjectDoc();
  if (snapshot) docApi.replaceProject(next, snapshot, 'openreel-load');
  else docApi.seedDocIfEmpty(next);
  const um = makeUndoManager(next);
  const snap = readSnapshot(next);
  attachDoc(next);
  useEditor.setState({
    doc: next,
    undoManager: um,
    snapshot: snap,
    duration: snapshotDuration(snap),
    selectedClipId: null,
    selectedTrackId: null,
    selectedMediaId: null,
    playhead: 0,
    playing: false,
  });
  try { old.destroy(); } catch { /* ignore */ }
  return next;
}

attachDoc(startDoc);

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
