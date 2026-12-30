#!/usr/bin/env node
/**
 * OpenReel Studio — serveur de synchronisation collaborative
 * ------------------------------------------------------------
 * Cible : offre gratuite de Render (Web Service Node, plan free).
 *
 * Principes :
 *  - Le serveur ne voit JAMAIS les fichiers vidéo. Les rushs restent sur les
 *    disques des monteurs (File System Access API) ou circulent en P2P WebRTC.
 *  - Il ne synchronise que le document Yjs du projet (JSON/CRDT : pistes,
 *    cuts, effets, clés, marqueurs), et la « présence » (curseurs, playheads,
 *    sélections) via le protocole awareness de y-protocols.
 *  - Une salle = un Y.Doc en mémoire. Les clients se connectent en WebSocket
 *    sur wss://<hôte>/<roomId> (protocole binaire y-websocket standard :
 *    messageSync = 0, messageAwareness = 1).
 *
 * API HTTP :
 *  - GET    /health                 → { ok, uptime, rooms }        (réchauffe Render)
 *  - POST   /api/rooms              → crée une salle, renvoie roomId + wsUrl + hostToken
 *  - GET    /api/rooms/:roomId      → existe ? participants, expiration
 *  - DELETE /api/rooms/:roomId      → ferme la salle (en-tête X-Host-Token)
 *
 * Variables d'environnement :
 *  - PORT (défaut 8787, Render l'injecte)
 *  - ALLOWED_ORIGINS (origines CORS séparées par des virgules ; vide = *)
 *  - ROOM_TTL_MS (défaut 24 h)
 *  - EMPTY_GRACE_MS (défaut 2 h : délai avant de supprimer une salle vide)
 *  - MAX_ROOMS (défaut 200)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

/* ------------------------------------------------------------------ */
/* Configuration                                                       */
/* ------------------------------------------------------------------ */

const PORT = Number(process.env.PORT) || 8787;
const ROOM_TTL_MS = Number(process.env.ROOM_TTL_MS) || 24 * 60 * 60 * 1000;
const EMPTY_GRACE_MS = Number(process.env.EMPTY_GRACE_MS) || 2 * 60 * 60 * 1000;
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 200;
const MAX_PAYLOAD = 8 * 1024 * 1024; // 8 Mo : très large pour du JSON de timeline
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_AUTH = 2;
const MSG_QUERY_AUTH = 3;

const WS_CLOSE_ROOM_NOT_FOUND = 4404;
const WS_CLOSE_ROOM_EXPIRED = 4001;

/** @type {Map<string, Room>} */
const rooms = new Map();

/**
 * @typedef {Object} Room
 * @property {string} roomId
 * @property {string} name
 * @property {Y.Doc} doc
 * @property {awarenessProtocol.Awareness} awareness
 * @property {Map<import('ws').WebSocket, Set<number>>} conns
 * @property {number} createdAt
 * @property {number} lastActivity
 * @property {number} expiresAt
 * @property {string} hostToken
 */

/* ------------------------------------------------------------------ */
/* Salles                                                              */
/* ------------------------------------------------------------------ */

function newRoomId() {
  return crypto.randomBytes(6).toString('hex'); // 12 caractères hexadécimaux
}

/** @returns {Room} */
function createRoom({ name } = {}) {
  const roomId = newRoomId();
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null); // le serveur n'est pas un participant visible

  /** @type {Room} */
  const room = {
    roomId,
    name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : 'Projet sans nom',
    doc,
    awareness,
    conns: new Map(),
    createdAt: Date.now(),
    lastActivity: Date.now(),
    expiresAt: Date.now() + ROOM_TTL_MS,
    hostToken: crypto.randomBytes(16).toString('hex'),
  };

  // Diffuse chaque mise à jour du document vers toutes les connexions
  // sauf celle qui est à l'origine de la modification.
  doc.on('update', (update, origin) => broadcastDocUpdate(room, update, origin));

  // Diffuse les changements de présence (curseurs, playheads, noms…).
  awareness.on('change', (changes, origin) => broadcastAwareness(room, changes, origin));

  rooms.set(roomId, room);
  console.log(`[rooms] création ${roomId} « ${room.name} » (${rooms.size} salles actives)`);
  return room;
}

function destroyRoom(room, closeCode = WS_CLOSE_ROOM_EXPIRED, closeReason = 'room_expired') {
  for (const conn of room.conns.keys()) {
    try { conn.close(closeCode, closeReason); } catch { /* déjà fermée */ }
  }
  room.conns.clear();
  try { room.awareness.destroy?.(); } catch { /* ignore */ }
  try { room.doc.destroy(); } catch { /* ignore */ }
  rooms.delete(room.roomId);
  console.log(`[rooms] suppression ${room.roomId} (${rooms.size} salles actives)`);
}

function roomInfo(room) {
  const participants = [];
  room.awareness.getStates().forEach((state) => {
    if (state && state.user) participants.push(state.user);
  });
  return {
    roomId: room.roomId,
    name: room.name,
    clients: room.conns.size,
    participants,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    expired: Date.now() > room.expiresAt,
  };
}

/* ------------------------------------------------------------------ */
/* Diffusion WebSocket                                                 */
/* ------------------------------------------------------------------ */

function send(conn, buff) {
  if (conn.readyState !== conn.OPEN) return;
  try { conn.send(buff); } catch (err) { console.warn('[ws] send error', err?.message || err); }
}

function broadcastDocUpdate(room, update, origin) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  const buff = encoding.toUint8Array(encoder);
  room.conns.forEach((_, conn) => {
    if (conn !== origin) send(conn, buff);
  });
  room.lastActivity = Date.now();
}

function broadcastAwareness(room, changes, origin) {
  const changedClients = changes.added.concat(changes.updated, changes.removed);
  if (origin && room.conns.has(origin)) {
    const controlled = room.conns.get(origin);
    changes.added.forEach((id) => controlled.add(id));
    changes.removed.forEach((id) => controlled.delete(id));
  }
  if (changedClients.length === 0) return;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MSG_AWARENESS);
  encoding.writeVarUint8Array(
    encoder,
    awarenessProtocol.encodeAwarenessUpdate(room.awareness, changedClients),
  );
  const buff = encoding.toUint8Array(encoder);
  room.conns.forEach((_, conn) => send(conn, buff));
  room.lastActivity = Date.now();
}

/* ------------------------------------------------------------------ */
/* Protocole de synchronisation (identique à y-websocket)              */
/* ------------------------------------------------------------------ */

function setupConnection(conn, room) {
  conn.binaryType = 'arraybuffer';
  room.conns.set(conn, new Set());
  room.lastActivity = Date.now();

  // 1. On envoie notre étape de synchronisation 1 (liste de ce que l'on a).
  {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_SYNC);
    syncProtocol.writeSyncStep1(encoder, room.doc);
    send(conn, encoding.toUint8Array(encoder));
  }

  // 2. On envoie l'état de présence courant (si des monteurs sont déjà là).
  const states = room.awareness.getStates();
  if (states.size > 0) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(states.keys())),
    );
    send(conn, encoding.toUint8Array(encoder));
  }

  conn.on('message', (data) => {
    try {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const messageType = decoding.readVarUint(decoder);

      switch (messageType) {
        case MSG_SYNC: {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn);
          // S'il y a une réponse (step2 ou update), on la renvoie.
          if (encoding.length(encoder) > 1) send(conn, encoding.toUint8Array(encoder));
          break;
        }
        case MSG_AWARENESS: {
          const update = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(room.awareness, update, conn);
          break;
        }
        case MSG_AUTH:
        case MSG_QUERY_AUTH:
          // Authentification applicative non utilisée : salles publiques par lien.
          break;
        default:
          break;
      }
    } catch (err) {
      console.error(`[room ${room.roomId}] message invalide:`, err?.message || err);
    }
  });

  const cleanup = () => closeConnection(room, conn);
  conn.on('close', cleanup);
  conn.on('error', (err) => {
    console.warn(`[room ${room.roomId}] erreur ws:`, err?.message || err);
    try { conn.terminate(); } catch { /* ignore */ }
  });
}

function closeConnection(room, conn) {
  const controlled = room.conns.get(conn) || new Set();
  room.conns.delete(conn);
  if (controlled.size > 0) {
    try {
      awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(controlled), null);
    } catch { /* ignore */ }
  }
  room.lastActivity = Date.now();
  console.log(`[room ${room.roomId}] départ d'un monteur (${room.conns.size} connecté(s))`);
}

/* ------------------------------------------------------------------ */
/* Nettoyage périodique                                                */
/* ------------------------------------------------------------------ */

function cleanupRooms({ force = false } = {}) {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    const expired = now > room.expiresAt;
    const idle = room.conns.size === 0 && now - room.lastActivity > EMPTY_GRACE_MS;
    const overQuota = force && room.conns.size === 0;
    if (idle || overQuota || (expired && room.conns.size === 0)) {
      destroyRoom(room);
    }
  }
}
setInterval(() => cleanupRooms(), 5 * 60 * 1000).unref?.();

/* ------------------------------------------------------------------ */
/* Application Express                                                 */
/* ------------------------------------------------------------------ */

const app = express();
app.disable('x-powered-by');

// CORS minimal (API sans cookies, pas de CSRF possible : les salles sont ouvertes par lien).
app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  let allow = '';
  if (ALLOWED_ORIGINS.length === 0) allow = '*';
  else if (ALLOWED_ORIGINS.includes(origin)) allow = origin;
  if (allow) {
    res.setHeader('Access-Control-Allow-Origin', allow);
    if (allow !== '*') res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Host-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  next();
});

app.use(express.json({ limit: '256kb' }));

// Limitation simple : 30 créations de salle par heure et par IP (mémoire volatile).
const createHits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const hourAgo = now - 60 * 60 * 1000;
  const list = (createHits.get(ip) || []).filter((t) => t > hourAgo);
  if (list.length >= 30) { createHits.set(ip, list); return true; }
  list.push(now);
  createHits.set(ip, list);
  if (createHits.size > 5000) {
    for (const [key, times] of createHits) {
      if (!times.some((t) => t > hourAgo)) createHits.delete(key);
    }
  }
  return false;
}

function baseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return { proto, host };
}

app.get('/', (_req, res) => {
  res.json({
    name: 'openreel-sync',
    description: 'Serveur de synchronisation Yjs pour OpenReel Studio (aucun média stocké).',
    endpoints: ['GET /health', 'POST /api/rooms', 'GET /api/rooms/:roomId', 'DELETE /api/rooms/:roomId'],
    rooms: rooms.size,
  });
});

app.get('/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, uptime: Math.round(process.uptime()), rooms: rooms.size, now: Date.now() });
});

// Création d'une salle → c'est l'appel qui réveille l'instance Render (cold start ~30-60 s).
app.post('/api/rooms', (req, res) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .split(',')[0]
    .trim();
  if (rateLimited(ip)) {
    res.status(429).json({ error: 'rate_limited', message: 'Trop de salles créées depuis cette adresse. Réessayez plus tard.' });
    return;
  }
  if (rooms.size >= MAX_ROOMS) cleanupRooms({ force: false });
  if (rooms.size >= MAX_ROOMS) {
    res.status(503).json({ error: 'server_full', message: 'Le serveur gratuit est plein. Réessayez dans quelques minutes.' });
    return;
  }

  const room = createRoom({ name: req.body?.name });
  const { proto, host } = baseUrl(req);
  const wsProto = proto === 'https' ? 'wss' : 'ws';

  res.status(201).json({
    roomId: room.roomId,
    name: room.name,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    wsPath: `/${room.roomId}`,
    wsUrl: `${wsProto}://${host}/${room.roomId}`,
    hostToken: room.hostToken, // à conserver côté hôte pour fermer la salle
  });
});

app.get('/api/rooms/:roomId', (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'not_found', message: 'Salle introuvable ou expirée.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(roomInfo(room));
});

app.delete('/api/rooms/:roomId', (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) { res.status(404).json({ error: 'not_found' }); return; }
  const token = req.headers['x-host-token'];
  if (!token || token !== room.hostToken) {
    res.status(403).json({ error: 'forbidden', message: 'Jeton hôte requis.' });
    return;
  }
  destroyRoom(room, 4000, 'room_closed');
  res.json({ ok: true });
});

app.use((_req, res) => res.status(404).json({ error: 'not_found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('[http] erreur', err?.message || err);
  res.status(500).json({ error: 'internal_error' });
});

/* ------------------------------------------------------------------ */
/* Serveur HTTP + WebSocket sur le même port                           */
/* ------------------------------------------------------------------ */

const server = http.createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  perMessageDeflate: { threshold: 1024 },
  maxPayload: MAX_PAYLOAD,
});

server.on('upgrade', (req, socket, head) => {
  let roomId = '';
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    roomId = decodeURIComponent(url.pathname.replace(/^\/+/, '').split('/')[0] || '');
  } catch { /* ignore */ }

  const room = rooms.get(roomId);
  if (!room) {
    // On accepte puis on ferme avec un code applicatif : le client affiche « session introuvable ».
    wss.handleUpgrade(req, socket, head, (ws) => {
      try { ws.close(WS_CLOSE_ROOM_NOT_FOUND, 'room_not_found'); } catch { /* ignore */ }
    });
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => setupConnection(ws, room));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`openreel-sync à l'écoute sur le port ${PORT} (TTL salle ${Math.round(ROOM_TTL_MS / 3600000)} h)`);
});

/* Arrêt propre (déploiements Render) */
function shutdown(signal) {
  console.log(`[server] ${signal} reçu, fermeture…`);
  for (const room of Array.from(rooms.values())) destroyRoom(room, 1001, 'server_shutdown');
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
