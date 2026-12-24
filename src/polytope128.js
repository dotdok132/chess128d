// 128D · ГИПЕРШАХМАТЫ — Clean parallel horizontal 8×8 3D floors renderer.
// Each value v ∈ [-3..+4] of the selected dimension d_k renders as a crisp separate horizontal floor.
// Zero intersecting vertical wall clutter. Classic Staunton SVG sprites + subtle 128D crystal backdrop.

import {
  DIMS,
  FILES,
  KIND_META,
  axisLabel,
  getActiveAxes,
  getHigherCoords,
  posEquals,
  posKey,
} from './engine128.js';
import { getPieceSprite } from './pieces.js';

function pointInQuad(px, py, quad) {
  if (!quad || quad.length !== 4) return false;
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.sx - a.sx) * (py - a.sy) - (b.sy - a.sy) * (px - a.sx);
    if (cross > 0) pos++;
    else if (cross < 0) neg++;
    if (pos > 0 && neg > 0) return false;
  }
  return true;
}

function mat3Mul(A, B) {
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        A[r * 3 + 0] * B[0 * 3 + c] +
        A[r * 3 + 1] * B[1 * 3 + c] +
        A[r * 3 + 2] * B[2 * 3 + c];
    }
  }
  return out;
}

function mat3RotY(theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return Float64Array.from([c, 0, s, 0, 1, 0, -s, 0, c]);
}

function mat3RotX(theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return Float64Array.from([1, 0, 0, 0, c, -s, 0, s, c]);
}

function mat3Identity() {
  return Float64Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]);
}

function mat3Apply(M, x, y, z) {
  return [
    M[0] * x + M[1] * y + M[2] * z,
    M[3] * x + M[4] * y + M[5] * z,
    M[6] * x + M[7] * y + M[8] * z,
  ];
}

function readPalette() {
  const isPaper = document.documentElement.getAttribute('data-theme') === 'paper';
  if (isPaper) {
    return {
      bgTop: '#f3eee4',
      bgBot: '#e3dcd0',
      haloStroke: 'rgba(24, 23, 21, 0.08)',
      haloAxis: 'rgba(24, 23, 21, 0.04)',
      slabLight: '#f6f1e6',
      slabDark: '#cbc1ad',
      slabSideA: '#8b806d',
      slabSideB: '#6a604f',
      slabEdge: '#181715',
      posLight: 'rgba(246, 240, 224, 0.78)',
      posDark:  'rgba(140, 99, 24, 0.28)',
      posEdge:  '#8c6318',
      negLight: 'rgba(232, 238, 244, 0.78)',
      negDark:  'rgba(28, 74, 122, 0.28)',
      negEdge:  '#1c4a7a',
      pillar:   'rgba(24, 23, 21, 0.22)',
      coordText: '#5b554b',
      brass: '#8c6318',
      crimson: '#b52d1d',
      cobalt: '#1c4a7a',
      pine: '#225c3e',
      tagBg: 'rgba(245, 240, 229, 0.95)',
    };
  }
  return {
    bgTop: '#171915',
    bgBot: '#0d0e0c',
    haloStroke: 'rgba(201, 165, 90, 0.09)',
    haloAxis: 'rgba(235, 228, 213, 0.035)',
    slabLight: '#d8d0be',
    slabDark: '#47433b',
    slabSideA: '#2a2822',
    slabSideB: '#1c1b17',
    slabEdge: '#8a7e64',
    posLight: 'rgba(218, 200, 158, 0.28)',
    posDark:  'rgba(128, 96, 40, 0.42)',
    posEdge:  '#c9a55a',
    negLight: 'rgba(120, 162, 208, 0.26)',
    negDark:  'rgba(40, 72, 108, 0.44)',
    negEdge:  '#6c9ed1',
    pillar:   'rgba(201, 165, 90, 0.26)',
    coordText: '#9b9586',
    brass: '#c9a55a',
    crimson: '#d94d3a',
    cobalt: '#6c9ed1',
    pine: '#62ad84',
    tagBg: 'rgba(19, 21, 17, 0.94)',
  };
}

function buildCrystalPoleDirs() {
  const dirs = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < DIMS; i++) {
    if (i === 0) dirs.push([1, 0, 0]);
    else if (i === 1) dirs.push([0, 0, -1]);
    else if (i === 2) dirs.push([0, 1, 0]);
    else {
      const k = i - 3;
      const count = DIMS - 3;
      const y = 1 - ((k + 0.5) / count) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * k;
      dirs.push([Math.cos(theta) * r, y, Math.sin(theta) * r]);
    }
  }
  return dirs;
}

const CRYSTAL_POLE_DIRS = buildCrystalPoleDirs();

function buildCrystalEdges() {
  const indices = [0, 1, 2, 11, 23, 37, 41, 59, 73, 89, 107, 127];
  const verts = indices.map((ax) => CRYSTAL_POLE_DIRS[ax]);
  const edges = [];
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) {
      const d = Math.hypot(verts[i][0] - verts[j][0], verts[i][1] - verts[j][1], verts[i][2] - verts[j][2]);
      if (d < 1.38) edges.push([indices[i], indices[j]]);
    }
  }
  return edges;
}

const CRYSTAL_EDGES = buildCrystalEdges();

export class Polytope128Renderer {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;

    this.width = 800;
    this.height = 600;
    this.dpr = window.devicePixelRatio || 1;

    this.R3 = mat3Identity();
    this.zoom = 0.96;
    this.floorGap = 2.65;
    this.autoRotate = false;
    this.hyperAngleDeg = 0;
    this.hyperTwist = 0;        // subtle Givens twist along X/Z for 128D drag inspection
    this.sideYaw = 0;           // 0 = White bottom, Math.PI = Black bottom
    this.defaultDragMode = 'orbit';

    this.velYaw = 0;
    this.velPitch = 0;

    this.hitPieces = [];
    this.hitMoves = [];
    this.anim = null;
    this.snapshot = null;
    this.centerFloor = 0;

    this.dragging = false;
    this.dragMode = 'orbit';
    this.dragMoved = false;
    this.lastX = 0;
    this.lastY = 0;
    this.downX = 0;
    this.downY = 0;
    this.rafId = null;
    this.lastTime = 0;

    this.setCameraPreset('3d');
    this.bindEvents();
    this.handleResize();
    this.startLoop();
  }

  setPerspectiveSide(color) {
    const nextYaw = color === 'b' ? Math.PI : 0;
    if (this.sideYaw !== nextYaw) {
      this.sideYaw = nextYaw;
      this.setCameraPreset('3d');
    }
  }

  setDefaultDragMode(mode) {
    this.defaultDragMode = mode === 'hyper' ? 'hyper' : 'orbit';
  }

  setFloorGap(gap) {
    this.floorGap = Math.max(1.4, Math.min(4.2, Number(gap) || 2.65));
  }

  setCameraPreset(preset) {
    this.velYaw = 0;
    this.velPitch = 0;
    const sy = this.sideYaw || 0;

    if (preset === '3d') {
      this.autoRotate = false;
      this.hyperTwist = 0;
      this.hyperAngleDeg = 0;
      this.zoom = 0.96;
      // Clean upright 3/4 view: White at bottom, Black at top, files a–h horizontal!
      this.R3 = mat3Mul(mat3RotX(0.5), mat3RotY(-0.28 + sy));
      this.callbacks.onHyperAngle?.(0);
    } else if (preset === 'top') {
      this.autoRotate = false;
      this.hyperTwist = 0;
      this.zoom = 1.04;
      this.R3 = mat3Mul(mat3RotX(1.52), mat3RotY(sy));
    } else if (preset === 'side') {
      this.autoRotate = false;
      this.zoom = 0.92;
      this.R3 = mat3Mul(mat3RotX(0.18), mat3RotY(-0.24 + sy));
    } else if (preset === 'auto') {
      this.autoRotate = true;
      this.zoom = 0.92;
      this.R3 = mat3Mul(mat3RotX(0.38), mat3RotY(-0.34 + sy));
    }
  }

  triggerMoveAnimation(pieceId, fromPos, toPos) {
    this.anim = {
      pieceId,
      fromPos: new Int8Array(fromPos),
      toPos: new Int8Array(toPos),
      startTime: performance.now(),
      duration: 280,
    };
  }

  setSnapshot(snapshot) {
    const prevAxis = this.snapshot?.focusAxis;
    this.snapshot = snapshot;
    if (prevAxis !== undefined && prevAxis !== snapshot.focusAxis) {
      this.hyperTwist = 0;
      this.hyperAngleDeg = 0;
      this.callbacks.onHyperAngle?.(0);
    }
  }

  // Project floor-local (d1, d2, floorVal) + optional lateral anti-overlap shift (latX, latZ)
  projectFloorPoint(x, y, floorVal, latX = 0, latZ = 0, offsetY = 0) {
    const lx = (x - 3.5) + latX;
    const lz = (3.5 - y) + latZ;
    // Apply subtle 128D twist when user performs right-drag / Shift hyper-rotation
    const twistShift = this.hyperTwist !== 0 ? Math.sin(this.hyperTwist) * floorVal * 1.15 : 0;
    const ly = (floorVal - this.centerFloor) * this.floorGap + offsetY;

    const [cx, cy, cz] = mat3Apply(this.R3, lx + twistShift, ly, lz);
    const fov = 30;
    const persp = fov / Math.max(7, fov - cz);
    const unit = Math.min(this.width, this.height) * 0.082 * this.zoom;
    return {
      sx: this.width * 0.5 + cx * unit * persp,
      sy: this.height * 0.52 - cy * unit * persp,
      x: cx,
      y: cy,
      z: cz,
      persp,
    };
  }

  projectCrystalPole(axisIdx, radius = 7.4) {
    const [gx, gy, gz] = CRYSTAL_POLE_DIRS[axisIdx];
    const [cx, cy, cz] = mat3Apply(this.R3, gx * radius, gy * radius, gz * radius);
    const fov = 30;
    const persp = fov / Math.max(7, fov - cz);
    const unit = Math.min(this.width, this.height) * 0.082 * this.zoom;
    return {
      sx: this.width * 0.5 + cx * unit * persp,
      sy: this.height * 0.52 - cy * unit * persp,
      x: cx,
      y: cy,
      z: cz,
      persp,
    };
  }

  handleResize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.width = Math.max(300, Math.round(rect.width));
    this.height = Math.max(300, Math.round(rect.height));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  bindEvents() {
    this._ro = new ResizeObserver(() => this.handleResize());
    this._ro.observe(this.canvas.parentElement);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.dragMode = (e.button === 2 || e.shiftKey) ? 'hyper' : this.defaultDragMode;
      this.downX = this.lastX = e.clientX;
      this.downY = this.lastY = e.clientY;
      this.velYaw = 0;
      this.velPitch = 0;
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      if (this.dragging) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) >= 5) {
          this.dragMoved = true;
          this.autoRotate = false;
          this.callbacks.onAutoRotateOff?.();
        }
        this.lastX = e.clientX;
        this.lastY = e.clientY;

        if (this.dragMode === 'orbit') {
          const yaw = dx * 0.007;
          const pitch = dy * 0.007;
          this.R3 = mat3Mul(mat3RotX(pitch), mat3Mul(mat3RotY(yaw), this.R3));
          this.velYaw = yaw * 0.45;
          this.velPitch = pitch * 0.45;
        } else {
          this.hyperTwist += dx * 0.012;
          this.floorGap = Math.max(1.4, Math.min(4.2, this.floorGap - dy * 0.012));
          this.callbacks.onGapChange?.(this.floorGap);
          this.hyperAngleDeg = ((Math.round(this.hyperTwist * 57.3) % 360) + 360) % 360;
          this.callbacks.onHyperAngle?.(this.hyperAngleDeg);
        }
        return;
      }

      const capHit = this.pickCaptureMove(px, py);
      if (capHit) {
        this.canvas.classList.add('is-pointer');
        this.callbacks.onHoverMove(capHit.move);
        return;
      }
      const friendlyHit = this.pickFriendlyPiece(px, py);
      if (friendlyHit) {
        this.canvas.classList.add('is-pointer');
        this.callbacks.onHoverPiece(friendlyHit.piece.id);
        return;
      }
      const moveHit = this.pickMove(px, py);
      if (moveHit) {
        this.canvas.classList.add('is-pointer');
        this.callbacks.onHoverMove(moveHit.move);
        return;
      }
      const pieceHit = this.pickPiece(px, py);
      if (pieceHit) {
        this.canvas.classList.add('is-pointer');
        this.callbacks.onHoverPiece(pieceHit.piece.id);
        return;
      }
      this.canvas.classList.remove('is-pointer');
      this.callbacks.onHoverClear();
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.canvas.releasePointerCapture(e.pointerId);

      if (!this.dragMoved) {
        const rect = this.canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const capHit = this.pickCaptureMove(px, py);
        if (capHit) {
          this.callbacks.onClickMove(capHit.move);
          return;
        }
        const friendlyHit = this.pickFriendlyPiece(px, py);
        if (friendlyHit) {
          this.callbacks.onClickPiece(friendlyHit.piece.id);
          return;
        }
        const moveHit = this.pickMove(px, py);
        if (moveHit) {
          this.callbacks.onClickMove(moveHit.move);
          return;
        }
        const pieceHit = this.pickPiece(px, py);
        if (pieceHit) {
          this.callbacks.onClickPiece(pieceHit.piece.id);
          return;
        }
        this.callbacks.onClickEmpty();
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 0.92 : 1.09;
      this.zoom = Math.max(0.45, Math.min(2.3, this.zoom * factor));
    }, { passive: false });
  }

  pickFriendlyPiece(px, py) {
    if (!this.snapshot) return null;
    const { state, selectedPieceId, isolatedFloor } = this.snapshot;
    let best = null;
    let bestScore = Infinity;
    for (const item of this.hitPieces) {
      if (item.piece.color !== state.turn || item.piece.id === selectedPieceId) continue;
      if (isolatedFloor !== null && item.floor !== isolatedFloor) continue;
      const d = Math.hypot(px - item.sx, py - item.sy);
      if (d < 16) {
        const score = d - item.z * 1.3;
        if (score < bestScore) { bestScore = score; best = item; }
      }
    }
    return best;
  }

  pickCaptureMove(px, py) {
    const iso = this.snapshot?.isolatedFloor ?? null;
    let best = null;
    let bestScore = Infinity;
    for (const item of this.hitMoves) {
      if (!item.move.captureId) continue;
      if (iso !== null && item.floor !== iso) continue;
      const dSprite = item.capSx !== null ? Math.hypot(px - item.capSx, py - item.capSy) : Infinity;
      const dTile = Math.hypot(px - item.sx, py - item.sy);
      const hitSprite = dSprite <= item.capRadius;
      const hitQuad = pointInQuad(px, py, item.quad);
      if (hitSprite || hitQuad) {
        const d = Math.min(dSprite, dTile);
        const score = d - item.z * 1.4;
        if (score < bestScore) { bestScore = score; best = item; }
      }
    }
    return best;
  }

  pickMove(px, py) {
    const iso = this.snapshot?.isolatedFloor ?? null;
    let best = null;
    let bestScore = Infinity;
    for (const item of this.hitMoves) {
      if (iso !== null && item.floor !== iso) continue;
      const d = Math.hypot(px - item.sx, py - item.sy);
      const dSprite = item.capSx !== null ? Math.hypot(px - item.capSx, py - item.capSy) : Infinity;
      if (pointInQuad(px, py, item.quad) || d < item.radius || dSprite <= item.capRadius) {
        const score = Math.min(d, dSprite) - item.z * 1.4;
        if (score < bestScore) { bestScore = score; best = item; }
      }
    }
    return best;
  }

  pickPiece(px, py) {
    const iso = this.snapshot?.isolatedFloor ?? null;
    let best = null;
    let bestScore = Infinity;
    for (const item of this.hitPieces) {
      if (iso !== null && item.floor !== iso) continue;
      const d = Math.hypot(px - item.sx, py - item.sy);
      if (d < item.radius) {
        const score = d - item.z * 1.2;
        if (score < bestScore) { bestScore = score; best = item; }
      }
    }
    return best;
  }

  startLoop() {
    const tick = (now) => {
      const dt = Math.min(0.05, (now - (this.lastTime || now)) / 1000);
      this.lastTime = now;

      if (this.autoRotate && !this.dragging) {
        this.R3 = mat3Mul(mat3RotY(dt * 0.25), this.R3);
      } else if (!this.dragging && (Math.abs(this.velYaw) > 0.0002 || Math.abs(this.velPitch) > 0.0002)) {
        this.R3 = mat3Mul(mat3RotX(this.velPitch), mat3Mul(mat3RotY(this.velYaw), this.R3));
        this.velYaw *= 0.89;
        this.velPitch *= 0.89;
      }

      this.drawFrame(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  // -------------------------------------------------------------------------
  // Main Render: Clean Stack of Parallel 8×8 Horizontal Floors
  // -------------------------------------------------------------------------

  getVisibleFloors(state, legalMoves, focusAxis, isolatedFloor) {
    const floors = new Set([0]);
    for (const p of state.pieces) floors.add(p.pos[focusAxis]);
    for (const m of legalMoves) floors.add(m.toPos[focusAxis]);
    if (isolatedFloor !== null && isolatedFloor !== undefined) floors.add(isolatedFloor);
    return [...floors].sort((a, b) => a - b);
  }

  drawFrame(now) {
    const ctx = this.ctx;
    const pal = readPalette();
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    const bgGrad = ctx.createRadialGradient(
      this.width * 0.5, this.height * 0.5, 24,
      this.width * 0.5, this.height * 0.5, Math.max(this.width, this.height) * 0.72
    );
    bgGrad.addColorStop(0, pal.bgTop);
    bgGrad.addColorStop(1, pal.bgBot);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    this.hitPieces = [];
    this.hitMoves = [];

    if (!this.snapshot) {
      ctx.restore();
      return;
    }

    const {
      state,
      selectedPieceId,
      legalMoves,
      hoveredMove,
      hoveredPieceId,
      focusAxis = 2,
      isolatedFloor = null,
      checkAttackers = [],
    } = this.snapshot;

    const visibleFloors = this.getVisibleFloors(state, legalMoves, focusAxis, isolatedFloor);
    const minF = visibleFloors[0];
    const maxF = visibleFloors[visibleFloors.length - 1];
    this.centerFloor = (minF + maxF) / 2;

    // 1. Subtle 128-axis crystal halo behind the floors
    this.drawCrystalBackdrop(ctx, pal);

    // 2. Vertical corner guide pillars linking lowest to highest visible floor
    if (visibleFloors.length > 1) {
      this.drawCornerPillars(ctx, pal, minF, maxF);
    }

    // Index legal moves by (floor, x, y) for clean per-floor tile highlighting
    const movesByFloorCell = new Map();
    for (const m of legalMoves) {
      const f = m.toPos[focusAxis];
      const key = `${f}:${m.toPos[0]},${m.toPos[1]}`;
      // Prefer fork/capture if multiple moves share same (x,y,floor) from different other axes
      const prev = movesByFloorCell.get(key);
      if (!prev || (m.isFork && !prev.isFork) || (m.captureId && !prev.captureId)) {
        movesByFloorCell.set(key, m);
      }
    }

    // Group pieces by (x, y, floor) so two pieces with different *other* higher axes never overlap!
    const cellGroups = new Map();
    for (const p of state.pieces) {
      const key = `${p.pos[focusAxis]}:${p.pos[0]},${p.pos[1]}`;
      let list = cellGroups.get(key);
      if (!list) { list = []; cellGroups.set(key, list); }
      list.push(p);
    }

    const pieceOffset = new Map();
    for (const list of cellGroups.values()) {
      if (list.length === 1) {
        pieceOffset.set(list[0].id, [0, 0]);
      } else {
        list.forEach((p, idx) => {
          const ang = (idx / list.length) * Math.PI * 2;
          pieceOffset.set(p.id, [Math.cos(ang) * 0.25, Math.sin(ang) * 0.14]);
        });
      }
    }

    // Move animation interpolation
    let animPos = null;
    if (this.anim) {
      const t = Math.min(1, (now - this.anim.startTime) / this.anim.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      animPos = new Float64Array(DIMS);
      for (let i = 0; i < DIMS; i++) {
        animPos[i] = this.anim.fromPos[i] + (this.anim.toPos[i] - this.anim.fromPos[i]) * ease;
      }
      if (t >= 1) this.anim = null;
    }

    // 3. Build unified painter's list of all floors, pieces, and fork markers
    const drawList = [];

    for (const floorVal of visibleFloors) {
      const dimmed = isolatedFloor !== null && floorVal !== isolatedFloor;
      this.enqueueFloor(drawList, pal, floorVal, focusAxis, state, selectedPieceId, movesByFloorCell, hoveredMove, dimmed);
    }

    // Map capturable enemy piece IDs -> Move for instant targeting rings & hit priority
    const captureMoveByEnemyId = new Map();
    for (const m of legalMoves) {
      if (m.captureId) captureMoveByEnemyId.set(m.captureId, m);
    }

    // Index pieces by ID for fast offset/projection lookup
    const pieceById = new Map();
    for (const p of state.pieces) pieceById.set(p.id, p);

    // Pieces
    for (const p of state.pieces) {
      const usePos = (this.anim && this.anim.pieceId === p.id && animPos) ? animPos : p.pos;
      const floorVal = usePos[focusAxis];
      const [latX, latZ] = pieceOffset.get(p.id) || [0, 0];
      const proj = this.projectFloorPoint(usePos[0], usePos[1], floorVal, latX, latZ);
      const dimmed = isolatedFloor !== null && p.pos[focusAxis] !== isolatedFloor;

      // Extra higher-D badge (ONLY for coordinates on axes OTHER than the currently displayed focusAxis!)
      const extraCoords = getHigherCoords(p.pos).filter((c) => c.axis !== focusAxis);
      const capMove = captureMoveByEnemyId.get(p.id) || null;
      const isSelected = p.id === selectedPieceId;
      const isCapturable = Boolean(capMove);
      const isHoveredCap = Boolean(
        capMove && hoveredMove && hoveredMove.captureId === p.id && hoveredMove.pieceId === capMove.pieceId
      );

      let pieceAlpha = 1;
      if (dimmed) {
        pieceAlpha = isCapturable ? 0.5 : (extraCoords.length > 0 ? 0.16 : 0.2);
      } else if (extraCoords.length > 0 && !isSelected && !isCapturable) {
        pieceAlpha = 0.54;
      }

      drawList.push({
        z: proj.z + 0.18,
        draw: () => this.drawPiece3D(
          ctx, pal, p, proj,
          isSelected,
          p.id === hoveredPieceId,
          extraCoords,
          pieceAlpha,
          isCapturable,
          isHoveredCap
        ),
      });

      this.hitPieces.push({
        piece: p,
        floor: p.pos[focusAxis],
        sx: proj.sx,
        sy: proj.sy - 14 * proj.persp,
        z: proj.z,
        radius: 21 * proj.persp * this.zoom,
      });
    }

    // Register legal move hit targets & draw gold fork octahedron badges
    for (const m of legalMoves) {
      const f = m.toPos[focusAxis];
      const mx = m.toPos[0];
      const my = m.toPos[1];
      const proj = this.projectFloorPoint(mx, my, f);
      const quad = [
        this.projectFloorPoint(mx - 0.5, my - 0.5, f),
        this.projectFloorPoint(mx + 0.5, my - 0.5, f),
        this.projectFloorPoint(mx + 0.5, my + 0.5, f),
        this.projectFloorPoint(mx - 0.5, my + 0.5, f),
      ];
      const isHov = hoveredMove && posEquals(hoveredMove.toPos, m.toPos) && hoveredMove.pieceId === m.pieceId;
      const dimmed = isolatedFloor !== null && f !== isolatedFloor;

      let capSx = null;
      let capSy = null;
      let capRadius = 0;
      if (m.captureId) {
        const enemy = pieceById.get(m.captureId);
        if (enemy) {
          const [ex, ez] = pieceOffset.get(enemy.id) || [0, 0];
          const ep = this.projectFloorPoint(enemy.pos[0], enemy.pos[1], enemy.pos[focusAxis], ex, ez);
          capSx = ep.sx;
          capSy = ep.sy - 14 * ep.persp;
          capRadius = Math.max(20, 24 * ep.persp * this.zoom);
        }
      }

      if (m.isFork || isHov) {
        drawList.push({
          z: proj.z + 0.34 + (isHov ? 0.4 : 0),
          draw: () => this.drawForkBadge(ctx, pal, m, proj, isHov, dimmed ? 0.25 : 1),
        });
      }

      this.hitMoves.push({
        move: m,
        floor: f,
        sx: proj.sx,
        sy: proj.sy,
        z: proj.z,
        quad,
        radius: Math.max(18, 22 * proj.persp * this.zoom),
        capSx,
        capSy,
        capRadius,
      });
    }

    drawList.sort((a, b) => a.z - b.z);
    for (const item of drawList) item.draw();

    // 4. Clean floor side tags (OUTSIDE the left edge — never collide with a–h / 1–8!)
    this.drawFloorTags(ctx, pal, visibleFloors, focusAxis, isolatedFloor);

    // 5. Persistent check rays
    if (checkAttackers.length > 0) {
      const king = state.pieces.find((p) => p.color === state.turn && p.kind === 'K');
      if (king) {
        const [kx, kz] = pieceOffset.get(king.id) || [0, 0];
        const kp = this.projectFloorPoint(king.pos[0], king.pos[1], king.pos[focusAxis], kx, kz);
        for (const att of checkAttackers) {
          const [ax, az] = pieceOffset.get(att.id) || [0, 0];
          const ap = this.projectFloorPoint(att.pos[0], att.pos[1], att.pos[focusAxis], ax, az);
          this.drawBeam(ctx, ap.sx, ap.sy - 14 * ap.persp, kp.sx, kp.sy - 14 * kp.persp, pal.crimson, 2.4);
        }
      }
    }

    // 6. Hover preview arc & fork laser rays
    if (hoveredMove) {
      this.drawHoveredPreview(ctx, pal, hoveredMove, state, focusAxis, pieceOffset);
    }

    ctx.restore();
  }

  drawCrystalBackdrop(ctx, pal) {
    const center = this.projectFloorPoint(3.5, 3.5, this.centerFloor);
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = pal.haloAxis;
    ctx.beginPath();
    for (let i = 0; i < DIMS; i += 2) {
      const pole = this.projectCrystalPole(i, 7.6);
      ctx.moveTo(center.sx, center.sy);
      ctx.lineTo(pole.sx, pole.sy);
    }
    ctx.stroke();

    ctx.strokeStyle = pal.haloStroke;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (const [a, b] of CRYSTAL_EDGES) {
      const pa = this.projectCrystalPole(a, 7.6);
      const pb = this.projectCrystalPole(b, 7.6);
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
    }
    ctx.stroke();
  }

  drawCornerPillars(ctx, pal, minF, maxF) {
    ctx.save();
    ctx.strokeStyle = pal.pillar;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    for (const [cx, cy] of [[-0.5, -0.5], [7.5, -0.5], [7.5, 7.5], [-0.5, 7.5]]) {
      const a = this.projectFloorPoint(cx, cy, minF);
      const b = this.projectFloorPoint(cx, cy, maxF);
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }
    ctx.restore();
  }

  enqueueFloor(drawList, pal, floorVal, focusAxis, state, selectedPieceId, movesByFloorCell, hoveredMove, dimmed) {
    const isBase = floorVal === 0;
    const alpha = dimmed ? 0.16 : 1;
    const light = isBase ? pal.slabLight : (floorVal > 0 ? pal.posLight : pal.negLight);
    const dark = isBase ? pal.slabDark : (floorVal > 0 ? pal.posDark : pal.negDark);
    const edge = isBase ? pal.brass : (floorVal > 0 ? pal.posEdge : pal.negEdge);

    // Subtle solid architectural rim skirt ONLY on Floor 0
    if (isBase) {
      const corners = [[-0.5, -0.5], [7.5, -0.5], [7.5, 7.5], [-0.5, 7.5]];
      const topC = corners.map(([x, y]) => this.projectFloorPoint(x, y, 0));
      const botC = corners.map(([x, y]) => this.projectFloorPoint(x, y, 0, 0, 0, -0.26));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        const z = (topC[i].z + topC[j].z + botC[i].z + botC[j].z) / 4 - 0.15;
        drawList.push({
          z,
          draw: () => {
            const ctx = this.ctx;
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.beginPath();
            ctx.moveTo(topC[i].sx, topC[i].sy);
            ctx.lineTo(topC[j].sx, topC[j].sy);
            ctx.lineTo(botC[j].sx, botC[j].sy);
            ctx.lineTo(botC[i].sx, botC[i].sy);
            ctx.closePath();
            ctx.fillStyle = (i % 2 === 0) ? pal.slabSideA : pal.slabSideB;
            ctx.fill();
            ctx.strokeStyle = pal.slabEdge;
            ctx.lineWidth = 0.7;
            ctx.stroke();
            ctx.restore();
          },
        });
      }
    }

    const lm = state.lastMove;
    const selected = state.pieces.find((p) => p.id === selectedPieceId) || null;

    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        const m = movesByFloorCell.get(`${floorVal}:${x},${y}`);
        const isHov = m && hoveredMove && posEquals(hoveredMove.toPos, m.toPos) && hoveredMove.pieceId === m.pieceId;

        const c = [
          this.projectFloorPoint(x - 0.5, y - 0.5, floorVal),
          this.projectFloorPoint(x + 0.5, y - 0.5, floorVal),
          this.projectFloorPoint(x + 0.5, y + 0.5, floorVal),
          this.projectFloorPoint(x - 0.5, y + 0.5, floorVal),
        ];
        const avgZ = (c[0].z + c[1].z + c[2].z + c[3].z) / 4;

        drawList.push({
          z: avgZ,
          draw: () => {
            const ctx = this.ctx;
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.beginPath();
            ctx.moveTo(c[0].sx, c[0].sy);
            ctx.lineTo(c[1].sx, c[1].sy);
            ctx.lineTo(c[2].sx, c[2].sy);
            ctx.lineTo(c[3].sx, c[3].sy);
            ctx.closePath();
            ctx.fillStyle = ((x + y) % 2 === 0) ? dark : light;
            ctx.fill();

            if (lm && ((lm.fromPos[0] === x && lm.fromPos[1] === y && lm.fromPos[focusAxis] === floorVal)
              || (lm.toPos[0] === x && lm.toPos[1] === y && lm.toPos[focusAxis] === floorVal))) {
              ctx.fillStyle = 'rgba(201, 165, 90, 0.34)';
              ctx.fill();
            }
            if (selected && selected.pos[0] === x && selected.pos[1] === y && selected.pos[focusAxis] === floorVal) {
              ctx.fillStyle = 'rgba(91, 142, 196, 0.42)';
              ctx.fill();
            }
            if (m) {
              if (m.isFork) ctx.fillStyle = isHov ? 'rgba(201, 165, 90, 0.85)' : 'rgba(201, 165, 90, 0.52)';
              else if (m.captureId || m.givesCheck) ctx.fillStyle = isHov ? 'rgba(200, 62, 43, 0.72)' : 'rgba(200, 62, 43, 0.42)';
              else ctx.fillStyle = isHov ? 'rgba(88, 160, 120, 0.68)' : 'rgba(88, 160, 120, 0.36)';
              ctx.fill();
            }

            ctx.strokeStyle = isHov ? pal.brass : 'rgba(24, 23, 21, 0.22)';
            ctx.lineWidth = isHov ? 2 : 0.6;
            ctx.stroke();
            ctx.restore();
          },
        });
      }
    }

    // Crisp outer rim frame per floor
    const fc = [
      this.projectFloorPoint(-0.5, -0.5, floorVal),
      this.projectFloorPoint(7.5, -0.5, floorVal),
      this.projectFloorPoint(7.5, 7.5, floorVal),
      this.projectFloorPoint(-0.5, 7.5, floorVal),
    ];
    const frameZ = (fc[0].z + fc[1].z + fc[2].z + fc[3].z) / 4 + 0.02;
    drawList.push({
      z: frameZ,
      draw: () => {
        const ctx = this.ctx;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(fc[0].sx, fc[0].sy);
        ctx.lineTo(fc[1].sx, fc[1].sy);
        ctx.lineTo(fc[2].sx, fc[2].sy);
        ctx.lineTo(fc[3].sx, fc[3].sy);
        ctx.closePath();
        ctx.strokeStyle = edge;
        ctx.lineWidth = isBase ? 1.5 : 1.3;
        ctx.stroke();
        ctx.restore();
      },
    });
  }

  drawFloorTags(ctx, pal, visibleFloors, focusAxis, isolatedFloor) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Crisp a–h, 1–8 along the front/left edge of Floor 0 (or isolatedFloor)
    const coordFloor = isolatedFloor !== null ? isolatedFloor : 0;
    ctx.font = '600 9.5px "Iosevka Nerd Font", monospace';
    ctx.fillStyle = pal.coordText;
    for (let x = 0; x < 8; x++) {
      const pr = this.projectFloorPoint(x, -0.92, coordFloor);
      ctx.fillText(FILES[x], pr.sx, pr.sy);
    }
    for (let y = 0; y < 8; y++) {
      const pr = this.projectFloorPoint(-0.9, y, coordFloor);
      ctx.fillText(String(y + 1), pr.sx, pr.sy);
    }

    // Outside floor tab on the RIGHT edge so it NEVER collides with 1–8 on the left!
    for (const f of visibleFloors) {
      const dimmed = isolatedFloor !== null && f !== isolatedFloor;
      const anchor = this.projectFloorPoint(8.35, 3.5, f);
      const color = f === 0 ? pal.brass : (f > 0 ? pal.posEdge : pal.negEdge);
      const lbl = f === 0 ? `БАЗА (0)` : `${axisLabel(focusAxis)} ${f > 0 ? '+' : ''}${f}`;

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.35 : 1;
      ctx.font = '700 9.5px "Iosevka Nerd Font", monospace';
      const tw = ctx.measureText(lbl).width + 10;
      ctx.fillStyle = pal.tagBg;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.1;
      ctx.fillRect(anchor.sx - tw / 2, anchor.sy - 8, tw, 16);
      ctx.strokeRect(anchor.sx - tw / 2, anchor.sy - 8, tw, 16);
      ctx.fillStyle = color;
      ctx.fillText(lbl, anchor.sx, anchor.sy);
      ctx.restore();
    }
  }

  drawPiece3D(ctx, pal, piece, proj, isSelected, isHovered, extraCoords, alpha, isCapturable = false, isHoveredCap = false) {
    const s = proj.persp * this.zoom;
    const x = proj.sx;
    const y = proj.sy;

    ctx.save();
    ctx.globalAlpha = alpha;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(x, y + 2.5 * s, 12.5 * s, 4.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    if (extraCoords.length > 0 && !isSelected && !isCapturable) {
      ctx.save();
      ctx.strokeStyle = pal.brass;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.ellipse(x, y + 1.5 * s, 15 * s, 6.4 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (isSelected || isHovered) {
      ctx.strokeStyle = isSelected ? pal.cobalt : pal.brass;
      ctx.lineWidth = isSelected ? 2.3 : 1.6;
      ctx.beginPath();
      ctx.ellipse(x, y + 1.5 * s, 16.5 * s, 7.2 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (isCapturable) {
      if (isHoveredCap) {
        ctx.fillStyle = 'rgba(217, 77, 58, 0.24)';
        ctx.beginPath();
        ctx.ellipse(x, y + 1.2 * s, 19.5 * s, 8.8 * s, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = pal.crimson;
      ctx.lineWidth = isHoveredCap ? 3 : 2.2;
      ctx.beginPath();
      ctx.ellipse(x, y + 1.2 * s, 18.2 * s, 8.0 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const sprite = getPieceSprite(piece.color, piece.kind);
    const size = 40 * s;
    if (sprite) {
      ctx.drawImage(sprite, x - size * 0.5, y - size * 0.875, size, size);
    }

    if (isCapturable) {
      const bx0 = x - 16 * s;
      const bx1 = x + 16 * s;
      const by0 = y - 34 * s;
      const by1 = y + 3 * s;
      const bl = 6.5 * s;
      ctx.strokeStyle = pal.crimson;
      ctx.lineWidth = isHoveredCap ? 2.6 : 1.8;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(bx0, by0 + bl); ctx.lineTo(bx0, by0); ctx.lineTo(bx0 + bl, by0);
      // Top-right
      ctx.moveTo(bx1 - bl, by0); ctx.lineTo(bx1, by0); ctx.lineTo(bx1, by0 + bl);
      // Bottom-left
      ctx.moveTo(bx0, by1 - bl); ctx.lineTo(bx0, by1); ctx.lineTo(bx0 + bl, by1);
      // Bottom-right
      ctx.moveTo(bx1 - bl, by1); ctx.lineTo(bx1, by1); ctx.lineTo(bx1, by1 - bl);
      ctx.stroke();
    }

    // Compact badge if piece also sits off-zero on OTHER higher dimensions (e.g. +d₄₂:+2)
    if (extraCoords.length > 0 && alpha > 0.5) {
      const label = extraCoords.map((c) => `${axisLabel(c.axis)}=${c.val > 0 ? '+' : ''}${c.val}`).join(' ');
      ctx.font = '700 8px "Iosevka Nerd Font", monospace';
      const tw = ctx.measureText(label).width + 6;
      ctx.fillStyle = pal.tagBg;
      ctx.strokeStyle = pal.brass;
      ctx.lineWidth = 0.9;
      ctx.fillRect(x - tw / 2, y + 5 * s, tw, 12);
      ctx.strokeRect(x - tw / 2, y + 5 * s, tw, 12);
      ctx.fillStyle = pal.brass;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 5 * s + 6);
    }

    ctx.restore();
  }

  drawForkBadge(ctx, pal, move, proj, isHovered, alpha) {
    const x = proj.sx;
    const y = proj.sy;
    const s = proj.persp * this.zoom;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (move.isFork) {
      const r = (isHovered ? 10 : 8) * s;
      const tag = `ВИЛКА ×${move.forkTargets.length}`;
      ctx.font = '700 9px "Iosevka Nerd Font", monospace';
      const tw = ctx.measureText(tag).width + 8;
      ctx.fillStyle = pal.tagBg;
      ctx.strokeStyle = pal.brass;
      ctx.lineWidth = 1.2;
      ctx.fillRect(x - tw / 2, y - r - 12, tw, 14);
      ctx.strokeRect(x - tw / 2, y - r - 12, tw, 14);
      ctx.fillStyle = pal.brass;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, x, y - r - 5);
    }
    ctx.restore();
  }

  drawBeam(ctx, x1, y1, x2, y2, color, width) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const ang = Math.atan2(y2 - y1, x2 - x1);
    const al = 9;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - al * Math.cos(ang - 0.42), y2 - al * Math.sin(ang - 0.42));
    ctx.lineTo(x2 - al * Math.cos(ang + 0.42), y2 - al * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawHoveredPreview(ctx, pal, move, state, focusAxis, pieceOffset) {
    const [fx, fz] = pieceOffset.get(move.pieceId) || [0, 0];
    const a = this.projectFloorPoint(move.fromPos[0], move.fromPos[1], move.fromPos[focusAxis], fx, fz);
    let b = this.projectFloorPoint(move.toPos[0], move.toPos[1], move.toPos[focusAxis]);
    let bTargetOffsetY = 0;
    if (move.captureId) {
      const capPiece = state.pieces.find((p) => p.id === move.captureId);
      if (capPiece) {
        const [cx, cz] = pieceOffset.get(capPiece.id) || [0, 0];
        b = this.projectFloorPoint(capPiece.pos[0], capPiece.pos[1], capPiece.pos[focusAxis], cx, cz);
        bTargetOffsetY = 12 * b.persp;
      }
    }

    const bx = b.sx;
    const by = b.sy - bTargetOffsetY;
    const mx = (a.sx + bx) / 2;
    const my = Math.min(a.sy, by) - Math.max(22, Math.hypot(bx - a.sx, by - a.sy) * 0.2);
    ctx.save();
    ctx.strokeStyle = move.captureId ? pal.crimson : (move.isFork ? pal.brass : move.isHigherD ? pal.cobalt : pal.pine);
    ctx.lineWidth = move.captureId ? 2.8 : 2.4;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy - 10 * a.persp);
    ctx.quadraticCurveTo(mx, my, bx, by);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    for (const t of move.forkTargets) {
      const targetPiece = state.pieces.find((p) => p.id === t.id);
      if (!targetPiece) continue;
      const [tx, tz] = pieceOffset.get(targetPiece.id) || [0, 0];
      const tp = this.projectFloorPoint(targetPiece.pos[0], targetPiece.pos[1], targetPiece.pos[focusAxis], tx, tz);
      const isKing = t.kind === 'K';
      const color = isKing ? pal.crimson : pal.brass;
      this.drawBeam(ctx, b.sx, b.sy, tp.sx, tp.sy - 14 * tp.persp, color, isKing ? 2.6 : 2.1);

      const lbl = isKing ? `${KIND_META[t.kind].short} · ШАХ` : KIND_META[t.kind].short;
      ctx.font = '700 10px "Iosevka Nerd Font", monospace';
      const tw = ctx.measureText(lbl).width + 10;
      const lx = tp.sx;
      const ly = tp.sy - 42 * tp.persp;
      ctx.fillStyle = pal.tagBg;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.fillRect(lx - tw / 2, ly - 8, tw, 16);
      ctx.strokeRect(lx - tw / 2, ly - 8, tw, 16);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, lx, ly);
    }
  }
}
