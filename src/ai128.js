// 128D · ГИПЕРШАХМАТЫ — Time-bounded depth-2 Alpha-Beta AI with repetition avoidance.

import {
  KIND_META,
  applyMove128,
  getActiveAxes,
  getAllLegalMoves,
  getPositionKey,
  isHigherD,
  isKingInCheck128,
  opponent,
} from './engine128.js';

function evaluate128(state, perspective) {
  let score = 0;
  for (const p of state.pieces) {
    const sign = p.color === perspective ? 1 : -1;
    let val = KIND_META[p.kind].value;
    if (p.kind !== 'K') {
      const centerDist = Math.abs(p.pos[0] - 3.5) + Math.abs(p.pos[1] - 3.5);
      val += (7 - centerDist) * 5;
      if (isHigherD(p.pos)) val += 10;
    } else if (p.moved && state.ply < 16 && (p.pos[0] === 6 || p.pos[0] === 2) && p.pos[1] === (p.color === 'w' ? 0 : 7)) {
      val += 30; // reward castling safety
    }
    score += sign * val;
  }

  if (isKingInCheck128(state, opponent(perspective))) score += 50;
  if (isKingInCheck128(state, perspective)) score -= 60;
  return score;
}

function orderScore(m) {
  let s = 0;
  if (m.captureKind) s += 2000 + KIND_META[m.captureKind].value;
  if (m.givesCheck) s += 420;
  if (m.promoteTo) s += 900;
  if (m.castle) s += 300;
  if (m.isHigherD) s += 25;
  const cd = Math.abs(m.toPos[0] - 3.5) + Math.abs(m.toPos[1] - 3.5);
  s += (7 - cd) * 4;
  return s;
}

export function chooseBestMove128(state, color = state.turn, depth = 2, timeBudgetMs = 550) {
  const start = performance.now();
  let nodes = 0;
  let timedOut = false;

  const active = getActiveAxes(state);
  const probeAxis = active.length < 4 ? (active.includes(2) ? 41 : 2) : null;
  const maxRoot = 32;
  const maxInner = 16;

  function negamax(st, curColor, d, alpha, beta) {
    nodes++;
    if ((nodes & 15) === 0 && (performance.now() - start) > timeBudgetMs) {
      timedOut = true;
      return evaluate128(st, curColor);
    }

    const pk = getPositionKey(st);
    const seenCount = st.positionCounts ? (st.positionCounts[pk] || 0) : 0;
    if (seenCount >= 3) return 0;

    const moves = getAllLegalMoves(st, curColor, null, { computeForks: false });
    if (moves.length === 0) {
      return isKingInCheck128(st, curColor) ? -50000 - d * 100 : 0;
    }
    if (d <= 0) {
      const repPen = seenCount >= 2 ? -120 : 0;
      return evaluate128(st, curColor) + repPen;
    }

    moves.sort((a, b) => orderScore(b) - orderScore(a));
    const lim = Math.min(moves.length, d === depth ? maxRoot : maxInner);
    let best = -Infinity;

    for (let i = 0; i < lim; i++) {
      const next = applyMove128(st, moves[i]);
      const val = -negamax(next, opponent(curColor), d - 1, -beta, -alpha);
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (alpha >= beta || timedOut) break;
    }
    return best;
  }

  const rootMoves = getAllLegalMoves(state, color, probeAxis, { computeForks: false });
  if (rootMoves.length === 0) {
    return { move: null, nodes: 0, score: 0, elapsedMs: Math.max(1, Math.round(performance.now() - start)) };
  }

  rootMoves.sort((a, b) => orderScore(b) - orderScore(a));
  const candidates = rootMoves.slice(0, maxRoot);

  let bestMove = candidates[0];
  let bestScore = -Infinity;
  let alpha = -Infinity;
  const beta = Infinity;

  for (const m of candidates) {
    const next = applyMove128(state, m);
    const pk = getPositionKey(next);
    const repPen = (state.positionCounts && state.positionCounts[pk] >= 1) ? -120 : 0;
    const val = -negamax(next, opponent(color), depth - 1, -beta, -alpha) + repPen;
    if (val > bestScore) {
      bestScore = val;
      bestMove = m;
    }
    if (val > alpha) alpha = val;
    if (timedOut) break;
  }

  return {
    move: bestMove,
    nodes,
    score: bestScore,
    elapsedMs: Math.max(1, Math.round(performance.now() - start)),
  };
}
