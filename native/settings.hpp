#pragma once
// Persistent screen, display, and input settings for 128D · ГИПЕРШАХМАТЫ.
// Designed for Niri / Wayland tiling compositors with safe fallbacks.

#include <SDL2/SDL.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>

namespace chess128 {

struct ResolutionPreset {
  int w;
  int h;
  const char* label;
};

inline constexpr std::array<ResolutionPreset, 6> kResolutionPresets = {{
  {0,    0,    "АВТО (ТАЙЛИНГ)"},
  {1280, 720,  "1280×720"},
  {1440, 900,  "1440×900"},
  {1600, 900,  "1600×900"},
  {1920, 1080, "1920×1080"},
  {2560, 1440, "2560×1440"},
}};

inline constexpr std::array<int, 5> kFpsLimitPresets = {0, 60, 120, 144, 165};
inline constexpr std::array<float, 6> kUiScalePresets = {0.75f, 0.85f, 1.0f, 1.15f, 1.30f, 1.50f};
inline constexpr std::array<int, 3> kMsaaPresets = {0, 2, 4};

struct DisplaySettings {
  int windowMode = 0;      // 0: Окно (тайлинг), 1: Полный экран (borderless), 2: Эксклюзивный fullscreen
  int resIndex = 0;        // index into kResolutionPresets
  int vsync = 1;           // 1: Вкл, 0: Выкл, -1: Адапт
  int fpsLimit = 0;        // 0: Без лимита, 60, 120, 144, 165
  int fovDeg = 48;         // [40, 85], step 5
  float uiScale = 1.0f;    // kUiScalePresets
  bool rmbRelative = false;// false: drag without pointer lock (safe for Niri), true: relative lock
  float mouseSens = 1.0f;  // [0.5, 2.0], step 0.25
  int msaa = 4;            // 0, 2, 4 (applied at startup)
};

inline void clampSettings(DisplaySettings& s) {
  s.windowMode = std::clamp(s.windowMode, 0, 2);
  s.resIndex = std::clamp(s.resIndex, 0, static_cast<int>(kResolutionPresets.size()) - 1);
  if (s.vsync != 1 && s.vsync != 0 && s.vsync != -1) s.vsync = 1;
  if (std::find(kFpsLimitPresets.begin(), kFpsLimitPresets.end(), s.fpsLimit) == kFpsLimitPresets.end()) {
    s.fpsLimit = 0;
  }
  s.fovDeg = std::clamp(((s.fovDeg + 2) / 5) * 5, 40, 85);
  float bestUi = kUiScalePresets[2];
  float bestDiff = 1e9f;
  for (float v : kUiScalePresets) {
    float d = std::fabs(v - s.uiScale);
    if (d < bestDiff) { bestDiff = d; bestUi = v; }
  }
  s.uiScale = bestUi;
  s.mouseSens = std::clamp(std::round(s.mouseSens * 4.0f) * 0.25f, 0.5f, 2.0f);
  if (std::find(kMsaaPresets.begin(), kMsaaPresets.end(), s.msaa) == kMsaaPresets.end()) {
    s.msaa = 4;
  }
}

inline std::string getConfigPath() {
  if (const char* xdg = std::getenv("XDG_CONFIG_HOME"); xdg && xdg[0] != '\0') {
    return std::string(xdg) + "/chess128d.conf";
  }
  if (const char* home = std::getenv("HOME"); home && home[0] != '\0') {
    return std::string(home) + "/.config/chess128d.conf";
  }
  return "chess128d.conf";
}

inline void loadSettings(DisplaySettings& s) {
  std::ifstream in(getConfigPath());
  if (!in.is_open()) return;
  std::string line;
  while (std::getline(in, line)) {
    auto eq = line.find('=');
    if (eq == std::string::npos) continue;
    std::string k = line.substr(0, eq);
    std::string v = line.substr(eq + 1);
    try {
      if (k == "windowMode") s.windowMode = std::stoi(v);
      else if (k == "resIndex") s.resIndex = std::stoi(v);
      else if (k == "vsync") s.vsync = std::stoi(v);
      else if (k == "fpsLimit") s.fpsLimit = std::stoi(v);
      else if (k == "fovDeg") s.fovDeg = std::stoi(v);
      else if (k == "uiScale") s.uiScale = std::stof(v);
      else if (k == "rmbRelative") s.rmbRelative = (std::stoi(v) != 0);
      else if (k == "mouseSens") s.mouseSens = std::stof(v);
      else if (k == "msaa") s.msaa = std::stoi(v);
    } catch (...) {
      // Ignore malformed config entries safely
    }
  }
  clampSettings(s);
}

inline void saveSettings(const DisplaySettings& s) {
  std::string path = getConfigPath();
  std::filesystem::path p(path);
  if (p.has_parent_path()) {
    std::error_code ec;
    std::filesystem::create_directories(p.parent_path(), ec);
  }
  std::ofstream out(path, std::ios::trunc);
  if (!out.is_open()) return;
  out << "windowMode=" << s.windowMode << "\n"
      << "resIndex=" << s.resIndex << "\n"
      << "vsync=" << s.vsync << "\n"
      << "fpsLimit=" << s.fpsLimit << "\n"
      << "fovDeg=" << s.fovDeg << "\n"
      << "uiScale=" << s.uiScale << "\n"
      << "rmbRelative=" << (s.rmbRelative ? 1 : 0) << "\n"
      << "mouseSens=" << s.mouseSens << "\n"
      << "msaa=" << s.msaa << "\n";
}

inline void applyDisplaySettings(SDL_Window* win, const DisplaySettings& s) {
  if (!win) return;
  if (s.windowMode == 0) {
    SDL_SetWindowFullscreen(win, 0);
    if (s.resIndex > 0 && s.resIndex < static_cast<int>(kResolutionPresets.size())) {
      const auto& rp = kResolutionPresets[s.resIndex];
      SDL_SetWindowSize(win, rp.w, rp.h);
    }
  } else if (s.windowMode == 1) {
    SDL_SetWindowFullscreen(win, SDL_WINDOW_FULLSCREEN_DESKTOP);
  } else if (s.windowMode == 2) {
    if (s.resIndex > 0 && s.resIndex < static_cast<int>(kResolutionPresets.size())) {
      const auto& rp = kResolutionPresets[s.resIndex];
      int dispIdx = SDL_GetWindowDisplayIndex(win);
      if (dispIdx < 0) dispIdx = 0;
      SDL_DisplayMode desired{}, closest{};
      desired.w = rp.w;
      desired.h = rp.h;
      if (SDL_GetClosestDisplayMode(dispIdx, &desired, &closest) != nullptr) {
        SDL_SetWindowDisplayMode(win, &closest);
      }
    }
    SDL_SetWindowFullscreen(win, SDL_WINDOW_FULLSCREEN);
  }

  if (SDL_GL_SetSwapInterval(s.vsync) != 0 && s.vsync == -1) {
    SDL_GL_SetSwapInterval(1);
  }
}

inline const char* windowModeLabel(int mode) {
  switch (mode) {
    case 1: return "ПОЛНЫЙ ЭКРАН";
    case 2: return "ЭКСКЛЮЗИВНЫЙ";
    default: return "ОКНО (ТАЙЛИНГ)";
  }
}

inline const char* vsyncLabel(int vsync) {
  switch (vsync) {
    case 0: return "ВЫКЛ";
    case -1: return "АДАПТ";
    default: return "ВКЛ";
  }
}

} // namespace chess128
