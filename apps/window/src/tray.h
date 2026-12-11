// The UE-MCP app in the notification area (#365): which projects its menu
// lists, what the icon's tooltip says, and the command that starts the app
// with Windows. Pure, so dock-test.cpp checks it; app.cpp draws the icon and
// the menu and writes the Run value.
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "json.h"

namespace tray {

/** A project the menu offers Open Studio for: one with Studio in it, from ue-mcp's machine report. */
struct Project {
  std::string key;
  std::string uproject;
  std::string name;
  bool running = false;
};

/** The most projects the menu lists, newest opened first as the report orders them. */
constexpr size_t kMaxProjects = 12;

/**
 * The projects with Studio, in the report's order. `live` says whether a
 * project's daemon runs now; without it the report's own snapshot is used.
 */
inline std::vector<Project> projects(const std::string& reportJson, const std::function<bool(const std::string&)>& live = {}) {
  std::vector<Project> out;
  json::Value r;
  if (!json::parse(reportJson, r)) return out;
  const json::Value* list = r.get("projects");
  if (!list || !list->isArray()) return out;
  for (const json::Value& p : *list->a) {
    if (out.size() >= kMaxProjects) break;
    const json::Value* key = p.get("key");
    const json::Value* uproject = p.get("uproject");
    const json::Value* name = p.get("name");
    if (!key || !key->isString() || !uproject || !uproject->isString()) continue;
    const json::Value* ext = p.get("extensions");
    const json::Value* studio = ext ? ext->get("studio") : nullptr;
    bool hasPlugin = false;
    if (const json::Value* plugins = p.get("plugins"); plugins && plugins->isArray()) {
      for (const json::Value& x : *plugins->a) {
        const json::Value* n = x.get("name");
        if (n && n->isString() && n->s == "UE_MCP_Studio") hasPlugin = true;
      }
    }
    if (!(studio && studio->isString()) && !hasPlugin) continue;
    Project t;
    t.key = key->s;
    t.uproject = uproject->s;
    t.name = name && name->isString() ? name->s : key->s;
    if (live) t.running = live(t.key);
    else if (const json::Value* d = p.get("daemon"); d) {
      const json::Value* run = d->get("running");
      t.running = run && run->isObject();
    }
    out.push_back(t);
  }
  return out;
}

/** The icon's tooltip: the daemons running at a glance. Windows cuts it at 127 characters. */
inline std::wstring tooltip(int running) {
  if (running <= 0) return L"UE-MCP Launcher: no daemon running";
  return L"UE-MCP Launcher: " + std::to_wstring(running) + (running == 1 ? L" daemon running" : L" daemons running");
}

/** A menu line for a project: its name, and whether its daemon runs. Ampersands are doubled so the menu shows them. */
inline std::wstring label(const std::wstring& name, bool running) {
  std::wstring n;
  for (wchar_t c : name) {
    if (c == L'&') n += L'&';
    n += c;
  }
  return L"Open Studio: " + n + (running ? L" (running)" : L"");
}

/** The Run value that starts the app with Windows: to the notification area, without its window. */
inline std::wstring runCommand(const std::wstring& exe) { return L"\"" + exe + L"\" --background"; }

/** Where the Run value lives, under HKEY_CURRENT_USER, and its name. */
constexpr const wchar_t* kRunKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr const wchar_t* kRunValue = L"UE-MCP Launcher";

}  // namespace tray
