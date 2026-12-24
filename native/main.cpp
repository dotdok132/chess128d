// 128D · ГИПЕРШАХМАТЫ — Native Linux C++17 + SDL2 + OpenGL 3.3 Core Free-Fly 3D Client.
// True 6DOF-style free flight (WASD + Space/Ctrl + RMB or Tab FPS Mouse-Look) through
// parallel floating 8×8 chess floors across all 128 dimensions, sculpted 3D Staunton pieces,
// Blinn-Phong lighting, 3D raycast picking, and blazing-fast C++ Alpha-Beta AI.

#include "engine128.hpp"
#include "gl_loader.hpp"
#include "meshes.hpp"
#include "settings.hpp"
#include "text_gl.hpp"

#include <SDL2/SDL.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <set>
#include <string>
#include <unordered_map>
#include <vector>

using namespace chess128;
using mesh3d::MeshData;
using mesh3d::Vec3;

// ---------------------------------------------------------------------------
// Minimal 4×4 column-major matrix math
// ---------------------------------------------------------------------------

struct Mat4 {
  float m[16]{};
  static Mat4 identity() {
    Mat4 r;
    r.m[0] = r.m[5] = r.m[10] = r.m[15] = 1.0f;
    return r;
  }
  static Mat4 mul(const Mat4& a, const Mat4& b) {
    Mat4 r;
    for (int c = 0; c < 4; ++c) {
      for (int row = 0; row < 4; ++row) {
        r.m[c * 4 + row] =
          a.m[0 * 4 + row] * b.m[c * 4 + 0] +
          a.m[1 * 4 + row] * b.m[c * 4 + 1] +
          a.m[2 * 4 + row] * b.m[c * 4 + 2] +
          a.m[3 * 4 + row] * b.m[c * 4 + 3];
      }
    }
    return r;
  }
  static Mat4 translate(Vec3 t) {
    Mat4 r = identity();
    r.m[12] = t.x; r.m[13] = t.y; r.m[14] = t.z;
    return r;
  }
  static Mat4 scale(Vec3 s) {
    Mat4 r;
    r.m[0] = s.x; r.m[5] = s.y; r.m[10] = s.z; r.m[15] = 1.0f;
    return r;
  }
  static Mat4 rotateY(float ang) {
    Mat4 r = identity();
    float c = std::cos(ang), s = std::sin(ang);
    r.m[0] = c; r.m[8] = s;
    r.m[2] = -s; r.m[10] = c;
    return r;
  }
  static Mat4 perspective(float fovRad, float aspect, float zn, float zf) {
    Mat4 r;
    float f = 1.0f / std::tan(fovRad * 0.5f);
    r.m[0] = f / aspect;
    r.m[5] = f;
    r.m[10] = (zf + zn) / (zn - zf);
    r.m[11] = -1.0f;
    r.m[14] = (2.0f * zf * zn) / (zn - zf);
    return r;
  }
  static Mat4 lookAt(Vec3 eye, Vec3 center, Vec3 up) {
    Vec3 f = mesh3d::normalize(center - eye);
    Vec3 s = mesh3d::normalize(mesh3d::cross(f, up));
    Vec3 u = mesh3d::cross(s, f);
    Mat4 r = identity();
    r.m[0] = s.x; r.m[4] = s.y; r.m[8]  = s.z;
    r.m[1] = u.x; r.m[5] = u.y; r.m[9]  = u.z;
    r.m[2] = -f.x; r.m[6] = -f.y; r.m[10] = -f.z;
    r.m[12] = -(s.x * eye.x + s.y * eye.y + s.z * eye.z);
    r.m[13] = -(u.x * eye.x + u.y * eye.y + u.z * eye.z);
    r.m[14] =  (f.x * eye.x + f.y * eye.y + f.z * eye.z);
    return r;
  }
  // Build transform orienting unit cylinder (0..1 along +Y) from point a to b with radius r
  static Mat4 beamBetween(Vec3 a, Vec3 b, float radius) {
    Vec3 d = b - a;
    float len = std::sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
    if (len < 1e-4f) return translate(a);
    Vec3 y = d * (1.0f / len);
    Vec3 ref = (std::fabs(y.y) < 0.9f) ? Vec3{0, 1, 0} : Vec3{1, 0, 0};
    Vec3 x = mesh3d::normalize(mesh3d::cross(ref, y));
    Vec3 z = mesh3d::cross(x, y);
    Mat4 r = identity();
    r.m[0] = x.x * radius; r.m[1] = x.y * radius; r.m[2] = x.z * radius;
    r.m[4] = y.x * len;    r.m[5] = y.y * len;    r.m[6] = y.z * len;
    r.m[8] = z.x * radius; r.m[9] = z.y * radius; r.m[10] = z.z * radius;
    r.m[12] = a.x; r.m[13] = a.y; r.m[14] = a.z;
    return r;
  }
};

struct GpuMesh {
  GLuint vao = 0, vbo = 0;
  GLsizei count = 0;
  void upload(GL3& gl, const MeshData& md) {
    gl.glGenVertexArrays(1, &vao);
    gl.glGenBuffers(1, &vbo);
    gl.glBindVertexArray(vao);
    gl.glBindBuffer(GL_ARRAY_BUFFER, vbo);
    gl.glBufferData(GL_ARRAY_BUFFER, md.verts.size() * sizeof(float), md.verts.data(), GL_STATIC_DRAW);
    gl.glEnableVertexAttribArray(0);
    gl.glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 6 * sizeof(float), nullptr);
    gl.glEnableVertexAttribArray(1);
    gl.glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 6 * sizeof(float), reinterpret_cast<void*>(3 * sizeof(float)));
    gl.glBindVertexArray(0);
    count = md.vertexCount();
  }
  void draw() const { glBindVertexArray(vao); glDrawArrays(GL_TRIANGLES, 0, count); }
};

struct Ray {
  Vec3 orig, dir;
};

static Ray makePickRay(float mouseX, float mouseY, int winW, int winH,
                       Vec3 camPos, Vec3 fwd, Vec3 right, Vec3 up, float fovRad) {
  float nx = (2.0f * mouseX) / std::max(1, winW) - 1.0f;
  float ny = 1.0f - (2.0f * mouseY) / std::max(1, winH);
  float aspect = static_cast<float>(winW) / std::max(1, winH);
  float tanHalf = std::tan(fovRad * 0.5f);
  Vec3 dir = mesh3d::normalize(fwd + right * (nx * aspect * tanHalf) + up * (ny * tanHalf));
  return {camPos, dir};
}

static bool rayIntersectsSphere(const Ray& r, Vec3 center, float radius, float& tOut) {
  Vec3 oc = r.orig - center;
  float b = oc.x * r.dir.x + oc.y * r.dir.y + oc.z * r.dir.z;
  float c = (oc.x * oc.x + oc.y * oc.y + oc.z * oc.z) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0f) return false;
  float t = -b - std::sqrt(disc);
  if (t < 0.05f) t = -b + std::sqrt(disc);
  if (t < 0.05f) return false;
  tOut = t;
  return true;
}

static bool rayIntersectsTile(const Ray& r, Vec3 tileCenter, float half, float& tOut) {
  if (std::fabs(r.dir.y) < 1e-5f) return false;
  float t = (tileCenter.y - r.orig.y) / r.dir.y;
  if (t < 0.05f) return false;
  float hx = r.orig.x + r.dir.x * t;
  float hz = r.orig.z + r.dir.z * t;
  if (std::fabs(hx - tileCenter.x) <= half && std::fabs(hz - tileCenter.z) <= half) {
    tOut = t;
    return true;
  }
  return false;
}

static GLuint compileShader(GL3& gl, GLenum type, const char* src) {
  GLuint sh = gl.glCreateShader(type);
  gl.glShaderSource(sh, 1, &src, nullptr);
  gl.glCompileShader(sh);
  GLint ok = 0;
  gl.glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
  if (!ok) {
    char buf[1024];
    gl.glGetShaderInfoLog(sh, sizeof(buf), nullptr, buf);
    std::cerr << "Shader error: " << buf << "\n";
  }
  return sh;
}

static GLuint buildLitProgram(GL3& gl) {
  const char* vs = R"(
    #version 330 core
    layout(location = 0) in vec3 aPos;
    layout(location = 1) in vec3 aNorm;
    uniform mat4 uVP;
    uniform mat4 uModel;
    out vec3 vWorldPos;
    out vec3 vNorm;
    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      vWorldPos = wp.xyz;
      vNorm = mat3(uModel) * aNorm;
      gl_Position = uVP * wp;
    }
  )";
  const char* fs = R"(
    #version 330 core
    in vec3 vWorldPos;
    in vec3 vNorm;
    uniform vec4 uColor;
    uniform vec3 uCamPos;
    uniform float uUnlit;
    uniform float uSpec;
    out vec4 fragColor;
    void main() {
      if (uUnlit > 0.5) {
        fragColor = uColor;
        return;
      }
      vec3 N = normalize(vNorm);
      vec3 V = normalize(uCamPos - vWorldPos);
      vec3 L1 = normalize(vec3(0.55, 0.85, 0.65));
      vec3 L2 = normalize(vec3(-0.65, 0.45, -0.55));
      float d1 = max(dot(N, L1), 0.0);
      float d2 = max(dot(N, L2), 0.0);
      vec3 H = normalize(L1 + V);
      float spec = pow(max(dot(N, H), 0.0), 42.0) * uSpec;
      float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.22;
      vec3 lit = uColor.rgb * (0.30 + 0.72 * d1 + 0.30 * d2) + vec3(1.0, 0.96, 0.86) * (spec + rim);
      fragColor = vec4(lit, uColor.a);
    }
  )";
  GLuint v = compileShader(gl, GL_VERTEX_SHADER, vs);
  GLuint f = compileShader(gl, GL_FRAGMENT_SHADER, fs);
  GLuint p = gl.glCreateProgram();
  gl.glAttachShader(p, v);
  gl.glAttachShader(p, f);
  gl.glLinkProgram(p);
  gl.glDeleteShader(v);
  gl.glDeleteShader(f);
  return p;
}

static GLuint buildLineProgram(GL3& gl) {
  const char* vs = R"(
    #version 330 core
    layout(location = 0) in vec3 aPos;
    uniform mat4 uVP;
    void main() { gl_Position = uVP * vec4(aPos, 1.0); }
  )";
  const char* fs = R"(
    #version 330 core
    uniform vec4 uColor;
    out vec4 fragColor;
    void main() { fragColor = uColor; }
  )";
  GLuint v = compileShader(gl, GL_VERTEX_SHADER, vs);
  GLuint f = compileShader(gl, GL_FRAGMENT_SHADER, fs);
  GLuint p = gl.glCreateProgram();
  gl.glAttachShader(p, v);
  gl.glAttachShader(p, f);
  gl.glLinkProgram(p);
  gl.glDeleteShader(v);
  gl.glDeleteShader(f);
  return p;
}

// ---------------------------------------------------------------------------
// App State & Camera
// ---------------------------------------------------------------------------

struct FlightCamera {
  Vec3 pos{4.2f, 7.6f, 11.4f};
  float yaw = -0.34f;     // radians around Y (0 faces -Z)
  float pitch = -0.52f;   // radians up/down
  float speed = 9.0f;
  bool fpsLocked = false;

  void reset3D() {
    pos = {3.2f, 7.8f, 11.2f};
    yaw = -0.26f;
    pitch = -0.54f;
  }
  void resetTop() {
    pos = {0.0f, 15.8f, 1.8f};
    yaw = 0.0f;
    pitch = -1.44f;
  }
  Vec3 forward() const {
    return mesh3d::normalize({
      std::sin(yaw) * std::cos(pitch),
      std::sin(pitch),
      -std::cos(yaw) * std::cos(pitch)
    });
  }
  Vec3 right() const {
    return mesh3d::normalize(mesh3d::cross(forward(), {0, 1, 0}));
  }
  Vec3 up() const {
    return mesh3d::normalize(mesh3d::cross(right(), forward()));
  }
};

struct MoveAnim {
  bool active = false;
  std::string pieceId;
  Vec3 from, to;
  Uint32 startMs = 0;
  Uint32 durationMs = 280;
};

struct UiRect {
  float x = 0, y = 0, w = 0, h = 0;
  bool hit(int px, int py) const {
    return px >= x && px <= x + w && py >= y && py <= y + h;
  }
};

int main() {
  DisplaySettings settings;
  loadSettings(settings);

  SDL_SetHint(SDL_HINT_VIDEO_WAYLAND_ALLOW_LIBDECOR, "1");
  SDL_SetHint(SDL_HINT_MOUSE_FOCUS_CLICKTHROUGH, "1");

  if (SDL_Init(SDL_INIT_VIDEO) != 0) {
    std::cerr << "SDL_Init failed: " << SDL_GetError() << "\n";
    return 1;
  }

  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 3);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 3);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_CORE);
  SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
  SDL_GL_SetAttribute(SDL_GL_DEPTH_SIZE, 24);
  if (settings.msaa > 0) {
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLEBUFFERS, 1);
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLESAMPLES, settings.msaa);
  } else {
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLEBUFFERS, 0);
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLESAMPLES, 0);
  }

  int initW = (settings.resIndex > 0) ? kResolutionPresets[settings.resIndex].w : 1280;
  int initH = (settings.resIndex > 0) ? kResolutionPresets[settings.resIndex].h : 720;
  int winW = initW, winH = initH;
  SDL_Window* win = SDL_CreateWindow(
    "128D · ГИПЕРШАХМАТЫ (3D FREE-FLY)",
    SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED,
    winW, winH, SDL_WINDOW_OPENGL | SDL_WINDOW_RESIZABLE | SDL_WINDOW_ALLOW_HIGHDPI
  );
  if (!win) {
    // Fallback without MSAA if driver refuses
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLEBUFFERS, 0);
    SDL_GL_SetAttribute(SDL_GL_MULTISAMPLESAMPLES, 0);
    win = SDL_CreateWindow(
      "128D · ГИПЕРШАХМАТЫ (3D FREE-FLY)",
      SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED,
      winW, winH, SDL_WINDOW_OPENGL | SDL_WINDOW_RESIZABLE
    );
  }
  if (!win) {
    std::cerr << "Window failed: " << SDL_GetError() << "\n";
    return 1;
  }

  SDL_GLContext ctx = SDL_GL_CreateContext(win);
  applyDisplaySettings(win, settings);
  SDL_GetWindowSize(win, &winW, &winH);
  winW = std::max(320, winW);
  winH = std::max(240, winH);

  GL3 gl;
  if (!gl.load()) {
    std::cerr << "Failed to load OpenGL 3.3 Core functions.\n";
    return 1;
  }

  HudRenderer hud;
  bool hasHud = hud.init(&gl, 16);
  if (!hasHud) std::cerr << "Warning: FreeType2 HUD font failed to load.\n";

  GLuint progLit = buildLitProgram(gl);
  GLuint progLine = buildLineProgram(gl);

  // Build procedural sculpted 3D Staunton meshes
  GpuMesh meshPiece[6];
  meshPiece[static_cast<int>(Kind::K)].upload(gl, mesh3d::buildKing());
  meshPiece[static_cast<int>(Kind::Q)].upload(gl, mesh3d::buildQueen());
  meshPiece[static_cast<int>(Kind::R)].upload(gl, mesh3d::buildRook());
  meshPiece[static_cast<int>(Kind::B)].upload(gl, mesh3d::buildBishop());
  meshPiece[static_cast<int>(Kind::N)].upload(gl, mesh3d::buildKnight());
  meshPiece[static_cast<int>(Kind::P)].upload(gl, mesh3d::buildPawn());

  GpuMesh meshBox, meshOcta, meshCyl;
  meshBox.upload(gl, mesh3d::buildUnitBox());
  meshOcta.upload(gl, mesh3d::buildOctahedron());
  meshCyl.upload(gl, mesh3d::buildUnitCylinder(12));

  // Build outer 128-axis crystal wireframe monument
  std::vector<float> crystalLines;
  const float goldenAngle = 3.14159265f * (3.0f - std::sqrt(5.0f));
  const float rad = 18.0f;
  std::vector<Vec3> poles;
  for (int i = 0; i < DIMS; ++i) {
    float y = 1.0f - ((i + 0.5f) / DIMS) * 2.0f;
    float r = std::sqrt(std::max(0.0f, 1.0f - y * y));
    float t = goldenAngle * i;
    Vec3 p{std::cos(t) * r * rad, y * rad * 0.8f, std::sin(t) * r * rad};
    poles.push_back(p);
    crystalLines.push_back(0); crystalLines.push_back(0); crystalLines.push_back(0);
    crystalLines.push_back(p.x); crystalLines.push_back(p.y); crystalLines.push_back(p.z);
  }
  for (int i = 0; i < DIMS; i += 6) {
    for (int j = i + 6; j < DIMS; j += 6) {
      Vec3 d = poles[i] - poles[j];
      if (d.x*d.x + d.y*d.y + d.z*d.z < 120.0f) {
        crystalLines.push_back(poles[i].x); crystalLines.push_back(poles[i].y); crystalLines.push_back(poles[i].z);
        crystalLines.push_back(poles[j].x); crystalLines.push_back(poles[j].y); crystalLines.push_back(poles[j].z);
      }
    }
  }
  GLuint vaoCrystal = 0, vboCrystal = 0;
  gl.glGenVertexArrays(1, &vaoCrystal);
  gl.glGenBuffers(1, &vboCrystal);
  gl.glBindVertexArray(vaoCrystal);
  gl.glBindBuffer(GL_ARRAY_BUFFER, vboCrystal);
  gl.glBufferData(GL_ARRAY_BUFFER, crystalLines.size() * sizeof(float), crystalLines.data(), GL_STATIC_DRAW);
  gl.glEnableVertexAttribArray(0);
  gl.glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), nullptr);
  GLsizei crystalVertCount = static_cast<GLsizei>(crystalLines.size() / 3);

  // Dynamic line buffer for corner guide pillars
  GLuint vaoDynLine = 0, vboDynLine = 0;
  gl.glGenVertexArrays(1, &vaoDynLine);
  gl.glGenBuffers(1, &vboDynLine);
  gl.glBindVertexArray(vaoDynLine);
  gl.glBindBuffer(GL_ARRAY_BUFFER, vboDynLine);
  gl.glBufferData(GL_ARRAY_BUFFER, 24 * sizeof(float), nullptr, GL_DYNAMIC_DRAW);
  gl.glEnableVertexAttribArray(0);
  gl.glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 3 * sizeof(float), nullptr);

  // Uniform locations
  GLint uVP = gl.glGetUniformLocation(progLit, "uVP");
  GLint uModel = gl.glGetUniformLocation(progLit, "uModel");
  GLint uColor = gl.glGetUniformLocation(progLit, "uColor");
  GLint uCamPos = gl.glGetUniformLocation(progLit, "uCamPos");
  GLint uUnlit = gl.glGetUniformLocation(progLit, "uUnlit");
  GLint uSpec = gl.glGetUniformLocation(progLit, "uSpec");
  GLint uLineVP = gl.glGetUniformLocation(progLine, "uVP");
  GLint uLineCol = gl.glGetUniformLocation(progLine, "uColor");

  // Game state
  State state = createClassic128();
  std::vector<State> undoStack;
  GameStatus status = getGameStatus128(state);
  bool vsAI = true;
  int focusAxis = 2; // d₃
  int isolatedFloor = -999; // -999 = ALL floors
  float floorGap = 2.65f;
  std::string selectedId;
  std::vector<Move> legalMoves;
  int hoveredMoveIdx = -1;
  std::string hoveredPieceId;
  std::string lastAiInfo = "ГОТОВ";
  MoveAnim anim;
  FlightCamera cam;
  cam.reset3D();

  auto boardToWorld = [&](int x, int y, int floorVal, float ox = 0.0f, float oz = 0.0f) -> Vec3 {
    return {
      (static_cast<float>(x) - 3.5f) + ox,
      static_cast<float>(floorVal) * floorGap,
      (3.5f - static_cast<float>(y)) + oz
    };
  };

  auto refreshMoves = [&]() {
    if (selectedId.empty() || status.state != GameStatus::State::Playing) {
      legalMoves.clear();
      return;
    }
    legalMoves = getPieceLegalMoves(state, selectedId, focusAxis, true);
  };

  auto commitMove = [&](const Move& m) {
    undoStack.push_back(state);
    anim.active = true;
    anim.pieceId = m.pieceId;
    anim.from = boardToWorld(m.fromPos[0], m.fromPos[1], m.fromPos[focusAxis]);
    anim.to = boardToWorld(m.toPos[0], m.toPos[1], m.toPos[focusAxis]);
    anim.startMs = SDL_GetTicks();

    state = applyMove128(state, m, true);
    selectedId.clear();
    legalMoves.clear();
    hoveredMoveIdx = -1;
    status = getGameStatus128(state);

    if (vsAI && status.state == GameStatus::State::Playing && state.turn == Color::Black) {
      auto ai = chooseBestMove(state, Color::Black, 2, 280);
      if (ai.found) {
        anim.active = true;
        anim.pieceId = ai.move.pieceId;
        anim.from = boardToWorld(ai.move.fromPos[0], ai.move.fromPos[1], ai.move.fromPos[focusAxis]);
        anim.to = boardToWorld(ai.move.toPos[0], ai.move.toPos[1], ai.move.fromPos[focusAxis] == ai.move.toPos[focusAxis] ? ai.move.toPos[focusAxis] : ai.move.toPos[focusAxis]);
        anim.startMs = SDL_GetTicks();
        state = applyMove128(state, ai.move, true);
        status = getGameStatus128(state);
        lastAiInfo = "УЗЛЫ:" + std::to_string(ai.nodes) + " · " + std::to_string(ai.elapsedMs) + "МС";
      }
    }
  };

  auto loadEtude = [&]() {
    state = createForkEtude128();
    undoStack.clear();
    focusAxis = 41; // d₄₂
    isolatedFloor = -999;
    selectedId = "wN";
    status = getGameStatus128(state);
    refreshMoves();
    cam.reset3D();
    lastAiInfo = "ВИЛКА d₄₂";
  };

  auto loadClassic = [&]() {
    state = createClassic128();
    undoStack.clear();
    focusAxis = 2; // d₃
    isolatedFloor = -999;
    selectedId.clear();
    legalMoves.clear();
    status = getGameStatus128(state);
    cam.reset3D();
    lastAiInfo = "ГОТОВ";
  };

  auto drawLitMesh = [&](const GpuMesh& mesh, const Mat4& model,
                         float r, float g, float b, float a, float unlit = 0.0f, float spec = 0.45f) {
    gl.glUniformMatrix4fv(uModel, 1, GL_FALSE, model.m);
    gl.glUniform4f(uColor, r, g, b, a);
    gl.glUniform1f(uUnlit, unlit);
    gl.glUniform1f(uSpec, spec);
    mesh.draw();
  };

  bool running = true;
  bool rmbHeld = false;
  int lastDragX = 0, lastDragY = 0;
  int mouseX = winW / 2, mouseY = winH / 2;
  Uint32 lastTicks = SDL_GetTicks();
  Uint32 fpsWindowStart = lastTicks;
  int fpsFrames = 0;
  int currentFps = 0;

  bool settingsOpen = false;
  int settingsRow = 0;
  constexpr int kSettingsCount = 9;
  UiRect btnSettingsRect{}, settingsModalRect{}, btnResetRect{}, btnCloseRect{};
  UiRect settingsRowRects[kSettingsCount]{};

  const char* videoDriverRaw = SDL_GetCurrentVideoDriver();
  std::string videoDriver = videoDriverRaw ? videoDriverRaw : "unknown";

  auto formatScale = [](float v) -> std::string {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%.2f×", v);
    return buf;
  };

  auto settingLabel = [](int row) -> const char* {
    switch (row) {
      case 0: return "Режим экрана";
      case 1: return "Разрешение";
      case 2: return "VSync";
      case 3: return "Лимит FPS";
      case 4: return "Угол обзора (FOV)";
      case 5: return "Масштаб HUD";
      case 6: return "Обзор ПКМ";
      case 7: return "Чувствительность";
      case 8: return "Сглаживание MSAA";
      default: return "";
    }
  };

  auto settingValueText = [&](int row) -> std::string {
    switch (row) {
      case 0: return windowModeLabel(settings.windowMode);
      case 1: return kResolutionPresets[settings.resIndex].label;
      case 2: return vsyncLabel(settings.vsync);
      case 3: return settings.fpsLimit == 0 ? "БЕЗ ЛИМИТА" : std::to_string(settings.fpsLimit);
      case 4: return std::to_string(settings.fovDeg) + "°";
      case 5: return formatScale(settings.uiScale);
      case 6: return settings.rmbRelative ? "ЗАХВАТ КУРСОРА" : "БЕЗ ЗАХВАТА (NIRI)";
      case 7: return formatScale(settings.mouseSens);
      case 8: return (settings.msaa == 0 ? std::string("ВЫКЛ") : std::to_string(settings.msaa) + "×") + " (перезапуск)";
      default: return "";
    }
  };

  auto toggleSettings = [&]() {
    settingsOpen = !settingsOpen;
    if (settingsOpen) {
      rmbHeld = false;
      cam.fpsLocked = false;
      SDL_SetRelativeMouseMode(SDL_FALSE);
    }
  };

  auto adjustSetting = [&](int row, int dir) {
    if (dir == 0) dir = 1;
    switch (row) {
      case 0:
        settings.windowMode = (settings.windowMode + dir + 3) % 3;
        break;
      case 1: {
        int n = static_cast<int>(kResolutionPresets.size());
        settings.resIndex = (settings.resIndex + dir + n) % n;
        break;
      }
      case 2: {
        static constexpr int vals[3] = {1, 0, -1};
        int cur = 0;
        for (int i = 0; i < 3; ++i) if (vals[i] == settings.vsync) cur = i;
        settings.vsync = vals[(cur + dir + 3) % 3];
        break;
      }
      case 3: {
        int n = static_cast<int>(kFpsLimitPresets.size());
        int cur = 0;
        for (int i = 0; i < n; ++i) if (kFpsLimitPresets[i] == settings.fpsLimit) cur = i;
        settings.fpsLimit = kFpsLimitPresets[(cur + dir + n) % n];
        break;
      }
      case 4:
        settings.fovDeg = std::clamp(settings.fovDeg + dir * 5, 40, 85);
        break;
      case 5: {
        int n = static_cast<int>(kUiScalePresets.size());
        int cur = 2;
        for (int i = 0; i < n; ++i) if (std::fabs(kUiScalePresets[i] - settings.uiScale) < 0.01f) cur = i;
        settings.uiScale = kUiScalePresets[std::clamp(cur + dir, 0, n - 1)];
        break;
      }
      case 6:
        settings.rmbRelative = !settings.rmbRelative;
        if (!settings.rmbRelative && !cam.fpsLocked) SDL_SetRelativeMouseMode(SDL_FALSE);
        break;
      case 7:
        settings.mouseSens = std::clamp(settings.mouseSens + dir * 0.25f, 0.5f, 2.0f);
        break;
      case 8: {
        int n = static_cast<int>(kMsaaPresets.size());
        int cur = 2;
        for (int i = 0; i < n; ++i) if (kMsaaPresets[i] == settings.msaa) cur = i;
        settings.msaa = kMsaaPresets[(cur + dir + n) % n];
        break;
      }
    }
    clampSettings(settings);
    applyDisplaySettings(win, settings);
    saveSettings(settings);
  };

  auto resetSettingsDefaults = [&]() {
    settings = DisplaySettings{};
    applyDisplaySettings(win, settings);
    saveSettings(settings);
  };

  while (running) {
    Uint32 frameStart = SDL_GetTicks();
    float dt = std::min(0.05f, (frameStart - lastTicks) / 1000.0f);
    lastTicks = frameStart;
    Uint32 now = frameStart;

    fpsFrames++;
    if (now - fpsWindowStart >= 250) {
      currentFps = static_cast<int>(std::round((fpsFrames * 1000.0f) / (now - fpsWindowStart)));
      fpsFrames = 0;
      fpsWindowStart = now;
    }

    SDL_Event ev;
    while (SDL_PollEvent(&ev)) {
      if (ev.type == SDL_QUIT) running = false;
      else if (ev.type == SDL_WINDOWEVENT) {
        if (ev.window.event == SDL_WINDOWEVENT_SIZE_CHANGED || ev.window.event == SDL_WINDOWEVENT_RESIZED) {
          winW = std::max(320, ev.window.data1);
          winH = std::max(240, ev.window.data2);
        } else if (ev.window.event == SDL_WINDOWEVENT_FOCUS_LOST) {
          rmbHeld = false;
          cam.fpsLocked = false;
          SDL_SetRelativeMouseMode(SDL_FALSE);
        }
      } else if (ev.type == SDL_KEYDOWN) {
        bool shift = (ev.key.keysym.mod & KMOD_SHIFT) != 0;
        SDL_Keycode sym = ev.key.keysym.sym;
        if (sym == SDLK_F2 || sym == SDLK_o) {
          toggleSettings();
          continue;
        }
        if (sym == SDLK_F11) {
          settings.windowMode = (settings.windowMode == 0) ? 1 : 0;
          applyDisplaySettings(win, settings);
          saveSettings(settings);
          continue;
        }
        if (sym == SDLK_ESCAPE) {
          if (settingsOpen) {
            settingsOpen = false;
          } else if (cam.fpsLocked) {
            cam.fpsLocked = false;
            SDL_SetRelativeMouseMode(SDL_FALSE);
          } else {
            running = false;
          }
          continue;
        }
        if (settingsOpen) {
          switch (sym) {
            case SDLK_UP:
            case SDLK_w:
              settingsRow = (settingsRow + kSettingsCount - 1) % kSettingsCount;
              break;
            case SDLK_DOWN:
            case SDLK_s:
              settingsRow = (settingsRow + 1) % kSettingsCount;
              break;
            case SDLK_LEFT:
            case SDLK_a:
              adjustSetting(settingsRow, -1);
              break;
            case SDLK_RIGHT:
            case SDLK_d:
            case SDLK_RETURN:
            case SDLK_KP_ENTER:
            case SDLK_SPACE:
              adjustSetting(settingsRow, 1);
              break;
            default:
              break;
          }
          continue;
        }
        switch (sym) {
          case SDLK_TAB:
            cam.fpsLocked = !cam.fpsLocked;
            SDL_SetRelativeMouseMode(cam.fpsLocked ? SDL_TRUE : SDL_FALSE);
            break;
          case SDLK_LEFTBRACKET:
          case SDLK_COMMA:
            focusAxis = std::max(2, focusAxis - (shift ? 10 : 1));
            isolatedFloor = -999;
            refreshMoves();
            break;
          case SDLK_RIGHTBRACKET:
          case SDLK_PERIOD:
            focusAxis = std::min(DIMS - 1, focusAxis + (shift ? 10 : 1));
            isolatedFloor = -999;
            refreshMoves();
            break;
          case SDLK_z:
            if (isolatedFloor == -999) isolatedFloor = 0;
            else if (isolatedFloor > -3) isolatedFloor--;
            else isolatedFloor = -999;
            break;
          case SDLK_x:
            if (isolatedFloor == -999) isolatedFloor = 0;
            else if (isolatedFloor < 4) isolatedFloor++;
            else isolatedFloor = -999;
            break;
          case SDLK_g: floorGap = std::max(1.4f, floorGap - 0.25f); break;
          case SDLK_h: floorGap = std::min(4.2f, floorGap + 0.25f); break;
          case SDLK_r: cam.reset3D(); break;
          case SDLK_t: cam.resetTop(); break;
          case SDLK_p: loadEtude(); break;
          case SDLK_n: loadClassic(); break;
          case SDLK_i: vsAI = !vsAI; break;
          case SDLK_u:
            if (!undoStack.empty()) {
              if (vsAI && undoStack.size() >= 2 && state.turn == Color::White) undoStack.pop_back();
              state = undoStack.back(); undoStack.pop_back();
              selectedId.clear(); legalMoves.clear();
              status = getGameStatus128(state);
            }
            break;
        }
      } else if (ev.type == SDL_MOUSEBUTTONDOWN) {
        if (ev.button.button == SDL_BUTTON_LEFT) {
          if (btnSettingsRect.hit(ev.button.x, ev.button.y)) {
            toggleSettings();
            continue;
          }
          if (settingsOpen) {
            if (btnResetRect.hit(ev.button.x, ev.button.y)) {
              resetSettingsDefaults();
              continue;
            }
            if (btnCloseRect.hit(ev.button.x, ev.button.y)) {
              settingsOpen = false;
              continue;
            }
            bool hitRow = false;
            for (int i = 0; i < kSettingsCount; ++i) {
              if (settingsRowRects[i].hit(ev.button.x, ev.button.y)) {
                settingsRow = i;
                int dir = (ev.button.x < settingsRowRects[i].x + settingsRowRects[i].w * 0.65f) ? -1 : 1;
                adjustSetting(i, dir);
                hitRow = true;
                break;
              }
            }
            if (!hitRow && !settingsModalRect.hit(ev.button.x, ev.button.y)) {
              settingsOpen = false;
            }
            continue;
          }
          if (hoveredMoveIdx >= 0 && hoveredMoveIdx < static_cast<int>(legalMoves.size())) {
            commitMove(legalMoves[hoveredMoveIdx]);
          } else if (!hoveredPieceId.empty()) {
            const Piece* hp = nullptr;
            for (const auto& p : state.pieces) if (p.id == hoveredPieceId) { hp = &p; break; }
            if (hp && hp->color == state.turn) {
              selectedId = (selectedId == hp->id) ? "" : hp->id;
              hoveredMoveIdx = -1;
              refreshMoves();
            }
          } else {
            selectedId.clear();
            legalMoves.clear();
            hoveredMoveIdx = -1;
          }
        } else if (ev.button.button == SDL_BUTTON_RIGHT && !settingsOpen) {
          rmbHeld = true;
          lastDragX = ev.button.x;
          lastDragY = ev.button.y;
          if (settings.rmbRelative) {
            SDL_SetRelativeMouseMode(SDL_TRUE);
          }
        }
      } else if (ev.type == SDL_MOUSEBUTTONUP) {
        if (ev.button.button == SDL_BUTTON_RIGHT) {
          rmbHeld = false;
          if (!cam.fpsLocked) SDL_SetRelativeMouseMode(SDL_FALSE);
        }
      } else if (ev.type == SDL_MOUSEMOTION) {
        mouseX = ev.motion.x;
        mouseY = ev.motion.y;
        if (settingsOpen) {
          for (int i = 0; i < kSettingsCount; ++i) {
            if (settingsRowRects[i].hit(mouseX, mouseY)) {
              settingsRow = i;
              break;
            }
          }
        } else if (cam.fpsLocked || (rmbHeld && settings.rmbRelative)) {
          float sens = 0.0042f * settings.mouseSens;
          cam.yaw += ev.motion.xrel * sens;
          cam.pitch -= ev.motion.yrel * sens;
          cam.pitch = std::max(-1.52f, std::min(1.52f, cam.pitch));
        } else if (rmbHeld) {
          int dx = ev.motion.x - lastDragX;
          int dy = ev.motion.y - lastDragY;
          lastDragX = ev.motion.x;
          lastDragY = ev.motion.y;
          float sens = 0.0052f * settings.mouseSens;
          cam.yaw += dx * sens;
          cam.pitch -= dy * sens;
          cam.pitch = std::max(-1.52f, std::min(1.52f, cam.pitch));
        }
      } else if (ev.type == SDL_MOUSEWHEEL && !settingsOpen) {
        cam.speed = std::max(2.5f, std::min(24.0f, cam.speed + ev.wheel.y * 1.4f));
      }
    }

    // Per-frame Niri / Wayland window & drawable sync (keeps picking & HUD matched)
    SDL_GetWindowSize(win, &winW, &winH);
    winW = std::max(320, winW);
    winH = std::max(240, winH);
    int drawW = winW, drawH = winH;
    SDL_GL_GetDrawableSize(win, &drawW, &drawH);
    drawW = std::max(320, drawW);
    drawH = std::max(240, drawH);

    float fovRad = settings.fovDeg * 3.14159265f / 180.0f;

    // Free-fly movement (WASD + Space/E up + Ctrl/Q down + Shift boost)
    const Uint8* keys = SDL_GetKeyboardState(nullptr);
    Vec3 fwd = cam.forward();
    Vec3 rgt = cam.right();
    Vec3 up = cam.up();
    if (!settingsOpen) {
      float spd = cam.speed * ((keys[SDL_SCANCODE_LSHIFT] || keys[SDL_SCANCODE_RSHIFT]) ? 2.5f : 1.0f) * dt;
      if (keys[SDL_SCANCODE_W]) cam.pos = cam.pos + fwd * spd;
      if (keys[SDL_SCANCODE_S]) cam.pos = cam.pos - fwd * spd;
      if (keys[SDL_SCANCODE_D]) cam.pos = cam.pos + rgt * spd;
      if (keys[SDL_SCANCODE_A]) cam.pos = cam.pos - rgt * spd;
      if (keys[SDL_SCANCODE_SPACE] || keys[SDL_SCANCODE_E]) cam.pos.y += spd;
      if (keys[SDL_SCANCODE_LCTRL] || keys[SDL_SCANCODE_Q]) cam.pos.y -= spd;
    }

    // Anti-overlap fan offsets when pieces share (x, y, focusAxis)
    std::unordered_map<std::string, std::vector<std::string>> cellGroups;
    for (const auto& p : state.pieces) {
      std::string k = std::to_string(p.pos[focusAxis]) + ":" + std::to_string(p.pos[0]) + "," + std::to_string(p.pos[1]);
      cellGroups[k].push_back(p.id);
    }
    std::unordered_map<std::string, std::pair<float,float>> pieceOff;
    for (const auto& kv : cellGroups) {
      const auto& v = kv.second;
      if (v.size() == 1) pieceOff[v[0]] = {0, 0};
      else {
        for (size_t i = 0; i < v.size(); ++i) {
          float a = (2.0f * 3.14159265f * i) / v.size();
          pieceOff[v[i]] = {std::cos(a) * 0.25f, std::sin(a) * 0.16f};
        }
      }
    }

    // 3D Raycast picking (crosshair center in FPS mode, cursor otherwise)
    float pickX = cam.fpsLocked ? winW * 0.5f : static_cast<float>(mouseX);
    float pickY = cam.fpsLocked ? winH * 0.5f : static_cast<float>(mouseY);
    Ray ray = makePickRay(pickX, pickY, winW, winH, cam.pos, fwd, rgt, up, fovRad);

    hoveredMoveIdx = -1;
    hoveredPieceId.clear();
    if (!rmbHeld && !settingsOpen) {
      float bestFriendlyT = 1e9f;
      std::string bestFriendlyId;
      for (const auto& p : state.pieces) {
        if (p.color != state.turn || p.id == selectedId) continue;
        int f = p.pos[focusAxis];
        if (isolatedFloor != -999 && f != isolatedFloor) continue;
        auto [ox, oz] = pieceOff[p.id];
        Vec3 c = boardToWorld(p.pos[0], p.pos[1], f, ox, oz) + Vec3{0, 0.55f, 0};
        float t;
        if (rayIntersectsSphere(ray, c, 0.42f, t) && t < bestFriendlyT) {
          bestFriendlyT = t; bestFriendlyId = p.id;
        }
      }
      float bestMoveT = 1e9f;
      int bestMoveI = -1;
      for (size_t i = 0; i < legalMoves.size(); ++i) {
        int f = legalMoves[i].toPos[focusAxis];
        if (isolatedFloor != -999 && f != isolatedFloor) continue;
        Vec3 c = boardToWorld(legalMoves[i].toPos[0], legalMoves[i].toPos[1], f);
        float t;
        if (rayIntersectsTile(ray, c, 0.48f, t) && t < bestMoveT) {
          bestMoveT = t; bestMoveI = static_cast<int>(i);
        }
      }
      if (!bestFriendlyId.empty() && bestFriendlyT < bestMoveT + 0.5f) {
        hoveredPieceId = bestFriendlyId;
      } else if (bestMoveI >= 0) {
        hoveredMoveIdx = bestMoveI;
      } else {
        float bestAnyT = 1e9f;
        for (const auto& p : state.pieces) {
          int f = p.pos[focusAxis];
          if (isolatedFloor != -999 && f != isolatedFloor) continue;
          auto [ox, oz] = pieceOff[p.id];
          Vec3 c = boardToWorld(p.pos[0], p.pos[1], f, ox, oz) + Vec3{0, 0.55f, 0};
          float t;
          if (rayIntersectsSphere(ray, c, 0.45f, t) && t < bestAnyT) {
            bestAnyT = t; hoveredPieceId = p.id;
          }
        }
      }
    }

    // Collect visible floors
    std::set<int> floorSet{0};
    for (const auto& p : state.pieces) floorSet.insert(p.pos[focusAxis]);
    for (const auto& m : legalMoves) floorSet.insert(m.toPos[focusAxis]);
    if (isolatedFloor != -999) floorSet.insert(isolatedFloor);
    std::vector<int> visFloors(floorSet.begin(), floorSet.end());

    // Render setup
    glViewport(0, 0, drawW, drawH);
    glClearColor(0.055f, 0.058f, 0.052f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    glEnable(GL_DEPTH_TEST);
    glDepthMask(GL_TRUE);
    glDisable(GL_BLEND);

    Mat4 proj = Mat4::perspective(fovRad, static_cast<float>(drawW) / std::max(1, drawH), 0.1f, 140.0f);
    Mat4 view = Mat4::lookAt(cam.pos, cam.pos + fwd, up);
    Mat4 vp = Mat4::mul(proj, view);

    // 1. Subtle outer 128-axis crystal monument & corner guide pillars
    gl.glUseProgram(progLine);
    gl.glUniformMatrix4fv(uLineVP, 1, GL_FALSE, vp.m);
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    gl.glUniform4f(uLineCol, 0.79f, 0.65f, 0.35f, 0.10f);
    gl.glBindVertexArray(vaoCrystal);
    glDrawArrays(GL_LINES, 0, crystalVertCount);

    if (visFloors.size() > 1) {
      float y0 = visFloors.front() * floorGap;
      float y1 = visFloors.back() * floorGap;
      float pVerts[24] = {
        -4.0f,y0,-4.0f, -4.0f,y1,-4.0f,
         4.0f,y0,-4.0f,  4.0f,y1,-4.0f,
         4.0f,y0, 4.0f,  4.0f,y1, 4.0f,
        -4.0f,y0, 4.0f, -4.0f,y1, 4.0f,
      };
      gl.glUniform4f(uLineCol, 0.79f, 0.65f, 0.35f, 0.32f);
      gl.glBindVertexArray(vaoDynLine);
      gl.glBindBuffer(GL_ARRAY_BUFFER, vboDynLine);
      gl.glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(pVerts), pVerts);
      glDrawArrays(GL_LINES, 0, 8);
    }
    glDisable(GL_BLEND);

    // 2. Opaque geometry pass (Floor 0 slab, 3D Staunton pieces, fork octahedrons, laser beams)
    gl.glUseProgram(progLit);
    gl.glUniformMatrix4fv(uVP, 1, GL_FALSE, vp.m);
    gl.glUniform3f(uCamPos, cam.pos.x, cam.pos.y, cam.pos.z);

    // Floor 0 solid architectural base slab
    if (isolatedFloor == -999 || isolatedFloor == 0) {
      // Brass rim border frame underneath
      drawLitMesh(meshBox, Mat4::mul(Mat4::translate({0, -0.17f, 0}), Mat4::scale({8.28f, 0.28f, 8.28f})),
                  0.58f, 0.46f, 0.24f, 1.0f, 0.0f, 0.55f);
      for (int x = 0; x < 8; ++x) {
        for (int y = 0; y < 8; ++y) {
          bool dark = ((x + y) % 2 == 0);
          Vec3 c = boardToWorld(x, y, 0) + Vec3{0, -0.06f, 0};
          float r = dark ? 0.25f : 0.84f;
          float g = dark ? 0.23f : 0.80f;
          float b = dark ? 0.20f : 0.72f;
          drawLitMesh(meshBox, Mat4::mul(Mat4::translate(c), Mat4::scale({0.985f, 0.12f, 0.985f})),
                      r, g, b, 1.0f, 0.0f, 0.25f);
        }
      }
    }

    // 3D sculpted Staunton pieces
    for (const auto& p : state.pieces) {
      int f = p.pos[focusAxis];
      if (isolatedFloor != -999 && f != isolatedFloor) continue;
      auto [ox, oz] = pieceOff[p.id];
      Vec3 wp = boardToWorld(p.pos[0], p.pos[1], f, ox, oz);
      if (anim.active && anim.pieceId == p.id) {
        float t = std::min(1.0f, static_cast<float>(now - anim.startMs) / anim.durationMs);
        float ease = 1.0f - std::pow(1.0f - t, 3.0f);
        wp = anim.from * (1.0f - ease) + anim.to * ease + Vec3{0, std::sin(t * 3.14159f) * 1.15f, 0};
        if (t >= 1.0f) anim.active = false;
      }

      float rotY = (p.color == Color::White) ? 0.0f : 3.14159265f;
      if (p.kind == Kind::N) rotY = (p.color == Color::White) ? 3.14159265f : 0.0f; // Knights face enemy!
      Mat4 model = Mat4::mul(Mat4::translate(wp), Mat4::mul(Mat4::rotateY(rotY), Mat4::scale({0.96f, 0.96f, 0.96f})));

      bool isSel = (p.id == selectedId);
      bool isHov = (p.id == hoveredPieceId);
      if (p.color == Color::White) {
        drawLitMesh(meshPiece[static_cast<int>(p.kind)], model,
                    isSel ? 0.62f : 0.93f, isSel ? 0.80f : 0.89f, isSel ? 0.96f : 0.80f, 1.0f, 0.0f, 0.55f);
      } else {
        drawLitMesh(meshPiece[static_cast<int>(p.kind)], model,
                    isSel ? 0.45f : 0.19f, isSel ? 0.62f : 0.18f, isSel ? 0.82f : 0.16f, 1.0f, 0.0f, 0.72f);
      }
      if (isSel || isHov) {
        drawLitMesh(meshBox, Mat4::mul(Mat4::translate(wp + Vec3{0, 0.02f, 0}), Mat4::scale({0.88f, 0.04f, 0.88f})),
                    isSel ? 0.36f : 0.79f, isSel ? 0.62f : 0.65f, isSel ? 0.82f : 0.35f, 1.0f, 1.0f);
      }
    }

    // Legal move highlight pads & spinning gold 3D Fork octahedrons
    float spin = (now / 1000.0f) * 1.9f;
    for (size_t i = 0; i < legalMoves.size(); ++i) {
      const Move& m = legalMoves[i];
      int f = m.toPos[focusAxis];
      if (isolatedFloor != -999 && f != isolatedFloor) continue;
      Vec3 c = boardToWorld(m.toPos[0], m.toPos[1], f);
      bool isHov = (static_cast<int>(i) == hoveredMoveIdx);
      float r = 0.35f, g = 0.70f, b = 0.48f;
      if (m.isFork()) { r = 0.92f; g = 0.72f; b = 0.25f; }
      else if (m.isCapture || m.givesCheck) { r = 0.88f; g = 0.28f; b = 0.22f; }

      drawLitMesh(meshBox, Mat4::mul(Mat4::translate(c + Vec3{0, 0.03f, 0}), Mat4::scale({isHov ? 0.96f : 0.76f, 0.055f, isHov ? 0.96f : 0.76f})),
                  r, g, b, 1.0f, 1.0f);

      if (m.isFork()) {
        float bob = 0.55f + std::sin(spin * 1.4f) * 0.10f;
        drawLitMesh(meshOcta, Mat4::mul(Mat4::translate(c + Vec3{0, bob, 0}), Mat4::mul(Mat4::rotateY(spin), Mat4::scale({0.26f, 0.36f, 0.26f}))),
                    0.96f, 0.78f, 0.30f, 1.0f, 0.0f, 0.85f);
      }
    }

    // Persistent 3D check laser beams
    if (status.inCheck) {
      const Piece* k = nullptr;
      for (const auto& p : state.pieces) if (p.color == state.turn && p.kind == Kind::K) { k = &p; break; }
      if (k) {
        Vec3 kp = boardToWorld(k->pos[0], k->pos[1], k->pos[focusAxis]) + Vec3{0, 0.85f, 0};
        for (int idx : status.attackerIndices) {
          const Piece& att = state.pieces[idx];
          Vec3 ap = boardToWorld(att.pos[0], att.pos[1], att.pos[focusAxis]) + Vec3{0, 0.85f, 0};
          drawLitMesh(meshCyl, Mat4::beamBetween(ap, kp, 0.055f), 0.90f, 0.24f, 0.20f, 1.0f, 1.0f);
        }
      }
    }

    // Hover 3D flight arc & fork laser beams
    if (hoveredMoveIdx >= 0 && hoveredMoveIdx < static_cast<int>(legalMoves.size())) {
      const Move& m = legalMoves[hoveredMoveIdx];
      Vec3 a = boardToWorld(m.fromPos[0], m.fromPos[1], m.fromPos[focusAxis]) + Vec3{0, 0.7f, 0};
      Vec3 b = boardToWorld(m.toPos[0], m.toPos[1], m.toPos[focusAxis]) + Vec3{0, 0.35f, 0};
      drawLitMesh(meshCyl, Mat4::beamBetween(a, b, 0.04f),
                  m.isFork() ? 0.95f : 0.42f, m.isFork() ? 0.76f : 0.72f, m.isFork() ? 0.28f : 0.94f, 1.0f, 1.0f);

      for (const auto& ft : m.forkTargets) {
        Vec3 tp = boardToWorld(ft.pos[0], ft.pos[1], ft.pos[focusAxis]) + Vec3{0, 0.85f, 0};
        bool isK = (ft.kind == Kind::K);
        drawLitMesh(meshCyl, Mat4::beamBetween(b, tp, isK ? 0.06f : 0.042f),
                    isK ? 0.95f : 0.94f, isK ? 0.24f : 0.74f, isK ? 0.18f : 0.24f, 1.0f, 1.0f);
      }
    }

    // 3. Translucent upper/lower glass chess floors (sorted back-to-front, depth-write OFF)
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    glDepthMask(GL_FALSE);

    std::vector<int> glassFloors;
    for (int f : visFloors) {
      if (f == 0) continue;
      if (isolatedFloor != -999 && f != isolatedFloor) continue;
      glassFloors.push_back(f);
    }
    std::sort(glassFloors.begin(), glassFloors.end(), [&](int a, int b) {
      float da = std::fabs(cam.pos.y - a * floorGap);
      float db = std::fabs(cam.pos.y - b * floorGap);
      return da > db;
    });

    for (int f : glassFloors) {
      bool pos = (f > 0);
      for (int x = 0; x < 8; ++x) {
        for (int y = 0; y < 8; ++y) {
          bool dark = ((x + y) % 2 == 0);
          Vec3 c = boardToWorld(x, y, f) + Vec3{0, -0.02f, 0};
          float r = pos ? (dark ? 0.56f : 0.88f) : (dark ? 0.18f : 0.48f);
          float g = pos ? (dark ? 0.43f : 0.76f) : (dark ? 0.34f : 0.68f);
          float b = pos ? (dark ? 0.18f : 0.52f) : (dark ? 0.56f : 0.88f);
          float a = dark ? 0.34f : 0.22f;
          drawLitMesh(meshBox, Mat4::mul(Mat4::translate(c), Mat4::scale({0.985f, 0.04f, 0.985f})),
                      r, g, b, a, 1.0f);
        }
      }
    }
    glDepthMask(GL_TRUE);

    // 4. Crisp 2D Russian HUD Overlay (adaptive for Niri tiled widths & uiScale)
    if (hasHud) {
      glDisable(GL_DEPTH_TEST);
      float us = settings.uiScale;
      float pad = 12.0f;
      float topH = std::round(38.0f * us);
      float topY = pad;
      float topTextScale = 0.88f * us;
      float lineH = hud.lineHeight * topTextScale;
      float topTextY = topY + (topH - lineH) * 0.5f;

      // Top bar
      hud.drawPanel(pad, topY, winW - pad * 2.0f, topH, winW, winH, 0.08f,0.09f,0.07f,0.88f, 0.79f,0.65f,0.35f,0.55f);

      // Clickable Settings button on the right edge of top bar
      std::string btnTxt = settingsOpen ? "[F2] ЗАКРЫТЬ" : "[F2] ЭКРАН";
      float btnScale = 0.78f * us;
      float btnW = std::max(108.0f * us, hud.measureText(btnTxt, btnScale) + 20.0f);
      float btnH = topH - 10.0f;
      float btnX = winW - pad - btnW - 6.0f;
      float btnY = topY + 5.0f;
      btnSettingsRect = {btnX, btnY, btnW, btnH};
      bool btnHov = btnSettingsRect.hit(mouseX, mouseY);
      hud.drawPanel(btnX, btnY, btnW, btnH, winW, winH,
                    (settingsOpen || btnHov) ? 0.24f : 0.13f,
                    (settingsOpen || btnHov) ? 0.20f : 0.13f,
                    (settingsOpen || btnHov) ? 0.12f : 0.11f, 0.95f,
                    0.79f, 0.65f, 0.35f, (settingsOpen || btnHov) ? 0.95f : 0.65f);
      float btnTxtW = hud.measureText(btnTxt, btnScale);
      hud.drawText(btnTxt, btnX + (btnW - btnTxtW) * 0.5f, btnY + (btnH - hud.lineHeight * btnScale) * 0.5f,
                   btnScale, winW, winH, 0.94f, 0.88f, 0.72f);

      std::string rightStatus = (status.state == GameStatus::State::Checkmate) ? "МАТ!"
                              : (status.state == GameStatus::State::DrawRepetition) ? "НИЧЬЯ: ПОВТОР"
                              : (status.state == GameStatus::State::Draw50) ? "НИЧЬЯ: 50 ХОДОВ"
                              : status.inCheck ? "ШАХ!"
                              : (vsAI ? ("ИИ · " + lastAiInfo) : "2 ИГРОКА");
      float rsScale = 0.80f * us;
      float rsW = hud.measureText(rightStatus, rsScale);
      float rsX = btnX - rsW - 14.0f;

      std::string titleFull = "128D · ГИПЕРШАХМАТЫ   |   ХОД: " + std::to_string(state.ply)
                            + (state.turn == Color::White ? " (БЕЛЫЕ)" : " (ЧЁРНЫЕ)")
                            + "   |   ОСЬ: " + axisLabel(focusAxis)
                            + "   |   ЭТАЖ: " + (isolatedFloor == -999 ? "ВСЕ" : std::to_string(isolatedFloor));
      std::string titleCompact = "128D  |  Х:" + std::to_string(state.ply)
                               + (state.turn == Color::White ? " Б" : " Ч")
                               + "  |  " + axisLabel(focusAxis)
                               + "  |  Э:" + (isolatedFloor == -999 ? "ВСЕ" : std::to_string(isolatedFloor));
      float availTitleW = rsX - (pad + 12.0f) - 12.0f;
      std::string title = (winW >= 1050 && hud.measureText(titleFull, topTextScale) <= availTitleW)
                        ? titleFull : titleCompact;
      hud.drawText(title, pad + 12.0f, topTextY, topTextScale, winW, winH, 0.92f, 0.89f, 0.82f);
      if (rsX > pad + 160.0f) {
        hud.drawText(rightStatus, rsX, topY + (topH - hud.lineHeight * rsScale) * 0.5f, rsScale, winW, winH,
                     status.inCheck ? 0.95f : 0.79f, status.inCheck ? 0.30f : 0.65f, status.inCheck ? 0.24f : 0.35f);
      }

      // Bottom controls bar (wraps cleanly to 2 lines on narrow Niri columns)
      std::string hintFull = "WASD+Space/Ctrl: ПОЛЁТ  ПКМ/Tab: ОБЗОР  ЛКМ: ХОД  [/]: ОСЬ  Z/X: ЭТАЖ  G/H: ЗАЗОР  P: ВИЛКА  N: НОВАЯ  U: ОТМЕНА  I: ИИ  R: СБРОС  F2: ЭКРАН  F11: ПОЛНЫЙ";
      std::string hintLine1 = "WASD+Space/Ctrl: ПОЛЁТ   ПКМ/Tab: ОБЗОР   ЛКМ: ХОД   [/]: ОСЬ   Z/X: ЭТАЖ";
      std::string hintLine2 = "G/H: ЗАЗОР   P: ВИЛКА d₄₂   N: НОВАЯ   U: ОТМЕНА   I: ИИ   R: СБРОС   F2: ЭКРАН   F11: ПОЛНЫЙ";
      float hintScale = 0.72f * us;
      bool wrapHint = hud.measureText(hintFull, hintScale) > (winW - pad * 2.0f - 20.0f);
      float bottomH = wrapHint ? std::round(48.0f * us) : std::round(32.0f * us);
      float bottomY = winH - pad - bottomH;
      hud.drawPanel(pad, bottomY, winW - pad * 2.0f, bottomH, winW, winH, 0.08f,0.09f,0.07f,0.84f, 0.40f,0.38f,0.32f,0.60f);
      if (!wrapHint) {
        hud.drawText(hintFull, pad + 10.0f, bottomY + (bottomH - hud.lineHeight * hintScale) * 0.5f,
                     hintScale, winW, winH, 0.78f, 0.75f, 0.68f);
      } else {
        float hLineStep = hud.lineHeight * hintScale + 2.0f;
        float startY = bottomY + (bottomH - hLineStep * 2.0f) * 0.5f;
        hud.drawText(hintLine1, pad + 10.0f, startY, hintScale, winW, winH, 0.78f, 0.75f, 0.68f);
        hud.drawText(hintLine2, pad + 10.0f, startY + hLineStep, hintScale, winW, winH, 0.78f, 0.75f, 0.68f);
      }

      // Selected / hovered info card
      std::string infoId = !selectedId.empty() ? selectedId : hoveredPieceId;
      if (!infoId.empty() && !settingsOpen) {
        for (const auto& p : state.pieces) {
          if (p.id == infoId) {
            float cardW = std::min(360.0f * us, winW - pad * 2.0f);
            float cardH = std::round(56.0f * us);
            float cardY = topY + topH + 10.0f;
            hud.drawPanel(pad, cardY, cardW, cardH, winW, winH, 0.08f,0.09f,0.07f,0.86f, 0.42f,0.62f,0.82f,0.75f);
            std::string l1 = std::string(p.color == Color::White ? "БЕЛЫЙ " : "ЧЁРНЫЙ ") + kindNameRu(p.kind)
                           + "   " + formatPos(p.pos, true);
            std::string l2 = "ХОДЫ: " + std::to_string(p.id == selectedId ? legalMoves.size() : 0);
            int forks = 0;
            if (p.id == selectedId) for (const auto& m : legalMoves) if (m.isFork()) forks++;
            if (forks > 0) l2 += "   |   ВИЛОК: " + std::to_string(forks);
            hud.drawText(l1, pad + 10.0f, cardY + 6.0f * us, 0.86f * us, winW, winH, 0.94f, 0.90f, 0.82f);
            hud.drawText(l2, pad + 10.0f, cardY + 28.0f * us, 0.80f * us, winW, winH, 0.79f, 0.65f, 0.35f);
            break;
          }
        }
      }

      // Crosshair in Tab FPS flight mode
      if (cam.fpsLocked && !settingsOpen) {
        hud.drawRect(winW * 0.5f - 8, winH * 0.5f - 1, 16, 2, winW, winH, 0.92f, 0.82f, 0.50f, 0.9f);
        hud.drawRect(winW * 0.5f - 1, winH * 0.5f - 8, 2, 16, winW, winH, 0.92f, 0.82f, 0.50f, 0.9f);
      }

      // Last 6 moves bottom-right
      if (!state.history.empty() && !settingsOpen) {
        int show = std::min(6, static_cast<int>(state.history.size()));
        float histW = std::min(320.0f * us, winW - pad * 2.0f);
        float histStep = 18.0f * us;
        float ph = show * histStep + 14.0f * us;
        float hx = winW - pad - histW;
        float hy = bottomY - 8.0f - ph;
        hud.drawPanel(hx, hy, histW, ph, winW, winH, 0.08f,0.09f,0.07f,0.82f, 0.35f,0.34f,0.29f,0.65f);
        for (int i = 0; i < show; ++i) {
          const auto& line = state.history[state.history.size() - show + i];
          bool hasCheck = line.find("ШАХ") != std::string::npos;
          bool hasFork = line.find("ВИЛКА") != std::string::npos;
          hud.drawText(line, hx + 10.0f, hy + 6.0f * us + i * histStep, 0.72f * us, winW, winH,
                       hasCheck ? 0.95f : (hasFork ? 0.92f : 0.82f),
                       hasCheck ? 0.34f : (hasFork ? 0.76f : 0.80f),
                       hasCheck ? 0.28f : (hasFork ? 0.34f : 0.74f));
        }
      }

      // Interactive Screen & Display Settings modal overlay (F2 / O)
      if (settingsOpen) {
        hud.drawRect(0, 0, static_cast<float>(winW), static_cast<float>(winH), winW, winH, 0.02f, 0.02f, 0.02f, 0.56f);

        float modalW = std::min(680.0f * us, winW - 24.0f);
        float modalH = std::min(510.0f * us, winH - 24.0f);
        float mx = std::floor((winW - modalW) * 0.5f);
        float my = std::floor((winH - modalH) * 0.5f);
        settingsModalRect = {mx, my, modalW, modalH};

        hud.drawPanel(mx, my, modalW, modalH, winW, winH,
                      0.078f, 0.082f, 0.070f, 0.96f,
                      0.788f, 0.647f, 0.353f, 0.88f);

        float innerX = mx + 18.0f;
        float innerW = modalW - 36.0f;
        float headerH = std::min(44.0f * us, modalH * 0.11f);
        float footH = std::min(92.0f * us, modalH * 0.21f);
        float rowsTop = my + headerH + 6.0f;
        float rowsAvailH = std::max(140.0f, modalH - headerH - footH - 12.0f);
        float rowH = rowsAvailH / kSettingsCount;
        float rowScale = std::min(0.86f * us, rowH / (hud.lineHeight * 1.45f));
        rowScale = std::max(0.58f, rowScale);

        std::string hdr = "НАСТРОЙКИ ЭКРАНА И УПРАВЛЕНИЯ";
        float hdrScale = std::min(0.95f * us, modalW / 440.0f);
        hud.drawText(hdr, innerX, my + (headerH - hud.lineHeight * hdrScale) * 0.5f + 2.0f,
                     hdrScale, winW, winH, 0.788f, 0.647f, 0.353f);
        hud.drawRect(innerX, my + headerH, innerW, 1.0f, winW, winH, 0.788f, 0.647f, 0.353f, 0.45f);

        for (int i = 0; i < kSettingsCount; ++i) {
          float ry = rowsTop + i * rowH;
          settingsRowRects[i] = {innerX, ry + 1.0f, innerW, rowH - 2.0f};
          bool active = (i == settingsRow);
          if (active) {
            hud.drawPanel(innerX, ry + 1.0f, innerW, rowH - 2.0f, winW, winH,
                          0.18f, 0.16f, 0.10f, 0.92f,
                          0.788f, 0.647f, 0.353f, 0.85f);
          } else if (i % 2 == 1) {
            hud.drawRect(innerX, ry + 1.0f, innerW, rowH - 2.0f, winW, winH, 0.11f, 0.115f, 0.10f, 0.55f);
          }
          float ty = ry + (rowH - hud.lineHeight * rowScale) * 0.5f;
          hud.drawText(settingLabel(i), innerX + 10.0f, ty, rowScale, winW, winH,
                       active ? 0.96f : 0.85f, active ? 0.92f : 0.82f, active ? 0.82f : 0.75f);

          std::string valStr = "◀  " + settingValueText(i) + "  ▶";
          float vw = hud.measureText(valStr, rowScale);
          hud.drawText(valStr, innerX + innerW - vw - 10.0f, ty, rowScale, winW, winH,
                       active ? 0.96f : 0.788f, active ? 0.80f : 0.647f, active ? 0.42f : 0.353f);
        }

        // Diagnostics & hints
        float diagY = rowsTop + rowsAvailH + 6.0f;
        hud.drawRect(innerX, diagY, innerW, 1.0f, winW, winH, 0.40f, 0.38f, 0.32f, 0.65f);

        std::string diag = "ВИДЕО: " + videoDriver
                         + "  |  ОКНО: " + std::to_string(winW) + "×" + std::to_string(winH)
                         + "  |  БУФЕР: " + std::to_string(drawW) + "×" + std::to_string(drawH)
                         + "  |  FPS: " + std::to_string(currentFps);
        float dScale = std::min(0.72f * us, innerW / std::max(1.0f, hud.measureText(diag, 1.0f)));
        hud.drawText(diag, innerX + 4.0f, diagY + 8.0f * us, dScale, winW, winH, 0.62f, 0.74f, 0.86f);

        std::string shint = "↑↓ выбор · ←→ / ЛКМ изменить · F11 полный экран · ESC закрыть";
        float hScale = std::min(0.68f * us, innerW / std::max(1.0f, hud.measureText(shint, 1.0f)));
        hud.drawText(shint, innerX + 4.0f, diagY + 28.0f * us, hScale, winW, winH, 0.72f, 0.70f, 0.64f);

        // Action buttons: [СБРОСИТЬ] [ЗАКРЫТЬ]
        float abH = std::min(30.0f * us, footH * 0.42f);
        float abY = my + modalH - abH - 12.0f;
        float abW = std::min(150.0f * us, innerW * 0.42f);
        btnResetRect = {innerX, abY, abW, abH};
        btnCloseRect = {innerX + innerW - abW, abY, abW, abH};
        bool rHov = btnResetRect.hit(mouseX, mouseY);
        bool cHov = btnCloseRect.hit(mouseX, mouseY);

        hud.drawPanel(btnResetRect.x, btnResetRect.y, btnResetRect.w, btnResetRect.h, winW, winH,
                      rHov ? 0.24f : 0.14f, rHov ? 0.15f : 0.13f, rHov ? 0.13f : 0.11f, 0.95f,
                      0.78f, 0.42f, 0.34f, rHov ? 0.95f : 0.65f);
        hud.drawPanel(btnCloseRect.x, btnCloseRect.y, btnCloseRect.w, btnCloseRect.h, winW, winH,
                      cHov ? 0.26f : 0.15f, cHov ? 0.22f : 0.15f, cHov ? 0.13f : 0.12f, 0.95f,
                      0.788f, 0.647f, 0.353f, cHov ? 0.95f : 0.75f);

        float abScale = std::min(0.78f * us, abH / (hud.lineHeight * 1.4f));
        std::string rTxt = "[СБРОСИТЬ]";
        std::string cTxt = "[ЗАКРЫТЬ]";
        hud.drawText(rTxt, btnResetRect.x + (abW - hud.measureText(rTxt, abScale)) * 0.5f,
                     abY + (abH - hud.lineHeight * abScale) * 0.5f, abScale, winW, winH, 0.94f, 0.84f, 0.80f);
        hud.drawText(cTxt, btnCloseRect.x + (abW - hud.measureText(cTxt, abScale)) * 0.5f,
                     abY + (abH - hud.lineHeight * abScale) * 0.5f, abScale, winW, winH, 0.95f, 0.90f, 0.76f);
      }

      glDisable(GL_BLEND);
      glEnable(GL_DEPTH_TEST);
    }

    SDL_GL_SwapWindow(win);

    if (settings.fpsLimit > 0) {
      Uint32 frameElapsed = SDL_GetTicks() - frameStart;
      Uint32 targetMs = static_cast<Uint32>(std::round(1000.0f / settings.fpsLimit));
      if (frameElapsed < targetMs) {
        SDL_Delay(targetMs - frameElapsed);
      }
    }
  }

  SDL_GL_DeleteContext(ctx);
  SDL_DestroyWindow(win);
  SDL_Quit();
  return 0;
}
