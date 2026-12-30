/**
 * Sessions collaboratives OpenReel.
 * --------------------------------
 * Cycle de vie :
 *   1. L'hôte clique « Créer une session collaborative ».
 *   2. POST {serverUrl}/api/rooms → Render réveille l'instance (cold start
 *      jusqu'à ~60 s) puis crée la salle et renvoie roomId + wsUrl.
 *   3. Chaque monteur ouvre le lien d'invitation (?room=<id>&s=<serveur>).
 *   4. Le client ouvre un WebSocket vers Render (protocole y-websocket) :
 *      sync du Y.Doc + awareness (curseurs, playheads, noms).
 *
 * Les médias ne passent JAMAIS par ce canal : seuls le document de timeline
 * (JSON/CRDT) et la présence circulent — quelques Ko.
 */
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import type { Awareness } from 'y-protocols/awareness';
import type { PeerCursor, PeerUser } from '../types/project';
import { colorFromString } from '../utils/format';

/** URL compilée dans le bundle au build (variable VITE_SYNC_SERVER_URL). */
export const DEFAULT_SERVER_URL = (
  import.meta.env.VITE_SYNC_SERVER_URL || 'http://localhost:8787'
).replace(/\/+$/, '');

export interface SessionInfo {
  roomId: string;
  name: string;
  wsUrl: string;
  createdAt: number;
  expiresAt: number;
  hostToken?: string;
}

export type CreatePhase = 'waking' | 'creating' | 'ready';

export interface LocalUser {
  id: string;
  name: string;
  color: string;
}

const USER_STORAGE_KEY = 'openreel:user';

/** Identité locale persistée (nom modifiable dans la barre du haut). */
export function loadLocalUser(): LocalUser {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalUser>;
      if (parsed.id && parsed.name) {
        return { id: parsed.id, name: parsed.name, color: parsed.color || colorFromString(parsed.id) };
      }
    }
  } catch { /* stockage indisponible */ }
  const id = `u${Math.random().toString(36).slice(2, 10)}`;
  const user: LocalUser = { id, name: `Monteur ${Math.floor(10 + Math.random() * 89)}`, color: colorFromString(id) };
  saveLocalUser(user);
  return user;
}

export function saveLocalUser(user: LocalUser): void {
  try { localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user)); } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* 1. Création de salle (avec gestion du cold start Render)            */
/* ------------------------------------------------------------------ */

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Réveille le serveur Render puis crée une salle.
 * - GET /health avec un long délai absorbe le cold start (jusqu'à 90 s).
 * - POST /api/rooms crée ensuite la salle en quelques ms.
 * - En cas d'échec réseau, un second essai est tenté.
 */
export async function createRoomOnServer(
  serverUrl: string,
  projectName: string,
  onPhase?: (phase: CreatePhase, detail?: string) => void,
): Promise<SessionInfo> {
  const base = serverUrl.replace(/\/+$/, '');
  const attempt = async (): Promise<SessionInfo> => {
    onPhase?.('waking', 'Réveil du serveur gratuit (jusqu’à 60 s au premier appel)…');
    const health = await fetchWithTimeout(`${base}/health`, { method: 'GET', headers: { Accept: 'application/json' } }, 90000);
    if (!health.ok) throw new Error(`Le serveur a répondu ${health.status} au démarrage.`);

    onPhase?.('creating', 'Serveur réveillé. Création de la salle…');
    const res = await fetchWithTimeout(
      `${base}/api/rooms`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name: projectName || 'Projet OpenReel' }),
      },
      30000,
    );
    if (res.status === 429) throw new Error('Trop de salles créées depuis cette adresse. Patientez un peu.');
    if (res.status === 503) throw new Error('Le serveur gratuit est saturé. Réessayez dans quelques minutes.');
    if (!res.ok) throw new Error(`Création refusée (${res.status}).`);
    const data = (await res.json()) as SessionInfo & { wsPath?: string };
    if (!data.roomId) throw new Error('Réponse du serveur incomplète.');
    onPhase?.('ready');
    return {
      roomId: data.roomId,
      name: data.name,
      wsUrl: data.wsUrl,
      createdAt: data.createdAt,
      expiresAt: data.expiresAt,
      hostToken: data.hostToken,
    };
  };

  try {
    return await attempt();
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw new Error('Le serveur Render n’a pas répondu dans le délai (réveil trop long). Réessayez.');
    }
    // Un seul nouvel essai (erreur réseau transitoire, instance Render encore en train de démarrer).
    await new Promise((r) => setTimeout(r, 1500));
    try {
      return await attempt();
    } catch (err2) {
      const msg = (err2 as Error).message || String(err2);
      throw new Error(msg.includes('fetch') ? 'Serveur injoignable. Vérifiez l’URL du serveur de synchronisation.' : msg);
    }
  }
}

/** Construit le lien d'invitation (sans le jeton hôte). */
export function buildInviteUrl(roomId: string, serverUrl: string): string {
  const url = new URL(window.location.href);
  url.hash = '';
  url.search = '';
  url.searchParams.set('room', roomId);
  if (serverUrl.replace(/\/+$/, '') !== DEFAULT_SERVER_URL) url.searchParams.set('s', serverUrl);
  return url.toString();
}

/** Lit les paramètres d'invitation de l'URL courante. */
export function readInviteFromUrl(): { roomId: string; serverUrl: string } | null {
  const params = new URLSearchParams(window.location.search);
  const roomId = params.get('room');
  if (!roomId) return null;
  const serverUrl = (params.get('s') || DEFAULT_SERVER_URL).replace(/\/+$/, '');
  return { roomId, serverUrl };
}

export function serverBaseFromWs(wsUrl: string): string {
  return wsUrl.replace(/^ws/, 'http').replace(/\/[^/]*$/, '');
}

/* ------------------------------------------------------------------ */
/* 2. Connexion WebSocket (y-websocket)                                */
/* ------------------------------------------------------------------ */

export interface RoomConnection {
  provider: WebsocketProvider;
  awareness: Awareness;
  roomId: string;
  serverUrl: string;
  destroy(): void;
}

function wsBaseOf(serverUrl: string): string {
  return serverUrl.replace(/^http/, 'ws').replace(/\/+$/, '');
}

export function connectToRoom(
  roomId: string,
  serverUrl: string,
  doc: Y.Doc,
  user: LocalUser,
): RoomConnection {
  const provider = new WebsocketProvider(wsBaseOf(serverUrl), roomId, doc, {
    connect: true,
    // Reconnexion automatique avec backoff (utile si Render endort la nuit).
    resyncInterval: 15000,
  });
  const awareness = provider.awareness;
  awareness.setLocalStateField('user', { id: user.id, name: user.name, color: user.color });
  awareness.setLocalStateField('cursor', { time: null, trackId: null, clipId: null });

  return {
    provider,
    awareness,
    roomId,
    serverUrl,
    destroy() {
      try { awareness.setLocalState(null); } catch { /* ignore */ }
      provider.destroy();
    },
  };
}

/** Liste des autres monteurs (hors soi-même) à partir de l'awareness. */
export function readPeers(awareness: Awareness, selfId: string): PeerUser[] {
  const peers: PeerUser[] = [];
  awareness.getStates().forEach((state, clientId) => {
    const user = (state as { user?: PeerUser }).user;
    if (!user || !user.id) return;
    if (user.id === selfId) return;
    const cursor = (state as { cursor?: PeerCursor }).cursor;
    peers.push({
      id: user.id,
      name: user.name || `Monteur ${clientId}`,
      color: user.color || colorFromString(String(clientId)),
      cursor,
    });
  });
  return peers.sort((a, b) => a.name.localeCompare(b.name));
}

/** Diffuse son curseur (position de lecture, clip survolé/sélectionné) aux autres. */
export function publishCursor(awareness: Awareness, cursor: PeerCursor): void {
  try { awareness.setLocalStateField('cursor', cursor); } catch { /* ignore */ }
}

/** Ferme la salle côté serveur (hôte uniquement, nécessite le jeton). */
export async function closeRoomOnServer(serverUrl: string, roomId: string, hostToken: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(
      `${serverUrl.replace(/\/+$/, '')}/api/rooms/${encodeURIComponent(roomId)}`,
      { method: 'DELETE', headers: { 'X-Host-Token': hostToken } },
      15000,
    );
    return res.ok;
  } catch {
    return false;
  }
}

/** Ferme le Y.Doc et libère la connexion. */
export function destroyConnection(conn: RoomConnection | null): void {
  if (!conn) return;
  try { conn.destroy(); } catch { /* ignore */ }
}
