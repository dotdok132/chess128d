// 128D · ГИПЕРШАХМАТЫ — Lazy-loaded WebRTC P2P multiplayer transport (PeerJS)
// Used automatically on static hosts like GitHub Pages where server.mjs is absent.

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
} from './engine128.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'chess128d-';
const PEERJS_URLS = [
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
];

let peerJsLoadPromise = null;

function loadPeerJS() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (peerJsLoadPromise) return peerJsLoadPromise;

  peerJsLoadPromise = new Promise((resolve, reject) => {
    let idx = 0;
    const tryNext = () => {
      if (idx >= PEERJS_URLS.length) {
        peerJsLoadPromise = null;
        return reject(new Error('Не удалось загрузить модуль P2P (PeerJS). Проверьте сеть.'));
      }
      const script = document.createElement('script');
      script.src = PEERJS_URLS[idx++];
      script.async = true;
      script.onload = () => {
        if (window.Peer) resolve(window.Peer);
        else tryNext();
      };
      script.onerror = () => {
        script.remove();
        tryNext();
      };
      document.head.appendChild(script);
    };
    tryNext();
  });
  return peerJsLoadPromise;
}

function genCode() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return code;
}

function buildPayload(code, state, version, seats, connected) {
  const status = getGameStatus128(state);
  return {
    code,
    preset: state.preset,
    version,
    seats: { w: Boolean(seats.w), b: Boolean(seats.b) },
    connected: { ...connected },
    gameStatus: {
      status: status.status,
      winner: status.winner,
      inCheck: status.inCheck,
    },
    state: serializeState128(state),
  };
}

function validateAndApply(state, role, msg) {
  if (role !== 'w' && role !== 'b') {
    return { error: 'Вы наблюдатель — ходить нельзя' };
  }
  if (role !== state.turn) {
    return { error: 'Сейчас ход соперника' };
  }
  const piece = state.pieces.find((p) => p.id === msg.pieceId);
  if (!piece || piece.color !== role) {
    return { error: 'Фигура не найдена' };
  }
  const targetPos = makePos(msg.toPos || {});
  const activeSet = new Set(getActiveAxes(state));
  const diffs = getDiffAxes(piece.pos, targetPos);
  const inferredAxes = [];
  if (Number.isInteger(msg.focusAxis) && msg.focusAxis >= 2 && msg.focusAxis < DIMS) {
    inferredAxes.push(msg.focusAxis);
  }
  for (const df of diffs) {
    if (df.axis >= 2 && !activeSet.has(df.axis) && !inferredAxes.includes(df.axis)) {
      inferredAxes.push(df.axis);
    }
  }
  const legal = getPieceLegalMoves(state, piece.id, inferredAxes, { computeForks: true });
  const matched = legal.find((m) => posEquals(m.toPos, targetPos));
  if (!matched) {
    return { error: 'Недопустимый ход в 128D' };
  }
  return { next: applyMove128(state, matched, { recordHistory: true }) };
}

export async function createP2PRoom({ colorPref = 'w', preset = 'classic', onSync, onError }) {
  const Peer = await loadPeerJS();
  const code = genCode();
  let hostRole = colorPref;
  if (hostRole !== 'w' && hostRole !== 'b') {
    hostRole = Math.random() < 0.5 ? 'w' : 'b';
  }
  const guestRole = hostRole === 'w' ? 'b' : 'w';

  let state = preset === 'etude' ? createForkEtude128State() : createClassic128State();
  let version = 1;
  const seats = { w: hostRole === 'w', b: hostRole === 'b' };
  const conns = new Map(); // conn -> { role }

  const getConnected = () => {
    const c = { w: hostRole === 'w', b: hostRole === 'b', spectators: 0 };
    for (const info of conns.values()) {
      if (info.role === 'w') c.w = true;
      else if (info.role === 'b') c.b = true;
      else c.spectators++;
    }
    return c;
  };

  const broadcast = () => {
    const room = buildPayload(code, state, version, seats, getConnected());
    onSync?.(room);
    for (const conn of conns.keys()) {
      if (conn.open) conn.send({ type: 'sync', room });
    }
    return room;
  };

  const peer = new Peer(`${PEER_PREFIX}${code}`, { debug: 0 });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      peer.destroy();
      reject(new Error('Таймаут подключения к P2P-брокеру'));
    }, 12000);
    peer.once('open', () => {
      clearTimeout(timer);
      resolve();
    });
    peer.once('error', (err) => {
      clearTimeout(timer);
      reject(new Error(err?.type === 'unavailable-id'
        ? 'Код комнаты занят, попробуйте ещё раз'
        : `Ошибка P2P: ${err?.message || err?.type || 'нет связи'}`));
    });
  });

  peer.on('error', (err) => {
    onError?.(`P2P ошибка: ${err?.message || err?.type || 'потеря связи'}`);
  });

  peer.on('connection', (conn) => {
    let assigned = 'spectator';
    if (!seats[guestRole]) {
      assigned = guestRole;
      seats[guestRole] = true;
    }
    conns.set(conn, { role: assigned });

    conn.on('open', () => {
      const room = buildPayload(code, state, version, seats, getConnected());
      conn.send({ type: 'welcome', role: assigned, room });
      broadcast();
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'move') {
        const res = validateAndApply(state, assigned, msg);
        if (res.error) {
          if (conn.open) conn.send({ type: 'error', message: res.error });
          return;
        }
        state = res.next;
        version++;
        broadcast();
      } else if (msg.type === 'reset') {
        if (assigned !== 'w' && assigned !== 'b') return;
        const p = msg.preset === 'etude' ? 'etude' : 'classic';
        state = p === 'etude' ? createForkEtude128State() : createClassic128State();
        version++;
        broadcast();
      }
    });

    const onClose = () => {
      conns.delete(conn);
      if (assigned === guestRole) {
        seats[guestRole] = false;
      }
      broadcast();
    };
    conn.on('close', onClose);
    conn.on('error', onClose);
  });

  const initialRoom = buildPayload(code, state, version, seats, getConnected());

  return {
    code,
    role: hostRole,
    room: initialRoom,
    async sendMove(payload) {
      const res = validateAndApply(state, hostRole, payload);
      if (res.error) return { ok: false, error: res.error };
      state = res.next;
      version++;
      return { ok: true, room: broadcast() };
    },
    async sendReset(newPreset) {
      const p = newPreset === 'etude' ? 'etude' : 'classic';
      state = p === 'etude' ? createForkEtude128State() : createClassic128State();
      version++;
      return { ok: true, room: broadcast() };
    },
    close() {
      for (const conn of conns.keys()) {
        try { conn.close(); } catch { /* ignore */ }
      }
      conns.clear();
      try { peer.destroy(); } catch { /* ignore */ }
    },
  };
}

export async function joinP2PRoom({ code: rawCode, onSync, onError }) {
  const code = (rawCode || '').trim().toUpperCase();
  if (code.length !== 4) throw new Error('Введите 4-значный код комнаты');

  const Peer = await loadPeerJS();
  const peer = new Peer(undefined, { debug: 0 });

  const hostConn = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      peer.destroy();
      reject(new Error('Комната не найдена или хост недоступен'));
    }, 12000);

    peer.once('error', (err) => {
      clearTimeout(timer);
      reject(new Error(err?.type === 'peer-unavailable'
        ? `Комната ${code} не найдена`
        : `Ошибка P2P: ${err?.message || err?.type || 'нет связи'}`));
    });

    peer.once('open', () => {
      const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
      conn.once('open', () => {
        resolve(conn);
      });
      conn.once('error', () => {
        clearTimeout(timer);
        reject(new Error(`Не удалось подключиться к комнате ${code}`));
      });
    });

    peer.on('close', () => clearTimeout(timer));
  });

  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { peer.destroy(); } catch { /* ignore */ }
      reject(new Error('Нет ответа от хоста комнаты'));
    }, 8000);

    hostConn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'welcome') {
        clearTimeout(timer);
        resolve(msg);
      } else if (msg.type === 'sync') {
        onSync?.(msg.room);
      } else if (msg.type === 'error') {
        onError?.(msg.message);
      }
    });

    hostConn.on('close', () => {
      clearTimeout(timer);
      onError?.('Хост закрыл комнату');
    });
  });

  return {
    code,
    role: welcome.role,
    room: welcome.room,
    async sendMove(payload) {
      if (!hostConn.open) return { ok: false, error: 'Связь с хостом потеряна' };
      hostConn.send({ type: 'move', ...payload });
      return { ok: true };
    },
    async sendReset(newPreset) {
      if (!hostConn.open) return { ok: false, error: 'Связь с хостом потеряна' };
      hostConn.send({ type: 'reset', preset: newPreset });
      return { ok: true };
    },
    close() {
      try { hostConn.close(); } catch { /* ignore */ }
      try { peer.destroy(); } catch { /* ignore */ }
    },
  };
}
