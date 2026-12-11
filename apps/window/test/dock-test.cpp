// Unit tests for dock.h (the shared-memory protocol and where the window goes),
// location.h, connection.h, update.h, toast.h, input.h and channel.h.
// Built beside studio-window.exe; apps/window/test/dock.test.ts runs it.
// Prints "ok <name>" or "FAIL <name>: <what>" per case and exits non-zero on a failure.

#include <cstdio>
#include <map>
#include <vector>

#include "../src/channel.h"
#include "../src/connection.h"
#include "../src/diag.h"
#include "../src/dock.h"
#include "../src/ide.h"
#include "../src/input.h"
#include "../src/job.h"
#include "../src/location.h"
#include "../src/sse.h"
#include "../src/toast.h"
#include "../src/tray.h"
#include "../src/uemcpinstall.h"
#include "../src/uemcpspec.h"
#include "../src/update.h"
#include "../src/watch.h"

namespace {

int failures = 0;
const char* current = "";
bool currentFailed = false;

#define CHECK(cond)                                                   \
  do {                                                                \
    if (!(cond)) {                                                    \
      std::printf("FAIL %s: %s (line %d)\n", current, #cond, __LINE__); \
      currentFailed = true;                                           \
    }                                                                 \
  } while (0)

template <class F>
void test(const char* name, F body) {
  current = name;
  currentFailed = false;
  body();
  if (currentFailed) ++failures;
  else std::printf("ok %s\n", name);
}

struct Block {
  alignas(8) uint8_t bytes[dock::kSize] = {};
  volatile uint8_t* m() { return bytes; }
};

dock::Report sample() {
  dock::Report r;
  r.pid = 4242;
  r.host = 0x1234abcdULL;
  r.x = 10;
  r.y = 40;
  r.w = 800;
  r.h = 600;
  r.flags = dock::kOpen | dock::kVisible;
  r.frame = 7;
  return r;
}

dock::Host host(long x = 100, long y = 200) {
  dock::Host h;
  h.exists = true;
  h.visible = true;
  h.originX = x;
  h.originY = y;
  return h;
}

/** A z-order, top first; prev() walks up it. */
struct ZOrder {
  std::vector<uintptr_t> order;
  std::map<uintptr_t, bool> topmost;
  uintptr_t prev(uintptr_t w) const {
    for (size_t i = 0; i < order.size(); ++i) if (order[i] == w) return i ? order[i - 1] : 0;
    return 0;
  }
  uintptr_t slot(uintptr_t host, uintptr_t self) const {
    return dock::slotAbove(host, self, [&](uintptr_t w) { return prev(w); }, [&](uintptr_t w) { return topmost.count(w) ? topmost.at(w) : false; });
  }
  bool inSlot(uintptr_t s, uintptr_t self) const {
    return dock::inSlot(s, self, [&](uintptr_t w) { return prev(w); }, [&](uintptr_t w) { return topmost.count(w) ? topmost.at(w) : false; });
  }
};

}  // namespace

int main() {
  test("a daemon's event stream is read in any pieces, one call per event (#365)", [] {
    std::vector<sse::Event> got;
    sse::Parser p([&](const sse::Event& e) { got.push_back(e); });
    const std::string stream =
        "event: daemon.gap\ndata: {}\n\n"
        ": a comment\r\n"
        "id: 41\r\nevent: studio.notify\r\ndata: {\"id\":\"n1\",\r\ndata: \"kind\":\"turn.finished\"}\r\n\r\n"
        "id: 42\nevent: editor.connected\ndata: {}\n\n"
        "id: 43\nevent: studio.notify\ndata: {\"id\":\"n2\"}\n";
    // One byte at a time: an event is only handed on at the blank line that ends it.
    for (char c : stream) p.feed(&c, 1);
    CHECK(got.size() == 3);
    CHECK(got[0].type == "daemon.gap" && got[0].id == 0 && got[0].data == "{}");
    CHECK(got[1].type == "studio.notify" && got[1].id == 41 && got[1].data == "{\"id\":\"n1\",\n\"kind\":\"turn.finished\"}");
    CHECK(got[2].type == "editor.connected" && got[2].id == 42);
    CHECK(p.lastId() == 43);
    p.feed("\n", 1);
    CHECK(got.size() == 4 && got[3].data == "{\"id\":\"n2\"}");
  });

  test("a crash report's message is read, decoded and kept to one line (#367)", [] {
    CHECK(diag::crashMessage("<FGenericCrashContext><RuntimeProperties><ErrorMessage>Assertion failed: Ptr != nullptr &amp;&amp; x &lt; 3\r\n  [File:Foo.cpp]</ErrorMessage></RuntimeProperties></FGenericCrashContext>") ==
          "Assertion failed: Ptr != nullptr && x < 3 [File:Foo.cpp]");
    CHECK(diag::crashMessage("<ErrorMessage></ErrorMessage>").empty());
    CHECK(diag::crashMessage("no message here").empty());
    CHECK(diag::crashMessage("<ErrorMessage>" + std::string(500, 'x') + "</ErrorMessage>").size() == 403);
  });

  test("a diagnostics bundle never carries the daemon's token, and is named for the project (#367)", [] {
    std::string out = diag::withoutToken(R"({"pid":12,"port":41001,"token":"0123abcd","version":"1.4.13"})");
    CHECK(out.find("0123abcd") == std::string::npos);
    CHECK(out.find("[REDACTED]") != std::string::npos);
    CHECK(out.find("41001") != std::string::npos);
    CHECK(diag::withoutToken("not json") == "{}");
    CHECK(diag::bundleName(L"Vale", 2026, 12, 11, 1, 2, 3) == L"ue-mcp-diagnostics-Vale-20261211-010203.zip");
    CHECK(diag::bundleName(L"My Game!", 2026, 1, 2, 3, 4, 5) == L"ue-mcp-diagnostics-My_Game_-20260102-030405.zip");
  });

  test("the tray menu lists the projects with Studio, with whether each daemon runs (#365)", [] {
    const std::string report =
        R"({"version":1,"projects":[)"
        R"({"key":"a","name":"Vale","uproject":"C:/P/Vale/Vale.uproject","extensions":{"studio":"0.1.45"},"plugins":[],"daemon":{"running":{"pid":1}}},)"
        R"({"key":"b","name":"Bare","uproject":"C:/P/Bare/Bare.uproject","extensions":{},"plugins":[],"daemon":{"running":null}},)"
        R"({"key":"c","name":"Plug & Play","uproject":"C:/P/C/C.uproject","extensions":{},"plugins":[{"name":"UE_MCP_Studio","version":"0.1.8"}],"daemon":{"running":null}},)"
        R"({"name":"NoKey","uproject":"x"})"
        R"(]})";
    auto list = tray::projects(report);
    CHECK(list.size() == 2);
    CHECK(list.size() == 2 && list[0].key == "a" && list[0].running && list[0].uproject == "C:/P/Vale/Vale.uproject");
    CHECK(list.size() == 2 && list[1].name == "Plug & Play" && !list[1].running);
    auto live = tray::projects(report, [](const std::string& k) { return k == "c"; });
    CHECK(live.size() == 2 && !live[0].running && live[1].running);
    CHECK(tray::projects("not json").empty());
    CHECK(tray::label(L"Plug & Play", true) == L"Open Studio: Plug && Play (running)");
    CHECK(tray::label(L"Vale", false) == L"Open Studio: Vale");
  });

  test("the tray tooltip counts the daemons, and the Run value starts the app hidden (#365)", [] {
    CHECK(tray::tooltip(0) == L"UE-MCP Launcher: no daemon running");
    CHECK(tray::tooltip(1) == L"UE-MCP Launcher: 1 daemon running");
    CHECK(tray::tooltip(3) == L"UE-MCP Launcher: 3 daemons running");
    CHECK(tray::runCommand(L"C:\\Users\\d\\AppData\\Local\\Programs\\UE-MCP\\UE-MCP.exe") == L"\"C:\\Users\\d\\AppData\\Local\\Programs\\UE-MCP\\UE-MCP.exe\" --background");
  });

  test("an empty block has no report", [] {
    Block b;
    dock::Report r;
    CHECK(!dock::readReport(b.m(), dock::kSize, r));
  });

  test("a stamped block the plugin never wrote has no report", [] {
    Block b;
    dock::init(b.m());
    dock::Report r;
    CHECK(!dock::readReport(b.m(), dock::kSize, r));
  });

  test("a report round-trips through the layout", [] {
    Block b;
    dock::init(b.m());
    dock::writeReport(b.m(), sample());
    dock::Report r;
    CHECK(dock::readReport(b.m(), dock::kSize, r));
    CHECK(r.pid == 4242 && r.host == 0x1234abcdULL && r.x == 10 && r.y == 40 && r.w == 800 && r.h == 600);
    CHECK(r.flags == (dock::kOpen | dock::kVisible) && r.frame == 7);
    CHECK(dock::load32(b.m(), dock::kOffPluginSeq) == 2);
  });

  test("the fields sit at the documented offsets", [] {
    Block b;
    dock::init(b.m());
    dock::Report s = sample();
    s.x = -5;
    dock::writeReport(b.m(), s);
    CHECK(dock::load32(b.m(), 0) == 0x4B434453);
    CHECK(dock::load32(b.m(), 4) == 1);
    CHECK(dock::load32(b.m(), 12) == 4242);
    CHECK(dock::load64(b.m(), 16) == 0x1234abcdULL);
    CHECK((int32_t)dock::load32(b.m(), 24) == -5);
    CHECK(dock::load32(b.m(), 36) == 600);
    CHECK(dock::load32(b.m(), 40) == 3);
  });

  test("a write in progress is not read", [] {
    Block b;
    dock::init(b.m());
    dock::writeReport(b.m(), sample());
    dock::store32(b.m(), dock::kOffPluginSeq, 3);
    dock::Report r;
    CHECK(!dock::readReport(b.m(), dock::kSize, r));
  });

  test("another layout or a short block is refused", [] {
    Block b;
    dock::init(b.m());
    dock::writeReport(b.m(), sample());
    dock::Report r;
    CHECK(!dock::readReport(b.m(), 64, r));
    dock::store32(b.m(), dock::kOffLayout, 2);
    CHECK(!dock::readReport(b.m(), dock::kSize, r));
    dock::store32(b.m(), dock::kOffLayout, 1);
    dock::store32(b.m(), dock::kOffMagic, 0xdeadbeef);
    CHECK(!dock::readReport(b.m(), dock::kSize, r));
  });

  test("init leaves a stamped block and its report alone", [] {
    Block b;
    dock::init(b.m());
    dock::writeReport(b.m(), sample());
    dock::init(b.m());
    dock::Report r;
    CHECK(dock::readReport(b.m(), dock::kSize, r) && r.w == 800);
  });

  test("the studio section round-trips apart from the report", [] {
    Block b;
    dock::init(b.m());
    dock::writeReport(b.m(), sample());
    dock::StudioSection s;
    s.pid = 99;
    s.mode = dock::Mode::Docked;
    s.requestSeq = 5;
    s.request = dock::Request::OpenTab;
    dock::writeStudio(b.m(), s);
    dock::StudioSection got;
    CHECK(dock::readStudio(b.m(), dock::kSize, got));
    CHECK(got.pid == 99 && got.mode == dock::Mode::Docked && got.requestSeq == 5 && got.request == dock::Request::OpenTab);
    dock::Report r;
    CHECK(dock::readReport(b.m(), dock::kSize, r) && r.pid == 4242);
  });

  test("the saved mode parses", [] {
    CHECK(dock::parseMode("docked") == dock::Mode::Docked);
    CHECK(dock::parseMode(" window\r\n") == dock::Mode::Window);
    CHECK(dock::parseMode("") == dock::Mode::None);
    CHECK(dock::parseMode("dock") == dock::Mode::None);
  });

  test("window mode is a window whatever the dock says", [] {
    dock::Placement p = dock::place(dock::Mode::Window, true, sample(), true, host());
    CHECK(p.show == dock::Show::Window);
  });

  test("docked over the tab, at the host's client origin plus the report", [] {
    dock::Placement p = dock::place(dock::Mode::Docked, true, sample(), true, host(100, 200));
    CHECK(p.show == dock::Show::Docked);
    CHECK(p.x == 110 && p.y == 240 && p.w == 800 && p.h == 600);
  });

  test("the host moving moves the window without a new report", [] {
    dock::Placement p = dock::place(dock::Mode::Docked, true, sample(), true, host(-1900, 50));
    CHECK(p.x == -1890 && p.y == 90);
  });

  test("docked with no live dock is a window: an older plugin, or the editor gone", [] {
    CHECK(dock::place(dock::Mode::Docked, false, dock::Report(), false, dock::Host()).show == dock::Show::Window);
    CHECK(dock::place(dock::Mode::Docked, true, sample(), false, host()).show == dock::Show::Window);
    CHECK(!dock::canDock(true, false) && !dock::canDock(false, true) && dock::canDock(true, true));
  });

  test("hidden while the tab is closed, behind another tab, or empty", [] {
    dock::Report r = sample();
    r.flags = 0;
    CHECK(dock::place(dock::Mode::Docked, true, r, true, host()).show == dock::Show::Hidden);
    r.flags = dock::kOpen;
    CHECK(dock::place(dock::Mode::Docked, true, r, true, host()).show == dock::Show::Hidden);
    r = sample();
    r.w = 0;
    CHECK(dock::place(dock::Mode::Docked, true, r, true, host()).show == dock::Show::Hidden);
  });

  test("hidden while the host is minimized; a window while it is hidden or gone, as an editor shuts down", [] {
    dock::Host h = host();
    h.iconic = true;
    CHECK(dock::place(dock::Mode::Docked, true, sample(), true, h).show == dock::Show::Hidden);
    h = host();
    h.visible = false;
    CHECK(dock::place(dock::Mode::Docked, true, sample(), true, h).show == dock::Show::Window);
    CHECK(dock::place(dock::Mode::Docked, true, sample(), true, dock::Host()).show == dock::Show::Window);
    // The plugin's last report on exit: no tab, no host.
    CHECK(dock::place(dock::Mode::Docked, true, dock::Report(), true, dock::Host()).show == dock::Show::Window);
  });

  test("hidden while the host is on another virtual desktop", [] {
    dock::Host h = host();
    h.elsewhere = true;
    CHECK(dock::place(dock::Mode::Docked, true, sample(), true, h).show == dock::Show::Hidden);
    CHECK(dock::place(dock::Mode::Window, true, sample(), true, h).show == dock::Show::Window);
  });

  test("an editor coming back stays a window until it shows the tab, then follows it", [] {
    dock::Report r = sample();
    r.flags = dock::kOpen;
    CHECK(dock::place(dock::Mode::Docked, true, r, true, dock::Host(), false).show == dock::Show::Window);
    CHECK(dock::place(dock::Mode::Docked, true, r, true, host(), false).show == dock::Show::Window);
    CHECK(dock::place(dock::Mode::Docked, true, sample(), true, host(), false).show == dock::Show::Docked);
    CHECK(dock::place(dock::Mode::Docked, true, r, true, host(), true).show == dock::Show::Hidden);
  });

  test("an overlay does not hide the window: the editor's popups stack above it", [] {
    dock::Report r = sample();
    r.flags |= dock::kOverlay;
    CHECK(dock::place(dock::Mode::Docked, true, r, true, host()).show == dock::Show::Docked);
  });

  test("cutouts round-trip at the documented offsets, under the plugin's seq", [] {
    Block b;
    dock::init(b.m());
    dock::Report s = sample();
    s.flags |= dock::kCutouts;
    s.cutoutCount = 2;
    s.cutouts[0] = {0, 400, 800, 200};
    s.cutouts[1] = {-30, -5, 60, 40};
    dock::writeReport(b.m(), s);
    static_assert(dock::kMaxCutouts == 10, "ten cutouts fit after the studio section");
    CHECK(dock::load32(b.m(), 48) == 2);
    CHECK(dock::load32(b.m(), 96 + 4) == 400 && dock::load32(b.m(), 96 + 8) == 800);
    CHECK((int32_t)dock::load32(b.m(), 112) == -30);
    dock::Report r;
    CHECK(dock::readReport(b.m(), dock::kSize, r));
    CHECK(r.cutoutCount == 2 && r.cutouts[0] == s.cutouts[0] && r.cutouts[1] == s.cutouts[1]);
    // The studio section in between is untouched.
    CHECK(dock::load32(b.m(), dock::kOffStudioSeq) == 0);
  });

  test("a report without kCutouts carries none, whatever an earlier writer left in the block", [] {
    Block b;
    dock::init(b.m());
    dock::Report s = sample();
    s.flags |= dock::kCutouts;
    s.cutoutCount = 1;
    s.cutouts[0] = {0, 0, 100, 100};
    dock::writeReport(b.m(), s);
    // An older plugin's write: flags without the bit, the count left as it was.
    dock::store32(b.m(), dock::kOffFlags, dock::kOpen | dock::kVisible);
    dock::Report r;
    CHECK(dock::readReport(b.m(), dock::kSize, r) && r.cutoutCount == 0);
    CHECK(dock::cutouts(r, 800, 600).empty());
  });

  test("a count past the limit is held to it", [] {
    Block b;
    dock::init(b.m());
    dock::Report s = sample();
    s.flags |= dock::kCutouts;
    dock::writeReport(b.m(), s);
    dock::store32(b.m(), dock::kOffCutoutCount, 999);
    dock::Report r;
    CHECK(dock::readReport(b.m(), dock::kSize, r) && r.cutoutCount == dock::kMaxCutouts);
  });

  test("cutouts are clipped to the window and the empty ones dropped", [] {
    dock::Report r = sample();
    r.flags |= dock::kCutouts;
    r.cutoutCount = 4;
    r.cutouts[0] = {-100, 350, 2000, 400};  // a drawer wider than the tab, past its bottom
    r.cutouts[1] = {790, 10, 50, 20};       // a menu over the right edge
    r.cutouts[2] = {900, 10, 50, 20};       // beside the tab
    r.cutouts[3] = {10, 10, 0, 20};         // empty
    std::vector<dock::Rect> c = dock::cutouts(r, 800, 600);
    CHECK(c.size() == 2);
    CHECK(c[0] == (dock::Rect{0, 350, 800, 250}));
    CHECK(c[1] == (dock::Rect{790, 10, 10, 20}));
    r.cutoutCount = 0;
    CHECK(dock::cutouts(r, 800, 600).empty());
    r.cutoutCount = 1;
    CHECK(dock::cutouts(r, 0, 600).empty());
  });

  test("Studio shows everywhere but the cutouts, where the editor does", [] {
    std::vector<dock::Rect> c = {{0, 350, 800, 250}, {790, 10, 10, 20}};
    CHECK(dock::showsStudio(c, 800, 600, 400, 100));
    CHECK(!dock::showsStudio(c, 800, 600, 400, 350));
    CHECK(dock::showsStudio(c, 800, 600, 400, 349));
    CHECK(!dock::showsStudio(c, 800, 600, 795, 15));
    CHECK(dock::showsStudio(c, 800, 600, 789, 15));
    CHECK(!dock::showsStudio(c, 800, 600, 800, 15));
    CHECK(dock::showsStudio({}, 800, 600, 0, 0));
  });

  test("cutouts are physical pixels at any scale: a drawer on a 150% monitor", [] {
    // A 1200x900 logical tab on a 150% monitor is 1800x1350 physical; the plugin reports
    // physical rects and the window is placed in physical pixels, so nothing is scaled.
    dock::Report r = sample();
    r.w = 1800;
    r.h = 1350;
    r.flags |= dock::kCutouts;
    r.cutoutCount = 1;
    r.cutouts[0] = {-450, 900, 3000, 600};  // the drawer: 300 logical left of the tab, 600 logical tall from y 600
    std::vector<dock::Rect> c = dock::cutouts(r, r.w, r.h);
    CHECK(c.size() == 1 && c[0] == (dock::Rect{0, 900, 1800, 450}));
    CHECK(!dock::showsStudio(c, r.w, r.h, 1799, 1349));
    CHECK(dock::showsStudio(c, r.w, r.h, 1799, 899));
    dock::Placement p = dock::place(dock::Mode::Docked, true, r, true, host(-2880, 0));
    CHECK(p.w == 1800 && p.h == 1350 && p.x == -2870);
  });

  test("the slot is directly above the host, under the editor's menu", [] {
    ZOrder z;
    z.order = {50, 30, 10};  // the editor's menu, the host, Studio below it
    uintptr_t s = z.slot(30, 10);
    CHECK(s == 50);
    CHECK(!z.inSlot(s, 10));
    z.order = {50, 10, 30};
    CHECK(z.slot(30, 10) == 50 && z.inSlot(50, 10));
  });

  test("the slot is the top when the host is on top", [] {
    ZOrder z;
    z.order = {30, 10};
    CHECK(z.slot(30, 10) == 0 && !z.inSlot(0, 10));
    z.order = {10, 30};
    CHECK(z.slot(30, 10) == 0 && z.inSlot(0, 10));
  });

  test("a topmost window above the host does not pull Studio into the topmost band", [] {
    ZOrder z;
    z.order = {70, 30, 10};
    z.topmost[70] = true;
    CHECK(z.slot(30, 10) == 0);
    z.order = {70, 10, 30};
    CHECK(z.inSlot(0, 10));
  });

  test("an unrelated window over the editor stays over Studio", [] {
    ZOrder z;
    z.order = {80, 30, 10};  // another app in front of the editor
    CHECK(z.slot(30, 10) == 80);
    z.order = {80, 10, 30};
    CHECK(z.inSlot(80, 10));
  });

  test("topmost while the editor or Studio is in front, not under an editor popup or behind another app", [] {
    CHECK(dock::wantTopmost(true, dock::kOpen | dock::kVisible));
    CHECK(!dock::wantTopmost(true, dock::kOpen | dock::kVisible | dock::kOverlay));
    CHECK(!dock::wantTopmost(false, dock::kOpen | dock::kVisible));
  });

  test("the panel's location carries to a new address", [] {
    CHECK(location::fragmentOf(L"http://127.0.0.1:5/ui/?token=ab#/chat/s-1") == L"#/chat/s-1");
    CHECK(location::fragmentOf(L"http://127.0.0.1:5/ui/") == L"");
    CHECK(location::withFragment(L"http://127.0.0.1:9/ui/?token=cd", L"#/chat/s-1") == L"http://127.0.0.1:9/ui/?token=cd#/chat/s-1");
    CHECK(location::withFragment(L"http://127.0.0.1:9/ui/#/flows", L"#/settings/project") == L"http://127.0.0.1:9/ui/#/settings/project");
    CHECK(location::withFragment(L"http://127.0.0.1:9/ui/", L"") == L"http://127.0.0.1:9/ui/");
  });

  test("a fragment that is not the panel's is not carried", [] {
    CHECK(location::safeFragment(L"#/chat/614e0ba1-1942"));
    CHECK(!location::safeFragment(L"#/chat/<script>"));
    CHECK(!location::safeFragment(L"/chat/x"));
    CHECK(!location::safeFragment(L"#/chat/a b"));
    CHECK(location::withFragment(L"http://h/ui/", L"#\"evil") == L"http://h/ui/");
  });

  // connection.h: the local page's states while no page from ue-mcp is loaded.
  auto none = [] { return conn::Facts(); };
  auto live = [](const char* token) {
    conn::Facts f;
    f.live = true;
    f.token = token;
    return f;
  };

  test("no daemon waits for one the editor may be starting, then starts it", [&] {
    conn::State s = conn::begin(none(), 1000);
    CHECK(s.phase == conn::Phase::Waiting && s.why == "ue-mcp is not running");
    CHECK(conn::headline(s, 1000) == "Connecting to ue-mcp");
    CHECK(conn::tick(s, none(), 1000 + conn::kWaitMs - 1) == conn::Effect::None);
    CHECK(conn::tick(s, none(), 1000 + conn::kWaitMs) == conn::Effect::Start);
    CHECK(s.phase == conn::Phase::Starting && s.attempt == 1 && s.launched);
    CHECK(conn::headline(s, 1000 + conn::kWaitMs) == "Starting ue-mcp (attempt 1 of 3)");
  });

  test("a crashed daemon is said so and started again at once", [&] {
    conn::Facts f;
    f.stale = true;
    conn::State s = conn::begin(f, 0);
    CHECK(s.why == "ue-mcp stopped unexpectedly");
    CHECK(conn::tick(s, f, conn::kCrashWaitMs) == conn::Effect::Start);
  });

  test("an update's restart waits for the successor and starts nothing", [&] {
    conn::Facts f;
    f.updating = true;
    conn::State s = conn::begin(f, 0);
    CHECK(s.phase == conn::Phase::Restarting);
    CHECK(conn::headline(s, 0) == "ue-mcp is restarting for an update");
    CHECK(conn::tick(s, f, conn::kUpdateWaitMs - 1) == conn::Effect::None);
    CHECK(conn::tick(s, live("ab"), conn::kUpdateWaitMs - 1) == conn::Effect::Load);
    CHECK(s.phase == conn::Phase::Loading);
  });

  test("an update that starts while waiting turns the wait into a restart", [&] {
    conn::State s = conn::begin(none(), 0);
    conn::Facts f;
    f.updating = true;
    CHECK(conn::tick(s, f, conn::kWaitMs) == conn::Effect::None);
    CHECK(s.phase == conn::Phase::Restarting && s.deadline == conn::kWaitMs + conn::kUpdateWaitMs);
  });

  test("starting retries with backoff, then needs you", [&] {
    conn::State s = conn::begin(none(), 0);
    conn::Ms t = conn::kWaitMs;
    CHECK(conn::tick(s, none(), t) == conn::Effect::Start);
    conn::started(s, true, false, "", t);
    t += conn::kAttemptMs;
    CHECK(conn::tick(s, none(), t) == conn::Effect::None);
    CHECK(s.attempt == 2 && !s.launched && s.failure.find("did not answer within 45 seconds") != std::string::npos);
    CHECK(conn::headline(s, t) == "Starting ue-mcp again in 5s (attempt 2 of 3)");
    CHECK(conn::tick(s, none(), t + conn::kBackoffMs[0] - 1) == conn::Effect::None);
    t += conn::kBackoffMs[0];
    CHECK(conn::tick(s, none(), t) == conn::Effect::Start);
    conn::started(s, false, false, "npx could not be started", t);
    CHECK(s.attempt == 3 && !s.launched && s.failure == "The start command did not run: npx could not be started.");
    t += conn::kBackoffMs[1];
    CHECK(conn::tick(s, none(), t) == conn::Effect::Start);
    t += conn::kAttemptMs;
    CHECK(conn::tick(s, none(), t) == conn::Effect::None);
    CHECK(s.phase == conn::Phase::NeedsYou);
    CHECK(s.failure.rfind("ue-mcp did not start after 3 attempts.", 0) == 0);
    CHECK(conn::headline(s, t) == "ue-mcp is not running");
    CHECK(s.failure.find("Studio tries again every minute.") != std::string::npos);
    CHECK(conn::tick(s, none(), t + conn::kNeedsYouRetryMs - 1) == conn::Effect::None);
    // Needs you keeps trying on its own: a new round once the slow wait ends.
    conn::State later = s;
    CHECK(conn::tick(later, none(), t + conn::kNeedsYouRetryMs) == conn::Effect::Start);
    CHECK(later.phase == conn::Phase::Starting && later.attempt == 1 && later.launched);
    CHECK(conn::retry(s, none(), t + 1) == conn::Effect::Start);
    CHECK(s.phase == conn::Phase::Starting && s.attempt == 1 && s.launched);
  });

  test("missing Node.js needs you at once", [&] {
    conn::State s = conn::begin(none(), 0);
    conn::tick(s, none(), conn::kWaitMs);
    conn::started(s, false, true, "Node.js was not found", conn::kWaitMs);
    CHECK(s.phase == conn::Phase::NeedsYou && s.noNode);
  });

  test("a live daemon loads, and a page that does not load is retried, then needs you", [&] {
    conn::State s = conn::begin(none(), 0);
    CHECK(conn::tick(s, live("ab"), 10) == conn::Effect::Load);
    conn::loadFailed(s, "ue-mcp answered HTTP 503, it has no Studio page installed", 20);
    CHECK(s.phase == conn::Phase::Loading && s.loads == 1);
    CHECK(conn::tick(s, live("ab"), 20 + conn::kLoadBackoffMs[0] - 1) == conn::Effect::None);
    CHECK(conn::tick(s, live("ab"), 20 + conn::kLoadBackoffMs[0]) == conn::Effect::Load);
    conn::loadFailed(s, "x", 3000);
    CHECK(conn::tick(s, live("ab"), 3000 + conn::kLoadBackoffMs[1]) == conn::Effect::Load);
    // The third load never answers.
    CHECK(conn::tick(s, live("ab"), 8000 + conn::kLoadWaitMs) == conn::Effect::None);
    CHECK(s.phase == conn::Phase::NeedsYou && s.loads == 3);
    CHECK(conn::headline(s, 0) == "Studio did not load");
    CHECK(conn::tick(s, live("ab"), 60000) == conn::Effect::None);
    // The same daemon gets a new round of loads on its own after the slow wait.
    conn::State later = s;
    CHECK(conn::tick(later, live("ab"), 8000 + conn::kLoadWaitMs + conn::kNeedsYouRetryMs) == conn::Effect::Load);
    CHECK(later.phase == conn::Phase::Loading && later.loads == 0);
    // A new daemon gets fresh loads.
    CHECK(conn::tick(s, live("cd"), 60001) == conn::Effect::Load);
    CHECK(s.loads == 0);
  });

  test("a daemon that goes away while its page loads is waited for again", [&] {
    conn::State s = conn::begin(none(), 0);
    conn::tick(s, live("ab"), 10);
    CHECK(conn::tick(s, none(), 20) == conn::Effect::None);
    CHECK(s.phase == conn::Phase::Waiting);
  });

  test("elapsed time reads as seconds, then minutes", [] {
    CHECK(conn::elapsed(8400) == "8s");
    CHECK(conn::elapsed(65000) == "1m 05s");
  });

  test("versions compare by semver, a prerelease before its release", [] {
    CHECK(ueupdate::compareVersion("1.4.14-beta.7", "1.4.14") < 0);
    CHECK(ueupdate::compareVersion("1.4.14-beta.7", "1.4.14-beta.1") > 0);
    CHECK(ueupdate::compareVersion("1.4.14-beta.10", "1.4.14-beta.9") > 0);
    CHECK(ueupdate::compareVersion("1.4.13", "1.4.14-beta.1") < 0);
    CHECK(ueupdate::compareVersion("1.10.0", "1.9.9") > 0);
    CHECK(ueupdate::compareVersion("1.4.14", "1.4.14") == 0);
  });

  test("the projects command is decided by version, prereleases included", [] {
    CHECK(ueupdate::hasProjectsCommand("1.4.14-beta.1"));
    CHECK(ueupdate::hasProjectsCommand("1.4.14-beta.7"));
    CHECK(ueupdate::hasProjectsCommand("1.4.14"));
    CHECK(ueupdate::hasProjectsCommand("2.0.0"));
    CHECK(!ueupdate::hasProjectsCommand("1.4.13"));
    CHECK(!ueupdate::hasProjectsCommand("1.4.14-alpha.1"));
    CHECK(!ueupdate::hasProjectsCommand("latest"));
  });

  test("the refused screen's update takes only a release version", [] {
    CHECK(ueupdate::validVersion("1.4.11"));
    CHECK(ueupdate::validVersion("1.4.11-beta.8"));
    CHECK(ueupdate::validVersion("10.0.0-rc.1"));
    CHECK(!ueupdate::validVersion(""));
    CHECK(!ueupdate::validVersion("latest"));
    CHECK(!ueupdate::validVersion("1.4"));
    CHECK(!ueupdate::validVersion("1.4.11-"));
    CHECK(!ueupdate::validVersion("1.4.11 && calc"));
    CHECK(!ueupdate::validVersion("1.4.11-beta\"&calc"));
    CHECK(!ueupdate::validVersion("1.4.11-beta|x"));
  });

  test("the refused screen's update runs the target release's own apply, its exit to a file", [] {
    std::wstring c = ueupdate::command(L"C:\\node\\npx.cmd", L"1.4.11-beta.8", L"D:\\My Game\\Game.uproject", L"D:\\out.log", L"D:\\out.exit");
    CHECK(c == L"\"C:\\node\\npx.cmd\" -y --min-release-age=0 --package=ue-mcp@1.4.11-beta.8 ue-mcp update \"D:\\My Game\\Game.uproject\" --apply-only"
               L" < NUL > \"D:\\out.log\" 2>&1 && (echo 0)> \"D:\\out.exit\" || (echo 1)> \"D:\\out.exit\"");
  });

  test("a project's ue-mcp is its bridge's version, unless missing or older than Studio needs", [] {
    CHECK(uemcpspec::forBridge("1.4.15-beta.1", "1.4.11", L"ue-mcp@1.4.14") == L"ue-mcp@1.4.15-beta.1");
    CHECK(uemcpspec::forBridge("1.4.11", "1.4.11", L"ue-mcp@beta") == L"ue-mcp@1.4.11");
    CHECK(uemcpspec::forBridge("1.4.10", "1.4.11", L"ue-mcp@1.4.14") == L"ue-mcp@1.4.14");
    CHECK(uemcpspec::forBridge("", "1.4.11", L"ue-mcp@beta") == L"ue-mcp@beta");
    CHECK(uemcpspec::forBridge("1.4.12 && calc", "", L"ue-mcp@beta") == L"ue-mcp@beta");
    CHECK(uemcpspec::forBridge("1.4.12", "", L"ue-mcp@beta") == L"ue-mcp@1.4.12");
  });

  test("a project's ue-mcp is read from its bridge's .uplugin when it runs, not kept", [] {
    wchar_t tmp[MAX_PATH];
    GetTempPathW(MAX_PATH, tmp);
    std::wstring dir = files::join(tmp, L"studio-spec-" + std::to_wstring(GetCurrentProcessId()));
    std::wstring bridge = files::join(files::join(dir, L"Plugins"), L"UE_MCP_Bridge");
    files::makeDirs(bridge);
    CHECK(uemcpspec::forProject(dir, L"ue-mcp@1.4.14") == L"ue-mcp@1.4.14");
    files::writeFile(files::join(bridge, L"UE_MCP_Bridge.uplugin"), "{\"VersionName\": \"1.4.15-beta.1\"}");
    CHECK(uemcpspec::bridgeVersion(dir) == "1.4.15-beta.1");
    CHECK(uemcpspec::forProject(dir, L"ue-mcp@1.4.14") == L"ue-mcp@1.4.15-beta.1");
    files::writeFile(files::join(bridge, L"UE_MCP_Bridge.uplugin"), "{\"VersionName\": \"1.4.16\"}");
    CHECK(uemcpspec::forProject(dir, L"ue-mcp@1.4.14") == L"ue-mcp@1.4.16");
    files::writeFile(files::join(bridge, L"UE_MCP_Bridge.uplugin"), "{\"VersionName\": \"1.4.16\\\" & calc\"}");
    CHECK(uemcpspec::bridgeVersion(dir).empty());
    files::removeTree(dir);
  });

  test("the refused screen's update result: nothing while it runs, then ok or what the CLI said", [] {
    CHECK(ueupdate::result(false, "", "", "1.4.11").empty());
    CHECK(ueupdate::result(true, "0 \r\n", "Bridge 1.4.11 installed\n", "1.4.11") == "{\"ok\":true}");
    CHECK(ueupdate::result(true, "1\r\n", "\x1b[31mx\x1b[0m one\nno prebuilt bridge for UE 5.7\r\n", "1.4.11") ==
          "{\"ok\":false,\"error\":\"ue-mcp 1.4.11 update failed:\\nx one\\nno prebuilt bridge for UE 5.7\"}");
    CHECK(ueupdate::result(true, "1", "", "1.4.11") == "{\"ok\":false,\"error\":\"ue-mcp 1.4.11 update failed\"}");
  });

  test("a failed update says npm's own error, without its log pointer", [] {
    std::string out = "a\nb\nnpm error code ETARGET\nnpm error No matching version found for ue-mcp@9.9.9.\n"
                      "npm error A complete log of this run can be found in: C:\\Users\\u\\AppData\\Local\\npm-cache\\_logs\\x.log\n";
    CHECK(ueupdate::failureText(out) == "code ETARGET\nNo matching version found for ue-mcp@9.9.9.");
    CHECK(ueupdate::failureText("1\n2\n3\n4\n5\n6\n7\n") == "3\n4\n5\n6\n7");
  });

  test("a job keeps its output and exit code in files, stderr apart when asked", [] {
    CHECK(job::wrap(L"x", L"o", L"e") == L"x < NUL > \"o\" 2>&1 && (echo 0)> \"e\" || (echo 1)> \"e\"");
    CHECK(job::wrap(L"x", L"o", L"e", L"r") == L"x < NUL > \"o\" 2> \"r\" && (echo 0)> \"e\" || (echo 1)> \"e\"");
    CHECK(job::whyFailed("", -1, true, 120) == "ue-mcp gave no answer within 120 seconds.");
    CHECK(job::whyFailed("", 1, false, 120) == "ue-mcp ended with code 1 and printed nothing.");
    CHECK(job::whyFailed("npm error boom\n", 1, false, 120) == "boom");
    CHECK(job::npx(L"C:\\n\\npx.cmd", job::spec(L"beta", L""), L"projects --json") ==
          L"\"C:\\n\\npx.cmd\" -y --min-release-age=0 --package=ue-mcp@beta ue-mcp projects --json");
    CHECK(job::spec(L"beta", L"1.4.13") == L"ue-mcp@1.4.13");
    CHECK((job::lines("\x1b[32mok\x1b[0m a\r\n\n  \nb") == std::vector<std::string>{"ok a", "b"}));
  });

  test("UE_MCP_APP_PACKAGE is checked as a file only when it names one", [] {
    CHECK(job::localPackagePath(L"C:\\dev\\ue-mcp-1.4.16.tgz") == L"C:\\dev\\ue-mcp-1.4.16.tgz");
    CHECK(job::localPackagePath(L"D:/dev/ue-mcp") == L"D:/dev/ue-mcp");
    CHECK(job::localPackagePath(L"file:../ue-mcp.tgz") == L"../ue-mcp.tgz");
    CHECK(job::localPackagePath(L"./ue-mcp") == L"./ue-mcp");
    CHECK(job::localPackagePath(L"ue-mcp-1.4.16.TGZ") == L"ue-mcp-1.4.16.TGZ");
    CHECK(job::localPackagePath(L"ue-mcp@1.4.16") == L"");
    CHECK(job::localPackagePath(L"github:db-lyon/ue-mcp") == L"");
    CHECK(job::localPackagePath(L"") == L"");
  });

  test("the app reaches a daemon by project key, for the calls it needs and no others", [] {
    CHECK(job::validKey("0e9f3c9aae1e89bb"));
    CHECK(!job::validKey("0E9F3C9AAE1E89BB"));
    CHECK(!job::validKey("..\\..\\x.json"));
    CHECK(!job::validKey("0e9f3c9aae1e89b"));
    CHECK(job::allowed("GET", "/v1/health"));
    CHECK(job::allowed("GET", "/v1/update?channel=beta"));
    CHECK(job::allowed("GET", "/v1/ext/studio/updates"));
    CHECK(job::allowed("POST", "/v1/ext/studio/window"));
    CHECK(job::allowed("POST", "/v1/editor/start"));
    CHECK(job::allowed("POST", "/v1/editor/rebuild"));
    CHECK(!job::allowed("POST", "/v1/shutdown"));
    CHECK(!job::allowed("POST", "/v1/editor/stop"));
    CHECK(!job::allowed("GET", "/v1/sessions"));
    CHECK(!job::allowed("POST", "/v1/ext/studio/updates/plugin"));
    // A held rebuild's request may be denied, by an id as ue-mcp makes them, and nothing else under it.
    CHECK(job::allowed("POST", "/v1/disruptions/r-1a2b3c/deny"));
    CHECK(!job::allowed("POST", "/v1/disruptions/r-1a2b3c/approve"));
    CHECK(!job::allowed("POST", "/v1/disruptions/r-1A2B3C/deny"));
    CHECK(!job::allowed("POST", "/v1/disruptions/r-/deny"));
    CHECK(!job::allowed("POST", "/v1/disruptions/../editor/stop/deny"));
    CHECK(!job::allowed("POST", "/v1/disruptions/r-1a2b3c/x/deny"));
    CHECK(!job::allowed("GET", "/v1/disruptions/r-1a2b3c/deny"));
    CHECK(job::validRequestId("r-0123456789abcdef"));
    CHECK(!job::validRequestId("r-0123456789abcdef0"));
    CHECK(!job::allowed("GET", "/v1/update?channel=x&y"));
    CHECK(!job::allowed("PUT", "/v1/ext/studio/window"));
  });

  test("the app reaches remote control's machine-wide routes, and not the lock or the switch (#366)", [] {
    CHECK(job::allowed("GET", "/v1/ext/studio/remote/status"));
    CHECK(job::allowed("GET", "/v1/ext/studio/remote/available"));
    CHECK(job::allowed("GET", "/v1/ext/studio/remote/browsers"));
    CHECK(job::allowed("GET", "/v1/ext/studio/remote/approvals"));
    CHECK(job::allowed("POST", "/v1/ext/studio/remote/pair"));
    CHECK(job::allowed("POST", "/v1/ext/studio/remote/approvals/Zk3_x-9QmA1bC2dE"));
    CHECK(job::allowed("DELETE", "/v1/ext/studio/remote/browsers/Zk3_x-9QmA1bC2dE"));
    CHECK(!job::allowed("DELETE", "/v1/ext/studio/remote/browsers/../lock/pin"));
    CHECK(!job::allowed("DELETE", "/v1/ext/studio/remote/browsers/short"));
    CHECK(!job::allowed("DELETE", "/v1/ext/studio/remote/browsers/Zk3_x-9QmA1bC2dE/x"));
    CHECK(!job::allowed("POST", "/v1/ext/studio/remote/approvals/"));
    CHECK(!job::allowed("DELETE", "/v1/ext/studio/remote/lock/pin"));
    CHECK(!job::allowed("PUT", "/v1/ext/studio/remote/config"));
    CHECK(!job::allowed("PUT", "/v1/ext/studio/remote/lock/pin"));
    CHECK(!job::allowed("GET", "/v1/ext/studio/remote/lock"));
    CHECK(!job::allowed("DELETE", "/v1/ext/studio/sessions/Zk3_x-9QmA1bC2dE"));
  });

  test("the app reads the notification settings and answers an approval's notification, and nothing more (#365)", [] {
    const std::string s = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed", a = "6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b";
    CHECK(job::allowed("GET", "/v1/ext/studio/notifications"));
    CHECK(job::allowed("GET", "/v1/ext/studio/notifications/desktop"));
    CHECK(job::allowed("POST", "/v1/ext/studio/notifications/delivery"));
    CHECK(job::allowed("POST", "/v1/ext/studio/sessions/" + s + "/approvals/" + a));
    CHECK(!job::allowed("GET", "/v1/ext/studio/sessions/" + s + "/approvals/" + a));
    CHECK(!job::allowed("POST", "/v1/ext/studio/sessions/" + s + "/approvals/"));
    CHECK(!job::allowed("POST", "/v1/ext/studio/sessions/" + s + "/approvals/" + a + "/x"));
    CHECK(!job::allowed("POST", "/v1/ext/studio/sessions/../x/approvals/" + a));
    CHECK(!job::allowed("POST", "/v1/ext/studio/sessions/" + s + "/messages"));
    CHECK(!job::allowed("PUT", "/v1/ext/studio/notifications"));
    CHECK(!job::allowed("PUT", "/v1/ext/studio/notifications/desktop"));
  });

  test("a toast's text is escaped into its XML", [] {
    CHECK(toast::xml(L"Done: <a & b>", L"it's \"fine\"") ==
          L"<toast launch=\"studio\"><visual><binding template=\"ToastGeneric\"><text>Done: &lt;a &amp; b&gt;</text><text>it&apos;s &quot;fine&quot;</text></binding></visual></toast>");
    CHECK(toast::escape(std::wstring(L"a") + wchar_t(1) + L"b\nc") == L"a b\nc");
  });

  test("an approval's toast carries Allow and Deny, and only those (ue-mcp-studio#27)", [] {
    CHECK(toast::xml(L"Vale: Fix", L"Needs your approval", {{L"allow", L"Allow"}, {L"deny", L"Deny"}, {L"rm", L"Delete all"}}) ==
          L"<toast launch=\"studio\"><visual><binding template=\"ToastGeneric\"><text>Vale: Fix</text><text>Needs your approval</text></binding></visual>"
          L"<actions><action content=\"Allow\" arguments=\"action:allow\" activationType=\"foreground\"/>"
          L"<action content=\"Deny\" arguments=\"action:deny\" activationType=\"foreground\"/></actions></toast>");
    CHECK(toast::actionOf(L"action:allow") == L"allow");
    CHECK(toast::actionOf(L"action:deny") == L"deny");
    CHECK(toast::actionOf(L"action:rm").empty());
    CHECK(toast::actionOf(L"studio").empty());
  });

  test("a toast's group is the project, cut to 64 characters", [] {
    CHECK(toast::group(L"") == L"studio");
    CHECK(toast::group(L"Vale") == L"Vale");
    CHECK(toast::group(std::wstring(80, L'x')).size() == 64);
  });

  test("the notify answer: ok, how, Windows' setting and the HRESULT", [] {
    CHECK(toast::answer(true, "toast", "enabled") == "{\"ok\":true,\"via\":\"toast\",\"setting\":\"enabled\"}");
    CHECK(toast::answer(false, "toast", toast::settingName(1)) == "{\"ok\":false,\"via\":\"toast\",\"setting\":\"disabled for Studio\"}");
    CHECK(toast::answer(false, "toast", {}, static_cast<int32_t>(0x80070490), "Element not found.") ==
          "{\"ok\":false,\"via\":\"toast\",\"hr\":\"0x80070490\",\"error\":\"Element not found.\"}");
    CHECK(std::string(toast::settingName(9)) == "unknown");
  });

  test("a second notify for the same notice shows nothing; an older page's notify without an id always shows", [] {
    toast::Shown shown;
    CHECK(shown.first("n1"));
    CHECK(!shown.first("n1"));
    CHECK(shown.first("n2"));
    CHECK(shown.first(""));
    CHECK(shown.first(""));
    for (int i = 0; i < 200; ++i) shown.first("x" + std::to_string(i));
    CHECK(shown.first("n1"));
    CHECK(toast::answer(true, "toast", {}, 0, {}, true) == "{\"ok\":true,\"via\":\"toast\",\"duplicate\":true}");
  });

  test("injected keys and mouse events are not the owner's input", [] {
    CHECK(input::realKey(0));
    CHECK(input::realKey(0x01));  // LLKHF_EXTENDED: a real arrow key
    CHECK(!input::realKey(0x10));
    CHECK(!input::realKey(0x12));
    CHECK(input::realMouse(0));
    CHECK(!input::realMouse(0x01));
    CHECK(!input::realMouse(0x03));
  });

  test("away is timed from real input; the editor's zero mouse move every 50 seconds does not reset it", [] {
    const uint64_t now = 10'000'000;
    // Real input ten minutes ago, Windows' last input (an injected move) two seconds ago.
    CHECK(input::ageMs(now, true, now - 600'000, now - 2'000, false) == 600'000);
    // Without the hooks only Windows' last input is known.
    CHECK(input::ageMs(now, false, now - 600'000, now - 2'000, false) == 2'000);
    // An elevated window in front, which the hooks are not told about: Windows' last input counts.
    CHECK(input::ageMs(now, true, now - 600'000, now - 2'000, true) == 2'000);
    CHECK(input::ageMs(now, true, now - 1'000, now - 2'000, true) == 1'000);
    // A tick from just after now reads as no time at all, not a wrapped huge age.
    CHECK(input::ageMs(now, true, now + 5, now, false) == 0);
  });

  test("Windows' 32-bit last input tick widens across the 49.7-day wrap", [] {
    const uint64_t wrap = 0x100000000ULL;
    CHECK(input::widenTick(wrap * 3 + 1000, 400) == wrap * 3 + 400);
    // Taken just before the wrap, read just after it.
    CHECK(input::widenTick(wrap * 3 + 100, 0xFFFFFF00u) == wrap * 3 - 256);
    CHECK(input::widenTick(500, 900) == 0);
  });

  test("versions compare by semver, prerelease numbers by value", [] {
    CHECK(appchannel::compareVersions("0.1.35-beta.10", "0.1.35-beta.9") > 0);
    CHECK(appchannel::compareVersions("0.1.35", "0.1.35-beta.9") > 0);
    CHECK(appchannel::compareVersions("0.1.35-beta.6", "0.1.36-beta.1") < 0);
    CHECK(appchannel::compareVersions("v0.1.35-beta.6", "0.1.35-beta.6") == 0);
    CHECK(appchannel::compareVersions("1.0.0-alpha", "1.0.0-alpha.1") < 0);
    CHECK(appchannel::compareVersions("1.0.0-beta", "1.0.0-alpha.9") > 0);
    CHECK(appchannel::compareVersions("1.0.0-rc.1", "1.0.0-beta.11") > 0);
  });

  test("the channel file is Studio's: beta when it says so, else stable, written as the agent writes it", [] {
    CHECK(appchannel::parse("{\n  \"channel\": \"beta\"\n}\n") == "beta");
    CHECK(appchannel::parse("{\"channel\":\"stable\"}") == "stable");
    CHECK(appchannel::parse("{\"channel\":\"nightly\"}") == "stable");
    CHECK(appchannel::parse("not json") == "stable");
    CHECK(appchannel::fileText("beta") == "{\n  \"channel\": \"beta\"\n}\n");
    CHECK(appchannel::fileText("anything") == "{\n  \"channel\": \"stable\"\n}\n");
    CHECK(appchannel::parse(appchannel::fileText("beta")) == "beta");
    CHECK(appchannel::npmTag("beta") == "beta");
    CHECK(appchannel::npmTag("stable") == "latest");
  });

  test("beta takes the newest release carrying latest.json by semver, never a draft", [] {
    const char* body = R"([
      {"tag_name":"v0.1.35-beta.9","draft":false,"prerelease":true,"assets":[{"name":"latest.json"}]},
      {"tag_name":"v0.1.36-beta.1","draft":true,"prerelease":true,"assets":[{"name":"latest.json"}]},
      {"tag_name":"v0.1.35-beta.10","draft":false,"prerelease":true,"assets":[{"name":"latest.json"},{"name":"UE-MCP-Setup.exe"}]},
      {"tag_name":"v0.1.35-beta.11","draft":false,"prerelease":true,"assets":[{"name":"notes.md"}]},
      {"tag_name":"v0.1.34","draft":false,"prerelease":false,"assets":[{"name":"latest.json"}]},
      {"tag_name":"v0.1.35-beta.12\"&calc","draft":false,"assets":[{"name":"latest.json"}]}
    ])";
    appchannel::Pick p = appchannel::newest(body);
    CHECK(p.tag == "v0.1.35-beta.10");
    CHECK(p.url == "https://github.com/db-lyon/ue-mcp-studio/releases/download/v0.1.35-beta.10/latest.json");
    CHECK(p.error.empty());
  });

  test("beta takes a stable release newer than every prerelease", [] {
    appchannel::Pick p = appchannel::newest(R"([{"tag_name":"v0.1.35-beta.6","draft":false,"assets":[{"name":"latest.json"}]},{"tag_name":"v0.1.35","draft":false,"assets":[{"name":"latest.json"}]}])");
    CHECK(p.tag == "v0.1.35");
  });

  test("the editor plugin's newest release is read from its own repo, by its plugin.json", [] {
    const char* body = R"([
      {"tag_name":"v0.1.9-beta.2","draft":false,"prerelease":true,"assets":[{"name":"plugin.json"}]},
      {"tag_name":"v0.1.10-beta.1","draft":false,"prerelease":true,"assets":[{"name":"latest.json"}]},
      {"tag_name":"v0.1.8","draft":false,"prerelease":false,"assets":[{"name":"plugin.json"}]}
    ])";
    appchannel::Pick p = appchannel::newest(body, appchannel::kPluginRepo, "plugin.json");
    CHECK(p.tag == "v0.1.9-beta.2");
    CHECK(p.url == "https://github.com/db-lyon/ue-mcp-studio-plugin/releases/download/v0.1.9-beta.2/plugin.json");
    CHECK(appchannel::newest("[]", appchannel::kPluginRepo, "plugin.json").error.find("editor plugin") != std::string::npos);
  });

  test("latest.json's pluginChannel is followed only into the plugin's own releases", [] {
    CHECK(appchannel::pluginChannel("https://github.com/db-lyon/ue-mcp-studio-plugin/releases/download/v0.1.8/plugin.json") ==
          "https://github.com/db-lyon/ue-mcp-studio-plugin/releases/download/v0.1.8/plugin.json");
    CHECK(appchannel::pluginChannel("https://example.com/plugin.json") == appchannel::kPluginLatest);
    CHECK(appchannel::pluginChannel("https://github.com/db-lyon/ue-mcp-studio-plugin/releases/latest/download/other.zip") == appchannel::kPluginLatest);
    CHECK(appchannel::pluginChannel("") == appchannel::kPluginLatest);
  });

  test("a release list with nothing to take, or not a list, says why", [] {
    CHECK(!appchannel::newest("[]").error.empty());
    CHECK(appchannel::newest("[]").url.empty());
    CHECK(!appchannel::newest("{\"message\":\"API rate limit exceeded\"}").error.empty());
    CHECK(!appchannel::newest("<html>").error.empty());
  });

  test("a release list GitHub refused names the rate limit", [] {
    CHECK(appchannel::listFailure(true, 403, "").find("rate limit") != std::string::npos);
    CHECK(appchannel::listFailure(true, 429, "").find("rate limit") != std::string::npos);
    CHECK(appchannel::listFailure(true, 500, "") == "GitHub answered HTTP 500 for the release list.");
    CHECK(appchannel::listFailure(false, 0, "timed out").find("timed out") != std::string::npos);
  });

  test("the app reads again for discovery files and state.json, never for daemon logs", [] {
    CHECK(watch::relevant(watch::Root::Daemons, L"0e9f3c9aae1e89bb.json"));
    CHECK(watch::relevant(watch::Root::Daemons, L"0E9F3C9AAE1E89BB.JSON"));
    CHECK(!watch::relevant(watch::Root::Daemons, L"0e9f3c9aae1e89bb.log"));
    CHECK(!watch::relevant(watch::Root::Daemons, L"sub\\x.json"));
    CHECK(watch::relevant(watch::Root::Home, L"state.json"));
    CHECK(!watch::relevant(watch::Root::Home, L"state.json.tmp"));
    CHECK(!watch::relevant(watch::Root::Home, L"version-check.json"));
  });

  test("a project reads again for its .uproject, solution files and plugin descriptors, not for build output", [] {
    CHECK(watch::relevant(watch::Root::Project, L"Vale.uproject"));
    CHECK(watch::relevant(watch::Root::Project, L"Vale.sln"));
    CHECK(watch::relevant(watch::Root::Project, L"Vale.slnx"));
    CHECK(watch::relevant(watch::Root::Project, L"Vale.code-workspace"));
    CHECK(!watch::relevant(watch::Root::Project, L"Saved\\Logs\\Vale.log"));
    CHECK(!watch::relevant(watch::Root::Project, L"README.md"));
    CHECK(watch::relevant(watch::Root::Plugins, L"UE_MCP_Studio\\UE_MCP_Studio.uplugin"));
    CHECK(watch::relevant(watch::Root::Plugins, L"UE_MCP_Studio"));
    CHECK(!watch::relevant(watch::Root::Plugins, L"UE_MCP_Studio\\Intermediate\\Build\\x.uplugin"));
    CHECK(!watch::relevant(watch::Root::Plugins, L"UE_MCP_Studio\\Binaries\\Win64\\UnrealEditor-UE_MCP_Studio.dll"));
    CHECK(!watch::relevant(watch::Root::Plugins, L"UE_MCP_Studio\\Source\\Private\\StudioDock.cpp"));
  });

  test("a burst of changes reads once when it settles, and a folder that keeps changing still reads", [] {
    CHECK(watch::delay(1000, 1000) == 1500);
    CHECK(watch::delay(1000, 5000) == 1500);
    CHECK(watch::delay(1000, 8000) == 1000);
    CHECK(watch::delay(1000, 9000) == 0);
    CHECK(watch::delay(1000, 20000) == 0);
  });

  test("vswhere's installs become Visual Studio IDEs, newest first, Build Tools left out", [] {
    auto w = [](const std::string& s) { return std::wstring(s.begin(), s.end()); };
    std::vector<ide::Found> v = ide::parseVswhere(R"([
      {"instanceId":"afb8a0c3","displayName":"Visual Studio Community 2022","productPath":"C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\Common7\\IDE\\devenv.exe"},
      {"instanceId":"b1","displayName":"Visual Studio Build Tools 2022","productPath":"C:\\BuildTools\\Common7\\Tools\\LaunchDevCmd.bat"},
      {"instanceId":"x&y","displayName":"Odd","productPath":"C:\\x\\devenv.exe"},
      {"instanceId":"c2","productPath":"C:\\VS\\2019\\Common7\\IDE\\DEVENV.EXE"}
    ])", w);
    CHECK(v.size() == 2);
    CHECK(v[0].id == "vs:afb8a0c3" && v[0].kind == "vs" && v[0].name == "Visual Studio Community 2022");
    CHECK(v[0].exe == L"C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\Common7\\IDE\\devenv.exe");
    CHECK(v[1].id == "vs:c2" && v[1].name == "Visual Studio");
    CHECK(ide::parseVswhere("not json", w).empty());
  });

  test("the engine's Source Code Access preference is read from its section only", [] {
    CHECK(ide::accessorKind("[/Script/SourceCodeAccess.SourceCodeAccessSettings]\r\nPreferredAccessor=RiderAccessor\r\n") == "rider");
    CHECK(ide::accessorKind("[/Script/SourceCodeAccess.SourceCodeAccessSettings]\nPreferredAccessor=VisualStudioCode\n") == "vscode");
    CHECK(ide::accessorKind("[x]\na=1\n[/Script/SourceCodeAccess.SourceCodeAccessSettings]\n  PreferredAccessor=VisualStudio2022\n") == "vs");
    CHECK(ide::accessorKind("[Other]\nPreferredAccessor=RiderAccessor\n") == "");
    CHECK(ide::accessorKind("[/Script/SourceCodeAccess.SourceCodeAccessSettings]\n[Next]\nPreferredAccessor=RiderAccessor\n") == "");
    CHECK(ide::accessorKind("") == "");
  });

  test("a project opens in its remembered IDE, else the engine's preference, else what its files suit", [] {
    std::vector<ide::Found> all = {{"vs:a", "vs", "VS", L"d"}, {"vscode", "vscode", "Code", L"c"}, {"rider", "rider", "Rider", L"r"}};
    ide::Files none, sln{L"P.sln", L""}, ws{L"", L"P.code-workspace"};
    CHECK(ide::choose(all, "vscode", "rider", sln) == "vscode");
    CHECK(ide::choose(all, "vs:gone", "rider", sln) == "rider");
    CHECK(ide::choose(all, "", "", sln) == "vs:a");
    CHECK(ide::choose(all, "", "", ws) == "vscode");
    CHECK(ide::choose(all, "", "", none) == "rider");
    std::vector<ide::Found> vsOnly = {{"vs:a", "vs", "VS", L"d"}};
    CHECK(ide::choose(vsOnly, "", "rider", none) == "vs:a");
    CHECK(ide::choose({}, "", "", sln) == "");
  });

  test("Visual Studio opens the solution or nothing; VS Code the workspace or folder; Rider the solution or .uproject", [] {
    ide::Files none, sln{L"C:\\P\\P.sln", L""}, ws{L"", L"C:\\P\\P.code-workspace"};
    CHECK(ide::target("vs", sln, L"C:\\P", L"C:\\P\\P.uproject") == L"C:\\P\\P.sln");
    CHECK(ide::target("vs", none, L"C:\\P", L"C:\\P\\P.uproject").empty());
    CHECK(ide::target("vscode", ws, L"C:\\P", L"C:\\P\\P.uproject") == L"C:\\P\\P.code-workspace");
    CHECK(ide::target("vscode", none, L"C:\\P", L"C:\\P\\P.uproject") == L"C:\\P");
    CHECK(ide::target("rider", none, L"C:\\P", L"C:\\P\\P.uproject") == L"C:\\P\\P.uproject");
    CHECK(ide::target("rider", sln, L"C:\\P", L"C:\\P\\P.uproject") == L"C:\\P\\P.sln");
  });

  test("of a folder's files, the project's own solution and workspace are picked", [] {
    ide::Files f = ide::pickFiles({L"Other.sln", L"Vale.slnx", L"Vale.sln", L"Vale.uproject", L"x.code-workspace", L"VALE.code-workspace"}, L"Vale");
    CHECK(f.solution == L"Vale.sln");
    CHECK(f.workspace == L"VALE.code-workspace");
    CHECK(ide::pickFiles({L"Other.sln"}, L"Vale").solution == L"Other.sln");
    CHECK(ide::pickFiles({L"Vale.slnx"}, L"Vale").solution == L"Vale.slnx");
    CHECK(ide::pickFiles({L"Vale.uproject", L".sln"}, L"Vale").solution.empty());
  });

  test("a project inside an engine source tree finds UE5.sln one folder up, its own folder first", [] {
    ide::NearFiles up = ide::pickFilesNear({L"Futz.uproject"}, {L"UE5.sln", L"UE5.code-workspace", L"GenerateProjectFiles.bat"}, L"Futz");
    CHECK(up.files.solution == L"UE5.sln");
    CHECK(up.solutionAbove);
    CHECK(up.files.workspace == L"UE5.code-workspace");
    CHECK(up.workspaceAbove);
    ide::NearFiles own = ide::pickFilesNear({L"Futz.uproject", L"Futz.sln"}, {L"UE5.sln", L"UE5.code-workspace"}, L"Futz");
    CHECK(own.files.solution == L"Futz.sln");
    CHECK(!own.solutionAbove);
    CHECK(own.files.workspace == L"UE5.code-workspace");
    CHECK(own.workspaceAbove);
    ide::NearFiles none = ide::pickFilesNear({L"Futz.uproject"}, {}, L"Futz");
    CHECK(none.files.solution.empty());
    CHECK(!none.solutionAbove);
  });

  test("project files come from the project's engine, or the .uproject's own shell verb", [] {
    CHECK(ide::association(R"({"FileVersion":3,"EngineAssociation":"5.8"})") == "5.8");
    CHECK(ide::association(R"({"FileVersion":3})") == "");
    CHECK(ide::launcherInstall(R"({"InstallationList":[{"InstallLocation":"D:\\UE_5.7","AppName":"UE_5.7"},{"InstallLocation":"D:\\UE_5.8","AppName":"UE_5.8"}]})", "5.8") == "D:\\UE_5.8");
    CHECK(ide::launcherInstall(R"({"InstallationList":[]})", "5.8") == "");
    CHECK(ide::projectFilesArgs(L"C:\\P\\P.uproject", true) == L"-projectfiles -project=\"C:\\P\\P.uproject\" -game -progress -rocket");
    CHECK(ide::projectFilesArgs(L"C:\\P\\P.uproject", false).find(L"-engine") != std::wstring::npos);
    CHECK(ide::fillVerb(L"\"C:\\UVS.exe\" /projectfiles \"%1\"", L"C:\\P\\P.uproject") == L"\"C:\\UVS.exe\" /projectfiles \"C:\\P\\P.uproject\"");
    CHECK(ide::fillVerb(L"\"C:\\UVS.exe\" /projectfiles", L"C:\\P\\P.uproject").empty());
  });

  // uemcpinstall.h, against a real temporary folder and a fake installer that writes what npm would.
  {
    wchar_t tmp[MAX_PATH];
    GetTempPathW(MAX_PATH, tmp);
    using files::dirOf;
    using files::exists;
    using files::join;
    using files::makeDirs;
    using files::removeTree;
    using files::writeFile;
    const std::wstring root = join(tmp, L"uemcp-install-test-" + std::to_wstring(GetCurrentProcessId()));
    removeTree(root);
    makeDirs(root);
    int calls = 0;
    std::string next = "1.4.14";  // the version the fake installer installs
    // Writes what npm leaves: the entry script and the package's own package.json.
    auto plant = [&](const std::wstring& prefix, const std::string& version) {
      std::wstring s = uemcp::scriptIn(prefix);
      makeDirs(dirOf(s));
      return writeFile(s, "// ue-mcp") && writeFile(join(dirOf(dirOf(s)), L"package.json"), "{\"name\":\"ue-mcp\",\"version\":\"" + version + "\"}");
    };
    auto good = [&](const std::wstring& prefix) {
      ++calls;
      return plant(prefix, next);
    };
    auto noDaemons = [] { return std::vector<std::string>{}; };
    auto childCount = [&]() {
      int n = 0;
      WIN32_FIND_DATAW fd;
      HANDLE h = FindFirstFileW(join(root, L"*").c_str(), &fd);
      if (h == INVALID_HANDLE_VALUE) return 0;
      do {
        std::wstring name = fd.cFileName;
        if (name != L"." && name != L"..") ++n;
      } while (FindNextFileW(h, &fd));
      FindClose(h);
      return n;
    };

    test("ue-mcp install: a channel tag or a missing tarball is never installed", [&] {
      calls = 0;
      CHECK(uemcp::key(L"ue-mcp@1.4.14") == L"ue-mcp-1.4.14");
      CHECK(uemcp::key(L"ue-mcp@1.4.14-beta.7") == L"ue-mcp-1.4.14-beta.7");
      CHECK(uemcp::key(L"ue-mcp@beta").empty());
      CHECK(uemcp::key(L"ue-mcp@latest").empty());
      CHECK(uemcp::key(L"C:/nowhere/ue-mcp-1.4.14.tgz").empty());
      CHECK(uemcp::ensure(root, L"ue-mcp@beta", good, noDaemons).empty());
      CHECK(uemcp::ensure(root, L"C:/nowhere/ue-mcp-1.4.14.tgz", good, noDaemons).empty());
      CHECK(calls == 0);
      CHECK(childCount() == 0);
    });

    test("ue-mcp install: installs once, then reuses the finished folder", [&] {
      calls = 0;
      next = "1.4.14";
      std::wstring first = uemcp::ensure(root, L"ue-mcp@1.4.14", good, noDaemons);
      CHECK(first == uemcp::scriptIn(join(root, L"ue-mcp-1.4.14")));
      CHECK(exists(first));
      CHECK(exists(uemcp::finishedIn(join(root, L"ue-mcp-1.4.14"))));
      CHECK(uemcp::ensure(root, L"ue-mcp@1.4.14", good, noDaemons) == first);
      CHECK(calls == 1);
      CHECK(childCount() == 1);
    });

    test("ue-mcp install: a failed or empty install leaves nothing behind and is not used", [&] {
      auto fails = [](const std::wstring&) { return false; };
      auto silent = [](const std::wstring&) { return true; };  // exits cleanly but writes nothing
      CHECK(uemcp::ensure(root, L"ue-mcp@2.0.0", fails, noDaemons).empty());
      CHECK(uemcp::ensure(root, L"ue-mcp@2.0.0", silent, noDaemons).empty());
      CHECK(!exists(join(root, L"ue-mcp-2.0.0")));
      CHECK(childCount() == 1);
    });

    test("ue-mcp install: an unfinished folder from before is replaced, not trusted", [&] {
      std::wstring prefix = join(root, L"ue-mcp-1.5.0");
      std::wstring s = uemcp::scriptIn(prefix);
      makeDirs(dirOf(s));
      writeFile(s, "// cut off before its dependencies");
      calls = 0;
      next = "1.5.0";
      CHECK(uemcp::ensure(root, L"ue-mcp@1.5.0", good, noDaemons) == s);
      CHECK(calls == 1);
      std::string marker;
      CHECK(files::readFile(uemcp::finishedIn(prefix), marker) && marker == "1.5.0");
    });

    test("ue-mcp install: a local tarball installs once, and again only when the file changes", [&] {
      std::wstring tgz = join(root, L"..\\uemcp-install-test-" + std::to_wstring(GetCurrentProcessId()) + L".tgz");
      writeFile(tgz, "tarball one");
      calls = 0;
      next = "1.4.15-dev";
      std::wstring first = uemcp::ensure(root, tgz, good, noDaemons);
      CHECK(!first.empty() && exists(first));
      CHECK(uemcp::ensure(root, tgz, good, noDaemons) == first);
      CHECK(calls == 1);
      Sleep(20);
      writeFile(tgz, "tarball two, rebuilt");  // a new size and modified time
      std::wstring second = uemcp::ensure(root, tgz, good, noDaemons);
      CHECK(calls == 2);
      CHECK(!second.empty() && second != first);
      CHECK(!exists(first));  // the old tarball's copy is pruned
      DeleteFileW(tgz.c_str());
    });

    test("ue-mcp install: a new version prunes older ones and leftovers, but keeps one a daemon uses", [&] {
      makeDirs(join(root, L"ue-mcp-1.3.0"));
      makeDirs(join(root, L"ue-mcp-1.6.0.partial-1-2"));
      std::wstring heldPrefix = join(root, L"ue-mcp-1.4.14");  // a finished install a running daemon was started from
      plant(heldPrefix, "1.4.14");
      writeFile(uemcp::finishedIn(heldPrefix), "1.4.14");
      auto daemonOn = [] { return std::vector<std::string>{"1.4.14"}; };
      next = "1.6.0";
      std::wstring s = uemcp::ensure(root, L"ue-mcp@1.6.0", good, daemonOn);
      CHECK(exists(s));
      CHECK(exists(uemcp::scriptIn(heldPrefix)));  // a running daemon's version
      CHECK(!exists(join(root, L"ue-mcp-1.3.0")));
      CHECK(!exists(join(root, L"ue-mcp-1.6.0.partial-1-2")));
      CHECK(childCount() == 2);
    });

    removeTree(root);
  }

  std::printf(failures ? "%d failed\n" : "all passed\n", failures);
  return failures ? 1 : 0;
}
