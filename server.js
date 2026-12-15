'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const REBOOT_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 heures
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STORE_FILE = path.join(DATA_DIR, 'cloud-store.json');

if (!fs.existsSync(DATA_DIR)) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}
}

const cloudStore = { accounts: {}, slots: {} };
try {
  if (fs.existsSync(STORE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      cloudStore.accounts = parsed.accounts || {};
      cloudStore.slots = parsed.slots || {};
    }
  }
} catch (err) {
  console.error('[Cloud] Lecture initiale impossible :', err.message);
}

let saveTimer = null;
function scheduleStoreSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(STORE_FILE, JSON.stringify(cloudStore, null, 2), 'utf8');
    } catch (err) {
      console.error('[Cloud] Erreur sauvegarde disque :', err.message);
    }
  }, 500);
}

function computeNextRebootTs() {
  const now = Date.now();
  const next = Math.ceil(now / REBOOT_INTERVAL_MS) * REBOOT_INTERVAL_MS;
  return (next - now < 60000) ? next + REBOOT_INTERVAL_MS : next;
}
let nextRebootAt = computeNextRebootTs();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(parsedUrl.pathname);

  if (pathname === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({
      ok: true,
      uptime: Math.round(process.uptime()),
      nextRebootAt,
      onlinePlayers: wss.clients.size
    }));
    return;
  }

  const targetRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const safePath = path.normalize(path.join(__dirname, targetRel));
  if (!safePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(safePath, (err, stats) => {
    const fileToServe = (!err && stats.isFile()) ? safePath : path.join(__dirname, 'index.html');
    const ext = path.extname(fileToServe).toLowerCase();
    fs.readFile(fileToServe, (readErr, buf) => {
      if (readErr) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Fichier introuvable');
        return;
      }
      const noCache = ext === '.html' || path.basename(fileToServe) === 'sw.js';
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600'
      });
      res.end(buf);
    });
  });
});

const wss = new WebSocketServer({ server, maxPayload: 128 * 1024 });

function broadcastToRoom(roomId, payloadObj, excludeWs = null) {
  const raw = JSON.stringify(payloadObj);
  for (const client of wss.clients) {
    if (client !== excludeWs && client.readyState === 1 && client.roomId === roomId) {
      try { client.send(raw); } catch (_) {}
    }
  }
}

wss.on('connection', (ws, req) => {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  ws.roomId = (urlObj.searchParams.get('server') || 'eu1').slice(0, 24);
  ws.playerId = (urlObj.searchParams.get('id') || 'Invité').slice(0, 24);
  ws.isAlive = true;

  ws.on('pong', () => { ws.isAlive = true; });

  try {
    ws.send(JSON.stringify({ type: 'reboot_schedule', nextRebootAt }));
  } catch (_) {}

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch (_) {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'state') {
      if (msg.senderId) ws.playerId = String(msg.senderId).slice(0, 24);
      broadcastToRoom(ws.roomId, msg, ws);

    } else if (msg.type === 'pack_event') {
      broadcastToRoom(ws.roomId, msg, ws);

    } else if (msg.type === 'announce' && typeof msg.text === 'string') {
      const targetRoom = msg.serverId || ws.roomId;
      broadcastToRoom(targetRoom, { type: 'announce', text: msg.text.slice(0, 140) }, ws);

    } else if (msg.type === 'admin_kick' && msg.targetId) {
      const targetRoom = msg.serverId || ws.roomId;
      broadcastToRoom(targetRoom, { type: 'admin_kick', targetId: String(msg.targetId) }, null);

    } else if (msg.type === 'cloud_save' && msg.id && Array.isArray(msg.slots)) {
      const key = String(msg.id).toLowerCase();
      cloudStore.slots[key] = msg.slots.slice(0, 3);
      if (cloudStore.accounts[key]) {
        cloudStore.accounts[key].slots = cloudStore.slots[key];
      }
      scheduleStoreSave();

    } else if (msg.type === 'cloud_load' && msg.id) {
      const key = String(msg.id).toLowerCase();
      const savedSlots = cloudStore.slots[key] || (cloudStore.accounts[key] && cloudStore.accounts[key].slots);
      if (Array.isArray(savedSlots)) {
        try { ws.send(JSON.stringify({ type: 'cloud_slots', slots: savedSlots })); } catch (_) {}
      }

    } else if (msg.type === 'account_sync' && msg.id && msg.hash) {
      const key = String(msg.id).toLowerCase();
      const existing = cloudStore.accounts[key] || {};
      if (existing.hash && existing.hash !== msg.hash) return;
      cloudStore.accounts[key] = {
        displayId: String(msg.id).slice(0, 16),
        hash: String(msg.hash),
        createdAt: existing.createdAt || Date.now(),
        updatedAt: Date.now(),
        profileName: String(msg.profileName || msg.id).slice(0, 18),
        economy: msg.economy || existing.economy || { points: 0, ownedSkins: [], updatedAt: 0 },
        slots: Array.isArray(msg.slots) ? msg.slots.slice(0, 3) : (existing.slots || [null, null, null])
      };
      cloudStore.slots[key] = cloudStore.accounts[key].slots;
      scheduleStoreSave();

    } else if (msg.type === 'account_login' && msg.id && msg.hash) {
      const key = String(msg.id).toLowerCase();
      const acc = cloudStore.accounts[key];
      if (!acc) {
        try {
          ws.send(JSON.stringify({
            type: 'account_login_error',
            message: 'ID introuvable sur le Cloud. Clique sur « Créer un ID » ou importe ton Code Compte.'
          }));
        } catch (_) {}
        return;
      }
      if (acc.hash !== msg.hash) {
        try {
          ws.send(JSON.stringify({
            type: 'account_login_error',
            message: 'Mot de passe incorrect pour cet ID Cloud.'
          }));
        } catch (_) {}
        return;
      }
      try {
        ws.send(JSON.stringify({
          type: 'account_restored',
          displayId: acc.displayId,
          hash: acc.hash,
          createdAt: acc.createdAt,
          profileName: acc.profileName,
          economy: acc.economy,
          slots: cloudStore.slots[key] || acc.slots || [null, null, null]
        }));
      } catch (_) {}
    }
  });

  ws.on('close', () => {
    if (ws.playerId) {
      broadcastToRoom(ws.roomId, { type: 'leave', senderId: ws.playerId }, ws);
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      try { ws.terminate(); } catch (_) {}
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  }

  if (Date.now() >= nextRebootAt) {
    nextRebootAt = computeNextRebootTs();
    const pkt = JSON.stringify({ type: 'server_restarting', nextRebootAt });
    for (const ws of wss.clients) {
      if (ws.readyState === 1) {
        try { ws.send(pkt); } catch (_) {}
      }
    }
  }
}, 30000);

server.listen(PORT, () => {
  console.log(`🦖 Serveur Île du Jurassic actif sur http://localhost:${PORT}`);
});
