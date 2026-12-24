// 128D · ГИПЕРШАХМАТЫ — Application controller with real openable/pinnable 8×8 dimension boards
// and dual online multiplayer: authoritative Node.js SSE locally, WebRTC P2P (PeerJS) on GitHub Pages.

import {
  DIMS,
  KIND_META,
  axisLabel,
  cloneState,
  createClassic128State,
  createForkEtude128State,
  deserializeState128,
  formatPos,
  getActiveAxes,
  getGameStatus128,
  getHigherCoords,
  getPieceLegalMoves,
  makePos,
  posToSparse,
  serializeState128,
  applyMove128,
} from './engine128.js';
import { chooseBestMove128 } from './ai128.js';
import { Polytope128Renderer } from './polytope128.js';
import { createP2PRoom, joinP2PRoom } from './p2p.js';

const ui = {
  state: createClassic128State(),
  undoStack: [],
  vsAI: true,
  aiThinking: false,
  selectedPieceId: null,
  hoveredPieceId: null,
  hoveredMove: null,
  focusAxis: 2,
  openAxes: [2],
  isolatedFloor: null, // null = show all relevant floors, or integer -3..+4 to isolate one floor
  legalMovesForSelected: [],
  gameStatus: { status: 'playing', winner: null, inCheck: false, attackers: [] },
  online: {
    mode: 'p2p',       // 'server' | 'p2p' (auto-detected via ./api/info)
    active: false,
    code: null,
    role: null,        // 'w' | 'b' | 'spectator'
    token: null,
    version: 0,
    connected: { w: false, b: false, spectators: 0 },
    seats: { w: false, b: false },
    es: null,
    p2p: null,
    info: { port: 8754, lanIps: [] },
    error: '',
    submitting: false,
  },
};

const elPly = document.getElementById('ply-counter');
const elTurnBadge = document.getElementById('turn-badge');
const elStatusStamp = document.getElementById('status-stamp');
const elOnlinePill = document.getElementById('online-pill');
const elBtnOnline = document.getElementById('btn-online');
const elBtnMode = document.getElementById('btn-mode');
const elBtnPreset = document.getElementById('btn-preset');
const elBtnUndo = document.getElementById('btn-undo');
const elBtnReset = document.getElementById('btn-reset');
const elBtnTheme = document.getElementById('btn-theme');
const elBtnDragMode = document.getElementById('btn-drag-mode');
const elFloorElevator = document.getElementById('floor-elevator');
const elFloorGapSlider = document.getElementById('floor-gap-slider');
const elHudFocus = document.getElementById('hud-focus-axis');
const elHudActive = document.getElementById('hud-active-count');
const elHudHyper = document.getElementById('hud-hyper-angle');
const elAxisGrid = document.getElementById('axis-grid');
const elAxisMeta = document.getElementById('axis-deck-meta');
const elInspMeta = document.getElementById('inspector-meta');
const elInspBody = document.getElementById('inspector-body');
const elForkRadar = document.getElementById('fork-radar');
const elAiTelemetry = document.getElementById('ai-telemetry');
const elCaptured = document.getElementById('captured-strip');
const elMoveLog = document.getElementById('move-log');

// Online modal controls
const elOnlineSub = document.getElementById('online-transport-sub');
const elOnlineError = document.getElementById('online-error');
const elOnlineLobby = document.getElementById('online-lobby');
const elOnlineActive = document.getElementById('online-active');
const elColorPref = document.getElementById('online-color-pref');
const elOnlinePreset = document.getElementById('online-preset');
const elJoinCode = document.getElementById('online-join-code');
const elBtnCreate = document.getElementById('btn-online-create');
const elBtnJoin = document.getElementById('btn-online-join');
const elRoomCode = document.getElementById('room-code-display');
const elRoomRole = document.getElementById('room-role-display');
const elRoomSeatW = document.getElementById('room-seat-w');
const elRoomSeatB = document.getElementById('room-seat-b');
const elRoomSpecs = document.getElementById('room-spectators');
const elShareUrl = document.getElementById('room-share-url');
const elLanBlock = document.getElementById('room-lan-block');
const elLanUrl = document.getElementById('room-lan-url');
const elBtnCopyLink = document.getElementById('btn-copy-link');
const elBtnCopyLan = document.getElementById('btn-copy-lan');
const elBtnOnlineResetClassic = document.getElementById('btn-online-reset-classic');
const elBtnOnlineResetEtude = document.getElementById('btn-online-reset-etude');
const elBtnOnlineLeave = document.getElementById('btn-online-leave');

const camButtons = {
  '3d': document.getElementById('cam-3d'),
  top: document.getElementById('cam-top'),
  side: document.getElementById('cam-side'),
  auto: document.getElementById('cam-auto'),
};

function canLocalPlayerMove() {
  if (ui.aiThinking || ui.online.submitting || ui.gameStatus.status !== 'playing') return false;
  if (ui.online.active) return ui.online.role === ui.state.turn;
  return true;
}

const renderer = new Polytope128Renderer(document.getElementById('polytope-canvas'), {
  onClickPiece(pieceId) {
    if (ui.gameStatus.status !== 'playing') return;
    const p = ui.state.pieces.find((item) => item.id === pieceId);
    if (!p) return;
    if (canLocalPlayerMove() && ui.selectedPieceId && p.color !== ui.state.turn) {
      const capMove = ui.legalMovesForSelected.find((m) => m.captureId === pieceId);
      if (capMove) {
        commitMove(capMove);
        return;
      }
    }
    if (!canLocalPlayerMove() || p.color !== ui.state.turn) {
      ui.hoveredPieceId = pieceId;
      syncUI();
      return;
    }
    ui.selectedPieceId = ui.selectedPieceId === pieceId ? null : pieceId;
    ui.hoveredMove = null;
    refreshSelectedMoves();
    syncUI();
  },
  onClickMove(move) {
    if (!canLocalPlayerMove()) return;
    commitMove(move);
  },
  onClickEmpty() {
    if (ui.selectedPieceId) {
      ui.selectedPieceId = null;
      ui.hoveredMove = null;
      ui.legalMovesForSelected = [];
      syncUI();
    }
  },
  onHoverPiece(pieceId) {
    if (ui.hoveredPieceId !== pieceId || ui.hoveredMove) {
      ui.hoveredPieceId = pieceId;
      ui.hoveredMove = null;
      renderInspector();
      pushSnapshot();
    }
  },
  onHoverMove(move) {
    ui.hoveredMove = move;
    renderInspector();
    pushSnapshot();
  },
  onHoverClear() {
    if (ui.hoveredPieceId || ui.hoveredMove) {
      ui.hoveredPieceId = null;
      ui.hoveredMove = null;
      renderInspector();
      pushSnapshot();
    }
  },
  onHyperAngle(deg) {
    elHudHyper.textContent = `${deg}°`;
  },
  onGapChange(gap) {
    if (elFloorGapSlider) elFloorGapSlider.value = gap.toFixed(2);
  },
  onAutoRotateOff() {
    camButtons.auto.classList.remove('is-active');
  },
});

function pushSnapshot() {
  renderer.setSnapshot({
    state: ui.state,
    selectedPieceId: ui.selectedPieceId,
    legalMoves: ui.legalMovesForSelected,
    hoveredMove: ui.hoveredMove,
    hoveredPieceId: ui.hoveredPieceId,
    focusAxis: ui.focusAxis,
    isolatedFloor: ui.isolatedFloor,
    checkAttackers: ui.gameStatus.inCheck ? ui.gameStatus.attackers : [],
  });
}

function refreshSelectedMoves() {
  if (!ui.selectedPieceId || !canLocalPlayerMove()) {
    ui.legalMovesForSelected = [];
    return;
  }
  ui.legalMovesForSelected = getPieceLegalMoves(ui.state, ui.selectedPieceId, ui.focusAxis, { computeForks: true });
}

function openDimensionBoard(axis) {
  if (axis < 2 || axis >= DIMS) return;
  ui.focusAxis = axis;
  ui.openAxes = [axis];
  ui.isolatedFloor = null;
  refreshSelectedMoves();
  syncUI();
}

function renderFloorElevator() {
  if (!elFloorElevator) return;
  elFloorElevator.innerHTML = '';

  const occFloors = new Set(ui.state.pieces.map((p) => p.pos[ui.focusAxis]));
  const moveFloors = new Set(ui.legalMovesForSelected.map((m) => m.toPos[ui.focusAxis]));
  const forkFloors = new Set(ui.legalMovesForSelected.filter((m) => m.isFork).map((m) => m.toPos[ui.focusAxis]));

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `floor-btn ${ui.isolatedFloor === null ? 'is-active' : ''}`;
  allBtn.textContent = 'ВСЕ';
  allBtn.addEventListener('click', () => {
    ui.isolatedFloor = null;
    syncUI();
  });
  elFloorElevator.appendChild(allBtn);

  for (let v = 4; v >= -3; v--) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isBase = v === 0;
    const isActive = ui.isolatedFloor === v;
    btn.className = `floor-btn${isBase ? ' is-base' : ''}${isActive ? ' is-active' : ''}`;
    const label = v > 0 ? `+${v}` : String(v);
    const dots = [];
    if (occFloors.has(v)) dots.push('<i class="fdot fdot-occ"></i>');
    if (forkFloors.has(v)) dots.push('<i class="fdot fdot-fork"></i>');
    else if (moveFloors.has(v)) dots.push('<i class="fdot fdot-move"></i>');
    btn.innerHTML = `<span>${label}</span><span class="floor-dots">${dots.join('')}</span>`;
    btn.title = `Этаж ${axisLabel(ui.focusAxis)} = ${label} (клик — изолировать)`;
    btn.addEventListener('click', () => {
      ui.isolatedFloor = ui.isolatedFloor === v ? null : v;
      syncUI();
    });
    elFloorElevator.appendChild(btn);
  }
}

function renderAxisDeck() {
  const active = new Set(getActiveAxes(ui.state));
  elHudActive.textContent = String(active.size);
  elHudFocus.textContent = axisLabel(ui.focusAxis);
  elAxisMeta.textContent = `ОСЬ: ${axisLabel(ui.focusAxis)}`;

  if (elAxisGrid.childElementCount === 0) {
    for (let i = 0; i < DIMS; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'axis-btn';
      btn.dataset.axis = String(i);
      btn.textContent = String(i + 1).padStart(2, '0');
      btn.title = i < 2
        ? `Базовая ось ${axisLabel(i)}`
        : `Показать этажи 8×8 по оси ${axisLabel(i)}`;
      btn.addEventListener('click', () => {
        if (i < 2) return;
        openDimensionBoard(i);
      });
      elAxisGrid.appendChild(btn);
    }
  }

  for (const btn of elAxisGrid.children) {
    const idx = Number(btn.dataset.axis);
    btn.classList.toggle('is-base', idx < 2);
    btn.classList.toggle('is-active', idx >= 2 && active.has(idx));
    btn.classList.toggle('is-focus', idx === ui.focusAxis);
  }
}

function renderInspector() {
  const focusId = (ui.hoveredMove && ui.hoveredMove.pieceId) || ui.hoveredPieceId || ui.selectedPieceId;
  const piece = focusId ? ui.state.pieces.find((p) => p.id === focusId) : null;

  if (!piece) {
    elInspMeta.textContent = '—';
    elInspBody.innerHTML = `<p class="empty-hint">Кликните по любой фигуре. Все её ходы по открытой доске 8×8 подсветятся прямо на клетках.</p>`;
    elForkRadar.innerHTML = '';
    return;
  }

  const meta = KIND_META[piece.kind];
  elInspMeta.textContent = `${piece.color === 'w' ? 'БЕЛЫЙ' : 'ЧЁРНЫЙ'} · ${meta.short}`;

  const posStr = formatPos(piece.pos);
  const moveCount = ui.selectedPieceId === piece.id ? ui.legalMovesForSelected.length : '—';
  const forkCount = ui.selectedPieceId === piece.id
    ? ui.legalMovesForSelected.filter((m) => m.isFork).length
    : '—';

  const extraAxes = getHigherCoords(piece.pos).filter((c) => c.axis !== ui.focusAxis);
  const extraBtnsHtml = extraAxes.length > 0
    ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px;">${extraAxes.map((c) =>
        `<button type="button" class="tool-btn tool-btn-accent" data-open-axis="${c.axis}">ОТКРЫТЬ ДОСКУ ${axisLabel(c.axis)} (${c.val > 0 ? '+' : ''}${c.val})</button>`
      ).join('')}</div>`
    : '';

  elInspBody.innerHTML = `
    <div class="insp-name-row">
      <span class="insp-name">${meta.name}</span>
      <span class="mono-dim">${piece.color === 'w' ? 'БЕЛЫЕ' : 'ЧЁРНЫЕ'}</span>
    </div>
    <div class="insp-vec"><strong>POS:</strong> ${posStr}</div>
    ${extraBtnsHtml}
    <div class="insp-stats">
      <span>ХОДЫ: <strong>${moveCount}</strong></span>
      <span>ВИЛКИ: <strong>${forkCount}</strong></span>
      <span>ДОСКА: <strong>${axisLabel(ui.focusAxis)}</strong></span>
    </div>`;

  for (const btn of elInspBody.querySelectorAll('[data-open-axis]')) {
    btn.addEventListener('click', () => {
      openDimensionBoard(Number(btn.dataset.openAxis));
    });
  }

  elForkRadar.innerHTML = '';
  if (ui.selectedPieceId === piece.id) {
    const tacScore = (m) => {
      if (m.isFork && m.captureId) return 4000 + m.forkTargets.length * 100 + KIND_META[m.captureKind || 'P'].value;
      if (m.captureId) return 2000 + KIND_META[m.captureKind || 'P'].value;
      if (m.isFork) return 1000 + m.forkTargets.length * 100 + (m.givesCheck ? 50 : 0);
      if (m.givesCheck) return 500;
      return 0;
    };
    const tactical = ui.legalMovesForSelected
      .filter((m) => m.isFork || m.givesCheck || m.captureId)
      .sort((a, b) => tacScore(b) - tacScore(a))
      .slice(0, 8);

    for (const m of tactical) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `fork-item ${m.isFork ? '' : 'is-check-only'}`;
      let badge = 'ШАХ';
      if (m.isFork && m.captureId) {
        badge = `ВИЛКА ×${m.forkTargets.length} +ВЗЯТИЕ`;
      } else if (m.captureId) {
        badge = `ВЗЯТИЕ ×${KIND_META[m.captureKind || 'P'].short}${m.givesCheck ? ' +ШАХ' : ''}`;
      } else if (m.isFork) {
        badge = `ВИЛКА ×${m.forkTargets.length}${m.givesCheck ? ' +ШАХ' : ''}`;
      }
      const targetStr = m.forkTargets.map((t) => KIND_META[t.kind].short).join(' · ');
      const detail = m.captureId
        ? `Забрать ${KIND_META[m.captureKind || 'P'].name}${targetStr ? ` · Далее: ${targetStr}` : ''}`
        : (targetStr ? `Атакует: ${targetStr}` : 'Шах королю');
      btn.innerHTML = `
        <div class="fork-item-top">
          <span>${formatPos(m.toPos, true)}</span>
          <span>${badge}</span>
        </div>
        <div class="fork-item-targets">${detail}</div>`;

      btn.addEventListener('pointerenter', () => {
        ui.hoveredMove = m;
        pushSnapshot();
      });
      btn.addEventListener('pointerleave', () => {
        ui.hoveredMove = null;
        pushSnapshot();
      });
      btn.addEventListener('click', () => commitMove(m));
      elForkRadar.appendChild(btn);
    }
  }
}

function roleLabel(role) {
  if (role === 'w') return 'БЕЛЫЕ';
  if (role === 'b') return 'ЧЁРНЫЕ';
  if (role === 'spectator') return 'ЗРИТЕЛЬ';
  return '—';
}

function buildShareUrl(code) {
  const share = new URL(window.location.href);
  share.searchParams.set('room', code);
  share.hash = '';
  return share.toString();
}

function renderOnlineUI() {
  const o = ui.online;
  elOnlineSub.textContent = o.mode === 'server'
    ? 'ТРАНСПОРТ: ЛОКАЛЬНЫЙ СЕРВЕР (SSE + HTTP)'
    : 'ТРАНСПОРТ: P2P WEBRTC (GITHUB PAGES / БЕЗ СЕРВЕРА)';

  elBtnOnline.classList.toggle('is-connected', o.active);
  elBtnOnline.textContent = o.active ? `КОМНАТА ${o.code}` : 'ОНЛАЙН';

  if (o.error) {
    elOnlineError.hidden = false;
    elOnlineError.textContent = o.error;
  } else {
    elOnlineError.hidden = true;
  }

  if (!o.active) {
    elOnlinePill.hidden = true;
    elOnlineLobby.hidden = false;
    elOnlineActive.hidden = true;
    return;
  }

  const oppRole = o.role === 'w' ? 'b' : o.role === 'b' ? 'w' : null;
  const oppOnline = oppRole ? o.connected[oppRole] : (o.connected.w && o.connected.b);

  elOnlinePill.hidden = false;
  elOnlinePill.classList.toggle('is-waiting', !oppOnline);
  const statusText = o.role === 'spectator'
    ? 'НАБЛЮДЕНИЕ'
    : (oppOnline ? 'СОПЕРНИК В СЕТИ' : 'ЖДЁМ СОПЕРНИКА');
  elOnlinePill.textContent = `ОНЛАЙН ${o.code} · ВЫ: ${roleLabel(o.role)} · ${statusText}`;

  elOnlineLobby.hidden = true;
  elOnlineActive.hidden = false;
  elRoomCode.textContent = o.code;
  elRoomRole.textContent = roleLabel(o.role);
  elRoomSeatW.textContent = o.connected.w ? 'В СЕТИ' : (o.seats.w ? 'ОФЛАЙН' : 'СВОБОДНО');
  elRoomSeatB.textContent = o.connected.b ? 'В СЕТИ' : (o.seats.b ? 'ОФЛАЙН' : 'СВОБОДНО');
  elRoomSpecs.textContent = String(o.connected.spectators || 0);

  elShareUrl.value = buildShareUrl(o.code);

  if (o.mode === 'server' && o.info.lanIps && o.info.lanIps.length > 0) {
    elLanBlock.hidden = false;
    elLanUrl.value = `http://${o.info.lanIps[0]}:${o.info.port}/?room=${o.code}`;
  } else {
    elLanBlock.hidden = true;
  }

  const isPlayer = o.role === 'w' || o.role === 'b';
  elBtnOnlineResetClassic.disabled = !isPlayer;
  elBtnOnlineResetEtude.disabled = !isPlayer;
}

function updateHeaderAndLog() {
  elPly.textContent = String(ui.state.ply).padStart(2, '0');
  elTurnBadge.textContent = ui.state.turn === 'w' ? 'БЕЛЫЕ' : 'ЧЁРНЫЕ';
  elTurnBadge.className = `turn-badge turn-${ui.state.turn}`;

  if (ui.gameStatus.status === 'checkmate') {
    elStatusStamp.hidden = false;
    elStatusStamp.textContent = `МАТ · ${ui.gameStatus.winner === 'w' ? 'БЕЛЫЕ' : 'ЧЁРНЫЕ'}`;
  } else if (ui.gameStatus.status === 'draw') {
    elStatusStamp.hidden = false;
    elStatusStamp.textContent = ui.gameStatus.reason === 'repetition' ? 'НИЧЬЯ · ПОВТОР' : 'НИЧЬЯ · 50 ХОДОВ';
  } else if (ui.gameStatus.status === 'stalemate') {
    elStatusStamp.hidden = false;
    elStatusStamp.textContent = 'ПАТ';
  } else if (ui.gameStatus.inCheck) {
    elStatusStamp.hidden = false;
    elStatusStamp.textContent = 'ШАХ';
  } else {
    elStatusStamp.hidden = true;
  }

  const isOnline = ui.online.active;
  elBtnMode.disabled = isOnline;
  elBtnPreset.disabled = isOnline && ui.online.role === 'spectator';
  elBtnUndo.disabled = isOnline || ui.undoStack.length === 0 || ui.aiThinking;
  elBtnReset.disabled = isOnline && ui.online.role === 'spectator';

  elBtnMode.textContent = ui.vsAI ? 'ПРОТИВ ИИ' : '2 ИГРОКА';
  elBtnPreset.textContent = ui.state.preset === 'etude' ? 'КЛАССИКА' : 'ПРИМЕР ВИЛКИ';

  elCaptured.innerHTML = '';
  for (const c of ui.state.captured) {
    const chip = document.createElement('span');
    chip.className = `cap-chip c-${c.color}`;
    chip.textContent = KIND_META[c.kind].short;
    elCaptured.appendChild(chip);
  }

  elMoveLog.innerHTML = '';
  for (const line of ui.state.history) {
    const li = document.createElement('li');
    if (line.includes('ВИЛКА')) li.classList.add('log-fork');
    if (line.includes('+ШАХ')) li.classList.add('log-check');
    li.textContent = line;
    elMoveLog.appendChild(li);
  }
  elMoveLog.scrollTop = elMoveLog.scrollHeight;

  renderOnlineUI();
}

function syncUI() {
  renderAxisDeck();
  renderFloorElevator();
  renderInspector();
  updateHeaderAndLog();
  pushSnapshot();
}

async function commitMove(move) {
  if (ui.online.active) {
    if (ui.online.submitting) return;
    ui.online.submitting = true;
    elAiTelemetry.textContent = 'ОТПРАВКА...';
    const payload = {
      pieceId: move.pieceId,
      toPos: posToSparse(move.toPos),
      focusAxis: ui.focusAxis,
    };

    try {
      if (ui.online.mode === 'p2p' && ui.online.p2p) {
        const res = await ui.online.p2p.sendMove(payload);
        if (!res.ok) {
          ui.online.error = res.error || 'Ход отклонён';
          elAiTelemetry.textContent = 'ОШИБКА';
          renderOnlineUI();
        } else {
          ui.online.error = '';
          ui.selectedPieceId = null;
          ui.hoveredMove = null;
          ui.legalMovesForSelected = [];
          if (res.room) applyRoomPayload(res.room, true);
        }
      } else {
        const res = await fetch(`./api/rooms/${ui.online.code}/move`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: ui.online.token, ...payload }),
        });
        const data = await res.json();
        if (!res.ok) {
          ui.online.error = data.error || 'Ход отклонён сервером';
          elAiTelemetry.textContent = 'ОШИБКА';
          renderOnlineUI();
        } else {
          ui.online.error = '';
          ui.selectedPieceId = null;
          ui.hoveredMove = null;
          ui.legalMovesForSelected = [];
          applyRoomPayload(data.room, true);
        }
      }
    } catch {
      ui.online.error = 'Нет связи с соперником / сервером';
      elAiTelemetry.textContent = 'ОФЛАЙН';
      renderOnlineUI();
    } finally {
      ui.online.submitting = false;
    }
    return;
  }

  ui.undoStack.push(cloneState(ui.state));
  renderer.triggerMoveAnimation(move.pieceId, move.fromPos, move.toPos);
  ui.state = applyMove128(ui.state, move, { recordHistory: true });
  ui.selectedPieceId = null;
  ui.hoveredMove = null;
  ui.hoveredPieceId = null;
  ui.legalMovesForSelected = [];
  ui.gameStatus = getGameStatus128(ui.state);
  syncUI();

  if (ui.vsAI && ui.gameStatus.status === 'playing' && ui.state.turn === 'b') {
    triggerAI();
  }
}

let aiWorker = null;
let aiReqSeq = 0;

function getAiWorker() {
  if (typeof Worker === 'undefined') return null;
  if (!aiWorker) {
    try {
      aiWorker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    } catch {
      aiWorker = null;
    }
  }
  return aiWorker;
}

function finishAIMove(res) {
  ui.aiThinking = false;
  if (res && res.move) {
    const moveObj = {
      ...res.move,
      fromPos: res.move.fromPos instanceof Int8Array ? res.move.fromPos : makePos(res.move.fromPos),
      toPos: res.move.toPos instanceof Int8Array ? res.move.toPos : makePos(res.move.toPos),
    };
    const scoreFmt = (res.score / 100).toFixed(2);
    elAiTelemetry.textContent = `УЗЛЫ:${res.nodes} · ${res.score >= 0 ? '+' : ''}${scoreFmt} · ${res.elapsedMs}МС`;
    ui.undoStack.push(cloneState(ui.state));
    renderer.triggerMoveAnimation(moveObj.pieceId, moveObj.fromPos, moveObj.toPos);
    const hiAxes = (moveObj.axesUsed || []).filter((a) => a >= 2);
    if (hiAxes.length > 0 && hiAxes[0] !== ui.focusAxis) {
      ui.focusAxis = hiAxes[0];
      ui.openAxes = [hiAxes[0]];
      ui.isolatedFloor = null;
    }
    ui.state = applyMove128(ui.state, moveObj, { recordHistory: true });
  } else {
    elAiTelemetry.textContent = 'ГОТОВ';
  }
  ui.gameStatus = getGameStatus128(ui.state);
  syncUI();
}

function triggerAI() {
  ui.aiThinking = true;
  elAiTelemetry.textContent = 'РАСЧЁТ...';
  elBtnUndo.disabled = true;

  const worker = getAiWorker();
  if (worker) {
    const reqId = ++aiReqSeq;
    const onMsg = (ev) => {
      if (!ev.data || ev.data.id !== reqId) return;
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      if (ev.data.ok) finishAIMove(ev.data);
      else finishAIMove(chooseBestMove128(ui.state, 'b', 2));
    };
    const onErr = () => {
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
      finishAIMove(chooseBestMove128(ui.state, 'b', 2));
    };
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    worker.postMessage({ id: reqId, state: serializeState128(ui.state), color: 'b', depth: 2, timeBudgetMs: 600 });
    return;
  }

  setTimeout(() => {
    finishAIMove(chooseBestMove128(ui.state, 'b', 2));
  }, 40);
}

function loadPreset(preset) {
  if (ui.online.active) {
    resetOnlineRoom(preset);
    return;
  }
  if (ui.aiThinking) return;
  if (preset === 'etude') {
    ui.state = createForkEtude128State();
    ui.focusAxis = 41;
    ui.openAxes = [41];
    ui.isolatedFloor = null;
    ui.selectedPieceId = 'wN';
    renderer.setCameraPreset('3d');
  } else {
    ui.state = createClassic128State();
    ui.focusAxis = 2;
    ui.openAxes = [2];
    ui.isolatedFloor = null;
    ui.selectedPieceId = null;
    renderer.setCameraPreset('3d');
  }
  ui.undoStack = [];
  ui.hoveredMove = null;
  ui.hoveredPieceId = null;
  ui.gameStatus = getGameStatus128(ui.state);
  elAiTelemetry.textContent = 'ГОТОВ';
  refreshSelectedMoves();
  syncUI();
}

// ---------------------------------------------------------------------------
// Online Room Lifecycle (Auto-switches between Local SSE Server & GitHub Pages P2P)
// ---------------------------------------------------------------------------

function saveSession(code, token) {
  try { sessionStorage.setItem(`chess128d:${code}`, token); } catch { /* ignore */ }
}

function loadSession(code) {
  try { return sessionStorage.getItem(`chess128d:${code}`) || ''; } catch { return ''; }
}

function updateUrlRoom(code) {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState({}, '', url.toString());
}

function applyRoomPayload(room, fromSelfAction = false) {
  const prevVersion = ui.online.version;
  ui.online.version = room.version;
  ui.online.seats = room.seats;
  ui.online.connected = room.connected;

  if (room.version !== prevVersion || fromSelfAction || ui.state.ply !== room.state.ply || ui.state.preset !== room.state.preset) {
    const incoming = deserializeState128(room.state);
    if (incoming.lastMove && prevVersion > 0 && room.version > prevVersion) {
      renderer.triggerMoveAnimation(incoming.lastMove.pieceId, incoming.lastMove.fromPos, incoming.lastMove.toPos);
      const hiAxes = (incoming.lastMove.axesUsed || []).filter((a) => a >= 2);
      if (hiAxes.length > 0 && !ui.openAxes.includes(hiAxes[0])) {
        ui.focusAxis = hiAxes[0];
        ui.openAxes = [hiAxes[0]];
      }
    }
    ui.state = incoming;
    ui.gameStatus = getGameStatus128(ui.state);
    ui.selectedPieceId = null;
    ui.hoveredMove = null;
    ui.legalMovesForSelected = [];

    if (room.preset === 'etude' && incoming.ply === 0) {
      ui.focusAxis = 41;
      ui.openAxes = [41];
      ui.isolatedFloor = null;
    }

    elAiTelemetry.textContent = ui.online.role === ui.state.turn ? 'ВАШ ХОД' : 'ХОД СОПЕРНИКА';
  }

  syncUI();
}

function connectEventStream(code, token) {
  if (ui.online.es) {
    ui.online.es.close();
    ui.online.es = null;
  }
  const es = new EventSource(`./api/rooms/${code}/events?token=${encodeURIComponent(token)}`);
  es.addEventListener('sync', (ev) => {
    try {
      applyRoomPayload(JSON.parse(ev.data), false);
    } catch { /* ignore */ }
  });
  es.onerror = () => {
    elAiTelemetry.textContent = 'ПЕРЕПОДКЛ...';
  };
  ui.online.es = es;
}

async function detectServerMode() {
  try {
    const res = await fetch('./api/info', { cache: 'no-store' });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const info = await res.json();
        if (info && typeof info.port === 'number') {
          ui.online.mode = 'server';
          ui.online.info = info;
          renderOnlineUI();
          return;
        }
      }
    }
  } catch { /* static host */ }
  ui.online.mode = 'p2p';
  renderOnlineUI();
}

async function createOnlineRoom() {
  ui.online.error = '';
  elBtnCreate.disabled = true;
  elBtnCreate.textContent = 'СОЗДАНИЕ...';

  try {
    if (ui.online.mode === 'server') {
      const res = await fetch('./api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          colorPref: elColorPref.value,
          preset: elOnlinePreset.value,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Не удалось создать комнату');
      enterServerRoom(data);
    } else {
      const handle = await createP2PRoom({
        colorPref: elColorPref.value,
        preset: elOnlinePreset.value,
        onSync: (room) => applyRoomPayload(room, false),
        onError: (msg) => {
          ui.online.error = msg;
          renderOnlineUI();
        },
      });
      enterP2PRoom(handle);
    }
  } catch (err) {
    ui.online.error = err.message;
    renderOnlineUI();
  } finally {
    elBtnCreate.disabled = false;
    elBtnCreate.textContent = 'СОЗДАТЬ КОМНАТУ';
  }
}

async function joinOnlineRoom(rawCode) {
  const code = (rawCode || '').trim().toUpperCase();
  if (code.length !== 4) {
    ui.online.error = 'Введите 4-значный код комнаты';
    renderOnlineUI();
    return;
  }
  ui.online.error = '';
  elBtnJoin.disabled = true;
  elBtnJoin.textContent = 'ВХОД...';

  try {
    if (ui.online.mode === 'server') {
      const savedToken = loadSession(code);
      const res = await fetch(`./api/rooms/${code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(savedToken ? { token: savedToken } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Комната не найдена');
      enterServerRoom(data);
    } else {
      const handle = await joinP2PRoom({
        code,
        onSync: (room) => applyRoomPayload(room, false),
        onError: (msg) => {
          ui.online.error = msg;
          renderOnlineUI();
        },
      });
      enterP2PRoom(handle);
    }
  } catch (err) {
    ui.online.error = err.message;
    renderOnlineUI();
  } finally {
    elBtnJoin.disabled = false;
    elBtnJoin.textContent = 'ВОЙТИ';
  }
}

function enterServerRoom(data) {
  ui.online.active = true;
  ui.online.code = data.code;
  ui.online.role = data.role;
  ui.online.token = data.token;
  ui.online.p2p = null;
  ui.online.version = 0;
  ui.online.error = '';
  ui.vsAI = false;
  saveSession(data.code, data.token);
  updateUrlRoom(data.code);
  renderer.setPerspectiveSide(data.role);
  applyRoomPayload(data.room, true);
  connectEventStream(data.code, data.token);
}

function enterP2PRoom(handle) {
  ui.online.active = true;
  ui.online.code = handle.code;
  ui.online.role = handle.role;
  ui.online.token = null;
  ui.online.p2p = handle;
  ui.online.version = 0;
  ui.online.error = '';
  ui.vsAI = false;
  updateUrlRoom(handle.code);
  renderer.setPerspectiveSide(handle.role);
  applyRoomPayload(handle.room, true);
}

async function resetOnlineRoom(preset) {
  if (!ui.online.active) return;
  try {
    if (ui.online.mode === 'p2p' && ui.online.p2p) {
      const res = await ui.online.p2p.sendReset(preset);
      if (res.room) applyRoomPayload(res.room, true);
    } else {
      const res = await fetch(`./api/rooms/${ui.online.code}/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: ui.online.token, preset }),
      });
      const data = await res.json();
      if (!res.ok) {
        ui.online.error = data.error || 'Не удалось сбросить партию';
        renderOnlineUI();
      } else {
        ui.online.error = '';
        applyRoomPayload(data.room, true);
      }
    }
  } catch {
    ui.online.error = 'Нет связи с сервером';
    renderOnlineUI();
  }
}

function leaveOnlineRoom() {
  if (ui.online.es) {
    ui.online.es.close();
    ui.online.es = null;
  }
  if (ui.online.p2p) {
    ui.online.p2p.close();
    ui.online.p2p = null;
  }
  ui.online.active = false;
  ui.online.code = null;
  ui.online.role = null;
  ui.online.token = null;
  ui.online.version = 0;
  ui.online.error = '';
  ui.vsAI = true;
  renderer.setPerspectiveSide('w');
  updateUrlRoom(null);
  loadPreset('classic');
}

async function copyInputValue(inputEl, btnEl, defaultText) {
  try {
    await navigator.clipboard.writeText(inputEl.value);
  } catch {
    inputEl.select();
    document.execCommand('copy');
  }
  btnEl.textContent = 'СКОПИРОВАНО';
  setTimeout(() => { btnEl.textContent = defaultText; }, 1400);
}

// Toolbar & Dialog wiring
elBtnMode.addEventListener('click', () => {
  if (ui.online.active) return;
  ui.vsAI = !ui.vsAI;
  updateHeaderAndLog();
  if (ui.vsAI && ui.gameStatus.status === 'playing' && ui.state.turn === 'b' && !ui.aiThinking) {
    triggerAI();
  }
});

elBtnPreset.addEventListener('click', () => {
  loadPreset(ui.state.preset === 'etude' ? 'classic' : 'etude');
});

elBtnReset.addEventListener('click', () => loadPreset(ui.state.preset));

elBtnUndo.addEventListener('click', () => {
  if (ui.online.active || ui.aiThinking || ui.undoStack.length === 0) return;
  if (ui.vsAI && ui.undoStack.length >= 2 && ui.state.turn === 'w') {
    ui.undoStack.pop();
  }
  ui.state = ui.undoStack.pop();
  ui.selectedPieceId = null;
  ui.hoveredMove = null;
  ui.hoveredPieceId = null;
  ui.legalMovesForSelected = [];
  ui.gameStatus = getGameStatus128(ui.state);
  elAiTelemetry.textContent = 'ГОТОВ';
  syncUI();
});

elBtnTheme.addEventListener('click', () => {
  const root = document.documentElement;
  const next = root.getAttribute('data-theme') === 'paper' ? 'slate' : 'paper';
  root.setAttribute('data-theme', next);
  elBtnTheme.textContent = next === 'paper' ? 'ГРИФЕЛЬ' : 'БУМАГА';
});

if (elFloorGapSlider) {
  elFloorGapSlider.addEventListener('input', () => {
    renderer.setFloorGap(elFloorGapSlider.value);
  });
}

if (elBtnDragMode) {
  elBtnDragMode.addEventListener('click', () => {
    const next = elBtnDragMode.classList.contains('is-hyper') ? 'orbit' : 'hyper';
    elBtnDragMode.classList.toggle('is-hyper', next === 'hyper');
    elBtnDragMode.textContent = next === 'hyper' ? 'ТЯГА: 128D' : 'ТЯГА: 3D';
    renderer.setDefaultDragMode(next);
  });
}

for (const [name, btn] of Object.entries(camButtons)) {
  if (!btn) continue;
  btn.addEventListener('click', () => {
    for (const b of Object.values(camButtons)) b?.classList.remove('is-active');
    btn.classList.add('is-active');
    renderer.setCameraPreset(name);
    elHudHyper.textContent = `${renderer.hyperAngleDeg}°`;
  });
}

elBtnCreate.addEventListener('click', createOnlineRoom);
elBtnJoin.addEventListener('click', () => joinOnlineRoom(elJoinCode.value));
elJoinCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinOnlineRoom(elJoinCode.value);
});
elBtnCopyLink.addEventListener('click', () => copyInputValue(elShareUrl, elBtnCopyLink, 'КОПИРОВАТЬ ССЫЛКУ'));
elBtnCopyLan.addEventListener('click', () => copyInputValue(elLanUrl, elBtnCopyLan, 'КОПИРОВАТЬ LAN'));
elBtnOnlineResetClassic.addEventListener('click', () => resetOnlineRoom('classic'));
elBtnOnlineResetEtude.addEventListener('click', () => resetOnlineRoom('etude'));
elBtnOnlineLeave.addEventListener('click', leaveOnlineRoom);

if (!('commandForElement' in HTMLButtonElement.prototype)) {
  for (const [btnId, dlgId] of [['btn-rules', 'rules-dialog'], ['btn-online', 'online-dialog']]) {
    const btn = document.getElementById(btnId);
    const dlg = document.getElementById(dlgId);
    if (btn && dlg) btn.addEventListener('click', () => dlg.showModal());
  }
}

// Initial boot: detect local SSE server vs static GitHub Pages P2P mode, then handle ?room= auto-join
ui.gameStatus = getGameStatus128(ui.state);
syncUI();
detectServerMode().then(() => {
  const urlRoom = new URLSearchParams(window.location.search).get('room');
  if (urlRoom) joinOnlineRoom(urlRoom);
});
