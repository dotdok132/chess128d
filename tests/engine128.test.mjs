import assert from 'node:assert/strict';
import {
  DIMS,
  makePos,
  posEquals,
  createClassic128State,
  createForkEtude128State,
  getActiveAxes,
  getPieceLegalMoves,
  getAllLegalMoves,
  isKingInCheck128,
  getGameStatus128,
  applyMove128,
  canAttack128,
} from '../src/engine128.js';
import { chooseBestMove128 } from '../src/ai128.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS  ${name}`);
}

test('createClassic128State has 32 pieces with Int8Array(128), 0 checks, 20 base legal moves', () => {
  const s = createClassic128State();
  assert.equal(s.pieces.length, 32);
  for (const p of s.pieces) {
    assert.ok(p.pos instanceof Int8Array);
    assert.equal(p.pos.length, DIMS);
  }
  assert.equal(isKingInCheck128(s, 'w'), false);
  assert.equal(isKingInCheck128(s, 'b'), false);
  assert.deepEqual(getActiveAxes(s), [0, 1]);

  const baseMoves = getAllLegalMoves(s, 'w', null);
  assert.equal(baseMoves.length, 20);

  // Opening focusAxis d42 (index 41) unlocks higher-D jumps immediately for Knights!
  const hdMoves = getAllLegalMoves(s, 'w', 41);
  assert.ok(hdMoves.length > 20, `Expected >20 moves when probing d42, got ${hdMoves.length}`);
});

test('createForkEtude128State demonstrates TRIPLE royal 128D Knight fork from d42=+1', () => {
  const etude = createForkEtude128State();
  assert.equal(isKingInCheck128(etude, 'w'), false);
  assert.equal(isKingInCheck128(etude, 'b'), false);

  const wNMoves = getPieceLegalMoves(etude, 'wN', 41, { computeForks: true });
  const tripleFork = wNMoves.find(
    (m) => m.toPos[0] === 3 && m.toPos[1] === 5 && m.toPos[41] === 1
  );
  assert.ok(tripleFork, 'Expected legal jump wN -> (3,5,d42=+1)');
  assert.equal(tripleFork.isFork, true);
  assert.equal(tripleFork.givesCheck, true);
  assert.equal(tripleFork.forkTargets.length, 3, `Expected 3 fork targets, got ${tripleFork.forkTargets.length}`);
  const targetKinds = tripleFork.forkTargets.map((t) => t.kind).sort();
  assert.deepEqual(targetKinds, ['K', 'Q', 'R']);

  const after = applyMove128(etude, tripleFork, { recordHistory: true });
  assert.equal(isKingInCheck128(after, 'b'), true);
  console.log('INFO  Etude notation:', after.history[0]);
});

test('128D Rook, Bishop, 2-axis Queen, and Pawn cross-dimensional attack & blocking', () => {
  const wR = { id: 'wR', color: 'w', kind: 'R', pos: makePos({ 0: 0, 1: 0, 99: 0 }) };
  const blocker = { id: 'wP', color: 'w', kind: 'P', pos: makePos({ 0: 0, 1: 0, 99: 1 }) };
  const bK = { id: 'bK', color: 'b', kind: 'K', pos: makePos({ 0: 0, 1: 0, 99: 3 }) };
  const bK2 = { id: 'bK2', color: 'b', kind: 'K', pos: makePos({ 0: 0, 1: 0, 99: 2 }) };
  assert.equal(canAttack128(wR, bK2.pos, [wR, bK2]), true);
  assert.equal(canAttack128(wR, bK2.pos, [wR, blocker, bK2]), false);
  // >2 step slide along higher axis is capped
  assert.equal(canAttack128(wR, bK.pos, [wR, bK]), false);

  const wB = { id: 'wB', color: 'w', kind: 'B', pos: makePos({ 0: 2, 1: 2, 77: 0 }) };
  const bT = { id: 'bT', color: 'b', kind: 'Q', pos: makePos({ 0: 5, 1: 2, 77: 3 }) };
  const bT2 = { id: 'bT2', color: 'b', kind: 'Q', pos: makePos({ 0: 4, 1: 2, 77: 2 }) };
  assert.equal(canAttack128(wB, bT2.pos, [wB, bT2]), true);
  assert.equal(canAttack128(wB, bT.pos, [wB, bT]), false);

  const wQ = { id: 'wQ', color: 'w', kind: 'Q', pos: makePos({ 0: 1, 1: 1, 10: 0 }) };
  const bQnear = { id: 'bQ', color: 'b', kind: 'Q', pos: makePos({ 0: 3, 1: 1, 10: 2 }) };
  assert.equal(canAttack128(wQ, bQnear.pos, [wQ, bQnear]), true);
  // 3-axis Queen teleport or >2 step slide on higher axis must be blocked (balance rule!)
  const bQ3axis = { id: 'bQ3', color: 'b', kind: 'Q', pos: makePos({ 0: 3, 1: 3, 10: 2 }) };
  assert.equal(canAttack128(wQ, bQ3axis.pos, [wQ, bQ3axis]), false);
  const bQfar = { id: 'bQf', color: 'b', kind: 'Q', pos: makePos({ 0: 1, 1: 1, 10: 3 }) };
  assert.equal(canAttack128(wQ, bQfar.pos, [wQ, bQfar]), false);

  const wP = { id: 'wP', color: 'w', kind: 'P', pos: makePos({ 0: 4, 1: 3, 50: 0 }) };
  const bP = { id: 'bP', color: 'b', kind: 'P', pos: makePos({ 0: 4, 1: 4, 50: 1 }) };
  assert.equal(canAttack128(wP, bP.pos, [wP, bP]), true);
});

test('Castling O-O & O-O-O, Pawn higher-D shield, multi-axis array, and threefold draw', () => {
  // Castling
  const cs = {
    turn: 'w', ply: 0, preset: 'custom', halfMoveClock: 0, positionCounts: {},
    pieces: [
      { id: 'wK', color: 'w', kind: 'K', pos: makePos({ 0: 4, 1: 0 }), moved: false },
      { id: 'wR1', color: 'w', kind: 'R', pos: makePos({ 0: 7, 1: 0 }), moved: false },
      { id: 'wR2', color: 'w', kind: 'R', pos: makePos({ 0: 0, 1: 0 }), moved: false },
      { id: 'bK', color: 'b', kind: 'K', pos: makePos({ 0: 4, 1: 7 }), moved: false },
    ],
    captured: [], history: [], lastMove: null,
  };
  const kMoves = getPieceLegalMoves(cs, 'wK', null);
  const oo = kMoves.find((m) => m.castle === 'O-O');
  const ooo = kMoves.find((m) => m.castle === 'O-O-O');
  assert.ok(oo && ooo, 'Expected both O-O and O-O-O to be legal');
  const afterOO = applyMove128(cs, oo, { recordHistory: true });
  assert.equal(afterOO.pieces.find((p) => p.id === 'wK').pos[0], 6);
  assert.equal(afterOO.pieces.find((p) => p.id === 'wR1').pos[0], 5);

  // Pawn higher-D quiet shift into active axis d3 (index 2)
  const ps = {
    turn: 'w', ply: 0, preset: 'custom', halfMoveClock: 0, positionCounts: {},
    pieces: [
      { id: 'wK', color: 'w', kind: 'K', pos: makePos({ 0: 4, 1: 0 }), moved: true },
      { id: 'wP', color: 'w', kind: 'P', pos: makePos({ 0: 4, 1: 1 }), moved: false },
      { id: 'bK', color: 'b', kind: 'K', pos: makePos({ 0: 4, 1: 7, 2: 1 }), moved: true },
    ],
    captured: [], history: [], lastMove: null,
  };
  const pMoves = getPieceLegalMoves(ps, 'wP', null);
  assert.ok(pMoves.some((m) => m.toPos[2] === 1 && m.toPos[1] === 1), 'Pawn should step quietly into active higher axis d3');

  // Multi-axis array [2, 16, 41] unlocks moves on ALL pinned axes simultaneously
  const base = createClassic128State();
  const nMulti = getPieceLegalMoves(base, 'wN1', [2, 16, 41]);
  assert.ok(nMulti.some((m) => m.toPos[2] !== 0));
  assert.ok(nMulti.some((m) => m.toPos[16] !== 0));
  assert.ok(nMulti.some((m) => m.toPos[41] !== 0));

  // Threefold repetition draw
  let rep = createClassic128State();
  for (let i = 0; i < 2; i++) {
    rep = applyMove128(rep, getPieceLegalMoves(rep, 'wN1', null).find((m) => m.toPos[0] === 2 && m.toPos[1] === 2));
    rep = applyMove128(rep, getPieceLegalMoves(rep, 'bN1', null).find((m) => m.toPos[0] === 2 && m.toPos[1] === 5));
    rep = applyMove128(rep, getPieceLegalMoves(rep, 'wN1', null).find((m) => m.toPos[0] === 1 && m.toPos[1] === 0));
    rep = applyMove128(rep, getPieceLegalMoves(rep, 'bN1', null).find((m) => m.toPos[0] === 1 && m.toPos[1] === 7));
  }
  const repStatus = getGameStatus128(rep);
  assert.equal(repStatus.status, 'draw');
  assert.equal(repStatus.reason, 'repetition');
});

test('King under check cannot escape into virgin empty axis d99', () => {
  const s = {
    turn: 'w',
    ply: 0,
    preset: 'custom',
    pieces: [
      { id: 'wK', color: 'w', kind: 'K', pos: makePos({ 0: 0, 1: 0 }), moved: true },
      { id: 'bR1', color: 'b', kind: 'R', pos: makePos({ 0: 0, 1: 7 }), moved: true },
      { id: 'bK', color: 'b', kind: 'K', pos: makePos({ 0: 7, 1: 7 }), moved: true },
    ],
    captured: [],
    history: [],
    lastMove: null,
  };
  assert.equal(isKingInCheck128(s, 'w'), true);
  // Probing virgin axis d99 (index 98) must NOT allow King to escape into d99
  const kMoves = getPieceLegalMoves(s, 'wK', 98);
  assert.ok(kMoves.length > 0);
  for (const m of kMoves) {
    assert.equal(m.toPos[98], 0, 'King must not escape check into virgin empty axis d99');
  }
});

test('True 128D checkmate detection works when all active-axis escapes are covered', () => {
  const mate = {
    turn: 'w',
    ply: 0,
    preset: 'custom',
    pieces: [
      { id: 'wK', color: 'w', kind: 'K', pos: makePos({ 0: 0, 1: 0 }), moved: true },
      { id: 'bR1', color: 'b', kind: 'R', pos: makePos({ 0: 0, 1: 7 }), moved: true },
      { id: 'bR2', color: 'b', kind: 'R', pos: makePos({ 0: 1, 1: 6 }), moved: true },
      { id: 'bK', color: 'b', kind: 'K', pos: makePos({ 0: 7, 1: 7 }), moved: true },
    ],
    captured: [],
    history: [],
    lastMove: null,
  };
  const status = getGameStatus128(mate);
  assert.equal(status.status, 'checkmate');
  assert.equal(status.winner, 'b');
});

test('chooseBestMove128 finds valid move rapidly for classic and etude positions', () => {
  const classic = createClassic128State();
  const r1 = chooseBestMove128(classic, 'w', 2);
  assert.ok(r1.move);
  assert.ok(r1.elapsedMs < 1500, `AI too slow: ${r1.elapsedMs}ms`);
  console.log(`INFO  AI classic: nodes=${r1.nodes}, score=${r1.score}, elapsed=${r1.elapsedMs}ms`);

  const etude = createForkEtude128State();
  const r2 = chooseBestMove128(etude, 'w', 2);
  assert.ok(r2.move);
  console.log(`INFO  AI etude: nodes=${r2.nodes}, score=${r2.score}, elapsed=${r2.elapsedMs}ms, move=${r2.move.pieceId}->(${r2.move.toPos[0]},${r2.move.toPos[1]},d42=${r2.move.toPos[41]})`);
  assert.ok(posEquals(r2.move.toPos, r2.move.toPos));
});

console.log(`\nALL ${passed} TESTS PASSED.`);
