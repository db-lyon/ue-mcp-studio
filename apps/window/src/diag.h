// A project's health in the UE-MCP app (#367): reading Unreal's crash report
// for its message, keeping the daemon's token out of a diagnostics bundle,
// and naming the bundle. Pure, so dock-test.cpp checks it.
#pragma once

#include <string>

#include "json.h"

namespace diag {

/** The text between <ErrorMessage> and its end tag in a CrashContext.runtime-xml, entities decoded, trimmed to one line. */
inline std::string crashMessage(const std::string& xml) {
  const std::string open = "<ErrorMessage>", close = "</ErrorMessage>";
  size_t a = xml.find(open);
  if (a == std::string::npos) return "";
  a += open.size();
  size_t b = xml.find(close, a);
  if (b == std::string::npos) return "";
  std::string raw = xml.substr(a, b - a), out;
  for (size_t i = 0; i < raw.size(); ++i) {
    if (raw[i] == '&') {
      static const std::pair<const char*, char> ents[] = {{"&amp;", '&'}, {"&lt;", '<'}, {"&gt;", '>'}, {"&quot;", '"'}, {"&apos;", '\''}};
      bool done = false;
      for (auto& [e, c] : ents) {
        size_t n = std::char_traits<char>::length(e);
        if (raw.compare(i, n, e) == 0) {
          out += c;
          i += n - 1;
          done = true;
          break;
        }
      }
      if (!done) out += '&';
    } else if (raw[i] == '\r' || raw[i] == '\n' || raw[i] == '\t' || raw[i] == ' ') {
      if (!out.empty() && out.back() != ' ') out += ' ';
    } else {
      out += raw[i];
    }
  }
  while (!out.empty() && out.back() == ' ') out.pop_back();
  size_t start = out.find_first_not_of(' ');
  out = start == std::string::npos ? "" : out.substr(start);
  if (out.size() > 400) out = out.substr(0, 400) + "...";
  return out;
}

/** A daemon discovery record with its bearer token replaced, so a bundle sent with a bug report cannot drive the daemon. */
inline std::string withoutToken(const std::string& discovery) {
  json::Value v;
  if (!json::parse(discovery, v) || !v.isObject()) return "{}";
  if (v.get("token")) v.set("token", json::Value::str("[REDACTED]"));
  std::string out;
  json::write(v, out, 0, true);
  return out;
}

/** studio-diagnostics-Vale-20261211-013000.zip: the project's name kept to letters, digits, dash and underscore. */
inline std::wstring bundleName(const std::wstring& project, int y, int mo, int d, int h, int mi, int s) {
  std::wstring name;
  for (wchar_t c : project) name += (iswalnum(c) || c == L'-' || c == L'_') ? c : L'_';
  if (name.empty()) name = L"project";
  wchar_t stamp[32];
  swprintf(stamp, 32, L"%04d%02d%02d-%02d%02d%02d", y, mo, d, h, mi, s);
  return L"ue-mcp-diagnostics-" + name + L"-" + stamp + L".zip";
}

}  // namespace diag
