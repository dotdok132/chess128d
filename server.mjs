// 128D · ГИПЕРШАХМАТЫ — Zero-dependency authoritative HTTP + SSE multiplayer server.
// Works seamlessly over localhost, LAN, and any HTTP port-forwarding / tunnel proxy.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  DIMS,
  applyMove128,
  createClassic128State,
  createForkEtude128State,
  getActiveAxes,
  getDiffAxes,
  getGameStatus128,
  getPieceLegalMoves,
  makePos,
  posEquals,
  serializeState128,
} from './src/engine128.js';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.dirname(__filename);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
});

function getLanIps() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        out.push(info.address);
      }
    }
  }
  return out;
}

function genRoomCode(rooms) {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  throw new Error('Failed to generate unique room code');
}

function genToken() {
  return crypto.randomBytes(16).toString('hex');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function getPresence(room) {
  let w = false;
  let b = false;
  let spectators = 0;
  for (const client of room.clients) {
    if (client.role === 'w') w = true;
    else if (client.role === 'b') b = true;
    else spectators++;
  }
  return { w, b, spectators };
}

function roomPayload(room) {
  const status = getGameStatus128(room.state);
  return {
    code: room.code,
    preset: room.state.preset,
    version: room.version,
    seats: {
      w: Boolean(room.seats.w),
      b: Boolean(room.seats.b),
    },
    connected: getPresence(room),
    gameStatus: {
      status: status.status,
      winner: status.winner,
      inCheck: status.inCheck,
    },
    state: serializeState128(room.state),
  };
}

function sseSend(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcastRoom(room, event = 'sync') {
  const payload = roomPayload(room);
  for (const client of room.clients) {
    try {
      sseSend(client.res, event, payload);
    } catch {
      // broken socket cleaned up by close listener
    }
  }
}

export function createServer() {
  const rooms = new Map();

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room.clients) {
        try {
          client.res.write(': ping\n\n');
        } catch {
          // ignored
        }
      }
    }
  }, 15000);
  heartbeat.unref?.();

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    try {
      // GET /api/info
      if (req.method === 'GET' && pathname === '/api/info') {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : Number(process.env.PORT || 8754);
        return sendJson(res, 200, { port, lanIps: getLanIps() });
      }

      // POST /api/rooms
      if (req.method === 'POST' && pathname === '/api/rooms') {
        const body = await readJsonBody(req);
        const preset = body.preset === 'etude' ? 'etude' : 'classic';
        let role = body.colorPref;
        if (role !== 'w' && role !== 'b') {
          role = crypto.randomInt(0, 2) === 0 ? 'w' : 'b';
        }
        const code = genRoomCode(rooms);
        const token = genToken();
        const state = preset === 'etude' ? createForkEtude128State() : createClassic128State();
        const room = {
          code,
          state,
          version: 1,
          seats: { w: null, b: null },
          clients: new Set(),
          createdAt: Date.now(),
        };
        room.seats[role] = token;
        rooms.set(code, room);
        return sendJson(res, 201, { code, role, token, room: roomPayload(room) });
      }

      // Room routes
      const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4})(\/(join|events|move|reset))?$/);
      if (roomMatch) {
        const code = roomMatch[1].toUpperCase();
        const action = roomMatch[3] || '';
        const room = rooms.get(code);
        if (!room) {
          return sendJson(res, 404, { error: 'Комната не найдена' });
        }

        // GET /api/rooms/:code
        if (req.method === 'GET' && action === '') {
          return sendJson(res, 200, { room: roomPayload(room) });
        }

        // POST /api/rooms/:code/join
        if (req.method === 'POST' && action === 'join') {
          const body = await readJsonBody(req);
          const existing = typeof body.token === 'string' ? body.token : null;
          let role = 'spectator';
          let token = existing || genToken();

          if (existing && room.seats.w === existing) {
            role = 'w';
          } else if (existing && room.seats.b === existing) {
            role = 'b';
          } else if (!room.seats.w) {
            room.seats.w = token;
            role = 'w';
          } else if (!room.seats.b) {
            room.seats.b = token;
            role = 'b';
          } else {
            role = 'spectator';
            token = existing || genToken();
          }
          broadcastRoom(room, 'sync');
          return sendJson(res, 200, { code, role, token, room: roomPayload(room) });
        }

        // GET /api/rooms/:code/events?token=...
        if (req.method === 'GET' && action === 'events') {
          const token = reqUrl.searchParams.get('token') || '';
          let role = 'spectator';
          if (token && room.seats.w === token) role = 'w';
          else if (token && room.seats.b === token) role = 'b';

          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          res.flushHeaders?.();

          const client = { res, role, token };
          room.clients.add(client);

          // Push immediate sync to newcomer and notify everyone of live presence
          sseSend(res, 'sync', roomPayload(room));
          broadcastRoom(room, 'sync');

          const cleanup = () => {
            if (room.clients.delete(client)) {
              broadcastRoom(room, 'sync');
            }
          };
          req.on('close', cleanup);
          req.on('error', cleanup);
          return;
        }

        // POST /api/rooms/:code/move
        if (req.method === 'POST' && action === 'move') {
          const body = await readJsonBody(req);
          const token = typeof body.token === 'string' ? body.token : '';
          let role = null;
          if (token && room.seats.w === token) role = 'w';
          else if (token && room.seats.b === token) role = 'b';

          if (!role) {
            return sendJson(res, 403, { error: 'Вы наблюдатель — ходить нельзя' });
          }
          if (role !== room.state.turn) {
            return sendJson(res, 403, { error: 'Сейчас ход соперника' });
          }

          const piece = room.state.pieces.find((p) => p.id === body.pieceId);
          if (!piece || piece.color !== role) {
            return sendJson(res, 400, { error: 'Фигура не найдена' });
          }

          if (!body.toPos || typeof body.toPos !== 'object') {
            return sendJson(res, 400, { error: 'Не указаны координаты хода' });
          }

          const targetPos = makePos(body.toPos);
          const activeSet = new Set(getActiveAxes(room.state));
          const diffs = getDiffAxes(piece.pos, targetPos);
          const inferredAxes = [];
          if (Number.isInteger(body.focusAxis) && body.focusAxis >= 2 && body.focusAxis < DIMS) {
            inferredAxes.push(body.focusAxis);
          }
          for (const df of diffs) {
            if (df.axis >= 2 && !activeSet.has(df.axis) && !inferredAxes.includes(df.axis)) {
              inferredAxes.push(df.axis);
            }
          }

          const legal = getPieceLegalMoves(room.state, piece.id, inferredAxes, { computeForks: true });
          const matched = legal.find((m) => posEquals(m.toPos, targetPos));
          if (!matched) {
            return sendJson(res, 400, { error: 'Недопустимый ход в 128D' });
          }

          room.state = applyMove128(room.state, matched, { recordHistory: true });
          room.version++;
          broadcastRoom(room, 'sync');
          return sendJson(res, 200, { ok: true, room: roomPayload(room) });
        }

        // POST /api/rooms/:code/reset
        if (req.method === 'POST' && action === 'reset') {
          const body = await readJsonBody(req);
          const token = typeof body.token === 'string' ? body.token : '';
          const isPlayer = token && (room.seats.w === token || room.seats.b === token);
          if (!isPlayer) {
            return sendJson(res, 403, { error: 'Сбрасывать партию могут только игроки' });
          }
          const preset = body.preset === 'etude' ? 'etude' : 'classic';
          room.state = preset === 'etude' ? createForkEtude128State() : createClassic128State();
          room.version++;
          broadcastRoom(room, 'sync');
          return sendJson(res, 200, { ok: true, room: roomPayload(room) });
        }

        return sendJson(res, 405, { error: 'Метод не поддерживается' });
      }

      // Static files
      if (req.method === 'GET' || req.method === 'HEAD') {
        const relPath = pathname === '/' ? '/index.html' : pathname;
        const resolved = path.resolve(ROOT_DIR, '.' + relPath);
        if (!resolved.startsWith(ROOT_DIR + path.sep) && resolved !== path.join(ROOT_DIR, 'index.html')) {
          res.writeHead(403);
          return res.end('Forbidden');
        }
        // Block direct serving of tests directory via HTTP if desired? Keep harmless files readable or skip.
        fs.stat(resolved, (err, stats) => {
          if (err || !stats.isFile()) {
            res.writeHead(404);
            return res.end('Not found');
          }
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
            'Content-Length': stats.size,
          });
          if (req.method === 'HEAD') return res.end();
          fs.createReadStream(resolved).pipe(res);
        });
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Bad request' });
    }
  });

  server.on('close', () => {
    clearInterval(heartbeat);
    for (const room of rooms.values()) {
      for (const client of room.clients) {
        try { client.res.end(); } catch { /* ignore */ }
      }
      room.clients.clear();
    }
  });

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const PORT = Number(process.env.PORT || 8754);
  const HOST = '0.0.0.0';
  const server = createServer();
  server.listen(PORT, HOST, () => {
    const ips = getLanIps();
    console.log(`128D · ГИПЕРШАХМАТЫ сервер запущен:`);
    console.log(`  Local: http://127.0.0.1:${PORT}/`);
    for (const ip of ips) {
      console.log(`  LAN:   http://${ip}:${PORT}/`);
    }
  });
}
