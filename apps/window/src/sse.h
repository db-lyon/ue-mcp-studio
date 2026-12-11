// A daemon's event stream (GET /v1/events, text/event-stream) read in
// pieces as they arrive: the part with no Windows calls, so
// apps/window/test/dock-test.cpp can check it. UE-MCP.exe follows each
// running daemon's stream with it to raise the project's notices (#365).
#pragma once

#include <cstdlib>
#include <functional>
#include <string>

namespace sse {

/** One event: its id (0 when it had none), its type, and its data lines joined by newlines. */
struct Event {
  long long id = 0;
  std::string type;
  std::string data;
};

/**
 * Takes the stream's bytes in any pieces and calls `on` once per complete
 * event, at the blank line that ends it. A line split across pieces waits
 * for the rest; CRLF and LF both end a line; comment lines are skipped.
 */
class Parser {
 public:
  explicit Parser(std::function<void(const Event&)> on) : on_(std::move(on)) {}

  void feed(const char* bytes, size_t n) {
    for (size_t i = 0; i < n; i++) {
      char c = bytes[i];
      if (c == '\n') {
        if (!line_.empty() && line_.back() == '\r') line_.pop_back();
        take(line_);
        line_.clear();
      } else if (line_.size() < kMaxLine) {
        line_ += c;
      }
    }
  }

  /** The newest id seen, for ?since= when the stream is opened again. */
  long long lastId() const { return lastId_; }

 private:
  // A notice is a few hundred bytes; a line past this is cut, never grown without end.
  static constexpr size_t kMaxLine = 1u << 20;

  void take(const std::string& line) {
    if (line.empty()) {
      if (hasData_ || !cur_.type.empty()) on_(cur_);
      cur_ = Event{};
      hasData_ = false;
      return;
    }
    if (line[0] == ':') return;
    size_t colon = line.find(':');
    std::string field = line.substr(0, colon);
    std::string value = colon == std::string::npos ? std::string() : line.substr(colon + 1);
    if (!value.empty() && value[0] == ' ') value.erase(0, 1);
    if (field == "event") {
      cur_.type = value;
    } else if (field == "data") {
      if (hasData_) cur_.data += '\n';
      cur_.data += value;
      hasData_ = true;
    } else if (field == "id") {
      long long id = std::atoll(value.c_str());
      cur_.id = id;
      if (id > lastId_) lastId_ = id;
    }
  }

  std::function<void(const Event&)> on_;
  std::string line_;
  Event cur_;
  bool hasData_ = false;
  long long lastId_ = 0;
};

}  // namespace sse
