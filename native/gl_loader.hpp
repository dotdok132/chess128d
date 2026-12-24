#pragma once
// Compact OpenGL 3.3 Core function loader via SDL_GL_GetProcAddress (no GLEW/GLAD needed).

#define GL_GLEXT_PROTOTYPES 0
#include <SDL2/SDL.h>
#include <GL/gl.h>
#include <GL/glext.h>

#define GL3_FUNCS(X) \
  X(PFNGLGENVERTEXARRAYSPROC,        glGenVertexArrays) \
  X(PFNGLDELETEVERTEXARRAYSPROC,     glDeleteVertexArrays) \
  X(PFNGLBINDVERTEXARRAYPROC,        glBindVertexArray) \
  X(PFNGLGENBUFFERSPROC,             glGenBuffers) \
  X(PFNGLDELETEBUFFERSPROC,          glDeleteBuffers) \
  X(PFNGLBINDBUFFERPROC,             glBindBuffer) \
  X(PFNGLBUFFERDATAPROC,             glBufferData) \
  X(PFNGLBUFFERSUBDATAPROC,          glBufferSubData) \
  X(PFNGLENABLEVERTEXATTRIBARRAYPROC,glEnableVertexAttribArray) \
  X(PFNGLVERTEXATTRIBPOINTERPROC,    glVertexAttribPointer) \
  X(PFNGLCREATESHADERPROC,           glCreateShader) \
  X(PFNGLSHADERSOURCEPROC,           glShaderSource) \
  X(PFNGLCOMPILESHADERPROC,          glCompileShader) \
  X(PFNGLGETSHADERIVPROC,            glGetShaderiv) \
  X(PFNGLGETSHADERINFOLOGPROC,       glGetShaderInfoLog) \
  X(PFNGLDELETESHADERPROC,           glDeleteShader) \
  X(PFNGLCREATEPROGRAMPROC,          glCreateProgram) \
  X(PFNGLATTACHSHADERPROC,           glAttachShader) \
  X(PFNGLLINKPROGRAMPROC,            glLinkProgram) \
  X(PFNGLGETPROGRAMIVPROC,           glGetProgramiv) \
  X(PFNGLGETPROGRAMINFOLOGPROC,      glGetProgramInfoLog) \
  X(PFNGLDELETEPROGRAMPROC,          glDeleteProgram) \
  X(PFNGLUSEPROGRAMPROC,             glUseProgram) \
  X(PFNGLGETUNIFORMLOCATIONPROC,     glGetUniformLocation) \
  X(PFNGLUNIFORM1IPROC,              glUniform1i) \
  X(PFNGLUNIFORM1FPROC,              glUniform1f) \
  X(PFNGLUNIFORM2FPROC,              glUniform2f) \
  X(PFNGLUNIFORM3FPROC,              glUniform3f) \
  X(PFNGLUNIFORM4FPROC,              glUniform4f) \
  X(PFNGLUNIFORMMATRIX4FVPROC,       glUniformMatrix4fv) \
  X(PFNGLACTIVETEXTUREPROC,          glActiveTexture)

struct GL3 {
#define DECL_FN(type, name) type name = nullptr;
  GL3_FUNCS(DECL_FN)
#undef DECL_FN

  bool load() {
    bool ok = true;
#define LOAD_FN(type, name) \
    name = reinterpret_cast<type>(SDL_GL_GetProcAddress(#name)); \
    if (!name) ok = false;
    GL3_FUNCS(LOAD_FN)
#undef LOAD_FN
    return ok;
  }
};
