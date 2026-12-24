#include "engine128.hpp"
#include <cassert>
#include <iostream>

using namespace chess128;

int main() {
  // 1. Classic 32-piece start
  State classic = createClassic128();
  assert(classic.pieces.size() == 32);
  assert(!isKingInCheck128(classic, Color::White));
  assert(!isKingInCheck128(classic, Color::Black));
  auto baseMoves = getAllLegalMoves(classic, Color::White, -1);
  assert(baseMoves.size() == 20);
  auto d42Moves = getAllLegalMoves(classic, Color::White, 41);
  assert(d42Moves.size() > 20);
  std::cout << "PASS  Classic 32-piece start (base=20, +d42=" << d42Moves.size() << ")\n";

  // 2. Triple royal 128D Knight fork in d42=+1
  State etude = createForkEtude128();
  auto nMoves = getPieceLegalMoves(etude, "wN", 41, true);
  bool foundFork = false;
  for (const auto& m : nMoves) {
    if (m.toPos[0] == 3 && m.toPos[1] == 5 && m.toPos[41] == 1) {
      assert(m.isFork());
      assert(m.givesCheck);
      assert(m.forkTargets.size() == 3);
      State after = applyMove128(etude, m, true);
      std::cout << "PASS  Triple 128D fork: " << after.history.back() << "\n";
      foundFork = true;
    }
  }
  assert(foundFork);

  // 3. Higher-D slide cap & no 3-axis Queen teleport
  Piece wR{"wR", Color::White, Kind::R, makePos({{0,0},{1,0},{99,0}}), true};
  assert(canAttack128(wR, makePos({{0,0},{1,0},{99,2}}), {wR}));
  assert(!canAttack128(wR, makePos({{0,0},{1,0},{99,3}}), {wR}));
  Piece wQ{"wQ", Color::White, Kind::Q, makePos({{0,1},{1,1},{10,0}}), true};
  assert(canAttack128(wQ, makePos({{0,3},{1,1},{10,2}}), {wQ}));
  assert(!canAttack128(wQ, makePos({{0,3},{1,3},{10,2}}), {wQ}));
  std::cout << "PASS  Higher-D slide cap (<=2) & 2-axis Queen rule\n";

  // 4. Castling O-O and O-O-O
  State cs;
  cs.pieces = {
    {"wK", Color::White, Kind::K, makePos({{0,4},{1,0}}), false},
    {"wR1", Color::White, Kind::R, makePos({{0,7},{1,0}}), false},
    {"wR2", Color::White, Kind::R, makePos({{0,0},{1,0}}), false},
    {"bK", Color::Black, Kind::K, makePos({{0,4},{1,7}}), false},
  };
  cs.positionCounts[getPositionKey(cs)] = 1;
  auto km = getPieceLegalMoves(cs, "wK", -1, false);
  bool hasOO = false, hasOOO = false;
  for (const auto& m : km) {
    if (m.castle == "O-O") hasOO = true;
    if (m.castle == "O-O-O") hasOOO = true;
  }
  assert(hasOO && hasOOO);
  std::cout << "PASS  Castling O-O & O-O-O\n";

  // 5. Pawn higher-D quiet shield step
  State ps;
  ps.pieces = {
    {"wK", Color::White, Kind::K, makePos({{0,4},{1,0}}), true},
    {"wP", Color::White, Kind::P, makePos({{0,4},{1,1}}), false},
    {"bK", Color::Black, Kind::K, makePos({{0,4},{1,7},{2,1}}), true},
  };
  auto pm = getPieceLegalMoves(ps, "wP", -1, false);
  bool hasShield = false;
  for (const auto& m : pm) if (m.toPos[2] == 1 && m.toPos[1] == 1) hasShield = true;
  assert(hasShield);
  std::cout << "PASS  Pawn higher-D quiet shield step\n";

  // 6. Native C++ AI speed check
  auto aiRes = chooseBestMove(classic, Color::White, 2, 300);
  assert(aiRes.found);
  std::cout << "PASS  C++ AI classic: nodes=" << aiRes.nodes << " score=" << aiRes.score
            << " time=" << aiRes.elapsedMs << "ms\n";

  std::cout << "\nALL NATIVE C++ TESTS PASSED.\n";
  return 0;
}
