// A background command run under cmd with no console: its output and its exit
// code go to files, which the page polls. Shared by studio-window's update
// (update.h) and the UE-MCP app's jobs. Pure: the hosts spawn and read files.
#pragma once

#include <cctype>
#include <cwchar>
#include <cwctype>
#include <string>
#include <vector>

namespace job {

/** `line`, its output to `out` (stderr too, unless `err` names its own file), then 0 or 1 to `exitFile`. */
inline std::wstring wrap(const std::wstring& line, const std::wstring& out, const std::wstring& exitFile, const std::wstring& err = {}) {
  // stdin is NUL: a windowless app has no stdin, and npx's child then waits on a handle that never answers.
  std::wstring redirect = err.empty() ? L" < NUL > \"" + out + L"\" 2>&1" : L" < NUL > \"" + out + L"\" 2> \"" + err + L"\"";
  return line + redirect + L" && (echo 0)> \"" + exitFile + L"\" || (echo 1)> \"" + exitFile + L"\"";
}

/** The lines of a command's output, colors and blank lines left out. */
inline std::vector<std::string> lines(const std::string& output) {
  std::vector<std::string> out;
  std::string line;
  auto flush = [&]() {
    while (!line.empty() && (line.back() == ' ' || line.back() == '\t' || line.back() == '\r')) line.pop_back();
    if (!line.empty()) out.push_back(line);
    line.clear();
  };
  for (size_t i = 0; i < output.size(); ++i) {
    char c = output[i];
    if (c == '\x1b' && i + 1 < output.size() && output[i + 1] == '[') {
      // An ANSI color: up to its final letter.
      i += 2;
      while (i < output.size() && !std::isalpha(static_cast<unsigned char>(output[i]))) ++i;
      continue;
    }
    if (c == '\n') flush();
    else line += c;
  }
  flush();
  return out;
}

/** What a failed run said: npm's own error lines when it wrote any, else its last lines. The agent's failureText. */
inline std::string failureText(const std::string& output) {
  std::vector<std::string> all = lines(output);
  std::vector<std::string> npm;
  for (const std::string& l : all) {
    std::string rest;
    if (l.rfind("npm error", 0) == 0) rest = l.substr(9);
    else if (l.rfind("npm ERR!", 0) == 0) rest = l.substr(8);
    else continue;
    if (!rest.empty() && rest[0] == ' ') rest.erase(0, 1);
    if (rest.empty() || rest.rfind("A complete log of this run", 0) == 0 || rest.find("_logs\\") != std::string::npos ||
        rest.find("_logs/") != std::string::npos) {
      continue;
    }
    npm.push_back(rest);
  }
  std::vector<std::string> pick = npm;
  if (pick.empty()) pick.assign(all.size() > 5 ? all.end() - 5 : all.begin(), all.end());
  std::string text;
  for (const std::string& l : pick) {
    if (!text.empty()) text += "\n";
    text += l;
  }
  return text.size() > 2000 ? text.substr(text.size() - 2000) : text;
}

/** Why a run failed, never empty: npm's or the command's own words, else the timeout or exit code. */
inline std::string whyFailed(const std::string& output, int code, bool timedOut, int seconds) {
  std::string text = failureText(output);
  if (!text.empty()) return text;
  if (timedOut) return "ue-mcp gave no answer within " + std::to_string(seconds) + " seconds.";
  return "ue-mcp ended with code " + std::to_string(code) + " and printed nothing.";
}

/** A project key as ue-mcp writes it: 16 lower-case hex characters. */
inline bool validKey(const std::string& key) {
  if (key.size() != 16) return false;
  for (char c : key) if (!std::isdigit(static_cast<unsigned char>(c)) && (c < 'a' || c > 'f')) return false;
  return true;
}

/** An editor consent request's id as ue-mcp makes them: "r-" and up to 16 lowercase hex digits. */
inline bool validRequestId(const std::string& id) {
  if (id.size() < 3 || id.size() > 18 || id.compare(0, 2, "r-") != 0) return false;
  for (size_t i = 2; i < id.size(); i++) {
    char c = id[i];
    if (!std::isdigit(static_cast<unsigned char>(c)) && (c < 'a' || c > 'f')) return false;
  }
  return true;
}

/** A paired device's or a pairing approval's id as Studio makes them: base64url, 8 to 64 characters. */
inline bool validRemoteId(const std::string& id) {
  if (id.size() < 8 || id.size() > 64) return false;
  for (char c : id) {
    if (!std::isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_') return false;
  }
  return true;
}

/** `path` is `prefix` followed by a remote id and nothing else. */
inline bool remoteIdPath(const std::string& path, const std::string& prefix) {
  return path.size() > prefix.size() && path.compare(0, prefix.size(), prefix) == 0 && validRemoteId(path.substr(prefix.size()));
}

/**
 * The daemon calls the app may make for its page, and nothing else: the
 * health and update checks, Studio's window, the daemon's editor launch and
 * rebuild, denying the consent request a held rebuild opened, and remote
 * control's machine-wide parts (#366): its status, the paired devices and
 * revoking one, a pairing code, and allowing or denying a device that
 * scanned it. The PIN lock and turning remote control on stay in Studio.
 * For the project's notices (#365): its notification settings and this
 * computer's, reporting what was done with a notice, and Allow or Deny on
 * an approval's notification.
 */
inline bool approvalPath(const std::string& path) {
  const std::string prefix = "/v1/ext/studio/sessions/", middle = "/approvals/";
  if (path.size() <= prefix.size() || path.compare(0, prefix.size(), prefix) != 0) return false;
  size_t at = path.find(middle, prefix.size());
  return at != std::string::npos && validRemoteId(path.substr(prefix.size(), at - prefix.size())) && validRemoteId(path.substr(at + middle.size()));
}

inline bool allowed(const std::string& method, const std::string& path) {
  if (method == "GET") {
    return path == "/v1/health" || path == "/v1/update" || path == "/v1/update?channel=latest" || path == "/v1/update?channel=beta" ||
           path == "/v1/ext/studio/updates" || path == "/v1/ext/studio/remote/available" || path == "/v1/ext/studio/remote/status" ||
           path == "/v1/ext/studio/remote/browsers" || path == "/v1/ext/studio/remote/approvals" ||
           path == "/v1/ext/studio/notifications" || path == "/v1/ext/studio/notifications/desktop";
  }
  if (method == "DELETE") return remoteIdPath(path, "/v1/ext/studio/remote/browsers/");
  if (method == "POST") {
    if (path == "/v1/ext/studio/window" || path == "/v1/editor/start" || path == "/v1/editor/rebuild" || path == "/v1/ext/studio/remote/pair") return true;
    if (path == "/v1/ext/studio/notifications/delivery" || approvalPath(path)) return true;
    if (remoteIdPath(path, "/v1/ext/studio/remote/approvals/")) return true;
    const std::string prefix = "/v1/disruptions/", suffix = "/deny";
    if (path.size() > prefix.size() + suffix.size() && path.compare(0, prefix.size(), prefix) == 0 &&
        path.compare(path.size() - suffix.size(), suffix.size(), suffix) == 0) {
      return validRequestId(path.substr(prefix.size(), path.size() - prefix.size() - suffix.size()));
    }
  }
  return false;
}

/**
 * The file a package spec names on this computer, or "" for a registry spec:
 * a file: spec, a path with a drive or that starts with a slash or a dot, or
 * a .tgz tarball. Used to check UE_MCP_APP_PACKAGE before npx is handed it.
 */
inline std::wstring localPackagePath(const std::wstring& spec) {
  std::wstring p = spec;
  if (p.empty()) return L"";
  if (p.compare(0, 5, L"file:") == 0) return p.substr(5);
  auto ends = [&](const wchar_t* s) {
    size_t n = wcslen(s);
    return p.size() >= n && _wcsicmp(p.c_str() + p.size() - n, s) == 0;
  };
  bool drive = p.size() >= 3 && iswalpha(p[0]) && p[1] == L':' && (p[2] == L'\\' || p[2] == L'/');
  if (drive || p[0] == L'\\' || p[0] == L'/' || p[0] == L'.' || ends(L".tgz") || ends(L".tar.gz")) return p;
  return L"";
}

/** The ue-mcp npm spec to run: the exact version once known, else the channel's tag. */
inline std::wstring spec(const std::wstring& tag, const std::wstring& exact) {
  return L"ue-mcp@" + (exact.empty() ? tag : exact);
}

/**
 * A ue-mcp command through npx: every ue-mcp run through npx in the window and
 * the app is built here, so each has the same flags. --package takes a
 * registry spec or a local tarball alike. --min-release-age=0 lifts the
 * user's npm release-age gate for ue-mcp's own release, which npx applies even
 * to an excluded package (npm/cli#9765, ue-mcp#1510), as the agent's npxArgs
 * does; without it a release days old fails with ETARGET. No --prefer-offline:
 * the spec is an exact version, and an offline-first npx trusts a cached
 * package list from before that version was published and fails with ETARGET
 * on its first day. npm revalidates the cached list (a 304 when nothing
 * changed) instead.
 */
inline std::wstring npx(const std::wstring& npxCmd, const std::wstring& packageSpec, const std::wstring& args) {
  return L"\"" + npxCmd + L"\" -y --min-release-age=0 --package=" + packageSpec + L" ue-mcp " + args;
}

}  // namespace job
