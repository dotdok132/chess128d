// 128D · ГИПЕРШАХМАТЫ — Dedicated ES module Web Worker so AI never freezes the 3D crystal.

import { deserializeState128, posToSparse } from './engine128.js';
import { chooseBestMove128 } from './ai128.js';

self.addEventListener('message', (ev) => {
  const { id, state: rawState, color, depth = 2, timeBudgetMs = 600 } = ev.data || {};
  try {
    const state = deserializeState128(rawState);
    const res = chooseBestMove128(state, color, depth, timeBudgetMs);
    const serializedMove = res.move ? {
      ...res.move,
      fromPos: posToSparse(res.move.fromPos),
      toPos: posToSparse(res.move.toPos),
    } : null;
    self.postMessage({
      id,
      ok: true,
      move: serializedMove,
      nodes: res.nodes,
      score: res.score,
      elapsedMs: res.elapsedMs,
    });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || 'AI worker error' });
  }
});
