#pragma once
// Procedural 3D Staunton chess pieces + architectural geometry (interleaved pos[3] + normal[3]).

#include <cmath>
#include <vector>

namespace mesh3d {

constexpr float PI = 3.14159265358979323846f;

struct Vec3 {
  float x = 0, y = 0, z = 0;
  Vec3 operator+(const Vec3& b) const { return {x + b.x, y + b.y, z + b.z}; }
  Vec3 operator-(const Vec3& b) const { return {x - b.x, y - b.y, z - b.z}; }
  Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
};

inline Vec3 cross(const Vec3& a, const Vec3& b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}

inline Vec3 normalize(const Vec3& v) {
  float l = std::sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
  return l > 1e-6f ? Vec3{v.x / l, v.y / l, v.z / l} : Vec3{0, 1, 0};
}

struct MeshData {
  // Interleaved: px, py, pz, nx, ny, nz
  std::vector<float> verts;
  int vertexCount() const { return static_cast<int>(verts.size() / 6); }

  void pushVert(const Vec3& p, const Vec3& n) {
    verts.push_back(p.x); verts.push_back(p.y); verts.push_back(p.z);
    verts.push_back(n.x); verts.push_back(n.y); verts.push_back(n.z);
  }

  void addTri(const Vec3& a, const Vec3& b, const Vec3& c) {
    Vec3 n = normalize(cross(b - a, c - a));
    pushVert(a, n); pushVert(b, n); pushVert(c, n);
  }

  void addTriSmooth(const Vec3& a, const Vec3& na,
                    const Vec3& b, const Vec3& nb,
                    const Vec3& c, const Vec3& nc) {
    pushVert(a, na); pushVert(b, nb); pushVert(c, nc);
  }

  void addQuad(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d) {
    addTri(a, b, c);
    addTri(a, c, d);
  }
};

struct ProfilePt { float r, y; };

inline void addLathe(MeshData& m, const std::vector<ProfilePt>& prof, int segs = 24) {
  for (size_t i = 0; i + 1 < prof.size(); ++i) {
    float r0 = prof[i].r, y0 = prof[i].y;
    float r1 = prof[i + 1].r, y1 = prof[i + 1].y;
    float dr = r1 - r0, dy = y1 - y0;
    float len = std::sqrt(dr * dr + dy * dy);
    float nr = len > 1e-5f ? dy / len : 1.0f;
    float ny = len > 1e-5f ? -dr / len : 0.0f;

    for (int s = 0; s < segs; ++s) {
      float a0 = (2.0f * PI * s) / segs;
      float a1 = (2.0f * PI * (s + 1)) / segs;
      float c0 = std::cos(a0), s0 = std::sin(a0);
      float c1 = std::cos(a1), s1 = std::sin(a1);

      Vec3 p00{r0 * c0, y0, r0 * s0};
      Vec3 p01{r0 * c1, y0, r0 * s1};
      Vec3 p10{r1 * c0, y1, r1 * s0};
      Vec3 p11{r1 * c1, y1, r1 * s1};
      Vec3 n0 = normalize({nr * c0, ny, nr * s0});
      Vec3 n1 = normalize({nr * c1, ny, nr * s1});

      if (r0 > 1e-4f) m.addTriSmooth(p00, n0, p10, n0, p11, n1);
      if (r1 > 1e-4f) m.addTriSmooth(p00, n0, p11, n1, p01, n1);
    }
  }
}

inline void addBox(MeshData& m, Vec3 c, Vec3 half) {
  float x0 = c.x - half.x, x1 = c.x + half.x;
  float y0 = c.y - half.y, y1 = c.y + half.y;
  float z0 = c.z - half.z, z1 = c.z + half.z;
  m.addQuad({x0,y0,z1},{x1,y0,z1},{x1,y1,z1},{x0,y1,z1}); // front
  m.addQuad({x1,y0,z0},{x0,y0,z0},{x0,y1,z0},{x1,y1,z0}); // back
  m.addQuad({x0,y0,z0},{x0,y0,z1},{x0,y1,z1},{x0,y1,z0}); // left
  m.addQuad({x1,y0,z1},{x1,y0,z0},{x1,y1,z0},{x1,y1,z1}); // right
  m.addQuad({x0,y1,z1},{x1,y1,z1},{x1,y1,z0},{x0,y1,z0}); // top
  m.addQuad({x0,y0,z0},{x1,y0,z0},{x1,y0,z1},{x0,y0,z1}); // bottom
}

inline void addSphere(MeshData& m, Vec3 center, float rad, int stacks = 10, int slices = 16) {
  for (int i = 0; i < stacks; ++i) {
    float p0 = PI * i / stacks - PI * 0.5f;
    float p1 = PI * (i + 1) / stacks - PI * 0.5f;
    for (int j = 0; j < slices; ++j) {
      float t0 = 2.0f * PI * j / slices;
      float t1 = 2.0f * PI * (j + 1) / slices;
      auto pt = [&](float p, float t) -> std::pair<Vec3, Vec3> {
        Vec3 n{std::cos(p) * std::cos(t), std::sin(p), std::cos(p) * std::sin(t)};
        return {center + n * rad, n};
      };
      auto [a, na] = pt(p0, t0);
      auto [b, nb] = pt(p1, t0);
      auto [c, nc] = pt(p1, t1);
      auto [d, nd] = pt(p0, t1);
      m.addTriSmooth(a, na, c, nc, b, nb);
      m.addTriSmooth(a, na, d, nd, c, nc);
    }
  }
}

inline MeshData buildPawn() {
  MeshData m;
  addLathe(m, {
    {0.0f,0.0f},{0.31f,0.0f},{0.31f,0.05f},{0.26f,0.11f},{0.27f,0.14f},
    {0.19f,0.19f},{0.14f,0.34f},{0.12f,0.52f},{0.19f,0.57f},{0.18f,0.61f},
    {0.10f,0.63f},{0.14f,0.69f},{0.16f,0.77f},{0.12f,0.85f},{0.0f,0.89f}
  }, 24);
  return m;
}

inline MeshData buildRook() {
  MeshData m;
  addLathe(m, {
    {0.0f,0.0f},{0.35f,0.0f},{0.35f,0.06f},{0.30f,0.12f},{0.31f,0.16f},
    {0.23f,0.22f},{0.19f,0.54f},{0.22f,0.68f},{0.28f,0.75f},{0.28f,0.92f},
    {0.20f,0.92f},{0.20f,0.82f},{0.0f,0.82f}
  }, 24);
  // 6 crisp 3D crenellated battlements
  for (int i = 0; i < 6; ++i) {
    float a = (2.0f * PI * i) / 6.0f;
    float cx = std::cos(a) * 0.235f;
    float cz = std::sin(a) * 0.235f;
    float ca = std::cos(a), sa = std::sin(a);
    float w = 0.08f, t = 0.05f, y0 = 0.91f, y1 = 1.07f;
    auto rot = [&](float lx, float ly, float lz) -> Vec3 {
      return {cx + lx * ca - lz * sa, ly, cz + lx * sa + lz * ca};
    };
    Vec3 p0=rot(-t,y0,-w), p1=rot(t,y0,-w), p2=rot(t,y0,w), p3=rot(-t,y0,w);
    Vec3 p4=rot(-t,y1,-w), p5=rot(t,y1,-w), p6=rot(t,y1,w), p7=rot(-t,y1,w);
    m.addQuad(p1,p2,p6,p5); m.addQuad(p3,p0,p4,p7);
    m.addQuad(p2,p3,p7,p6); m.addQuad(p0,p1,p5,p4);
    m.addQuad(p4,p5,p6,p7);
  }
  return m;
}

inline MeshData buildBishop() {
  MeshData m;
  addLathe(m, {
    {0.0f,0.0f},{0.34f,0.0f},{0.34f,0.06f},{0.29f,0.12f},{0.30f,0.15f},
    {0.21f,0.22f},{0.14f,0.46f},{0.12f,0.68f},{0.22f,0.72f},{0.20f,0.77f},
    {0.13f,0.80f},{0.20f,0.92f},{0.19f,1.03f},{0.12f,1.14f},{0.05f,1.21f},{0.0f,1.22f}
  }, 24);
  addSphere(m, {0, 1.27f, 0}, 0.065f, 8, 12);
  return m;
}

inline MeshData buildQueen() {
  MeshData m;
  addLathe(m, {
    {0.0f,0.0f},{0.37f,0.0f},{0.37f,0.06f},{0.31f,0.14f},{0.32f,0.18f},
    {0.22f,0.26f},{0.15f,0.58f},{0.13f,0.85f},{0.25f,0.90f},{0.22f,0.96f},
    {0.16f,0.99f},{0.24f,1.16f},{0.28f,1.29f},{0.22f,1.31f},{0.16f,1.20f},{0.0f,1.20f}
  }, 24);
  for (int i = 0; i < 6; ++i) {
    float a = (2.0f * PI * i) / 6.0f;
    addSphere(m, {std::cos(a) * 0.25f, 1.35f, std::sin(a) * 0.25f}, 0.052f, 6, 10);
  }
  addSphere(m, {0, 1.39f, 0}, 0.075f, 8, 12);
  return m;
}

inline MeshData buildKing() {
  MeshData m;
  addLathe(m, {
    {0.0f,0.0f},{0.39f,0.0f},{0.39f,0.07f},{0.33f,0.15f},{0.34f,0.19f},
    {0.24f,0.28f},{0.16f,0.62f},{0.14f,0.92f},{0.27f,0.98f},{0.24f,1.04f},
    {0.17f,1.08f},{0.25f,1.24f},{0.24f,1.35f},{0.16f,1.40f},{0.0f,1.42f}
  }, 24);
  // Crisp 3D cross finial
  addBox(m, {0, 1.56f, 0}, {0.036f, 0.16f, 0.036f});
  addBox(m, {0, 1.60f, 0}, {0.13f, 0.036f, 0.036f});
  return m;
}

inline MeshData buildKnight() {
  MeshData m;
  // Turned Staunton pedestal base
  addLathe(m, {
    {0.0f,0.0f},{0.35f,0.0f},{0.35f,0.06f},{0.30f,0.12f},{0.31f,0.16f},
    {0.24f,0.22f},{0.21f,0.32f},{0.0f,0.32f}
  }, 24);

  // Sculpted 3D extruded horse silhouette (neck, chest, snout, ears, mane)
  struct Pt2 { float z, y; };
  std::vector<Pt2> outline = {
    {-0.18f, 0.28f}, // back base
    { 0.19f, 0.28f}, // front chest base
    { 0.21f, 0.48f}, // chest curve
    { 0.12f, 0.66f}, // throat
    { 0.29f, 0.78f}, // jaw under
    { 0.34f, 0.87f}, // snout tip
    { 0.28f, 0.96f}, // nose bridge
    { 0.11f, 1.07f}, // forehead
    { 0.08f, 1.18f}, // ear tip
    {-0.02f, 1.10f}, // ear back
    {-0.14f, 1.06f}, // poll / mane top
    {-0.24f, 0.88f}, // upper mane
    {-0.25f, 0.64f}, // mid mane
    {-0.20f, 0.42f}, // lower back
  };

  // Sweep beveled cross-section to give rounded equestrian volume
  const float halfW = 0.12f;
  const float bevelW = 0.165f;
  for (size_t i = 0; i < outline.size(); ++i) {
    const auto& a = outline[i];
    const auto& b = outline[(i + 1) % outline.size()];
    m.addQuad({-bevelW, a.y, a.z}, { bevelW, a.y, a.z}, { bevelW, b.y, b.z}, {-bevelW, b.y, b.z});
  }
  // Cap sides cleanly around centroid
  Vec3 cL{-bevelW, 0.72f, 0.0f}, cR{bevelW, 0.72f, 0.0f};
  for (size_t i = 0; i < outline.size(); ++i) {
    const auto& a = outline[i];
    const auto& b = outline[(i + 1) % outline.size()];
    m.addTri(cL, {-bevelW, b.y, b.z}, {-bevelW, a.y, a.z});
    m.addTri(cR, { bevelW, a.y, a.z}, { bevelW, b.y, b.z});
  }
  // Subtle ear crest + snout detail
  addBox(m, {0, 0.89f, 0.29f}, {halfW * 0.72f, 0.055f, 0.08f});
  return m;
}

inline MeshData buildUnitBox() {
  MeshData m;
  addBox(m, {0, 0, 0}, {0.5f, 0.5f, 0.5f});
  return m;
}

inline MeshData buildOctahedron() {
  MeshData m;
  Vec3 px{1,0,0}, nx{-1,0,0}, py{0,1,0}, ny{0,-1,0}, pz{0,0,1}, nz{0,0,-1};
  m.addTri(py, pz, px); m.addTri(py, px, nz); m.addTri(py, nz, nx); m.addTri(py, nx, pz);
  m.addTri(ny, px, pz); m.addTri(ny, nz, px); m.addTri(ny, nx, nz); m.addTri(ny, pz, nx);
  return m;
}

inline MeshData buildUnitCylinder(int segs = 12) {
  MeshData m;
  addLathe(m, {{0.0f, 0.0f}, {1.0f, 0.0f}, {1.0f, 1.0f}, {0.0f, 1.0f}}, segs);
  return m;
}

} // namespace mesh3d
