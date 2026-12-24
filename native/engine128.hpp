#pragma once
// 128D · ГИПЕРШАХМАТЫ — Native C++17 128-dimensional sparse chess engine + fast Alpha-Beta AI.
// Exact rule parity with src/engine128.js.

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <limits>
#include <sstream>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace chess128 {

constexpr int DIMS = 128;
constexpr int HIGHER_D_SLIDE_CAP = 2;

enum class Color : uint8_t { White = 0, Black = 1 };
enum class Kind : uint8_t { K = 0, Q = 1, R = 2, B = 3, N = 4, P = 5 };

inline Color opponent(Color c) { return c == Color::White ? Color::Black : Color::White; }

inline int pieceValue(Kind k) {
  switch (k) {
    case Kind::K: return 20000;
    case Kind::Q: return 900;
    case Kind::R: return 500;
    case Kind::B: return 330;
    case Kind::N: return 320;
    case Kind::P: return 100;
  }
  return 0;
}

inline const char* kindShortRu(Kind k) {
  switch (k) {
    case Kind::K: return "Кр";
    case Kind::Q: return "Ф";
    case Kind::R: return "Л";
    case Kind::B: return "С";
    case Kind::N: return "К";
    case Kind::P: return "п";
  }
  return "?";
}

inline const char* kindNameRu(Kind k) {
  switch (k) {
    case Kind::K: return "Король";
    case Kind::Q: return "Ферзь";
    case Kind::R: return "Ладья";
    case Kind::B: return "Слон";
    case Kind::N: return "Конь";
    case Kind::P: return "Пешка";
  }
  return "?";
}

inline std::string toSubscript(int num) {
  static const char* digits[10] = {"₀","₁","₂","₃","₄","₅","₆","₇","₈","₉"};
  std::string s = std::to_string(num);
  std::string out;
  for (char ch : s) {
    if (ch >= '0' && ch <= '9') out += digits[ch - '0'];
    else out += ch;
  }
  return out;
}

inline std::string axisLabel(int axis) {
  return "d" + toSubscript(axis + 1);
}

inline bool inBounds(int axis, int val) {
  if (axis < 2) return val >= 0 && val <= 7;
  return val >= -3 && val <= 4;
}

using Pos = std::array<int8_t, DIMS>;

inline Pos makePos(std::initializer_list<std::pair<int, int>> coords) {
  Pos p{};
  p.fill(0);
  for (const auto& kv : coords) {
    if (kv.first >= 0 && kv.first < DIMS) p[kv.first] = static_cast<int8_t>(kv.second);
  }
  return p;
}

inline bool isHigherD(const Pos& p) {
  for (int i = 2; i < DIMS; ++i) {
    if (p[i] != 0) return true;
  }
  return false;
}

inline std::string posKey(const Pos& p) {
  std::string out;
  out.reserve(32);
  out += static_cast<char>('0' + p[0]);
  out += ',';
  out += static_cast<char>('0' + p[1]);
  for (int i = 2; i < DIMS; ++i) {
    if (p[i] != 0) {
      out += '|';
      out += std::to_string(i);
      out += ':';
      out += std::to_string(static_cast<int>(p[i]));
    }
  }
  return out;
}

inline std::string formatPos(const Pos& p, bool compact = true) {
  static const char files[8] = {'a','b','c','d','e','f','g','h'};
  std::string base;
  base += (p[0] >= 0 && p[0] < 8) ? files[p[0]] : '?';
  base += std::to_string(p[1] + 1);

  std::string hi;
  for (int i = 2; i < DIMS; ++i) {
    if (p[i] != 0) {
      if (!hi.empty()) hi += ", ";
      hi += axisLabel(i) + "=" + (p[i] > 0 ? "+" : "") + std::to_string(static_cast<int>(p[i]));
    }
  }
  if (hi.empty()) return base;
  return compact ? (base + "[" + hi + "]") : (base + " · [" + hi + "]");
}

struct AxisDiff {
  int axis;
  int delta;
};

inline std::vector<AxisDiff> getDiffAxes(const Pos& a, const Pos& b) {
  std::vector<AxisDiff> d;
  for (int i = 0; i < DIMS; ++i) {
    if (a[i] != b[i]) d.push_back({i, static_cast<int>(b[i]) - static_cast<int>(a[i])});
  }
  return d;
}

struct Piece {
  std::string id;
  Color color;
  Kind kind;
  Pos pos;
  bool moved = false;
};

struct ForkTarget {
  std::string id;
  Kind kind;
  Pos pos;
};

struct Move {
  std::string pieceId;
  Color color = Color::White;
  Kind kind = Kind::P;
  Pos fromPos{};
  Pos toPos{};
  bool isCapture = false;
  std::string captureId;
  Kind captureKind = Kind::P;
  bool promoteToQueen = false;
  std::string castle; // "", "O-O", "O-O-O"
  std::string rookId;
  int rookToX = 0;
  int rookToY = 0;
  bool isHigherD = false;
  bool givesCheck = false;
  std::vector<ForkTarget> forkTargets;
  bool isFork() const { return forkTargets.size() >= 2; }
};

struct CapturedEntry {
  Color color;
  Kind kind;
};

struct GameStatus {
  enum class State { Playing, Checkmate, Stalemate, DrawRepetition, Draw50 } state = State::Playing;
  Color winner = Color::White;
  bool inCheck = false;
  std::vector<int> attackerIndices;
};

struct State {
  Color turn = Color::White;
  int ply = 0;
  int halfMoveClock = 0;
  std::string preset = "classic";
  std::vector<Piece> pieces;
  std::vector<CapturedEntry> captured;
  std::vector<std::string> history;
  bool hasLastMove = false;
  Move lastMove{};
  std::unordered_map<std::string, int> positionCounts;
};

inline std::string getPositionKey(const State& st) {
  std::vector<std::string> tokens;
  tokens.reserve(st.pieces.size());
  for (const auto& p : st.pieces) {
    std::string t;
    t += (p.color == Color::White ? 'w' : 'b');
    t += static_cast<char>('0' + static_cast<int>(p.kind));
    if (p.kind == Kind::K || p.kind == Kind::R) t += (p.moved ? '1' : '0');
    t += '@';
    t += posKey(p.pos);
    tokens.push_back(std::move(t));
  }
  std::sort(tokens.begin(), tokens.end());
  std::string out = (st.turn == Color::White ? "w#" : "b#");
  for (const auto& t : tokens) { out += t; out += ';'; }
  return out;
}

inline std::vector<int> getActiveAxes(const State& st) {
  std::array<uint8_t, DIMS> used{};
  used.fill(0);
  used[0] = 1;
  used[1] = 1;
  for (const auto& p : st.pieces) {
    for (int i = 2; i < DIMS; ++i) {
      if (p.pos[i] != 0) used[i] = 1;
    }
  }
  std::vector<int> out;
  for (int i = 0; i < DIMS; ++i) {
    if (used[i]) out.push_back(i);
  }
  return out;
}

inline bool isRayClear128(const Pos& fromPos, const Pos& toPos,
                          const std::vector<AxisDiff>& diffs, int dist,
                          const std::vector<Piece>& pieces) {
  if (dist <= 1) return true;
  const int fAxis = diffs[0].axis;
  const int fSign = (diffs[0].delta > 0) ? 1 : -1;
  for (const auto& p : pieces) {
    int rel0 = static_cast<int>(p.pos[fAxis]) - static_cast<int>(fromPos[fAxis]);
    int t = rel0 * fSign;
    if (t <= 0 || t >= dist) continue;

    bool match = true;
    for (size_t j = 1; j < diffs.size(); ++j) {
      int ax = diffs[j].axis;
      int sgn = (diffs[j].delta > 0) ? 1 : -1;
      if (static_cast<int>(p.pos[ax]) != static_cast<int>(fromPos[ax]) + t * sgn) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    for (int i = 0; i < DIMS; ++i) {
      if (fromPos[i] == toPos[i] && p.pos[i] != fromPos[i]) {
        match = false;
        break;
      }
    }
    if (match) return false;
  }
  return true;
}

inline bool canAttack128(const Piece& att, const Pos& target, const std::vector<Piece>& pieces) {
  auto diffs = getDiffAxes(att.pos, target);
  const size_t n = diffs.size();
  if (n == 0) return false;
  bool usesHi = false;
  for (const auto& d : diffs) if (d.axis >= 2) { usesHi = true; break; }

  switch (att.kind) {
    case Kind::R: {
      if (n != 1) return false;
      int dist = std::abs(diffs[0].delta);
      if (usesHi && dist > HIGHER_D_SLIDE_CAP) return false;
      return isRayClear128(att.pos, target, diffs, dist, pieces);
    }
    case Kind::B: {
      if (n != 2) return false;
      int d0 = std::abs(diffs[0].delta), d1 = std::abs(diffs[1].delta);
      if (d0 != d1) return false;
      if (usesHi && d0 > HIGHER_D_SLIDE_CAP) return false;
      return isRayClear128(att.pos, target, diffs, d0, pieces);
    }
    case Kind::Q: {
      if (n > 2) return false;
      int dist = std::abs(diffs[0].delta);
      for (size_t i = 1; i < n; ++i) if (std::abs(diffs[i].delta) != dist) return false;
      if (usesHi && dist > HIGHER_D_SLIDE_CAP) return false;
      return isRayClear128(att.pos, target, diffs, dist, pieces);
    }
    case Kind::N: {
      if (n != 2) return false;
      int d0 = std::abs(diffs[0].delta), d1 = std::abs(diffs[1].delta);
      return (d0 == 2 && d1 == 1) || (d0 == 1 && d1 == 2);
    }
    case Kind::K: {
      if (n > 2) return false;
      for (const auto& d : diffs) if (std::abs(d.delta) != 1) return false;
      return true;
    }
    case Kind::P: {
      if (n != 2) return false;
      int fwd = (att.color == Color::White) ? 1 : -1;
      bool hasFwd = false, hasSide = false;
      for (const auto& d : diffs) {
        if (d.axis == 1 && d.delta == fwd) hasFwd = true;
        else if (d.axis != 1 && std::abs(d.delta) == 1) hasSide = true;
      }
      return hasFwd && hasSide;
    }
  }
  return false;
}

inline bool isSquareAttackedBy(const State& st, const Pos& target, Color byColor) {
  for (const auto& p : st.pieces) {
    if (p.color == byColor && canAttack128(p, target, st.pieces)) return true;
  }
  return false;
}

inline std::vector<int> getCheckAttackerIndices(const State& st, Color color) {
  std::vector<int> out;
  int kingIdx = -1;
  for (size_t i = 0; i < st.pieces.size(); ++i) {
    if (st.pieces[i].color == color && st.pieces[i].kind == Kind::K) {
      kingIdx = static_cast<int>(i);
      break;
    }
  }
  if (kingIdx < 0) return out;
  Color foe = opponent(color);
  const Pos& kpos = st.pieces[kingIdx].pos;
  for (size_t i = 0; i < st.pieces.size(); ++i) {
    if (st.pieces[i].color == foe && canAttack128(st.pieces[i], kpos, st.pieces)) {
      out.push_back(static_cast<int>(i));
    }
  }
  return out;
}

inline bool isKingInCheck128(const State& st, Color color) {
  return !getCheckAttackerIndices(st, color).empty();
}

inline std::string formatMove128(int ply, const Move& m) {
  std::string num = (ply < 10 ? "0" : "") + std::to_string(ply);
  std::string side = (m.color == Color::White) ? "Б" : "Ч";
  if (!m.castle.empty()) {
    return num + ". " + side + " " + m.castle + (m.givesCheck ? " +ШАХ" : "");
  }
  std::string out = num + ". " + side + " " + kindShortRu(m.kind) + " "
                  + formatPos(m.fromPos, true)
                  + (m.isCapture ? "×" : "→")
                  + formatPos(m.toPos, true);
  if (m.promoteToQueen) out += "=Ф";
  if (m.forkTargets.size() >= 2) out += " ВИЛКА×" + std::to_string(m.forkTargets.size());
  if (m.givesCheck) out += " +ШАХ";
  return out;
}

inline State applyMove128(const State& st, const Move& m, bool recordHistory = false) {
  State next = st;
  int capIdx = -1;
  for (size_t i = 0; i < next.pieces.size(); ++i) {
    if (next.pieces[i].color != m.color && next.pieces[i].pos == m.toPos) {
      capIdx = static_cast<int>(i);
      break;
    }
  }
  bool captured = false;
  if (capIdx >= 0) {
    next.captured.push_back({next.pieces[capIdx].color, next.pieces[capIdx].kind});
    next.pieces.erase(next.pieces.begin() + capIdx);
    captured = true;
  }

  for (auto& p : next.pieces) {
    if (p.id == m.pieceId) {
      p.pos = m.toPos;
      p.moved = true;
      if (m.promoteToQueen) p.kind = Kind::Q;
      break;
    }
  }

  if (!m.castle.empty() && !m.rookId.empty()) {
    for (auto& p : next.pieces) {
      if (p.id == m.rookId) {
        p.pos = makePos({{0, m.rookToX}, {1, m.rookToY}});
        p.moved = true;
        break;
      }
    }
  }

  next.turn = opponent(st.turn);
  next.ply = st.ply + 1;
  next.halfMoveClock = (captured || m.kind == Kind::P) ? 0 : (st.halfMoveClock + 1);
  next.positionCounts[getPositionKey(next)]++;

  Move lm = m;
  if (recordHistory) {
    lm.givesCheck = isKingInCheck128(next, next.turn);
    next.history.push_back(formatMove128(next.ply, lm));
  }
  next.hasLastMove = true;
  next.lastMove = lm;
  return next;
}

inline std::vector<int> buildAxisSet(const std::vector<int>& activeAxes, int focusAxis) {
  if (focusAxis < 0 || focusAxis >= DIMS) return activeAxes;
  for (int a : activeAxes) if (a == focusAxis) return activeAxes;
  auto res = activeAxes;
  res.push_back(focusAxis);
  std::sort(res.begin(), res.end());
  return res;
}

inline void generatePseudoForPiece(const Piece& piece, const State& st,
                                   const std::vector<int>& activeAxes,
                                   const std::vector<int>& axes,
                                   const std::unordered_map<std::string, int>& posMap,
                                   bool inCheckNow,
                                   std::vector<Move>& out) {
  std::unordered_set<std::string> seen;
  const Pos& p = piece.pos;

  auto tryAdd = [&](const Pos& toPos, bool capOnly = false, bool moveOnly = false,
                    bool promo = false, const std::string& castle = "",
                    const std::string& rookId = "", int rtx = 0, int rty = 0) {
    std::string k = posKey(toPos);
    if (seen.count(k)) return;
    auto it = posMap.find(k);
    bool hasOcc = (it != posMap.end());
    if (hasOcc && st.pieces[it->second].color == piece.color) return;
    if (capOnly && !hasOcc) return;
    if (moveOnly && hasOcc) return;
    seen.insert(k);

    Move m;
    m.pieceId = piece.id;
    m.color = piece.color;
    m.kind = piece.kind;
    m.fromPos = p;
    m.toPos = toPos;
    if (hasOcc) {
      m.isCapture = true;
      m.captureId = st.pieces[it->second].id;
      m.captureKind = st.pieces[it->second].kind;
    }
    m.promoteToQueen = promo;
    m.castle = castle;
    m.rookId = rookId;
    m.rookToX = rtx;
    m.rookToY = rty;
    m.isHigherD = isHigherD(toPos);
    out.push_back(std::move(m));
  };

  auto emitRay = [&](int axA, int sA, int axB = -1, int sB = 0) {
    bool usesHi = (axA >= 2) || (axB >= 2);
    int maxStep = usesHi ? HIGHER_D_SLIDE_CAP : 7;
    Pos cur = p;
    for (int step = 1; step <= maxStep; ++step) {
      int na = static_cast<int>(p[axA]) + sA * step;
      if (!inBounds(axA, na)) break;
      cur[axA] = static_cast<int8_t>(na);
      if (axB >= 0) {
        int nb = static_cast<int>(p[axB]) + sB * step;
        if (!inBounds(axB, nb)) break;
        cur[axB] = static_cast<int8_t>(nb);
      }
      auto it = posMap.find(posKey(cur));
      if (it == posMap.end()) {
        tryAdd(cur);
      } else {
        if (st.pieces[it->second].color != piece.color) tryAdd(cur);
        break;
      }
    }
  };

  if (piece.kind == Kind::R || piece.kind == Kind::Q) {
    for (int a : axes) {
      emitRay(a, 1);
      emitRay(a, -1);
    }
  }
  if (piece.kind == Kind::B || piece.kind == Kind::Q) {
    for (size_t i = 0; i < axes.size(); ++i) {
      for (size_t j = i + 1; j < axes.size(); ++j) {
        emitRay(axes[i], 1, axes[j], 1);
        emitRay(axes[i], 1, axes[j], -1);
        emitRay(axes[i], -1, axes[j], 1);
        emitRay(axes[i], -1, axes[j], -1);
      }
    }
  }
  if (piece.kind == Kind::N) {
    static const int offs[8][2] = {
      {2,1},{2,-1},{-2,1},{-2,-1},{1,2},{1,-2},{-1,2},{-1,-2}
    };
    for (size_t i = 0; i < axes.size(); ++i) {
      for (size_t j = i + 1; j < axes.size(); ++j) {
        int a = axes[i], b = axes[j];
        for (const auto& o : offs) {
          int na = static_cast<int>(p[a]) + o[0];
          int nb = static_cast<int>(p[b]) + o[1];
          if (!inBounds(a, na) || !inBounds(b, nb)) continue;
          Pos cur = p;
          cur[a] = static_cast<int8_t>(na);
          cur[b] = static_cast<int8_t>(nb);
          tryAdd(cur);
        }
      }
    }
  }
  if (piece.kind == Kind::K) {
    const auto& kAxes = inCheckNow ? activeAxes : axes;
    for (int a : kAxes) {
      for (int s : {1, -1}) {
        int na = static_cast<int>(p[a]) + s;
        if (!inBounds(a, na)) continue;
        Pos cur = p; cur[a] = static_cast<int8_t>(na);
        tryAdd(cur);
      }
    }
    for (size_t i = 0; i < kAxes.size(); ++i) {
      for (size_t j = i + 1; j < kAxes.size(); ++j) {
        int a = kAxes[i], b = kAxes[j];
        for (int sa : {1, -1}) for (int sb : {1, -1}) {
          int na = static_cast<int>(p[a]) + sa;
          int nb = static_cast<int>(p[b]) + sb;
          if (!inBounds(a, na) || !inBounds(b, nb)) continue;
          Pos cur = p;
          cur[a] = static_cast<int8_t>(na);
          cur[b] = static_cast<int8_t>(nb);
          tryAdd(cur);
        }
      }
    }
    // Castling
    if (!piece.moved && !inCheckNow && !isHigherD(p) && p[0] == 4) {
      int rank = (piece.color == Color::White) ? 0 : 7;
      if (p[1] == rank) {
        Color foe = opponent(piece.color);
        auto tryCastle = [&](int rf, std::initializer_list<int> empty, int kdx, int rdx, const char* lbl) {
          auto it = posMap.find(posKey(makePos({{0, rf}, {1, rank}})));
          if (it == posMap.end()) return;
          const Piece& rook = st.pieces[it->second];
          if (rook.color != piece.color || rook.kind != Kind::R || rook.moved || isHigherD(rook.pos)) return;
          for (int ef : empty) if (posMap.count(posKey(makePos({{0, ef}, {1, rank}})))) return;
          int passF = (kdx == 6) ? 5 : 3;
          if (isSquareAttackedBy(st, makePos({{0, passF}, {1, rank}}), foe)) return;
          if (isSquareAttackedBy(st, makePos({{0, kdx}, {1, rank}}), foe)) return;
          tryAdd(makePos({{0, kdx}, {1, rank}}), false, true, false, lbl, rook.id, rdx, rank);
        };
        tryCastle(7, {5, 6}, 6, 5, "O-O");
        tryCastle(0, {1, 2, 3}, 2, 3, "O-O-O");
      }
    }
  }
  if (piece.kind == Kind::P) {
    int fwd = (piece.color == Color::White) ? 1 : -1;
    int startRank = (piece.color == Color::White) ? 1 : 6;
    int promoRank = (piece.color == Color::White) ? 7 : 0;
    int n1 = static_cast<int>(p[1]) + fwd;
    if (inBounds(1, n1)) {
      Pos cur = p; cur[1] = static_cast<int8_t>(n1);
      if (!posMap.count(posKey(cur))) {
        tryAdd(cur, false, true, n1 == promoRank);
        if (!piece.moved && p[1] == startRank && !isHigherD(p)) {
          int n2 = static_cast<int>(p[1]) + 2 * fwd;
          if (inBounds(1, n2)) {
            Pos cur2 = p; cur2[1] = static_cast<int8_t>(n2);
            if (!posMap.count(posKey(cur2))) tryAdd(cur2, false, true, false);
          }
        }
      }
      for (int a : axes) {
        if (a == 1) continue;
        for (int s : {1, -1}) {
          int na = static_cast<int>(p[a]) + s;
          if (!inBounds(a, na)) continue;
          Pos cap = p;
          cap[1] = static_cast<int8_t>(n1);
          cap[a] = static_cast<int8_t>(na);
          tryAdd(cap, true, false, n1 == promoRank);
        }
      }
    }
    // 128D Pawn Shield: quiet ±1 step into active higher axes
    for (int a : activeAxes) {
      if (a < 2) continue;
      for (int s : {1, -1}) {
        int na = static_cast<int>(p[a]) + s;
        if (!inBounds(a, na)) continue;
        Pos sh = p; sh[a] = static_cast<int8_t>(na);
        tryAdd(sh, false, true, false);
      }
    }
  }
}

inline std::unordered_map<std::string, int> buildPosMap(const std::vector<Piece>& pieces) {
  std::unordered_map<std::string, int> m;
  m.reserve(pieces.size() * 2);
  for (size_t i = 0; i < pieces.size(); ++i) m[posKey(pieces[i].pos)] = static_cast<int>(i);
  return m;
}

inline void enrichMoveTactics(const State& next, const std::string& pieceId, Move& m) {
  Color foe = opponent(m.color);
  const Piece* moved = nullptr;
  for (const auto& p : next.pieces) if (p.id == pieceId) { moved = &p; break; }
  if (moved) {
    for (const auto& e : next.pieces) {
      if (e.color != foe) continue;
      if (canAttack128(*moved, e.pos, next.pieces)) {
        m.forkTargets.push_back({e.id, e.kind, e.pos});
      }
    }
    std::sort(m.forkTargets.begin(), m.forkTargets.end(), [](const ForkTarget& a, const ForkTarget& b) {
      return pieceValue(a.kind) > pieceValue(b.kind);
    });
  }
  m.givesCheck = isKingInCheck128(next, foe);
}

inline std::vector<Move> getPieceLegalMoves(const State& st, const std::string& pieceId,
                                            int focusAxis = -1, bool computeForks = true) {
  const Piece* target = nullptr;
  for (const auto& p : st.pieces) if (p.id == pieceId) { target = &p; break; }
  if (!target || target->color != st.turn) return {};

  auto activeAxes = getActiveAxes(st);
  auto axes = buildAxisSet(activeAxes, focusAxis);
  auto posMap = buildPosMap(st.pieces);
  bool inCheckNow = isKingInCheck128(st, st.turn);

  std::vector<Move> pseudo, legal;
  generatePseudoForPiece(*target, st, activeAxes, axes, posMap, inCheckNow, pseudo);
  for (auto& m : pseudo) {
    State next = applyMove128(st, m, false);
    if (!isKingInCheck128(next, st.turn)) {
      if (computeForks) enrichMoveTactics(next, pieceId, m);
      else m.givesCheck = isKingInCheck128(next, opponent(st.turn));
      legal.push_back(std::move(m));
    }
  }
  return legal;
}

inline std::vector<Move> getAllLegalMoves(const State& st, Color color, int focusAxis = -1) {
  auto activeAxes = getActiveAxes(st);
  auto axes = buildAxisSet(activeAxes, focusAxis);
  auto posMap = buildPosMap(st.pieces);
  bool inCheckNow = isKingInCheck128(st, color);

  State tmp = st;
  tmp.turn = color;

  std::vector<Move> pseudo, legal;
  for (const auto& p : st.pieces) {
    if (p.color != color) continue;
    pseudo.clear();
    generatePseudoForPiece(p, tmp, activeAxes, axes, posMap, inCheckNow, pseudo);
    for (auto& m : pseudo) {
      State next = applyMove128(tmp, m, false);
      if (!isKingInCheck128(next, color)) {
        m.givesCheck = isKingInCheck128(next, opponent(color));
        legal.push_back(std::move(m));
      }
    }
  }
  return legal;
}

inline GameStatus getGameStatus128(const State& st) {
  GameStatus gs;
  gs.attackerIndices = getCheckAttackerIndices(st, st.turn);
  gs.inCheck = !gs.attackerIndices.empty();

  std::string pk = getPositionKey(st);
  auto it = st.positionCounts.find(pk);
  if (it != st.positionCounts.end() && it->second >= 3) {
    gs.state = GameStatus::State::DrawRepetition;
    return gs;
  }
  if (st.halfMoveClock >= 100) {
    gs.state = GameStatus::State::Draw50;
    return gs;
  }

  auto legal = getAllLegalMoves(st, st.turn, -1);
  if (legal.empty()) {
    if (gs.inCheck) {
      gs.state = GameStatus::State::Checkmate;
      gs.winner = opponent(st.turn);
    } else {
      gs.state = GameStatus::State::Stalemate;
    }
  }
  return gs;
}

// ---------------------------------------------------------------------------
// Fast C++17 Alpha-Beta AI
// ---------------------------------------------------------------------------

inline int evaluate128(const State& st, Color perspective) {
  int score = 0;
  for (const auto& p : st.pieces) {
    int sign = (p.color == perspective) ? 1 : -1;
    int val = pieceValue(p.kind);
    if (p.kind != Kind::K) {
      double cd = std::abs(p.pos[0] - 3.5) + std::abs(p.pos[1] - 3.5);
      val += static_cast<int>((7.0 - cd) * 5.0);
      if (st.ply < 12 && (p.kind == Kind::N || p.kind == Kind::B) && p.moved) val += 18;
      if (st.ply < 8 && p.kind == Kind::Q && p.moved) val -= 20;
      if (isHigherD(p.pos)) val += 8;
    } else if (p.moved && st.ply < 16 && (p.pos[0] == 6 || p.pos[0] == 2) &&
               p.pos[1] == (p.color == Color::White ? 0 : 7)) {
      val += 30;
    }
    score += sign * val;
  }
  if (isKingInCheck128(st, opponent(perspective))) score += 50;
  if (isKingInCheck128(st, perspective)) score -= 60;
  return score;
}

inline int moveOrderScore(const Move& m, int ply) {
  int s = 0;
  if (m.isCapture) s += 2000 + pieceValue(m.captureKind);
  if (m.givesCheck) s += 420;
  if (m.promoteToQueen) s += 900;
  if (!m.castle.empty()) s += 320;
  if (ply < 10 && (m.kind == Kind::N || m.kind == Kind::B)) s += 55;
  if (m.isHigherD) s += 15;
  double cd = std::abs(m.toPos[0] - 3.5) + std::abs(m.toPos[1] - 3.5);
  s += static_cast<int>((7.0 - cd) * 4.0);
  return s;
}

struct AIResult {
  bool found = false;
  Move move{};
  int score = 0;
  int nodes = 0;
  int elapsedMs = 0;
};

inline AIResult chooseBestMove(const State& root, Color color, int depth = 2, int timeBudgetMs = 350) {
  auto t0 = std::chrono::steady_clock::now();
  int nodes = 0;
  bool timedOut = false;

  auto active = getActiveAxes(root);
  int probeAxis = -1;
  if (active.size() < 4) {
    bool has2 = std::find(active.begin(), active.end(), 2) != active.end();
    probeAxis = has2 ? 41 : 2;
  }

  auto negamax = [&](auto&& self, const State& st, Color cur, int d, int alpha, int beta) -> int {
    ++nodes;
    if ((nodes & 31) == 0) {
      auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::steady_clock::now() - t0).count();
      if (ms > timeBudgetMs) { timedOut = true; return evaluate128(st, cur); }
    }
    std::string pk = getPositionKey(st);
    auto it = st.positionCounts.find(pk);
    int seen = (it != st.positionCounts.end()) ? it->second : 0;
    if (seen >= 3) return 0;

    auto moves = getAllLegalMoves(st, cur, -1);
    if (moves.empty()) return isKingInCheck128(st, cur) ? (-50000 - d * 100) : 0;
    if (d <= 0) return evaluate128(st, cur) + (seen >= 2 ? -120 : 0);

    std::sort(moves.begin(), moves.end(), [&](const Move& a, const Move& b) {
      return moveOrderScore(a, st.ply) > moveOrderScore(b, st.ply);
    });
    int lim = std::min(static_cast<int>(moves.size()), d == depth ? 32 : 16);
    int best = -1000000;
    for (int i = 0; i < lim; ++i) {
      State next = applyMove128(st, moves[i], false);
      int val = -self(self, next, opponent(cur), d - 1, -beta, -alpha);
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (alpha >= beta || timedOut) break;
    }
    return best;
  };

  auto rootMoves = getAllLegalMoves(root, color, probeAxis);
  AIResult res;
  if (rootMoves.empty()) return res;
  std::sort(rootMoves.begin(), rootMoves.end(), [&](const Move& a, const Move& b) {
    return moveOrderScore(a, root.ply) > moveOrderScore(b, root.ply);
  });
  int lim = std::min(static_cast<int>(rootMoves.size()), 32);

  int bestScore = -1000000;
  int alpha = -1000000;
  int beta = 1000000;
  for (int i = 0; i < lim; ++i) {
    State next = applyMove128(root, rootMoves[i], false);
    std::string pk = getPositionKey(next);
    auto it = root.positionCounts.find(pk);
    int repPen = (it != root.positionCounts.end() && it->second >= 1) ? -120 : 0;
    int val = -negamax(negamax, next, opponent(color), depth - 1, -beta, -alpha) + repPen;
    if (!res.found || val > bestScore) {
      res.found = true;
      res.move = rootMoves[i];
      bestScore = val;
    }
    if (val > alpha) alpha = val;
    if (timedOut) break;
  }
  res.score = bestScore;
  res.nodes = nodes;
  res.elapsedMs = static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::steady_clock::now() - t0).count());
  return res;
}

// ---------------------------------------------------------------------------
// Starting Positions
// ---------------------------------------------------------------------------

inline State createClassic128() {
  static const Kind back[8] = {Kind::R, Kind::N, Kind::B, Kind::Q, Kind::K, Kind::B, Kind::N, Kind::R};
  static const char codes[8] = {'R','N','B','Q','K','B','N','R'};
  State st;
  st.preset = "classic";
  for (int x = 0; x < 8; ++x) {
    std::string sx = std::to_string(x);
    st.pieces.push_back({std::string("w") + codes[x] + sx, Color::White, back[x], makePos({{0,x},{1,0}}), false});
    st.pieces.push_back({"wP" + sx, Color::White, Kind::P, makePos({{0,x},{1,1}}), false});
    st.pieces.push_back({"bP" + sx, Color::Black, Kind::P, makePos({{0,x},{1,6}}), false});
    st.pieces.push_back({std::string("b") + codes[x] + sx, Color::Black, back[x], makePos({{0,x},{1,7}}), false});
  }
  st.positionCounts[getPositionKey(st)] = 1;
  return st;
}

inline State createForkEtude128() {
  State st;
  st.preset = "etude";
  st.pieces = {
    {"wK",  Color::White, Kind::K, makePos({{0,4},{1,0}}), true},
    {"wQ",  Color::White, Kind::Q, makePos({{0,3},{1,0}}), true},
    {"wR",  Color::White, Kind::R, makePos({{0,0},{1,0}}), true},
    {"wB",  Color::White, Kind::B, makePos({{0,5},{1,1}}), true},
    {"wN",  Color::White, Kind::N, makePos({{0,3},{1,3}}), true},
    {"wP1", Color::White, Kind::P, makePos({{0,4},{1,1}}), false},
    {"wP2", Color::White, Kind::P, makePos({{0,2},{1,2}}), true},

    {"bK",  Color::Black, Kind::K, makePos({{0,5},{1,5}}), true},
    {"bQ",  Color::Black, Kind::Q, makePos({{0,1},{1,5}}), true},
    {"bR",  Color::Black, Kind::R, makePos({{0,3},{1,7}}), true},
    {"bN",  Color::Black, Kind::N, makePos({{0,6},{1,5},{16,1}}), true},
    {"bP1", Color::Black, Kind::P, makePos({{0,5},{1,6}}), false},
    {"bP2", Color::Black, Kind::P, makePos({{0,1},{1,6}}), false},
  };
  st.positionCounts[getPositionKey(st)] = 1;
  return st;
}

} // namespace chess128
