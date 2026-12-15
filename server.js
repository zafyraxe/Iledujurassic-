/**
 * ÎLE DU JURASSIC — Serveur Multijoueur Temps Réel & Sauvegarde Cloud (v9 + Dinosdor)
 * Compatible Render, Railway, VPS et réseau local (Mobile & PC).
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || __dirname;
const DB_PATH = path.join(DATA_DIR, 'cloud_data.json');
const REBOOT_INTERVAL_MS = 6 * 60 * 60 * 1000; // Cycle automatique de 6 heures

function computeNextRebootTs() {
  const now = Date.now();
  const next = Math.ceil(now / REBOOT_INTERVAL_MS) * REBOOT_INTERVAL_MS;
  return (next - now < 60000) ? next + REBOOT_INTERVAL_MS : next;
}
let nextRebootAt = computeNextRebootTs();
const startedAt = Date.now();

// ==================== BASE DE DONNÉES CLOUD (COMPTES, DINOSDOR & 3 SLOTS) ====================
function normalizeEconomy(econ) {
  if (!econ || typeof econ !== 'object') {
    return { dinosdor: 0, points: 0, ownedSkins: [], ownedPatterns: [], updatedAt: 0 };
  }
  const bal = Math.max(0, Math.round(Number(econ.dinosdor ?? econ.points) || 0));
  const skins = Array.isArray(econ.ownedSkins)
    ? Array.from(new Set(econ.ownedSkins.map(s => String(s))))
    : [];
  const patterns = Array.isArray(econ.ownedPatterns)
    ? Array.from(new Set(econ.ownedPatterns.map(p => String(p))))
    : [];
  return {
    dinosdor: bal,
    points: bal,
    ownedSkins: skins,
    ownedPatterns: patterns,
    updatedAt: Number(econ.updatedAt) || 0
  };
}

function normalizeSlots(slots) {
  if (!Array.isArray(slots)) return [null, null, null];
  return [slots[0] || null, slots[1] || null, slots[2] || null];
}

function loadCloudDb() {
  try {
    if (fs.existsSync(DB_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      const accounts = (parsed && typeof parsed.accounts === 'object') ? parsed.accounts : {};
      const slotsById = (parsed && typeof parsed.slotsById === 'object') ? parsed.slotsById : {};
      for (const key of Object.keys(accounts)) {
        accounts[key].economy = normalizeEconomy(accounts[key].economy);
        accounts[key].slots = normalizeSlots(accounts[key].slots);
      }
      return { accounts, slotsById, updatedAt: parsed.updatedAt || Date.now() };
    }
  } catch (err) {
    console.error('[CloudDB] Erreur de lecture :', err.message);
  }
  return { accounts: {}, slotsById: {}, updatedAt: Date.now() };
}

const cloudDb = loadCloudDb();
let saveTimer = null;

function flushCloudDb() {
  try {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    cloudDb.updatedAt = Date.now();
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(cloudDb, null, 2), 'utf8');
  } catch (err) {
    console.error('[CloudDB] Erreur de sauvegarde :', err.message);
  }
}

function scheduleCloudSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(flushCloudDb, 1000);
}

function sanitizeId(raw) {
  return String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
}

// ==================== SERVEUR EXPRESS (HTTP, SEO & PWA) ====================
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '512kb' }));

// Endpoint de détection automatique WebSocket utilisé par index.html (detectDomainBackendWs)
app.get('/health', (_req, res) => {
  res.status(200).json({
    ok: true,
    game: 'Île du Jurassic',
    version: '9.4.0',
    currency: 'Dinosdor',
    onlinePlayers: clients.size,
    nextRebootAt,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000)
  });
});

// Injection dynamique optionnelle de GOOGLE_SITE_VERIFICATION si définie sur Render
app.get(['/', '/index.html'], (_req, res) => {
  const htmlPath = path.join(__dirname, 'index.html');
  const gscCode = (process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  if (!gscCode) {
    return res.sendFile(htmlPath);
  }
  try {
    let rawHtml = fs.readFileSync(htmlPath, 'utf8');
    const metaTag = `<meta name="google-site-verification" content="${gscCode.replace(/"/g, '')}" />`;
    rawHtml = rawHtml.replace('</head>', `  ${metaTag}\n</head>`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(rawHtml);
  } catch (_e) {
    return res.sendFile(htmlPath);
  }
});

app.use(express.static(__dirname, {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// ==================== SERVEUR WEBSOCKET MULTIJOUEUR (5 SERVEURS & NIDS JOUEURS) ====================
const VALID_SERVERS = new Set(['eu1', 'eu2', 'eu3', 'aqua', 'priv']);
const clients = new Map(); // ws -> { serverId, senderId, connectedAt }
const playerNestsByServer = new Map(); // serverId -> Map(nestId -> nestObj)
const NEST_EXPIRY_MS = 15 * 60 * 1000;

function getActiveServerNests(serverId) {
  const map = playerNestsByServer.get(serverId);
  if (!map) return [];
  const now = Date.now();
  const list = [];
  for (const [nid, n] of map.entries()) {
    const tot = (Number(n.eggsReady) || 0) + (Number(n.eggsIncubating) || 0);
    if (now - (n.updatedAt || 0) >= NEST_EXPIRY_MS || tot <= 0) {
      map.delete(nid);
    } else {
      list.push(n);
    }
  }
  return list;
}

function safeSend(ws, obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(obj)); } catch (_e) {}
  }
}

function broadcastRoom(serverId, obj, excludeWs = null) {
  const raw = JSON.stringify(obj);
  for (const [clientWs, meta] of clients.entries()) {
    if (clientWs !== excludeWs && meta.serverId === serverId && clientWs.readyState === WebSocket.OPEN) {
      try { clientWs.send(raw); } catch (_e) {}
    }
  }
}

function broadcastAll(obj) {
  const raw = JSON.stringify(obj);
  for (const clientWs of clients.keys()) {
    if (clientWs.readyState === WebSocket.OPEN) {
      try { clientWs.send(raw); } catch (_e) {}
    }
  }
}

wss.on('connection', (ws, req) => {
  let initServer = 'eu1';
  let initPlayerId = 'Invité';
  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const qSrv = parsedUrl.searchParams.get('server');
    const qId = parsedUrl.searchParams.get('id');
    if (qSrv && VALID_SERVERS.has(qSrv)) initServer = qSrv;
    if (qId) initPlayerId = sanitizeId(qId) || 'Invité';
  } catch (_e) {}

  const meta = {
    serverId: initServer,
    senderId: initPlayerId,
    connectedAt: Date.now(),
    isAlive: true
  };
  clients.set(ws, meta);

  // Synchronise immédiatement l'horaire du prochain redémarrage 6h
  safeSend(ws, { type: 'reboot_schedule', nextRebootAt });

  ws.on('pong', () => { meta.isAlive = true; });

  ws.on('message', (rawBuf) => {
    let msg;
    try {
      const str = rawBuf.toString();
      if (str.length > 250000) return;
      msg = JSON.parse(str);
    } catch (_e) {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      // 1. Position, animation, vol, nage, espèce, skin & meute en temps réel
      case 'state': {
        const srv = (msg.serverId && VALID_SERVERS.has(msg.serverId)) ? msg.serverId : meta.serverId;
        const sid = sanitizeId(msg.senderId) || meta.senderId;
        meta.serverId = srv;
        meta.senderId = sid;
        if (msg.payload && typeof msg.payload === 'object') {
          broadcastRoom(srv, {
            type: 'state',
            serverId: srv,
            senderId: sid,
            payload: msg.payload
          }, ws);
        }
        break;
      }

      // 2. Nids réservés exclusivement aux joueurs (visibles dès le Menu de sélection)
      case 'nest_list_req': {
        const srv = (msg.serverId && VALID_SERVERS.has(msg.serverId)) ? msg.serverId : meta.serverId;
        safeSend(ws, { type: 'nest_list', serverId: srv, nests: getActiveServerNests(srv) });
        break;
      }

      case 'nest_upsert': {
        const srv = (msg.serverId && VALID_SERVERS.has(msg.serverId)) ? msg.serverId : meta.serverId;
        if (!msg.nest || !msg.nest.nestId) break;
        if (!playerNestsByServer.has(srv)) playerNestsByServer.set(srv, new Map());
        const map = playerNestsByServer.get(srv);
        const cleanNest = {
          nestId: String(msg.nest.nestId).slice(0, 48),
          ownerId: sanitizeId(msg.nest.ownerId) || meta.senderId,
          ownerName: String(msg.nest.ownerName || meta.senderId).slice(0, 18),
          serverId: srv,
          species: String(msg.nest.species || 'hypsi').slice(0, 18),
          x: Math.round(Number(msg.nest.x) || 36000),
          y: Math.round(Number(msg.nest.y) || 36000),
          biome: String(msg.nest.biome || 'plains').slice(0, 18),
          skin: (msg.nest.skin && typeof msg.nest.skin === 'object') ? msg.nest.skin : {},
          generation: Math.max(1, Math.round(Number(msg.nest.generation) || 1)),
          eggsReady: Math.max(0, Math.min(3, Math.round(Number(msg.nest.eggsReady) || 0))),
          eggsIncubating: Math.max(0, Math.min(3, Math.round(Number(msg.nest.eggsIncubating) || 0))),
          updatedAt: Date.now()
        };
        if (cleanNest.eggsReady + cleanNest.eggsIncubating <= 0) {
          map.delete(cleanNest.nestId);
          broadcastRoom(srv, { type: 'nest_remove', serverId: srv, nestId: cleanNest.nestId }, ws);
        } else {
          map.set(cleanNest.nestId, cleanNest);
          broadcastRoom(srv, { type: 'nest_upsert', serverId: srv, nest: cleanNest }, ws);
        }
        break;
      }

      case 'nest_remove': {
        const srv = (msg.serverId && VALID_SERVERS.has(msg.serverId)) ? msg.serverId : meta.serverId;
        const map = playerNestsByServer.get(srv);
        const nid = String(msg.nestId || '').slice(0, 48);
        if (map && nid) map.delete(nid);
        if (nid) broadcastRoom(srv, { type: 'nest_remove', serverId: srv, nestId: nid }, ws);
        break;
      }

      case 'nest_claim_egg': {
        const srv = (msg.serverId && VALID_SERVERS.has(msg.serverId)) ? msg.serverId : meta.serverId;
        const map = playerNestsByServer.get(srv);
        const nid = String(msg.nestId || '').slice(0, 48);
        if (!map || !nid || !map.has(nid)) break;
        const n = map.get(nid);
        if ((n.eggsReady || 0) > 0) {
          n.eggsReady = Math.max(0, n.eggsReady - 1);
          n.updatedAt = Date.now();
          if (n.eggsReady <= 0 && (n.eggsIncubating || 0) <= 0) map.delete(nid);
          broadcastRoom(srv, {
            type: 'nest_egg_claimed',
            serverId: srv,
            nestId: nid,
            hatcherName: String(msg.hatcherName || meta.senderId || 'Joueur').slice(0, 18)
          }, ws);
        }
        break;
      }

      // 3. Sauvegarde Cloud des 3 emplacements de dinosaures
      case 'cloud_save': {
        const cleanId = sanitizeId(msg.id);
        if (!cleanId || !Array.isArray(msg.slots)) break;
        const key = cleanId.toLowerCase();
        const slots = normalizeSlots(msg.slots);
        cloudDb.slotsById[key] = slots;
        if (cloudDb.accounts[key]) {
          cloudDb.accounts[key].slots = slots;
          cloudDb.accounts[key].updatedAt = Date.now();
        }
        scheduleCloudSave();
        break;
      }

      // 4. Chargement Cloud des 3 emplacements de dinosaures + solde Dinosdor / Skins / Patterns
      case 'cloud_load': {
        const cleanId = sanitizeId(msg.id);
        if (!cleanId) break;
        const key = cleanId.toLowerCase();
        const acc = cloudDb.accounts[key];
        const slots = acc ? acc.slots : (cloudDb.slotsById[key] || null);
        if (Array.isArray(slots) || acc) {
          safeSend(ws, {
            type: 'cloud_slots',
            slots: normalizeSlots(slots),
            economy: acc ? normalizeEconomy(acc.economy) : null
          });
        }
        break;
      }

      // 5. Synchronisation complète du compte (Validation stricte condensat SHA-256 64-hex)
      case 'account_sync': {
        const cleanId = sanitizeId(msg.id);
        const hash = String(msg.hash || '').toLowerCase();
        const legacyHash = String(msg.legacyHash || '').toLowerCase();
        if (cleanId.length < 3 || !/^[a-f0-9]{64}$/.test(hash)) break;
        const key = cleanId.toLowerCase();
        const existing = cloudDb.accounts[key];
        if (existing && existing.hash !== hash && (!legacyHash || existing.hash !== legacyHash)) {
          break; // Protège contre toute écriture non autorisée sur un ID existant
        }
        const slots = normalizeSlots(msg.slots || cloudDb.slotsById[key]);
        cloudDb.accounts[key] = {
          displayId: existing ? existing.displayId : cleanId,
          hash,
          createdAt: existing ? existing.createdAt : Date.now(),
          updatedAt: Date.now(),
          profileName: String(msg.profileName || cleanId).slice(0, 18),
          economy: normalizeEconomy(msg.economy),
          slots
        };
        cloudDb.slotsById[key] = slots;
        scheduleCloudSave();
        break;
      }

      // 6. Restauration d'un compte existant avec anti-bruteforce & migration transparente 256 rondes
      case 'account_login': {
        const now = Date.now();
        if (meta.lockoutUntil && now < meta.lockoutUntil) {
          const waitS = Math.ceil((meta.lockoutUntil - now) / 1000);
          safeSend(ws, {
            type: 'account_login_error',
            message: `🔒 Anti-bruteforce Cloud : patiente ${waitS}s avant un nouvel essai.`
          });
          break;
        }
        const cleanId = sanitizeId(msg.id);
        const hash = String(msg.hash || '').toLowerCase();
        const legacyHash = String(msg.legacyHash || '').toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(hash)) {
          safeSend(ws, {
            type: 'account_login_error',
            message: 'Format de clé cryptographique invalide.'
          });
          break;
        }
        const key = cleanId.toLowerCase();
        const acc = cloudDb.accounts[key];
        if (!acc) {
          safeSend(ws, {
            type: 'account_login_error',
            message: 'ID introuvable sur le Cloud. Clique sur « Créer un ID » ou importe ta Clé Cloud.'
          });
          break;
        }
        if (acc.hash !== hash && (!legacyHash || acc.hash !== legacyHash)) {
          meta.failedLogins = (meta.failedLogins || 0) + 1;
          if (meta.failedLogins >= 5) {
            meta.lockoutUntil = now + 15000;
            meta.failedLogins = 0;
            safeSend(ws, {
              type: 'account_login_error',
              message: '🔒 5 échecs : connexion Cloud verrouillée pendant 15 secondes.'
            });
          } else {
            safeSend(ws, {
              type: 'account_login_error',
              message: `Clé de connexion incorrecte (${5 - meta.failedLogins} essai(s) restant(s)).`
            });
          }
          break;
        }
        meta.failedLogins = 0;
        if (legacyHash && acc.hash === legacyHash) {
          acc.hash = hash;
          acc.updatedAt = now;
          scheduleCloudSave();
        }
        meta.senderId = acc.displayId;
        safeSend(ws, {
          type: 'account_restored',
          displayId: acc.displayId,
          hash: acc.hash,
          createdAt: acc.createdAt,
          profileName: acc.profileName || acc.displayId,
          economy: normalizeEconomy(acc.economy),
          slots: normalizeSlots(acc.slots)
        });
        break;
      }

      // 7. Annonce globale serveur (Panel Développeur)
      case 'announce': {
        const text = String(msg.text || '').trim().slice(0, 140);
        if (!text) break;
        if (msg.serverId && VALID_SERVERS.has(msg.serverId)) {
          broadcastRoom(msg.serverId, { type: 'announce', text }, ws);
        } else {
          broadcastAll({ type: 'announce', text });
        }
        break;
      }

      // 8. Expulsion d'un joueur (Panel Développeur)
      case 'admin_kick': {
        const targetId = sanitizeId(msg.targetId);
        if (!targetId) break;
        const srv = (msg.serverId && VALID_SERVERS.has(msg.serverId)) ? msg.serverId : meta.serverId;
        broadcastRoom(srv, { type: 'admin_kick', targetId });
        break;
      }
    }
  });

  ws.on('close', () => {
    const info = clients.get(ws);
    clients.delete(ws);
    if (info && info.senderId) {
      broadcastRoom(info.serverId, { type: 'leave', senderId: info.senderId });
    }
  });
});

// Keep-alive WebSocket (évite les coupures proxy Render au bout de 60s) + Cycle 6h
setInterval(() => {
  for (const [ws, meta] of clients.entries()) {
    if (!meta.isAlive) {
      clients.delete(ws);
      try { ws.terminate(); } catch (_e) {}
      continue;
    }
    meta.isAlive = false;
    try { ws.ping(); } catch (_e) {}
  }

  if (Date.now() >= nextRebootAt) {
    flushCloudDb();
    broadcastAll({ type: 'server_restarting' });
    nextRebootAt = computeNextRebootTs();
    broadcastAll({ type: 'reboot_schedule', nextRebootAt });
  }
}, 25000);

process.on('SIGINT', () => { flushCloudDb(); process.exit(0); });
process.on('SIGTERM', () => { flushCloudDb(); process.exit(0); });

server.listen(PORT, () => {
  console.log(`🦖 [Île du Jurassic v9.4 — Édition Noir & Rouge, Rubans Roses & Clés Blindées] Serveur en ligne sur http://localhost:${PORT}`);
});
