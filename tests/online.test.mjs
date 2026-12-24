import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from '../server.mjs';
import { deserializeState128, getPieceLegalMoves } from '../src/engine128.js';

function openSse(url) {
  return new Promise((resolve, reject) => {
    const events = [];
    const waiters = [];

    const req = http.get(url, (res) => {
      if (res.statusCode !== 200) {
        return reject(new Error(`SSE HTTP ${res.statusCode}`));
      }
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (frame.startsWith(':')) continue;
          const lines = frame.split('\n');
          let event = 'message';
          let data = '';
          for (const ln of lines) {
            if (ln.startsWith('event:')) event = ln.slice(6).trim();
            else if (ln.startsWith('data:')) data += ln.slice(5).trim();
          }
          if (data) {
            const parsed = { event, data: JSON.parse(data) };
            events.push(parsed);
            while (waiters.length > 0) {
              const w = waiters[0];
              if (w.pred(parsed)) {
                waiters.shift();
                w.res(parsed);
              } else {
                break;
              }
            }
          }
        }
      });

      resolve({
        events,
        waitFor(pred, timeoutMs = 2000) {
          const found = events.find(pred);
          if (found) return Promise.resolve(found);
          return new Promise((resW, rejW) => {
            const timer = setTimeout(() => rejW(new Error('SSE waitFor timeout')), timeoutMs);
            waiters.push({
              pred,
              res: (ev) => {
                clearTimeout(timer);
                resW(ev);
              },
            });
          });
        },
        close() {
          req.destroy();
        },
      });
    });
    req.on('error', reject);
  });
}

async function run() {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  let sseW = null;
  let sseB = null;

  try {
    // 1. /api/info
    const infoRes = await fetch(`${base}/api/info`);
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.port, port);
    assert.ok(Array.isArray(info.lanIps));
    console.log('PASS  GET /api/info');

    // 2. Create room as White in etude (triple fork demo)
    const createRes = await fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colorPref: 'w', preset: 'etude' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.role, 'w');
    assert.equal(created.code.length, 4);
    console.log(`PASS  POST /api/rooms (${created.code})`);

    // 3. Join room as Black
    const joinRes = await fetch(`${base}/api/rooms/${created.code}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(joinRes.status, 200);
    const joined = await joinRes.json();
    assert.equal(joined.role, 'b');
    console.log('PASS  POST /api/rooms/:code/join (Black seat)');

    // 4. Open SSE streams for White & Black
    sseW = await openSse(`${base}/api/rooms/${created.code}/events?token=${created.token}`);
    sseB = await openSse(`${base}/api/rooms/${created.code}/events?token=${joined.token}`);
    await sseW.waitFor((e) => e.data.connected.w && e.data.connected.b);
    console.log('PASS  SSE presence sync (both seats online)');

    // 5. Wrong-turn rejection (Black tries to move on White's turn)
    const badTurn = await fetch(`${base}/api/rooms/${created.code}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: joined.token, pieceId: 'bK', toPos: { 0: 5, 1: 4 } }),
    });
    assert.equal(badTurn.status, 403);
    console.log('PASS  403 wrong-turn rejected');

    // 6. Illegal move rejection
    const badMove = await fetch(`${base}/api/rooms/${created.code}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: created.token, pieceId: 'wN', toPos: { 0: 0, 1: 7 } }),
    });
    assert.equal(badMove.status, 400);
    console.log('PASS  400 illegal move rejected');

    // 7. Legal 128D triple fork move by White Knight into d42=+1
    const moveRes = await fetch(`${base}/api/rooms/${created.code}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: created.token,
        pieceId: 'wN',
        toPos: { 0: 3, 1: 5, 41: 1 },
        focusAxis: 41,
      }),
    });
    assert.equal(moveRes.status, 200);

    // 8. Verify Black receives real-time SSE sync with version 2, check=true, and d42=+1
    const syncB = await sseB.waitFor((e) => e.data.version === 2);
    assert.equal(syncB.data.gameStatus.inCheck, true);
    const syncedState = deserializeState128(syncB.data.state);
    const wN = syncedState.pieces.find((p) => p.id === 'wN');
    assert.equal(wN.pos[0], 3);
    assert.equal(wN.pos[1], 5);
    assert.equal(wN.pos[41], 1);
    assert.equal(syncedState.turn, 'b');
    console.log('PASS  Real-time SSE 128D move delivery:', syncedState.history[0]);

    // 9. Verify Black can still fetch valid legal moves from deserialized state
    const bMoves = getPieceLegalMoves(syncedState, 'bK', null);
    assert.ok(bMoves.length > 0);
    console.log('PASS  Deserialized state preserves legality');

    // 10. Reset room to classic
    const resetRes = await fetch(`${base}/api/rooms/${created.code}/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: joined.token, preset: 'classic' }),
    });
    assert.equal(resetRes.status, 200);
    const resetSync = await sseW.waitFor((e) => e.data.version === 3);
    assert.equal(resetSync.data.preset, 'classic');
    assert.equal(resetSync.data.state.pieces.length, 32);
    console.log('PASS  POST /api/rooms/:code/reset -> classic 32 pieces');

    console.log('\nALL ONLINE TESTS PASSED.');
  } finally {
    sseW?.close();
    sseB?.close();
    await new Promise((r) => server.close(r));
  }
}

run().catch((err) => {
  console.error('ONLINE TEST FAILED:', err);
  process.exit(1);
});
