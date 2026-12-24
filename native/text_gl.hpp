#pragma once
// FreeType2 UTF-8 OpenGL 3.3 Core text & flat HUD rectangle renderer.
// Supports ASCII, full Russian Cyrillic, subscript digits, and chess arrows.

#include "gl_loader.hpp"
#include <ft2build.h>
#include FT_FREETYPE_H

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>
#include <unordered_map>
#include <vector>

struct GlyphInfo {
  float u0, v0, u1, v1;
  int w, h;
  int bearingX, bearingY;
  int advance;
};

class HudRenderer {
public:
  GL3* gl = nullptr;
  GLuint progText = 0, progRect = 0;
  GLuint vaoText = 0, vboText = 0;
  GLuint vaoRect = 0, vboRect = 0;
  GLuint atlasTex = 0;
  int atlasW = 1024, atlasH = 1024;
  int lineHeight = 20;
  std::unordered_map<uint32_t, GlyphInfo> glyphs;

  bool init(GL3* glPtr, int pixelSize = 18) {
    gl = glPtr;
    FT_Library ft;
    if (FT_Init_FreeType(&ft)) return false;

    const char* candidates[] = {
      "/usr/share/fonts/TTF/JetBrainsMonoNerdFont-Regular.ttf",
      "/home/dotdok/.local/share/fonts/IosevkaNerdFont/IosevkaNerdFont-Regular.ttf",
      "/usr/share/fonts/gnu-free/FreeSans.otf",
      nullptr
    };

    FT_Face face = nullptr;
    for (int i = 0; candidates[i]; ++i) {
      if (FT_New_Face(ft, candidates[i], 0, &face) == 0) break;
    }
    if (!face) { FT_Done_FreeType(ft); return false; }

    FT_Set_Pixel_Sizes(face, 0, pixelSize);
    lineHeight = static_cast<int>((face->size->metrics.height >> 6) * 1.2);

    std::vector<uint32_t> codepoints;
    for (uint32_t cp = 0x20; cp <= 0x7E; ++cp) codepoints.push_back(cp);
    for (uint32_t cp = 0x0400; cp <= 0x045F; ++cp) codepoints.push_back(cp);
    const uint32_t extras[] = {
      0x00B7, // ·
      0x00D7, // ×
      0x2190, // ←
      0x2191, // ↑
      0x2192, // →
      0x2193, // ↓
      0x2212, // −
      0x25C0, // ◀
      0x25B6, // ▶
      0x2080,0x2081,0x2082,0x2083,0x2084,0x2085,0x2086,0x2087,0x2088,0x2089, // ₀..₉
      0x00B0, // °
      0x2014, // —
      0x00AB,0x00BB // «»
    };
    for (uint32_t cp : extras) codepoints.push_back(cp);

    std::vector<unsigned char> atlas(atlasW * atlasH, 0);
    int penX = 2, penY = 2, rowH = 0;

    for (uint32_t cp : codepoints) {
      if (FT_Load_Char(face, cp, FT_LOAD_RENDER)) continue;
      FT_Bitmap& bm = face->glyph->bitmap;
      int bw = static_cast<int>(bm.width);
      int bh = static_cast<int>(bm.rows);
      if (penX + bw + 2 >= atlasW) {
        penX = 2;
        penY += rowH + 2;
        rowH = 0;
      }
      if (penY + bh + 2 >= atlasH) break;

      for (int r = 0; r < bh; ++r) {
        for (int c = 0; c < bw; ++c) {
          atlas[(penY + r) * atlasW + (penX + c)] = bm.buffer[r * bm.pitch + c];
        }
      }
      GlyphInfo gi;
      gi.u0 = static_cast<float>(penX) / atlasW;
      gi.v0 = static_cast<float>(penY) / atlasH;
      gi.u1 = static_cast<float>(penX + bw) / atlasW;
      gi.v1 = static_cast<float>(penY + bh) / atlasH;
      gi.w = bw; gi.h = bh;
      gi.bearingX = face->glyph->bitmap_left;
      gi.bearingY = face->glyph->bitmap_top;
      gi.advance = static_cast<int>(face->glyph->advance.x >> 6);
      glyphs[cp] = gi;

      penX += bw + 2;
      if (bh > rowH) rowH = bh;
    }

    FT_Done_Face(face);
    FT_Done_FreeType(ft);

    glGenTextures(1, &atlasTex);
    glBindTexture(GL_TEXTURE_2D, atlasTex);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RED, atlasW, atlasH, 0, GL_RED, GL_UNSIGNED_BYTE, atlas.data());
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);

    const char* vsText = R"(
      #version 330 core
      layout(location = 0) in vec4 aPosUv;
      uniform vec2 uScreen;
      out vec2 vUv;
      void main() {
        vec2 ndc = (aPosUv.xy / uScreen) * 2.0 - 1.0;
        gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
        vUv = aPosUv.zw;
      }
    )";
    const char* fsText = R"(
      #version 330 core
      in vec2 vUv;
      uniform sampler2D uTex;
      uniform vec4 uColor;
      out vec4 fragColor;
      void main() {
        float a = texture(uTex, vUv).r;
        fragColor = vec4(uColor.rgb, uColor.a * a);
      }
    )";
    progText = buildProgram(vsText, fsText);

    const char* vsRect = R"(
      #version 330 core
      layout(location = 0) in vec2 aPos;
      uniform vec2 uScreen;
      void main() {
        vec2 ndc = (aPos / uScreen) * 2.0 - 1.0;
        gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
      }
    )";
    const char* fsRect = R"(
      #version 330 core
      uniform vec4 uColor;
      out vec4 fragColor;
      void main() { fragColor = uColor; }
    )";
    progRect = buildProgram(vsRect, fsRect);

    gl->glGenVertexArrays(1, &vaoText);
    gl->glGenBuffers(1, &vboText);
    gl->glBindVertexArray(vaoText);
    gl->glBindBuffer(GL_ARRAY_BUFFER, vboText);
    gl->glBufferData(GL_ARRAY_BUFFER, sizeof(float) * 6 * 4 * 256, nullptr, GL_DYNAMIC_DRAW);
    gl->glEnableVertexAttribArray(0);
    gl->glVertexAttribPointer(0, 4, GL_FLOAT, GL_FALSE, 4 * sizeof(float), nullptr);

    gl->glGenVertexArrays(1, &vaoRect);
    gl->glGenBuffers(1, &vboRect);
    gl->glBindVertexArray(vaoRect);
    gl->glBindBuffer(GL_ARRAY_BUFFER, vboRect);
    gl->glBufferData(GL_ARRAY_BUFFER, sizeof(float) * 6 * 2, nullptr, GL_DYNAMIC_DRAW);
    gl->glEnableVertexAttribArray(0);
    gl->glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 2 * sizeof(float), nullptr);
    gl->glBindVertexArray(0);
    return true;
  }

  void drawRect(float x, float y, float w, float h, int sw, int sh, float r, float g, float b, float a) {
    float verts[12] = {
      x, y,   x+w, y,   x+w, y+h,
      x, y,   x+w, y+h, x,   y+h
    };
    gl->glUseProgram(progRect);
    gl->glUniform2f(gl->glGetUniformLocation(progRect, "uScreen"), static_cast<float>(sw), static_cast<float>(sh));
    gl->glUniform4f(gl->glGetUniformLocation(progRect, "uColor"), r, g, b, a);
    gl->glBindVertexArray(vaoRect);
    gl->glBindBuffer(GL_ARRAY_BUFFER, vboRect);
    gl->glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(verts), verts);
    glDrawArrays(GL_TRIANGLES, 0, 6);
  }

  void drawPanel(float x, float y, float w, float h, int sw, int sh,
                 float br, float bg, float bb, float ba,
                 float er, float eg, float eb, float ea) {
    drawRect(x, y, w, h, sw, sh, br, bg, bb, ba);
    drawRect(x, y, w, 1, sw, sh, er, eg, eb, ea);
    drawRect(x, y+h-1, w, 1, sw, sh, er, eg, eb, ea);
    drawRect(x, y, 1, h, sw, sh, er, eg, eb, ea);
    drawRect(x+w-1, y, 1, h, sw, sh, er, eg, eb, ea);
  }

  float measureText(const std::string& utf8, float scale) const {
    float cx = 0.0f;
    size_t i = 0;
    while (i < utf8.size()) {
      uint32_t cp = decodeUtf8(utf8, i);
      auto it = glyphs.find(cp);
      if (it == glyphs.end()) {
        cx += 9.0f * scale;
      } else {
        cx += it->second.advance * scale;
      }
    }
    return cx;
  }

  void drawText(const std::string& utf8, float x, float y, float scale,
                int sw, int sh, float r, float g, float b, float a = 1.0f) {
    std::vector<float> buf;
    buf.reserve(utf8.size() * 24);
    float cx = x;
    float baseline = y + lineHeight * 0.78f * scale;

    size_t i = 0;
    while (i < utf8.size()) {
      uint32_t cp = decodeUtf8(utf8, i);
      auto it = glyphs.find(cp);
      if (it == glyphs.end()) {
        cx += 9.0f * scale;
        continue;
      }
      const GlyphInfo& gi = it->second;
      if (gi.w > 0 && gi.h > 0) {
        float x0 = cx + gi.bearingX * scale;
        float y0 = baseline - gi.bearingY * scale;
        float w = gi.w * scale;
        float h = gi.h * scale;
        float q[24] = {
          x0,   y0,   gi.u0, gi.v0,
          x0+w, y0,   gi.u1, gi.v0,
          x0+w, y0+h, gi.u1, gi.v1,
          x0,   y0,   gi.u0, gi.v0,
          x0+w, y0+h, gi.u1, gi.v1,
          x0,   y0+h, gi.u0, gi.v1,
        };
        buf.insert(buf.end(), q, q + 24);
      }
      cx += gi.advance * scale;
      if (buf.size() >= 24 * 240) {
        flushText(buf, sw, sh, r, g, b, a);
        buf.clear();
      }
    }
    if (!buf.empty()) flushText(buf, sw, sh, r, g, b, a);
  }

private:
  void flushText(const std::vector<float>& buf, int sw, int sh, float r, float g, float b, float a) {
    gl->glUseProgram(progText);
    gl->glUniform2f(gl->glGetUniformLocation(progText, "uScreen"), static_cast<float>(sw), static_cast<float>(sh));
    gl->glUniform4f(gl->glGetUniformLocation(progText, "uColor"), r, g, b, a);
    gl->glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, atlasTex);
    gl->glUniform1i(gl->glGetUniformLocation(progText, "uTex"), 0);
    gl->glBindVertexArray(vaoText);
    gl->glBindBuffer(GL_ARRAY_BUFFER, vboText);
    gl->glBufferSubData(GL_ARRAY_BUFFER, 0, buf.size() * sizeof(float), buf.data());
    glDrawArrays(GL_TRIANGLES, 0, static_cast<GLsizei>(buf.size() / 4));
  }

  static uint32_t decodeUtf8(const std::string& s, size_t& i) {
    uint8_t c = static_cast<uint8_t>(s[i++]);
    if (c < 0x80) return c;
    if ((c & 0xE0) == 0xC0 && i < s.size()) {
      uint32_t c2 = static_cast<uint8_t>(s[i++]);
      return ((c & 0x1F) << 6) | (c2 & 0x3F);
    }
    if ((c & 0xF0) == 0xE0 && i + 1 < s.size()) {
      uint32_t c2 = static_cast<uint8_t>(s[i++]);
      uint32_t c3 = static_cast<uint8_t>(s[i++]);
      return ((c & 0x0F) << 12) | ((c2 & 0x3F) << 6) | (c3 & 0x3F);
    }
    if ((c & 0xF8) == 0xF0 && i + 2 < s.size()) {
      uint32_t c2 = static_cast<uint8_t>(s[i++]);
      uint32_t c3 = static_cast<uint8_t>(s[i++]);
      uint32_t c4 = static_cast<uint8_t>(s[i++]);
      return ((c & 0x07) << 18) | ((c2 & 0x3F) << 12) | ((c3 & 0x3F) << 6) | (c4 & 0x3F);
    }
    return '?';
  }

  GLuint buildProgram(const char* vsSrc, const char* fsSrc) {
    auto compile = [&](GLenum type, const char* src) {
      GLuint sh = gl->glCreateShader(type);
      gl->glShaderSource(sh, 1, &src, nullptr);
      gl->glCompileShader(sh);
      return sh;
    };
    GLuint vs = compile(GL_VERTEX_SHADER, vsSrc);
    GLuint fs = compile(GL_FRAGMENT_SHADER, fsSrc);
    GLuint prog = gl->glCreateProgram();
    gl->glAttachShader(prog, vs);
    gl->glAttachShader(prog, fs);
    gl->glLinkProgram(prog);
    gl->glDeleteShader(vs);
    gl->glDeleteShader(fs);
    return prog;
  }
};
