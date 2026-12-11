/**
 * Remote control for the whole computer (#366). Pairing is machine-wide
 * already: every project's Studio shares one computer key and one list of
 * paired devices. This card shows that list, revokes a device, makes a
 * pairing code and answers a device that scanned it, through any project
 * whose daemon is running with remote control on; it is the same list
 * whichever project answers. Turning remote control on and the PIN lock stay
 * in each project's Studio.
 */
import { useEffect, useState } from "react";
import type { RemoteApproval, RemoteAvailability, RemoteBrowser, RemotePairing, RemoteStatus } from "@ue-mcp-studio/shared";
import type { Machine } from "./App";
import { host } from "./native";
import { running, studioOf, type MachineProject } from "./model";
import { Busy } from "./BusyLabel";

/** One call to a project's daemon through the host: its parsed body, or why there is none. */
export async function remoteCall<T>(key: string, method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: T | null; error?: string }> {
  const r = await host()?.daemon({ key, method, path: `/v1/ext/studio${path}`, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!r || r.status === undefined) return { status: 0, body: null, error: r?.error ?? "The daemon did not answer." };
  let parsed: T | null = null;
  try {
    parsed = r.body ? (JSON.parse(r.body) as T) : null;
  } catch {
    parsed = null;
  }
  const err = r.status >= 400 ? ((parsed as { error?: string } | null)?.error ?? `HTTP ${r.status}`) : undefined;
  return { status: r.status, body: parsed, ...(err ? { error: err } : {}) };
}

interface ProjectRemote {
  p: MachineProject;
  running: boolean;
  /** null: not known, because the daemon is not running or did not say. */
  status: RemoteStatus | null;
}

const stateLine = (r: ProjectRemote): string => {
  const s = r.status;
  if (!r.running) return "Daemon not running";
  if (!s) return "Not known: its Studio did not answer";
  if (!s.enabled) return "Off";
  if (s.state === "online") return "On, connected";
  if (s.state === "connecting") return "Connecting";
  if (s.state === "error") return `Not connected: ${s.reason}`;
  return "Off";
};

export function RemoteCard({ m }: { m: Machine }) {
  const studio = (m.report?.projects ?? []).filter((p) => studioOf(p).installed);
  const runningKeys = studio.filter((p) => running(p, m.live)).map((p) => p.key).join(",");
  const [rows, setRows] = useState<ProjectRemote[] | null>(null);
  const [available, setAvailable] = useState<RemoteAvailability | null>(null);
  const [browsers, setBrowsers] = useState<RemoteBrowser[] | null>(null);
  const [pairing, setPairing] = useState<RemotePairing | null>(null);
  const [approvals, setApprovals] = useState<RemoteApproval[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // The project that answers: the first running one whose remote control is connected, else the first running one.
  const via = rows?.find((r) => r.status?.state === "online")?.p ?? rows?.find((r) => r.running)?.p ?? null;

  useEffect(() => {
    if (!m.verified || !m.report) return;
    let live = true;
    void (async () => {
      const next: ProjectRemote[] = [];
      let avail: RemoteAvailability | null = null;
      for (const p of studio) {
        if (!running(p, m.live)) {
          next.push({ p, running: false, status: null });
          continue;
        }
        if (!avail) {
          const a = await remoteCall<RemoteAvailability>(p.key, "GET", "/remote/available");
          if (a.body && typeof a.body.available === "boolean") avail = a.body;
        }
        const s = avail?.available ? await remoteCall<RemoteStatus>(p.key, "GET", "/remote/status") : null;
        next.push({ p, running: true, status: s?.body && typeof s.body.enabled === "boolean" ? s.body : null });
      }
      if (!live) return;
      setRows(next);
      setAvailable(avail);
      const first = next.find((r) => r.status?.state === "online") ?? next.find((r) => r.running);
      if (first && avail?.available) {
        const b = await remoteCall<{ browsers: RemoteBrowser[] }>(first.p.key, "GET", "/remote/browsers");
        if (live) setBrowsers(b.body?.browsers ?? []);
      } else setBrowsers(null);
    })();
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.verified, m.report, runningKeys, attempt]);

  // While a code is shown, the devices that scanned it are asked about every two seconds.
  useEffect(() => {
    if (!pairing || !via) return;
    let live = true;
    const poll = async () => {
      const r = await remoteCall<{ approvals: RemoteApproval[] }>(via.key, "GET", "/remote/approvals");
      if (live && r.body) setApprovals(r.body.approvals);
    };
    void poll();
    const t = setInterval(() => void poll(), 2000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [pairing, via]);

  if (!m.verified || !m.report || studio.length === 0) return null;
  if (!rows) {
    return (
      <div className="app-row app-remote">
        <div className="app-row-main">
          <div className="app-row-title"><span className="app-row-name">Remote control</span></div>
          <div className="muted small"><Busy>Asking each project's Studio</Busy></div>
        </div>
      </div>
    );
  }

  const act = async (what: string, f: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await f();
    } finally {
      setBusy(null);
    }
  };
  const pair = () => act("pair", async () => {
    if (!via) return;
    const r = await remoteCall<RemotePairing>(via.key, "POST", "/remote/pair");
    if (r.error || !r.body) return setError(r.error ?? "No pairing code came back.");
    setPairing(r.body);
  });
  const decide = (a: RemoteApproval, allow: boolean) => act(a.id, async () => {
    const r = await remoteCall(via!.key, "POST", `/remote/approvals/${a.id}`, { allow });
    if (r.error) return setError(r.error);
    setApprovals((x) => x.filter((y) => y.id !== a.id));
    if (allow) {
      setPairing(null);
      setAttempt((n) => n + 1);
    }
  });
  const revoke = (b: RemoteBrowser) => act(b.id, async () => {
    if (confirm !== b.id) return setConfirm(b.id);
    setConfirm(null);
    const r = await remoteCall(via!.key, "DELETE", `/remote/browsers/${b.id}`);
    if (r.error) return setError(r.error);
    setBrowsers((x) => x?.filter((y) => y.id !== b.id) ?? null);
  });
  const openStudio = (p: MachineProject) => void host()?.openstudio({ key: p.key, uproject: p.uproject, location: "#/settings/remote" });

  const anyRunning = rows.some((r) => r.running);
  return (
    <div className="app-row app-remote">
      <div className="app-row-main">
        <div className="app-row-title">
          <span className="app-row-name">Remote control</span>
          <span className="spacer" />
          <button className="ghost small" onClick={() => setAttempt((n) => n + 1)}>Check again</button>
        </div>
        <div className="muted small">Phones and browsers pair with this computer once, and reach every project here whose remote control is on.</div>
        {!anyRunning ? (
          <div className="small">Start a project's daemon, or open its Studio, to see and pair devices.</div>
        ) : !available ? (
          <div className="small">
            {via!.name}'s Studio did not say whether remote control is available. It may be too old: update it, then Check again.{" "}
            <button className="small" onClick={() => openStudio(via!)}>Open {via!.name}'s Studio</button>
          </div>
        ) : !available.available ? (
          <div className="small">
            {available.signedIn === false ? "Sign in to Studio in a project to use remote control." : "Remote control needs the Remote plan."}{" "}
            <button className="small" onClick={() => openStudio(via!)}>Open {via!.name}'s Studio</button>
          </div>
        ) : (
          <>
            <table className="app-table app-remote-projects">
              <thead><tr><th>Project</th><th>Remote control</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.p.key}>
                    <td>{r.p.name}</td>
                    <td className={r.status?.state === "online" ? "" : "dim"}>{stateLine(r)}</td>
                    <td>{r.running && r.status?.state !== "online" ? <button className="ghost small" onClick={() => openStudio(r.p)}>Turn on in Studio</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="small app-installs-head">Paired devices</div>
            {browsers === null ? (
              <div className="dim small"><Busy>Reading</Busy></div>
            ) : browsers.length === 0 ? (
              <div className="dim small">None yet.</div>
            ) : (
              <ul className="app-remote-devices">
                {browsers.map((b) => (
                  <li key={b.id} className="small">
                    <span>{b.label}</span> <span className="dim">paired {new Date(b.addedAt).toLocaleDateString()}</span>
                    <button className="ghost small" disabled={busy === b.id} onClick={() => void revoke(b)}>{confirm === b.id ? `Revoke ${b.label}? It loses every project` : "Revoke"}</button>
                  </li>
                ))}
              </ul>
            )}
            {pairing ? (
              <div className="app-remote-pairing">
                <img alt="Pairing code" width={180} height={180} src={`data:image/svg+xml;utf8,${encodeURIComponent(pairing.svg)}`} />
                <div className="small">
                  <div>Scan this with the phone's camera, or open the link in a browser.</div>
                  <div className="mono dim">{pairing.url.split("#")[0]}</div>
                  {pairing.expiresAt && <div className="dim">The code works until {new Date(pairing.expiresAt).toLocaleTimeString()}.</div>}
                  {approvals.length === 0 && <div className="dim"><Busy>Waiting for a device to scan it</Busy></div>}
                  {approvals.map((a) => (
                    <div key={a.id} className="app-remote-approval">
                      <strong>{a.label}</strong> wants to control this computer's projects. It shows the code {a.code}.
                      <button className="primary small" disabled={busy === a.id} onClick={() => void decide(a, true)}>Allow</button>
                      <button className="small" disabled={busy === a.id} onClick={() => void decide(a, false)}>Deny</button>
                    </div>
                  ))}
                  <button className="ghost small" onClick={() => setPairing(null)}>Done</button>
                </div>
              </div>
            ) : (
              <button disabled={busy === "pair" || via?.key === undefined || !rows.some((r) => r.status?.state === "online")} title={rows.some((r) => r.status?.state === "online") ? undefined : "Turn remote control on in a project's Studio first"} onClick={() => void pair()}>
                {busy === "pair" ? <Busy>Making a code</Busy> : "Pair a phone or browser"}
              </button>
            )}
          </>
        )}
        {error && <div className="banner bad small" role="alert">{error}</div>}
      </div>
    </div>
  );
}
