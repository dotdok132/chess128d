// 128D · ГИПЕРШАХМАТЫ — Interactive 128-dimensional crystal polytope renderer
// with REAL, full-scale intersecting checkered 8×8 chessboards for any opened dimension d₃..d₁₂₈.

import {
  DIMS,
  FILES,
  KIND_META,
  axisLabel,
  getActiveAxes,
  getHigherCoords,
  isHigherD,
  posEquals,
  posKey,
} from './engine128.js';

function mat3Mul(A, B) {
  // 3×3 row-major matrix multiply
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
      haloStroke: 'rgba(24, 23, 21, 0.14)',
      haloAxis: 'rgba(24, 23, 21, 0.075)',
      facetLight: 'rgba(140, 99, 24, 0.045)',
      facetDark: 'rgba(24, 23, 21, 0.025)',
      slabLight: '#f5f0e5',
      slabDark: '#cdc3b0',
      slabSideA: '#8b806d',
      slabSideB: '#6a604f',
      slabEdge: '#181715',
      dimLight: 'rgba(28, 74, 122, 0.14)',
      dimDark: 'rgba(28, 74, 122, 0.30)',
      dimEdge: '#1c4a7a',
      dimLightAlt: 'rgba(140, 99, 24, 0.13)',
      dimDarkAlt: 'rgba(140, 99, 24, 0.27)',
      dimEdgeAlt: '#8c6318',
      hyperTileFill: 'rgba(140, 99, 24, 0.22)',
      hyperTileStroke: '#8c6318',
      stemStroke: 'rgba(28, 74, 122, 0.52)',
      whiteFillTop: '#fcfaf4',
      whiteFillBot: '#d6cebe',
      whiteStroke: '#181715',
      blackFillTop: '#3e3a33',
      blackFillBot: '#181612',
      blackStroke: '#0e0d0b',
      blackRim: 'rgba(240, 232, 216, 0.45)',
      coordText: '#5b554b',
      brass: '#8c6318',
      crimson: '#b52d1d',
      cobalt: '#1c4a7a',
      pine: '#225c3e',
      tagBg: 'rgba(245, 240, 229, 0.94)',
      tagText: '#181715',
    };
  }
  return {
    bgTop: '#161814',
    bgBot: '#0d0e0c',
    haloStroke: 'rgba(201, 165, 90, 0.14)',
    haloAxis: 'rgba(235, 228, 213, 0.055)',
    facetLight: 'rgba(201, 165, 90, 0.05)',
    facetDark: 'rgba(91, 142, 196, 0.03)',
    slabLight: '#cfc7b5',
    slabDark: '#444139',
    slabSideA: '#2a2822',
    slabSideB: '#1c1b17',
    slabEdge: '#8a7e64',
    dimLight: 'rgba(108, 158, 209, 0.16)',
    dimDark: 'rgba(42, 74, 108, 0.38)',
    dimEdge: '#6c9ed1',
    dimLightAlt: 'rgba(201, 165, 90, 0.14)',
    dimDarkAlt: 'rgba(128, 98, 42, 0.34)',
    dimEdgeAlt: '#c9a55a',
    hyperTileFill: 'rgba(201, 165, 90, 0.20)',
    hyperTileStroke: '#c9a55a',
    stemStroke: 'rgba(108, 158, 209, 0.58)',
    whiteFillTop: '#f6f0e3',
    whiteFillBot: '#b8af9c',
    whiteStroke: '#1b1a16',
    blackFillTop: '#4c473e',
    blackFillBot: '#1a1915',
    blackStroke: '#0b0b09',
    blackRim: 'rgba(201, 165, 90, 0.5)',
    coordText: '#9b9586',
    brass: '#c9a55a',
    crimson: '#d94d3a',
    cobalt: '#6c9ed1',
    pine: '#62ad84',
    tagBg: 'rgba(19, 21, 17, 0.94)',
    tagText: '#ebe4d5',
  };
}

// Golden-sphere unit directions for all 128 axes (for the outer crystal halo)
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

function buildCrystalShell() {
  const indices = [0, 1, 2, 11, 23, 37, 41, 59, 73, 89, 107, 127];
  const verts = indices.map((ax) => CRYSTAL_POLE_DIRS[ax]);
  const edges = [];
  const faces = [];
  for (let i = 0; i < verts.length; i++) {
    for (let j = i + 1; j < verts.length; j++) {
      const d = Math.hypot(verts[i][0] - verts[j][0], verts[i][1] - verts[j][1], verts[i][2] - verts[j][2]);
      if (d < 1.38) edges.push([indices[i], indices[j]]);
    }
  }
  for (let i = 0; i < indices.length; i++) {
    for (let j = i + 1; j < indices.length; j++) {
      const dij = Math.hypot(verts[i][0] - verts[j][0], verts[i][1] - verts[j][1], verts[i][2] - verts[j][2]);
      if (dij >= 1.35) continue;
      for (let k = j + 1; k < indices.length; k++) {
        const dik = Math.hypot(verts[i][0] - verts[k][0], verts[i][1] - verts[k][1], verts[i][2] - verts[k][2]);
        const djk = Math.hypot(verts[j][0] - verts[k][0], verts[j][1] - verts[k][1], verts[j][2] - verts[k][2]);
        if (dik < 1.35 && djk < 1.35) {
          faces.push([indices[i], indices[j], indices[k]]);
        }
      }
    }
  }
  return { indices, edges, faces };
}

const CRYSTAL_SHELL = buildCrystalShell();

// Distinct full-scale 3D unit directions for up to 3 simultaneous intersecting dimension boards
const BOARD_SLOT_DIRS = [
  [0, 1, 0],                // Primary open board: crisp vertical perpendicular to base slab
  [0.58, 0.72, 0.38],       // 2nd pinned board: clean angled intersection
  [-0.58, 0.72, -0.38],     // 3rd pinned board: opposite angled intersection
];

export class Polytope128Renderer {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;

    this.width = 800;
    this.height = 600;
    this.dpr = window.devicePixelRatio || 1;

    // Embedding vectors: map R^128 -> R^3 BEFORE 3D view rotation R3.
    // This guarantees that base (d1,d2) AND every open dimension board render as FULL-SCALE 8×8 chessboards!
    this.ex = new Float64Array(DIMS);
    this.ey = new Float64Array(DIMS);
    this.ez = new Float64Array(DIMS);

    // 3D view rotation matrix applied on top of (ex, ey, ez)
    this.R3 = mat3Identity();

    this.zoom = 0.98;
    this.autoRotate = false;
    this.hyperAngleDeg = 0;

    this.velYaw = 0;
    this.velPitch = 0;

    this.hitPieces = [];
    this.hitMoves = [];
    this.anim = null;
    this.snapshot = null;

    this.dragging = false;
    this.dragMode = 'orbit';
    this.dragMoved = false;
    this.lastX = 0;
    this.lastY = 0;
    this.downX = 0;
    this.downY = 0;
    this.rafId = null;
    this.lastTime = 0;

    this.rebuildEmbedding(2, [2]);
    this.setCameraPreset('3d');
    this.bindEvents();
    this.handleResize();
    this.startLoop();
  }

  // Assign crisp full-scale perpendicular 3D directions to d1, d2, focusAxis, and up to 2 pinned extra boards.
  rebuildEmbedding(focusAxis, openAxes = []) {
    this.ex.fill(0);
    this.ey.fill(0);
    this.ez.fill(0);

    // Base chessboard slab: d1 along +X, d2 along -Z (classic horizontal board)
    this.ex[0] = 1;
    this.ez[1] = -1;

    // Gentle golden-sphere embedding for non-open higher axes so off-board pieces float coherently
    for (let i = 2; i < DIMS; i++) {
      const [gx, gy, gz] = CRYSTAL_POLE_DIRS[i];
      this.ex[i] = gx * 0.28;
      this.ey[i] = gy * 0.28;
      this.ez[i] = gz * 0.28;
    }

    // Build ordered slot list with focusAxis ALWAYS in slot 0 (vertical full-scale!)
    const ordered = [];
    if (focusAxis >= 2) ordered.push(focusAxis);
    for (const ax of openAxes) {
      if (ax >= 2 && !ordered.includes(ax)) ordered.push(ax);
    }

    for (let s = 0; s < Math.min(ordered.length, BOARD_SLOT_DIRS.length); s++) {
      const ax = ordered[s];
      const [dx, dy, dz] = BOARD_SLOT_DIRS[s];
      this.ex[ax] = dx;
      this.ey[ax] = dy;
      this.ez[ax] = dz;
    }
  }

  // Apply real Givens 128D hyper-rotation on the embedding vectors (ex, ey, ez)
  applyHyperRotation(dx, dy) {
    const focus = this.snapshot?.focusAxis ?? 2;
    const targetA = focus >= 2 ? focus : 2;
    const targetB = ((targetA + 15) % 126) + 2;
    const tA = dx * 0.008;
    const tB = dy * 0.008;

    const rotVec = (vec, p, q, theta) => {
      const c = Math.cos(theta), s = Math.sin(theta);
      const vp = vec[p], vq = vec[q];
      vec[p] = vp * c - vq * s;
      vec[q] = vp * s + vq * c;
    };

    rotVec(this.ex, 0, targetA, tA * 0.6);
    rotVec(this.ey, 2, targetA, tA * 0.45);
    rotVec(this.ez, 1, targetB, tB * 0.65);
    rotVec(this.ex, 1, targetB, tB * 0.4);

    this.hyperAngleDeg = (this.hyperAngleDeg + Math.round((Math.abs(tA) + Math.abs(tB)) * 57.3)) % 360;
    this.callbacks.onHyperAngle?.(this.hyperAngleDeg);
  }

  setCameraPreset(preset, pairedWith = 0) {
    this.velYaw = 0;
    this.velPitch = 0;

    if (preset === '3d') {
      this.autoRotate = false;
      this.zoom = 0.98;
      this.R3 = mat3Mul(mat3RotX(0.42), mat3RotY(-0.58));
    } else if (preset === 'board') {
      // Face the currently open dimension board (pairedWith × focusAxis) straight-on!
      this.autoRotate = false;
      this.zoom = 1.06;
      if (pairedWith === 0) {
        // d1 × focusAxis sits in XY plane -> face from +Z
        this.R3 = mat3Mul(mat3RotX(0.06), mat3RotY(0));
      } else {
        // d2 × focusAxis sits in ZY plane -> face from +X
        this.R3 = mat3Mul(mat3RotX(0.06), mat3RotY(-Math.PI / 2));
      }
    } else if (preset === 'top') {
      this.autoRotate = false;
      this.zoom = 1.05;
      this.R3 = mat3RotX(1.48);
    } else if (preset === 'petrie') {
      this.autoRotate = false;
      this.zoom = 0.88;
      this.R3 = mat3Mul(mat3RotX(0.55), mat3RotY(0.78));
      this.applyHyperRotation(38, 24);
    } else if (preset === 'auto') {
      this.autoRotate = true;
      this.zoom = 0.94;
      this.R3 = mat3Mul(mat3RotX(0.38), mat3RotY(-0.5));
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
    const prevKey = this.snapshot
      ? `${this.snapshot.focusAxis}|${(this.snapshot.openAxes || []).join(',')}`
      : '';
    const nextKey = `${snapshot.focusAxis}|${(snapshot.openAxes || []).join(',')}`;
    this.snapshot = snapshot;
    if (prevKey !== nextKey) {
      this.rebuildEmbedding(snapshot.focusAxis, snapshot.openAxes || []);
      this.hyperAngleDeg = 0;
      this.callbacks.onHyperAngle?.(0);
    }
  }

  // Exact projection from Z^128 -> R^3 -> screen (sx, sy, z, persp)
  project128(pos, scaleOverride = 1) {
    let lx = 0, ly = 0, lz = 0;
    for (let i = 0; i < DIMS; i++) {
      const eff = i < 2 ? pos[i] - 3.5 : pos[i];
      if (eff === 0) continue;
      lx += eff * this.ex[i];
      ly += eff * this.ey[i];
      lz += eff * this.ez[i];
    }

    const [cx, cy, cz] = mat3Apply(this.R3, lx, ly, lz);
    const fov = 27;
    const persp = fov / Math.max(6, fov - cz);
    const unit = Math.min(this.width, this.height) * 0.082 * this.zoom * scaleOverride;
    return {
      sx: this.width * 0.5 + cx * unit * persp,
      sy: this.height * 0.52 - cy * unit * persp,
      x: cx,
      y: cy,
      z: cz,
      persp,
    };
  }

  projectCrystalPole(axisIdx, radius = 6.2) {
    const [gx, gy, gz] = CRYSTAL_POLE_DIRS[axisIdx];
    const [cx, cy, cz] = mat3Apply(this.R3, gx * radius, gy * radius, gz * radius);
    const fov = 27;
    const persp = fov / Math.max(6, fov - cz);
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
      this.dragMode = (e.button === 2 || e.shiftKey) ? 'hyper' : 'orbit';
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
          const yaw = dx * 0.0072;
          const pitch = dy * 0.0072;
          this.R3 = mat3Mul(mat3RotX(pitch), mat3Mul(mat3RotY(yaw), this.R3));
          this.velYaw = yaw * 0.45;
          this.velPitch = pitch * 0.45;
        } else {
          this.applyHyperRotation(dx, dy);
        }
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
      this.zoom = Math.max(0.5, Math.min(2.4, this.zoom * factor));
    }, { passive: false });
  }

  pickMove(px, py) {
    let best = null;
    let bestDist = 23;
    for (const item of this.hitMoves) {
      const d = Math.hypot(px - item.sx, py - item.sy);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  pickPiece(px, py) {
    let best = null;
    let bestScore = Infinity;
    for (const item of this.hitPieces) {
      const d = Math.hypot(px - item.sx, py - item.sy);
      if (d < item.radius) {
        const score = d - item.z * 1.1;
        if (score < bestScore) {
          bestScore = score;
          best = item;
        }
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
  // Main Render: Intersecting 8×8 Chessboards inside the 128D Crystal
  // -------------------------------------------------------------------------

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
      focusAxis,
      openAxes = [],
      pairedWith = 0,
      checkAttackers = [],
    } = this.snapshot;

    const activeAxes = new Set(getActiveAxes(state));
    const legalByKey = new Map();
    for (const m of legalMoves) legalByKey.set(posKey(m.toPos), m);

    const selectedPiece = state.pieces.find((p) => p.id === selectedPieceId) || null;
    const anchorPos = selectedPiece ? selectedPiece.pos : Float64Array.from(
      { length: DIMS },
      (_, i) => (i < 2 ? 3 : 0)
    );

    // 1. Subtle 128-axis crystal halo behind boards
    this.drawCrystalPolytope(ctx, pal, activeAxes, focusAxis);

    // 2. Unified depth-sorted scene list so base slab & ALL open 8×8 dimension boards
    //    physically intersect cleanly in 3D with zero z-order glitches!
    const drawList = [];

    this.enqueueBaseSlab(drawList, pal, state, selectedPieceId, legalByKey, hoveredMove);

    const uniqueOpen = [];
    if (focusAxis >= 2) uniqueOpen.push(focusAxis);
    for (const ax of openAxes) {
      if (ax >= 2 && !uniqueOpen.includes(ax)) uniqueOpen.push(ax);
    }

    uniqueOpen.forEach((ax, slotIdx) => {
      this.enqueueDimensionBoard(
        drawList, pal, ax, pairedWith, anchorPos, legalByKey, hoveredMove, slotIdx === 0
      );
    });

    // Pieces & floating hyper-tile anchors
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

    for (const p of state.pieces) {
      const usePos = (this.anim && this.anim.pieceId === p.id && animPos) ? animPos : p.pos;
      const proj = this.project128(usePos);
      const elevated = isHigherD(p.pos);

      if (elevated) {
        const basePos = new Float64Array(DIMS);
        basePos[0] = usePos[0];
        basePos[1] = usePos[1];
        const baseProj = this.project128(basePos);
        drawList.push({
          z: Math.min(proj.z, baseProj.z) - 0.1,
          draw: () => this.drawHyperAnchor(ctx, pal, p, proj, baseProj),
        });
      }

      drawList.push({
        z: proj.z + 0.18,
        draw: () => this.drawPiece3D(ctx, pal, p, proj, p.id === selectedPieceId, p.id === hoveredPieceId),
      });

      this.hitPieces.push({
        piece: p,
        sx: proj.sx,
        sy: proj.sy - 10 * proj.persp,
        z: proj.z,
        radius: 18 * proj.persp * this.zoom,
      });
    }

    // Legal move markers for any move NOT already highlighted as a board square
    const drawnSquareMoves = new Set();
    for (const m of legalMoves) {
      const onBase = !isHigherD(m.toPos);
      if (onBase) {
        drawnSquareMoves.add(posKey(m.toPos));
      } else {
        for (const ax of uniqueOpen) {
          let matchesSlice = true;
          for (let i = 0; i < DIMS; i++) {
            if (i === pairedWith || i === ax) continue;
            if (m.toPos[i] !== anchorPos[i]) {
              matchesSlice = false;
              break;
            }
          }
          if (matchesSlice) drawnSquareMoves.add(posKey(m.toPos));
        }
      }
    }

    for (const m of legalMoves) {
      const key = posKey(m.toPos);
      const proj = this.project128(m.toPos);
      const isHov = hoveredMove && posEquals(hoveredMove.toPos, m.toPos) && hoveredMove.pieceId === m.pieceId;

      if (!drawnSquareMoves.has(key) || m.isFork || isHov) {
        drawList.push({
          z: proj.z + 0.28 + (isHov ? 0.5 : 0),
          draw: () => this.drawMoveNode3D(ctx, pal, m, proj, isHov),
        });
      }

      this.hitMoves.push({
        move: m,
        sx: proj.sx,
        sy: proj.sy,
        z: proj.z,
      });
    }

    drawList.sort((a, b) => a.z - b.z);
    for (const item of drawList) item.draw();

    // 3. Persistent board labels (always legible on top of geometry)
    this.drawBoardLabels(ctx, pal, uniqueOpen, pairedWith, anchorPos);

    // 4. Persistent check rays
    if (checkAttackers.length > 0) {
      const king = state.pieces.find((p) => p.color === state.turn && p.kind === 'K');
      if (king) {
        const kp = this.project128(king.pos);
        for (const att of checkAttackers) {
          const ap = this.project128(att.pos);
          this.drawBeam(ctx, ap.sx, ap.sy - 10 * ap.persp, kp.sx, kp.sy - 10 * kp.persp, pal.crimson, 2.3, false);
        }
      }
    }

    // 5. Hover preview flight arc & 128D fork beams
    if (hoveredMove) {
      this.drawHoveredPreview(ctx, pal, hoveredMove, state);
    }

    ctx.restore();
  }

  enqueueBaseSlab(drawList, pal, state, selectedPieceId, legalByKey, hoveredMove) {
    const cornerPts = [[-0.5, -0.5], [7.5, -0.5], [7.5, 7.5], [-0.5, 7.5]];
    const thickness = -0.28;
    const topC = cornerPts.map(([x, y]) => {
      const v = new Float64Array(DIMS); v[0] = x; v[1] = y;
      return this.project128(v);
    });
    const botC = cornerPts.map(([x, y]) => {
      const v = new Float64Array(DIMS); v[0] = x; v[1] = y; v[2] = thickness;
      return this.project128(v);
    });

    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const z = (topC[i].z + topC[j].z + botC[i].z + botC[j].z) / 4 - 0.12;
      drawList.push({
        z,
        draw: () => {
          const ctx = this.ctx;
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
        },
      });
    }

    const lm = state.lastMove;
    const selected = state.pieces.find((p) => p.id === selectedPieceId) || null;
    const probe = new Int8Array(DIMS);

    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        probe[0] = x; probe[1] = y;
        const m = legalByKey.get(posKey(probe));
        const isHov = m && hoveredMove && posEquals(hoveredMove.toPos, m.toPos) && hoveredMove.pieceId === m.pieceId;

        const c = [
          [x - 0.5, y - 0.5],
          [x + 0.5, y - 0.5],
          [x + 0.5, y + 0.5],
          [x - 0.5, y + 0.5],
        ].map(([cx, cy]) => {
          const v = new Float64Array(DIMS); v[0] = cx; v[1] = cy;
          return this.project128(v);
        });
        const avgZ = (c[0].z + c[1].z + c[2].z + c[3].z) / 4;

        drawList.push({
          z: avgZ,
          draw: () => {
            const ctx = this.ctx;
            ctx.beginPath();
            ctx.moveTo(c[0].sx, c[0].sy);
            ctx.lineTo(c[1].sx, c[1].sy);
            ctx.lineTo(c[2].sx, c[2].sy);
            ctx.lineTo(c[3].sx, c[3].sy);
            ctx.closePath();
            ctx.fillStyle = ((x + y) % 2 === 0) ? pal.slabDark : pal.slabLight;
            ctx.fill();

            if (lm && !isHigherD(lm.toPos) && ((lm.fromPos[0] === x && lm.fromPos[1] === y) || (lm.toPos[0] === x && lm.toPos[1] === y))) {
              ctx.fillStyle = 'rgba(201, 165, 90, 0.32)';
              ctx.fill();
            }
            if (selected && !isHigherD(selected.pos) && selected.pos[0] === x && selected.pos[1] === y) {
              ctx.fillStyle = 'rgba(91, 142, 196, 0.38)';
              ctx.fill();
            }
            if (m) {
              if (m.isFork) ctx.fillStyle = isHov ? 'rgba(201, 165, 90, 0.78)' : 'rgba(201, 165, 90, 0.50)';
              else if (m.captureId || m.givesCheck) ctx.fillStyle = isHov ? 'rgba(200, 62, 43, 0.65)' : 'rgba(200, 62, 43, 0.38)';
              else ctx.fillStyle = isHov ? 'rgba(88, 160, 120, 0.62)' : 'rgba(88, 160, 120, 0.32)';
              ctx.fill();
            }

            ctx.strokeStyle = isHov ? pal.brass : 'rgba(24, 23, 21, 0.24)';
            ctx.lineWidth = isHov ? 1.8 : 0.6;
            ctx.stroke();
          },
        });
      }
    }
  }

  // Real intersecting 8×8 checkered chessboard for dimension axis `axis` paired with `pairedWith` (d1 or d2)!
  enqueueDimensionBoard(drawList, pal, axis, pairedWith, anchorPos, legalByKey, hoveredMove, isPrimary) {
    const lightFill = isPrimary ? pal.dimLight : pal.dimLightAlt;
    const darkFill  = isPrimary ? pal.dimDark  : pal.dimDarkAlt;
    const edgeColor = isPrimary ? pal.dimEdge  : pal.dimEdgeAlt;

    const probe = new Int8Array(DIMS);
    for (let i = 0; i < DIMS; i++) probe[i] = anchorPos[i];

    for (let uVal = 0; uVal < 8; uVal++) {
      for (let vVal = -3; vVal <= 4; vVal++) {
        probe[pairedWith] = uVal;
        probe[axis] = vVal;
        const m = legalByKey.get(posKey(probe));
        const isHov = m && hoveredMove && posEquals(hoveredMove.toPos, m.toPos) && hoveredMove.pieceId === m.pieceId;

        const c = [
          [uVal - 0.5, vVal - 0.5],
          [uVal + 0.5, vVal - 0.5],
          [uVal + 0.5, vVal + 0.5],
          [uVal - 0.5, vVal + 0.5],
        ].map(([cu, cv]) => {
          const p = new Float64Array(DIMS);
          for (let i = 0; i < DIMS; i++) p[i] = anchorPos[i];
          p[pairedWith] = cu;
          p[axis] = cv;
          return this.project128(p);
        });
        const avgZ = (c[0].z + c[1].z + c[2].z + c[3].z) / 4;

        drawList.push({
          z: avgZ,
          draw: () => {
            const ctx = this.ctx;
            ctx.beginPath();
            ctx.moveTo(c[0].sx, c[0].sy);
            ctx.lineTo(c[1].sx, c[1].sy);
            ctx.lineTo(c[2].sx, c[2].sy);
            ctx.lineTo(c[3].sx, c[3].sy);
            ctx.closePath();

            ctx.fillStyle = ((uVal + vVal + 10) % 2 === 0) ? darkFill : lightFill;
            ctx.fill();

            // Emphasize legal move squares directly on this dimension's 8×8 board!
            if (m) {
              if (m.isFork) ctx.fillStyle = isHov ? 'rgba(201, 165, 90, 0.85)' : 'rgba(201, 165, 90, 0.55)';
              else if (m.captureId || m.givesCheck) ctx.fillStyle = isHov ? 'rgba(200, 62, 43, 0.72)' : 'rgba(200, 62, 43, 0.42)';
              else ctx.fillStyle = isHov ? 'rgba(88, 160, 120, 0.68)' : 'rgba(88, 160, 120, 0.36)';
              ctx.fill();
            }

            // Seam where this board crosses the base board (axis === 0)
            ctx.strokeStyle = isHov ? pal.brass : (vVal === 0 ? edgeColor : 'rgba(235, 228, 213, 0.22)');
            ctx.lineWidth = isHov ? 2.1 : (vVal === 0 ? 1.1 : 0.65);
            ctx.stroke();
          },
        });
      }
    }

    // Crisp outer frame of the 8×8 dimension board
    const frameCorners = [
      [-0.5, -3.5], [7.5, -3.5], [7.5, 4.5], [-0.5, 4.5],
    ].map(([cu, cv]) => {
      const p = new Float64Array(DIMS);
      for (let i = 0; i < DIMS; i++) p[i] = anchorPos[i];
      p[pairedWith] = cu;
      p[axis] = cv;
      return this.project128(p);
    });
    const avgFrameZ = (frameCorners[0].z + frameCorners[1].z + frameCorners[2].z + frameCorners[3].z) / 4;
    drawList.push({
      z: avgFrameZ + 0.02,
      draw: () => {
        const ctx = this.ctx;
        ctx.beginPath();
        ctx.moveTo(frameCorners[0].sx, frameCorners[0].sy);
        ctx.lineTo(frameCorners[1].sx, frameCorners[1].sy);
        ctx.lineTo(frameCorners[2].sx, frameCorners[2].sy);
        ctx.lineTo(frameCorners[3].sx, frameCorners[3].sy);
        ctx.closePath();
        ctx.strokeStyle = edgeColor;
        ctx.lineWidth = isPrimary ? 1.8 : 1.3;
        ctx.stroke();
      },
    });
  }

  drawBoardLabels(ctx, pal, openAxes, pairedWith, anchorPos) {
    ctx.font = '600 9.5px "Iosevka Nerd Font", monospace';
    ctx.fillStyle = pal.coordText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Base board a-h, 1-8
    for (let x = 0; x < 8; x++) {
      const p = new Float64Array(DIMS); p[0] = x; p[1] = -0.85;
      const pr = this.project128(p);
      ctx.fillText(FILES[x], pr.sx, pr.sy);
    }
    for (let y = 0; y < 8; y++) {
      const p = new Float64Array(DIMS); p[0] = -0.85; p[1] = y;
      const pr = this.project128(p);
      ctx.fillText(String(y + 1), pr.sx, pr.sy);
    }

    // Labels for each open 8×8 dimension board
    openAxes.forEach((ax, slotIdx) => {
      const isPrimary = slotIdx === 0;
      const color = isPrimary ? pal.cobalt : pal.brass;
      const top = new Float64Array(DIMS);
      for (let i = 0; i < DIMS; i++) top[i] = anchorPos[i];
      top[pairedWith] = 3.5;
      top[ax] = 5.05;
      const pt = this.project128(top);

      const pairName = pairedWith === 0 ? 'd₁' : 'd₂';
      const title = `ДОСКА ${axisLabel(ax)} (${pairName}×${axisLabel(ax)})`;
      ctx.font = '700 10px "Iosevka Nerd Font", monospace';
      const tw = ctx.measureText(title).width + 12;
      ctx.fillStyle = pal.tagBg;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.fillRect(pt.sx - tw / 2, pt.sy - 8.5, tw, 17);
      ctx.strokeRect(pt.sx - tw / 2, pt.sy - 8.5, tw, 17);
      ctx.fillStyle = color;
      ctx.fillText(title, pt.sx, pt.sy);

      // Rank ticks -3..+4 along the left side of the open board
      ctx.font = '600 8.8px "Iosevka Nerd Font", monospace';
      for (let v = -3; v <= 4; v++) {
        if (v === 0 || v === -3 || v === 4 || v === 1 || v === 2) {
          const tp = new Float64Array(DIMS);
          for (let i = 0; i < DIMS; i++) tp[i] = anchorPos[i];
          tp[pairedWith] = -0.88;
          tp[ax] = v;
          const pr = this.project128(tp);
          ctx.fillStyle = color;
          ctx.fillText(`${v > 0 ? '+' : ''}${v}`, pr.sx, pr.sy);
        }
      }
    });
  }

  drawCrystalPolytope(ctx, pal, activeAxes, focusAxis) {
    const center = this.project128(new Float64Array(DIMS));

    ctx.lineWidth = 0.65;
    for (let i = 0; i < DIMS; i++) {
      if (i < 2 || i === focusAxis || activeAxes.has(i)) continue;
      const pole = this.projectCrystalPole(i, 6.2);
      ctx.strokeStyle = pal.haloAxis;
      ctx.beginPath();
      ctx.moveTo(center.sx, center.sy);
      ctx.lineTo(pole.sx, pole.sy);
      ctx.stroke();
    }

    const faceList = [];
    for (const [a, b, c] of CRYSTAL_SHELL.faces) {
      const pa = this.projectCrystalPole(a, 6.2);
      const pb = this.projectCrystalPole(b, 6.2);
      const pc = this.projectCrystalPole(c, 6.2);
      faceList.push({ pa, pb, pc, avgZ: (pa.z + pb.z + pc.z) / 3 });
    }
    faceList.sort((x, y) => x.avgZ - y.avgZ);
    for (const f of faceList) {
      ctx.beginPath();
      ctx.moveTo(f.pa.sx, f.pa.sy);
      ctx.lineTo(f.pb.sx, f.pb.sy);
      ctx.lineTo(f.pc.sx, f.pc.sy);
      ctx.closePath();
      ctx.fillStyle = f.avgZ > 0 ? pal.facetLight : pal.facetDark;
      ctx.fill();
    }

    ctx.strokeStyle = pal.haloStroke;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (const [a, b] of CRYSTAL_SHELL.edges) {
      const pa = this.projectCrystalPole(a, 6.2);
      const pb = this.projectCrystalPole(b, 6.2);
      ctx.moveTo(pa.sx, pa.sy);
      ctx.lineTo(pb.sx, pb.sy);
    }
    ctx.stroke();
  }

  drawHyperAnchor(ctx, pal, piece, proj, baseProj) {
    ctx.strokeStyle = pal.stemStroke;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(baseProj.sx, baseProj.sy);
    ctx.lineTo(proj.sx, proj.sy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = pal.cobalt;
    ctx.beginPath();
    ctx.arc(baseProj.sx, baseProj.sy, 2.8, 0, Math.PI * 2);
    ctx.fill();

    const hi = getHigherCoords(piece.pos);
    const label = hi.map((c) => `${axisLabel(c.axis)}=${c.val >= 0 ? '+' : ''}${c.val}`).join(' ');
    ctx.font = '700 8.8px "Iosevka Nerd Font", monospace';
    const tw = ctx.measureText(label).width + 8;
    ctx.fillStyle = pal.tagBg;
    ctx.strokeStyle = pal.hyperTileStroke;
    ctx.lineWidth = 0.9;
    ctx.fillRect(proj.sx - tw / 2, proj.sy + 6, tw, 13);
    ctx.strokeRect(proj.sx - tw / 2, proj.sy + 6, tw, 13);
    ctx.fillStyle = pal.brass;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, proj.sx, proj.sy + 12.5);
  }

  drawPiece3D(ctx, pal, piece, proj, isSelected, isHovered) {
    const s = 0.98 * proj.persp * this.zoom;
    const x = proj.sx;
    const y = proj.sy;
    const isWhite = piece.color === 'w';

    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.ellipse(x, y + 2 * s, 11.5 * s, 4.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    if (isSelected || isHovered) {
      ctx.strokeStyle = isSelected ? pal.cobalt : pal.brass;
      ctx.lineWidth = isSelected ? 2.2 : 1.5;
      ctx.beginPath();
      ctx.ellipse(x, y + 1 * s, 15.5 * s, 6.8 * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const grad = ctx.createLinearGradient(x - 10 * s, y - 28 * s, x + 10 * s, y + 2 * s);
    if (isWhite) {
      grad.addColorStop(0, pal.whiteFillTop);
      grad.addColorStop(1, pal.whiteFillBot);
    } else {
      grad.addColorStop(0, pal.blackFillTop);
      grad.addColorStop(1, pal.blackFillBot);
    }
    const stroke = isWhite ? pal.whiteStroke : pal.blackStroke;
    const rim = isWhite ? 'rgba(255,255,255,0.65)' : pal.blackRim;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.fillStyle = grad;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.65;
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(-10, 1); ctx.lineTo(10, 1); ctx.lineTo(8, -4); ctx.lineTo(-8, -4); ctx.closePath();
    ctx.fill(); ctx.stroke();

    ctx.beginPath();
    switch (piece.kind) {
      case 'K':
        ctx.moveTo(-7.5, -4); ctx.lineTo(-6, -15); ctx.lineTo(-9, -20); ctx.lineTo(-4, -18);
        ctx.lineTo(0, -26); ctx.lineTo(4, -18); ctx.lineTo(9, -20); ctx.lineTo(6, -15); ctx.lineTo(7.5, -4);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0, -33); ctx.lineTo(0, -26); ctx.moveTo(-3.5, -29.5); ctx.lineTo(3.5, -29.5); ctx.stroke();
        break;
      case 'Q':
        ctx.moveTo(-8, -4); ctx.lineTo(-10, -22); ctx.lineTo(-4.5, -15); ctx.lineTo(0, -26);
        ctx.lineTo(4.5, -15); ctx.lineTo(10, -22); ctx.lineTo(8, -4);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        for (const [cx, cy] of [[-10, -23.5], [0, -27.5], [10, -23.5]]) {
          ctx.beginPath(); ctx.arc(cx, cy, 2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        break;
      case 'R':
        ctx.moveTo(-7.5, -4); ctx.lineTo(-6.5, -19); ctx.lineTo(-9, -20); ctx.lineTo(-9, -25);
        ctx.lineTo(-5, -25); ctx.lineTo(-5, -22); ctx.lineTo(-2, -22); ctx.lineTo(-2, -25);
        ctx.lineTo(2, -25); ctx.lineTo(2, -22); ctx.lineTo(5, -22); ctx.lineTo(5, -25);
        ctx.lineTo(9, -25); ctx.lineTo(9, -20); ctx.lineTo(6.5, -19); ctx.lineTo(7.5, -4);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        break;
      case 'B':
        ctx.moveTo(-6.5, -4); ctx.quadraticCurveTo(-8, -14, -3, -21); ctx.lineTo(0, -26);
        ctx.lineTo(3, -21); ctx.quadraticCurveTo(8, -14, 6.5, -4);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -27.5, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = rim; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-2, -16); ctx.lineTo(3, -12); ctx.stroke();
        break;
      case 'N':
        ctx.moveTo(-7.5, -4); ctx.lineTo(-5.5, -12); ctx.lineTo(-9, -15); ctx.lineTo(-8, -19);
        ctx.lineTo(-2, -26); ctx.lineTo(1, -28); ctx.lineTo(2, -23); ctx.lineTo(7.5, -16); ctx.lineTo(7, -4);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = rim; ctx.beginPath(); ctx.arc(-2.5, -20.5, 1.3, 0, Math.PI * 2); ctx.fill();
        break;
      default:
        ctx.moveTo(-6, -4); ctx.quadraticCurveTo(-5, -12, -2.5, -14); ctx.lineTo(2.5, -14);
        ctx.quadraticCurveTo(5, -12, 6, -4); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -18.5, 4.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        break;
    }

    ctx.strokeStyle = rim; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(-6.5, -5.5); ctx.lineTo(6.5, -5.5); ctx.stroke();
    ctx.restore();
  }

  drawMoveNode3D(ctx, pal, move, proj, isHovered) {
    const x = proj.sx;
    const y = proj.sy;
    const s = proj.persp * this.zoom;

    if (move.isFork) {
      const r = (isHovered ? 12 : 9.5) * s;
      ctx.strokeStyle = pal.brass;
      ctx.lineWidth = isHovered ? 2.4 : 1.7;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.45, r * 0.85, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = pal.brass;
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.85, y);
      ctx.lineTo(x, y + r); ctx.lineTo(x - r * 0.85, y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#141310';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const tag = `×${move.forkTargets.length}`;
      ctx.font = '700 9.5px "Iosevka Nerd Font", monospace';
      ctx.fillStyle = pal.tagBg;
      const tw = ctx.measureText(tag).width + 8;
      ctx.fillRect(x - tw / 2, y - r - 15, tw, 13);
      ctx.strokeStyle = pal.brass;
      ctx.lineWidth = 1;
      ctx.strokeRect(x - tw / 2, y - r - 15, tw, 13);
      ctx.fillStyle = pal.brass;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, x, y - r - 8.5);
      return;
    }

    if (move.captureId || move.givesCheck) {
      const r = (isHovered ? 11 : 8) * s;
      ctx.strokeStyle = pal.crimson;
      ctx.lineWidth = isHovered ? 2.6 : 2;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.1, r * 0.65, 0, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }

    const r = (isHovered ? 7.5 : 5) * s;
    ctx.fillStyle = move.isHigherD ? pal.cobalt : pal.pine;
    ctx.strokeStyle = '#141310';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  drawBeam(ctx, x1, y1, x2, y2, color, width, dashed) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);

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

  drawHoveredPreview(ctx, pal, move, state) {
    const a = this.project128(move.fromPos);
    const b = this.project128(move.toPos);

    const mx = (a.sx + b.sx) / 2;
    const my = Math.min(a.sy, b.sy) - Math.max(24, Math.hypot(b.sx - a.sx, b.sy - a.sy) * 0.22);
    ctx.save();
    ctx.strokeStyle = move.isFork ? pal.brass : move.isHigherD ? pal.cobalt : pal.pine;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy - 8 * a.persp);
    ctx.quadraticCurveTo(mx, my, b.sx, b.sy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    for (const t of move.forkTargets) {
      const targetPiece = state.pieces.find((p) => p.id === t.id);
      if (!targetPiece) continue;
      const tp = this.project128(targetPiece.pos);
      const isKing = t.kind === 'K';
      const color = isKing ? pal.crimson : pal.brass;
      this.drawBeam(ctx, b.sx, b.sy, tp.sx, tp.sy - 12 * tp.persp, color, isKing ? 2.6 : 2.1, false);

      const lbl = isKing ? `${KIND_META[t.kind].short} · ШАХ` : KIND_META[t.kind].short;
      ctx.font = '700 10px "Iosevka Nerd Font", monospace';
      const tw = ctx.measureText(lbl).width + 10;
      const lx = tp.sx;
      const ly = tp.sy - 36 * tp.persp;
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
