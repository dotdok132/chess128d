// 128D · ГИПЕРШАХМАТЫ — Genuine 128-dimensional sparse chess engine.
// Every piece occupies an exact coordinate vector Int8Array(128) in Z^128.
// Balanced higher-D rules: sliding pieces cap at |Δ_k| ≤ 2 on higher axes (no Turn-1 Queen flyovers!),
// Knights keep full 128D (2,1) leaps, Pawns can step ±1 into active higher axes to build 128D shields,
// plus Castling (O-O / O-O-O), Threefold Repetition, and 50-move draw rules.

export const DIMS = 128;
export const HIGHER_D_SLIDE_CAP = 2;
export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export const KIND_META = Object.freeze({
  K: { name: 'Король', short: 'Кр', value: 20000 },
  Q: { name: 'Ферзь',  short: 'Ф',  value: 900 },
  R: { name: 'Ладья',  short: 'Л',  value: 500 },
  B: { name: 'Слон',   short: 'С',  value: 330 },
  N: { name: 'Конь',   short: 'К',  value: 320 },
  P: { name: 'Пешка',  short: 'п',  value: 100 },
});

const SUBSCRIPT_DIGITS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
export function toSubscript(num) {
  return String(num).split('').map((ch) => SUBSCRIPT_DIGITS[Number(ch)] ?? ch).join('');
}

export function axisLabel(axis) {
  return `d${toSubscript(axis + 1)}`;
}

export function axisShort(axis) {
  return `d${axis + 1}`;
}

export function inBounds(axis, val) {
  if (axis < 2) return val >= 0 && val <= 7;
  return val >= -3 && val <= 4;
}

export function opponent(color) {
  return color === 'w' ? 'b' : 'w';
}

export function makePos(coords = {}) {
  const pos = new Int8Array(DIMS);
  for (const [k, v] of Object.entries(coords)) {
    const idx = Number(k);
    if (idx >= 0 && idx < DIMS) pos[idx] = v;
  }
  return pos;
}

export function posToSparse(pos) {
  const out = { 0: pos[0], 1: pos[1] };
  for (let i = 2; i < DIMS; i++) {
    if (pos[i] !== 0) out[i] = pos[i];
  }
  return out;
}

export function posEquals(a, b) {
  for (let i = 0; i < DIMS; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function clonePos(pos) {
  return new Int8Array(pos);
}

export function posKey(pos) {
  const parts = [`${pos[0]},${pos[1]}`];
  for (let i = 2; i < DIMS; i++) {
    if (pos[i] !== 0) parts.push(`${i}:${pos[i]}`);
  }
  return parts.join('|');
}

export function isHigherD(pos) {
  for (let i = 2; i < DIMS; i++) {
    if (pos[i] !== 0) return true;
  }
  return false;
}

export function getHigherCoords(pos) {
  const out = [];
  for (let i = 2; i < DIMS; i++) {
    if (pos[i] !== 0) out.push({ axis: i, val: pos[i] });
  }
  return out;
}

export function formatPos(pos, compact = false) {
  const base = `${FILES[pos[0]] ?? pos[0]}${pos[1] + 1}`;
  const hi = getHigherCoords(pos);
  if (hi.length === 0) return base;
  const hiStr = hi.map((c) => `${axisLabel(c.axis)}=${c.val >= 0 ? '+' : ''}${c.val}`).join(', ');
  return compact ? `${base}[${hiStr}]` : `${base} · [${hiStr}]`;
}

export function getDiffAxes(a, b) {
  const axes = [];
  for (let i = 0; i < DIMS; i++) {
    if (a[i] !== b[i]) axes.push({ axis: i, delta: b[i] - a[i] });
  }
  return axes;
}

// Canonical repetition key: side-to-move + sorted piece descriptors (color, kind, sparse pos, moved-if-K/R)
export function getPositionKey(state) {
  const tokens = state.pieces.map((p) => {
    const mv = (p.kind === 'K' || p.kind === 'R') ? (p.moved ? '1' : '0') : '';
    return `${p.color}${p.kind}${mv}@${posKey(p.pos)}`;
  }).sort();
  return `${state.turn}#${tokens.join(';')}`;
}

export function cloneState(state) {
  return {
    turn: state.turn,
    ply: state.ply,
    preset: state.preset,
    halfMoveClock: state.halfMoveClock || 0,
    positionCounts: state.positionCounts ? { ...state.positionCounts } : {},
    pieces: state.pieces.map((p) => ({
      id: p.id,
      color: p.color,
      kind: p.kind,
      pos: new Int8Array(p.pos),
      moved: Boolean(p.moved),
    })),
    captured: state.captured.map((c) => ({ ...c })),
    history: state.history.slice(),
    lastMove: state.lastMove ? {
      ...state.lastMove,
      fromPos: new Int8Array(state.lastMove.fromPos),
      toPos: new Int8Array(state.lastMove.toPos),
    } : null,
  };
}

export function serializeState128(state) {
  return {
    turn: state.turn,
    ply: state.ply,
    preset: state.preset,
    halfMoveClock: state.halfMoveClock || 0,
    positionCounts: state.positionCounts ? { ...state.positionCounts } : {},
    pieces: state.pieces.map((p) => ({
      id: p.id,
      color: p.color,
      kind: p.kind,
      pos: posToSparse(p.pos),
      moved: Boolean(p.moved),
    })),
    captured: state.captured.map((c) => ({ ...c })),
    history: state.history.slice(),
    lastMove: state.lastMove ? {
      pieceId: state.lastMove.pieceId,
      color: state.lastMove.color,
      kind: state.lastMove.kind,
      fromPos: posToSparse(state.lastMove.fromPos),
      toPos: posToSparse(state.lastMove.toPos),
      captureId: state.lastMove.captureId || null,
      captureKind: state.lastMove.captureKind || null,
      axesUsed: state.lastMove.axesUsed ? state.lastMove.axesUsed.slice() : [],
      isHigherD: Boolean(state.lastMove.isHigherD),
      promoteTo: state.lastMove.promoteTo || null,
      castle: state.lastMove.castle || null,
      givesCheck: Boolean(state.lastMove.givesCheck),
    } : null,
  };
}

export function deserializeState128(raw) {
  const st = {
    turn: raw.turn,
    ply: raw.ply,
    preset: raw.preset,
    halfMoveClock: raw.halfMoveClock || 0,
    positionCounts: raw.positionCounts ? { ...raw.positionCounts } : {},
    pieces: raw.pieces.map((p) => ({
      id: p.id,
      color: p.color,
      kind: p.kind,
      pos: makePos(p.pos),
      moved: Boolean(p.moved),
    })),
    captured: (raw.captured || []).map((c) => ({ ...c })),
    history: (raw.history || []).slice(),
    lastMove: raw.lastMove ? {
      ...raw.lastMove,
      fromPos: makePos(raw.lastMove.fromPos),
      toPos: makePos(raw.lastMove.toPos),
    } : null,
  };
  if (Object.keys(st.positionCounts).length === 0) {
    st.positionCounts[getPositionKey(st)] = 1;
  }
  return st;
}

// Active axes: always [0, 1], plus every higher axis k ∈ 2..127 occupied by any piece with pos[k] !== 0.
export function getActiveAxes(state) {
  const used = new Uint8Array(DIMS);
  used[0] = 1;
  used[1] = 1;
  for (const p of state.pieces) {
    for (let i = 2; i < DIMS; i++) {
      if (p.pos[i] !== 0) used[i] = 1;
    }
  }
  const out = [];
  for (let i = 0; i < DIMS; i++) {
    if (used[i]) out.push(i);
  }
  return out;
}

function buildPosMap(pieces) {
  const map = new Map();
  for (const p of pieces) {
    map.set(posKey(p.pos), p);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Universal 128D Attack Geometry (balanced: sliding higher-D capped at ≤ 2, Q uses 1 or 2 axes)
// ---------------------------------------------------------------------------

export function isRayClear128(fromPos, toPos, diffs, dist, pieces) {
  if (dist <= 1) return true;
  const first = diffs[0];
  const s0 = Math.sign(first.delta);

  for (const p of pieces) {
    const pp = p.pos;
    const rel0 = pp[first.axis] - fromPos[first.axis];
    const t = rel0 * s0;
    if (t <= 0 || t >= dist) continue;

    let match = true;
    for (let j = 1; j < diffs.length; j++) {
      const df = diffs[j];
      const expected = fromPos[df.axis] + t * Math.sign(df.delta);
      if (pp[df.axis] !== expected) {
        match = false;
        break;
      }
    }
    if (!match) continue;

    for (let i = 0; i < DIMS; i++) {
      if (fromPos[i] === toPos[i] && pp[i] !== fromPos[i]) {
        match = false;
        break;
      }
    }
    if (match) return false;
  }
  return true;
}

export function canAttack128(attacker, targetPos, pieces) {
  const diffs = getDiffAxes(attacker.pos, targetPos);
  const n = diffs.length;
  if (n === 0) return false;
  const usesHigherD = diffs.some((d) => d.axis >= 2);

  switch (attacker.kind) {
    case 'R': {
      if (n !== 1) return false;
      const dist = Math.abs(diffs[0].delta);
      if (usesHigherD && dist > HIGHER_D_SLIDE_CAP) return false;
      return isRayClear128(attacker.pos, targetPos, diffs, dist, pieces);
    }
    case 'B': {
      if (n !== 2) return false;
      const d0 = Math.abs(diffs[0].delta);
      const d1 = Math.abs(diffs[1].delta);
      if (d0 !== d1) return false;
      if (usesHigherD && d0 > HIGHER_D_SLIDE_CAP) return false;
      return isRayClear128(attacker.pos, targetPos, diffs, d0, pieces);
    }
    case 'Q': {
      // Balanced 128D Queen: 1- or 2-axis rays (full 7 on base plane, ≤ 2 along any higher axis)
      if (n > 2) return false;
      const dist = Math.abs(diffs[0].delta);
      for (let i = 1; i < n; i++) {
        if (Math.abs(diffs[i].delta) !== dist) return false;
      }
      if (usesHigherD && dist > HIGHER_D_SLIDE_CAP) return false;
      return isRayClear128(attacker.pos, targetPos, diffs, dist, pieces);
    }
    case 'N': {
      // Full unmodified 128D Knight leap!
      if (n !== 2) return false;
      const d0 = Math.abs(diffs[0].delta);
      const d1 = Math.abs(diffs[1].delta);
      return (d0 === 2 && d1 === 1) || (d0 === 1 && d1 === 2);
    }
    case 'K': {
      if (n > 2) return false;
      for (let i = 0; i < n; i++) {
        if (Math.abs(diffs[i].delta) !== 1) return false;
      }
      return true;
    }
    case 'P': {
      if (n !== 2) return false;
      const fwd = attacker.color === 'w' ? 1 : -1;
      let hasFwd = false;
      let hasSide = false;
      for (const df of diffs) {
        if (df.axis === 1 && df.delta === fwd) hasFwd = true;
        else if (df.axis !== 1 && Math.abs(df.delta) === 1) hasSide = true;
      }
      return hasFwd && hasSide;
    }
    default:
      return false;
  }
}

export function isSquareAttackedBy(state, targetPos, byColor) {
  for (const p of state.pieces) {
    if (p.color !== byColor) continue;
    if (canAttack128(p, targetPos, state.pieces)) return true;
  }
  return false;
}

export function getCheckAttackers128(state, color) {
  const king = state.pieces.find((p) => p.color === color && p.kind === 'K');
  if (!king) return [];
  const foe = opponent(color);
  const attackers = [];
  for (const p of state.pieces) {
    if (p.color !== foe) continue;
    if (canAttack128(p, king.pos, state.pieces)) {
      attackers.push(p);
    }
  }
  return attackers;
}

export function isKingInCheck128(state, color) {
  return getCheckAttackers128(state, color).length > 0;
}

// ---------------------------------------------------------------------------
// Move Application & Notation
// ---------------------------------------------------------------------------

export function applyMove128(state, move, options = { recordHistory: false }) {
  const next = cloneState(state);
  const piece = next.pieces.find((p) => p.id === move.pieceId);
  if (!piece) return next;

  const capIdx = next.pieces.findIndex((p) => p.color !== piece.color && posEquals(p.pos, move.toPos));
  let capturedPiece = null;
  if (capIdx >= 0) {
    [capturedPiece] = next.pieces.splice(capIdx, 1);
    next.captured.push({
      id: capturedPiece.id,
      color: capturedPiece.color,
      kind: capturedPiece.kind,
    });
  }

  piece.pos = new Int8Array(move.toPos);
  piece.moved = true;

  // Castling: move partner Rook cleanly on base plane
  if (move.castle && move.rookId && move.rookTo) {
    const rook = next.pieces.find((p) => p.id === move.rookId);
    if (rook) {
      rook.pos = makePos({ 0: move.rookTo[0], 1: move.rookTo[1] });
      rook.moved = true;
    }
  }

  if (move.promoteTo) {
    piece.kind = move.promoteTo;
  }

  next.turn = opponent(state.turn);
  next.ply = state.ply + 1;
  next.halfMoveClock = (capturedPiece || piece.kind === 'P' || move.kind === 'P')
    ? 0
    : (state.halfMoveClock || 0) + 1;

  const pk = getPositionKey(next);
  next.positionCounts[pk] = (next.positionCounts[pk] || 0) + 1;

  if (options.recordHistory) {
    const givesCheck = isKingInCheck128(next, next.turn);
    const enriched = {
      ...move,
      captureId: capturedPiece ? capturedPiece.id : move.captureId,
      givesCheck,
      fromPos: new Int8Array(move.fromPos),
      toPos: new Int8Array(move.toPos),
    };
    next.lastMove = enriched;
    next.history.push(formatMove128(next.ply, enriched));
  } else {
    next.lastMove = {
      ...move,
      fromPos: new Int8Array(move.fromPos),
      toPos: new Int8Array(move.toPos),
    };
  }

  return next;
}

export function formatMove128(ply, move) {
  const num = String(ply).padStart(2, '0');
  const side = move.color === 'w' ? 'Б' : 'Ч';
  if (move.castle) {
    return `${num}. ${side} ${move.castle}${move.givesCheck ? ' +ШАХ' : ''}`;
  }
  const k = KIND_META[move.kind].short;
  const sep = move.captureId ? '×' : '→';
  const fromStr = formatPos(move.fromPos, true);
  const toStr = formatPos(move.toPos, true);
  const tags = [];
  if (move.promoteTo) tags.push(`=${KIND_META[move.promoteTo].short}`);
  if (move.forkTargets && move.forkTargets.length >= 2) {
    tags.push(`ВИЛКА×${move.forkTargets.length}`);
  }
  if (move.givesCheck) tags.push('+ШАХ');
  return `${num}. ${side} ${k} ${fromStr}${sep}${toStr}${tags.length ? ' ' + tags.join(' ') : ''}`;
}

// ---------------------------------------------------------------------------
// Move Generation & 128D Fork Detection
// ---------------------------------------------------------------------------

// Accepts null, a single axis number, OR an array of open axis numbers (for pinned boards!).
function buildAxisSet(activeAxes, focusAxes) {
  if (focusAxes === null || focusAxes === undefined) return activeAxes;
  const set = new Set(activeAxes);
  if (Array.isArray(focusAxes)) {
    for (const ax of focusAxes) {
      if (Number.isInteger(ax) && ax >= 0 && ax < DIMS) set.add(ax);
    }
  } else if (Number.isInteger(focusAxes) && focusAxes >= 0 && focusAxes < DIMS) {
    set.add(focusAxes);
  }
  return [...set].sort((a, b) => a - b);
}

function generatePseudoMovesForPiece(piece, state, activeAxes, axes, posMap, kingInCheckNow) {
  const moves = [];
  const p = piece.pos;
  const color = piece.color;
  const seen = new Set();

  const tryAdd = (toPos, captureOnly = false, moveOnly = false, promoteTo = null, extra = null) => {
    const key = posKey(toPos);
    if (seen.has(key)) return;
    const occ = posMap.get(key);
    if (occ && occ.color === color) return;
    if (captureOnly && !occ) return;
    if (moveOnly && occ) return;
    seen.add(key);

    const diffs = getDiffAxes(p, toPos);
    moves.push({
      pieceId: piece.id,
      color,
      kind: piece.kind,
      fromPos: new Int8Array(p),
      toPos: new Int8Array(toPos),
      captureId: occ ? occ.id : null,
      captureKind: occ ? occ.kind : null,
      axesUsed: diffs.map((d) => d.axis),
      isHigherD: isHigherD(toPos),
      promoteTo,
      castle: extra?.castle || null,
      rookId: extra?.rookId || null,
      rookTo: extra?.rookTo || null,
      forkTargets: [],
      isFork: false,
      givesCheck: false,
    });
  };

  const emitRay = (axisList, signs) => {
    const usesHigherD = axisList.some((a) => a >= 2);
    const maxStep = usesHigherD ? HIGHER_D_SLIDE_CAP : 7;
    const cur = new Int8Array(p);
    for (let step = 1; step <= maxStep; step++) {
      let ok = true;
      for (let i = 0; i < axisList.length; i++) {
        const ax = axisList[i];
        const nv = p[ax] + signs[i] * step;
        if (!inBounds(ax, nv)) {
          ok = false;
          break;
        }
        cur[ax] = nv;
      }
      if (!ok) break;
      const key = posKey(cur);
      const occ = posMap.get(key);
      if (!occ) {
        tryAdd(cur);
      } else {
        if (occ.color !== color) tryAdd(cur);
        break;
      }
    }
  };

  if (piece.kind === 'R' || piece.kind === 'Q') {
    for (const a of axes) {
      emitRay([a], [1]);
      emitRay([a], [-1]);
    }
  }

  if (piece.kind === 'B' || piece.kind === 'Q') {
    for (let i = 0; i < axes.length; i++) {
      for (let j = i + 1; j < axes.length; j++) {
        const a = axes[i], b = axes[j];
        emitRay([a, b], [1, 1]);
        emitRay([a, b], [1, -1]);
        emitRay([a, b], [-1, 1]);
        emitRay([a, b], [-1, -1]);
      }
    }
  }

  if (piece.kind === 'N') {
    for (let i = 0; i < axes.length; i++) {
      for (let j = i + 1; j < axes.length; j++) {
        const a = axes[i], b = axes[j];
        for (const [da, db] of [
          [2, 1], [2, -1], [-2, 1], [-2, -1],
          [1, 2], [1, -2], [-1, 2], [-1, -2],
        ]) {
          const na = p[a] + da;
          const nb = p[b] + db;
          if (!inBounds(a, na) || !inBounds(b, nb)) continue;
          const cur = new Int8Array(p);
          cur[a] = na;
          cur[b] = nb;
          tryAdd(cur);
        }
      }
    }
  }

  if (piece.kind === 'K') {
    // CRITICAL 128D RULE: When in check, King cannot escape by opening a virgin empty axis!
    const kAxes = kingInCheckNow ? activeAxes : axes;
    for (const a of kAxes) {
      for (const s of [1, -1]) {
        const nv = p[a] + s;
        if (!inBounds(a, nv)) continue;
        const cur = new Int8Array(p);
        cur[a] = nv;
        tryAdd(cur);
      }
    }
    for (let i = 0; i < kAxes.length; i++) {
      for (let j = i + 1; j < kAxes.length; j++) {
        const a = kAxes[i], b = kAxes[j];
        for (const sa of [1, -1]) {
          for (const sb of [1, -1]) {
            const na = p[a] + sa;
            const nb = p[b] + sb;
            if (!inBounds(a, na) || !inBounds(b, nb)) continue;
            const cur = new Int8Array(p);
            cur[a] = na;
            cur[b] = nb;
            tryAdd(cur);
          }
        }
      }
    }

    // Classic Castling (O-O / O-O-O) on base plane (d1, d2)
    if (!piece.moved && !kingInCheckNow && !isHigherD(p) && p[0] === 4) {
      const rank = color === 'w' ? 0 : 7;
      if (p[1] === rank) {
        const foe = opponent(color);
        const tryCastle = (rookFile, emptyFiles, kingDestFile, rookDestFile, label) => {
          const rookKey = posKey(makePos({ 0: rookFile, 1: rank }));
          const rook = posMap.get(rookKey);
          if (!rook || rook.color !== color || rook.kind !== 'R' || rook.moved || isHigherD(rook.pos)) return;
          for (const ef of emptyFiles) {
            if (posMap.has(posKey(makePos({ 0: ef, 1: rank })))) return;
          }
          const passFile = label === 'O-O' ? 5 : 3;
          if (isSquareAttackedBy(state, makePos({ 0: passFile, 1: rank }), foe)) return;
          if (isSquareAttackedBy(state, makePos({ 0: kingDestFile, 1: rank }), foe)) return;
          tryAdd(
            makePos({ 0: kingDestFile, 1: rank }),
            false,
            true,
            null,
            { castle: label, rookId: rook.id, rookTo: [rookDestFile, rank] }
          );
        };
        tryCastle(7, [5, 6], 6, 5, 'O-O');
        tryCastle(0, [1, 2, 3], 2, 3, 'O-O-O');
      }
    }
  }

  if (piece.kind === 'P') {
    const fwd = color === 'w' ? 1 : -1;
    const startRank = color === 'w' ? 1 : 6;
    const promoRank = color === 'w' ? 7 : 0;

    // Forward 1 along d2 (axis 1)
    const n1 = p[1] + fwd;
    if (inBounds(1, n1)) {
      const cur = new Int8Array(p);
      cur[1] = n1;
      if (!posMap.has(posKey(cur))) {
        tryAdd(cur, false, true, n1 === promoRank ? 'Q' : null);
        // Forward 2 from starting rank on base plane
        if (!piece.moved && p[1] === startRank && !isHigherD(p)) {
          const n2 = p[1] + 2 * fwd;
          if (inBounds(1, n2)) {
            const cur2 = new Int8Array(p);
            cur2[1] = n2;
            if (!posMap.has(posKey(cur2))) {
              tryAdd(cur2, false, true, null);
            }
          }
        }
      }

      // Diagonal captures along (+fwd on d2, ±1 on any other axis in axes)
      for (const a of axes) {
        if (a === 1) continue;
        for (const s of [1, -1]) {
          const na = p[a] + s;
          if (!inBounds(a, na)) continue;
          const cap = new Int8Array(p);
          cap[1] = n1;
          cap[a] = na;
          tryAdd(cap, true, false, n1 === promoRank ? 'Q' : null);
        }
      }
    }

    // 128D Pawn Shield: quiet ±1 step into any already-active higher axis (a >= 2)
    for (const a of activeAxes) {
      if (a < 2) continue;
      for (const s of [1, -1]) {
        const na = p[a] + s;
        if (!inBounds(a, na)) continue;
        const sh = new Int8Array(p);
        sh[a] = na;
        tryAdd(sh, false, true, null);
      }
    }
  }

  return moves;
}

function enrichMoveTactics(nextState, movedPiece, move) {
  const foe = opponent(move.color);
  const movedAfter = nextState.pieces.find((p) => p.id === movedPiece.id);
  if (movedAfter) {
    const targets = [];
    for (const enemy of nextState.pieces) {
      if (enemy.color !== foe) continue;
      if (canAttack128(movedAfter, enemy.pos, nextState.pieces)) {
        targets.push({
          id: enemy.id,
          kind: enemy.kind,
          pos: new Int8Array(enemy.pos),
        });
      }
    }
    targets.sort((a, b) => KIND_META[b.kind].value - KIND_META[a.kind].value);
    move.forkTargets = targets;
    move.isFork = targets.length >= 2;
  }
  move.givesCheck = isKingInCheck128(nextState, foe);
}

export function getPieceLegalMoves(state, pieceId, focusAxes = null, options = { computeForks: true }) {
  const piece = state.pieces.find((p) => p.id === pieceId);
  if (!piece || piece.color !== state.turn) return [];

  const activeAxes = getActiveAxes(state);
  const axes = buildAxisSet(activeAxes, focusAxes);
  const posMap = buildPosMap(state.pieces);
  const inCheckNow = isKingInCheck128(state, state.turn);

  const pseudo = generatePseudoMovesForPiece(piece, state, activeAxes, axes, posMap, inCheckNow);
  const legal = [];

  for (const m of pseudo) {
    const next = applyMove128(state, m);
    if (!isKingInCheck128(next, state.turn)) {
      if (options.computeForks) {
        enrichMoveTactics(next, piece, m);
      } else {
        m.givesCheck = isKingInCheck128(next, opponent(state.turn));
      }
      legal.push(m);
    }
  }

  return legal;
}

export function getAllLegalMoves(state, color = state.turn, focusAxes = null, options = { computeForks: false }) {
  const origTurn = state.turn;
  const activeAxes = getActiveAxes(state);
  const axes = buildAxisSet(activeAxes, focusAxes);
  const posMap = buildPosMap(state.pieces);
  const inCheckNow = isKingInCheck128(state, color);
  const legal = [];

  for (const piece of state.pieces) {
    if (piece.color !== color) continue;
    const pseudo = generatePseudoMovesForPiece(piece, state, activeAxes, axes, posMap, inCheckNow);
    for (const m of pseudo) {
      const next = applyMove128({ ...state, turn: color }, m);
      if (!isKingInCheck128(next, color)) {
        if (options.computeForks) {
          enrichMoveTactics(next, piece, m);
        } else {
          m.givesCheck = isKingInCheck128(next, opponent(color));
        }
        legal.push(m);
      }
    }
  }
  state.turn = origTurn;
  return legal;
}

export function getGameStatus128(state) {
  const attackers = getCheckAttackers128(state, state.turn);
  const inCheck = attackers.length > 0;

  // Draw rules: threefold repetition or 50-move clock
  const pk = getPositionKey(state);
  if ((state.positionCounts && state.positionCounts[pk] >= 3)) {
    return { status: 'draw', reason: 'repetition', winner: null, inCheck, attackers };
  }
  if ((state.halfMoveClock || 0) >= 100) {
    return { status: 'draw', reason: '50-move', winner: null, inCheck, attackers };
  }

  const legal = getAllLegalMoves(state, state.turn, null, { computeForks: false });
  if (legal.length === 0) {
    if (inCheck) {
      return { status: 'checkmate', winner: opponent(state.turn), inCheck: true, attackers };
    }
    return { status: 'stalemate', winner: null, inCheck: false, attackers: [] };
  }
  return { status: 'playing', winner: null, inCheck, attackers };
}

// ---------------------------------------------------------------------------
// Starting Positions
// ---------------------------------------------------------------------------

function finalizeInitialState(state) {
  state.halfMoveClock = 0;
  state.positionCounts = { [getPositionKey(state)]: 1 };
  return state;
}

export function createClassic128State() {
  const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  const pieces = [];
  for (let x = 0; x < 8; x++) {
    pieces.push({ id: `w${back[x]}${x}`, color: 'w', kind: back[x], pos: makePos({ 0: x, 1: 0 }), moved: false });
    pieces.push({ id: `wP${x}`, color: 'w', kind: 'P', pos: makePos({ 0: x, 1: 1 }), moved: false });
    pieces.push({ id: `bP${x}`, color: 'b', kind: 'P', pos: makePos({ 0: x, 1: 6 }), moved: false });
    pieces.push({ id: `b${back[x]}${x}`, color: 'b', kind: back[x], pos: makePos({ 0: x, 1: 7 }), moved: false });
  }
  return finalizeInitialState({
    turn: 'w',
    ply: 0,
    preset: 'classic',
    pieces,
    captured: [],
    history: [],
    lastMove: null,
  });
}

export function createForkEtude128State() {
  // White Knight jumps d4 (3,3,0) -> d6 [d₄₂=+1]: TRIPLE royal fork on bK, bQ, bR + CHECK!
  return finalizeInitialState({
    turn: 'w',
    ply: 0,
    preset: 'etude',
    pieces: [
      { id: 'wK', kind: 'K', color: 'w', pos: makePos({ 0: 4, 1: 0 }), moved: true },
      { id: 'wQ', kind: 'Q', color: 'w', pos: makePos({ 0: 3, 1: 0 }), moved: true },
      { id: 'wR', kind: 'R', color: 'w', pos: makePos({ 0: 0, 1: 0 }), moved: true },
      { id: 'wB', kind: 'B', color: 'w', pos: makePos({ 0: 5, 1: 1 }), moved: true },
      { id: 'wN', kind: 'N', color: 'w', pos: makePos({ 0: 3, 1: 3 }), moved: true },
      { id: 'wP1', kind: 'P', color: 'w', pos: makePos({ 0: 4, 1: 1 }), moved: false },
      { id: 'wP2', kind: 'P', color: 'w', pos: makePos({ 0: 2, 1: 2 }), moved: true },

      { id: 'bK', kind: 'K', color: 'b', pos: makePos({ 0: 5, 1: 5 }), moved: true },
      { id: 'bQ', kind: 'Q', color: 'b', pos: makePos({ 0: 1, 1: 5 }), moved: true },
      { id: 'bR', kind: 'R', color: 'b', pos: makePos({ 0: 3, 1: 7 }), moved: true },
      { id: 'bN', kind: 'N', color: 'b', pos: makePos({ 0: 6, 1: 5, 16: 1 }), moved: true },
      { id: 'bP1', kind: 'P', color: 'b', pos: makePos({ 0: 5, 1: 6 }), moved: false },
      { id: 'bP2', kind: 'P', color: 'b', pos: makePos({ 0: 1, 1: 6 }), moved: false },
    ],
    captured: [],
    history: [],
    lastMove: null,
  });
}
