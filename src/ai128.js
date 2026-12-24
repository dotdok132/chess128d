// 128D · ГИПЕРШАХМАТЫ — Depth-2 Alpha-Beta AI with strategic higher-dimension probing.

import {
  KIND_META,
  applyMove128,
  getActiveAxes,
  getAllLegalMoves,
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
      // Base-plane centralization (d1, d2)
      const centerDist = Math.abs(p.pos[0] - 3.5) + Math.abs(p.pos[1] - 3.5);
      val += (7 - centerDist) * 5;
      // Subtle reward for active maneuvering in higher dimensions
      if (isHigherD(p.pos)) val += 14;
    }
    score += sign * val;
  }

  if (isKingInCheck128(state, opponent(perspective))) score += 65;
  if (isKingInCheck128(state, perspective)) score -= 70;
  return score;
}

function orderScore(m) {
  let s = 0;
  if (m.captureKind) s += 2000 + KIND_META[m.captureKind].value;
  if (m.givesCheck) s += 550;
  if (m.promoteTo) s += 900;
  if (m.isHigherD) s += 45;
  // Encourage slight centralization
  const cd = Math.abs(m.toPos[0] - 3.5) + Math.abs(m.toPos[1] - 3.5);
  s += (7 - cd) * 4;
  return s;
}

export function chooseBestMove128(state, color = state.turn, depth = 2) {
  const start = performance.now();
  let nodes = 0;
  const active = getActiveAxes(state);
  // Probe 1 higher dimension strategically when fewer than 4 higher axes are open
  const probeAxis = active.length < 4 ? (active.includes(2) ? 41 : 2) : null;

  const maxRoot = 34;
  const maxInner = 18;

  function negamax(st, curColor, d, alpha, beta) {
    nodes++;
    const moves = getAllLegalMoves(st, curColor, null, { computeForks: false });
    if (moves.length === 0) {
      return isKingInCheck128(st, curColor) ? -50000 - d * 100 : 0;
    }
    if (d <= 0) return evaluate128(st, curColor);

    moves.sort((a, b) => orderScore(b) - orderScore(a));
    const lim = Math.min(moves.length, d === depth ? maxRoot : maxInner);
    let best = -Infinity;

    for (let i = 0; i < lim; i++) {
      const next = applyMove128(st, moves[i]);
      const val = -negamax(next, opponent(curColor), d - 1, -beta, -alpha);
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (alpha >= beta) break;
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
    const val = -negamax(next, opponent(color), depth - 1, -beta, -alpha);
    if (val > bestScore) {
      bestScore = val;
      bestMove = m;
    }
    if (val > alpha) alpha = val;
  }

  return {
    move: bestMove,
    nodes,
    score: bestScore,
    elapsedMs: Math.max(1, Math.round(performance.now() - start)),
  };
}
