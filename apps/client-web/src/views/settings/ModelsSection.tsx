import { useEffect, useState } from "react";
import { accountSignedInAs, DEFAULT_ROUTE_ORDER, KEY_PROVIDER_IDS, OFFERED_SIGN_INS, PROVIDERS, STUDIO_PLAN_AVAILABLE, routesInOrder, type ModelCatalog, type ProviderId, type RouteOrder, type SignInId, type StudioSettings } from "@ue-mcp-studio/shared";
import { signInStatus } from "@ue-mcp-studio/client-core";
import { api } from "../../api";
import { ClaudeLoginWhy, KeyForm, SignInForm } from "../ModelPicker";
import { AccountView } from "../Account";
import { Head } from "../SettingsHub";
import { Card, Row, Seg, useMessage } from "./controls";
import { EndpointsCard } from "./EndpointsCard";
import { RemoteReadOnly } from "./RemoteReadOnly";

const ROUTE_ORDER_OPTIONS: ReadonlyArray<{ id: RouteOrder; name: string; title: string }> = [
  { id: "signins-first", name: "Sign-ins first", title: "The sign-in runs it; the key only when not signed in." },
  { id: "keys-first", name: "Keys first", title: "The key runs it; the sign-in only when no key is saved." },
];

/** The vendor whose models each sign-in runs. */
const SIGN_IN_VENDOR: Record<SignInId, string> = { claude: "anthropic", chatgpt: "openai", studio: "anthropic" };

const ROUTE_NAME: Record<SignInId | "key", string> = { claude: "Claude sign-in", chatgpt: "ChatGPT sign-in", studio: "Studio plan", key: "key" };

/**
 * Models & accounts: what can run models on this machine. Agents choose
 * models; this page decides how each is reached.
 */
export function ModelsSection() {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null);
  const [gatewayUrl, setGatewayUrl] = useState("");
  const msg = useMessage();
  const refresh = () => {
    api.settings().then((s) => {
      setSettings(s);
      setGatewayUrl(s.gatewayUrl);
    }, msg.fail);
    api.models().then(setCatalog, () => setCatalog(null));
  };
  useEffect(refresh, []);
  if (!settings) return <>{msg.node ?? <p className="muted">Loading</p>}</>;
  /** One vendor order on every card and every state; the dot, not the position, says what is connected. */
  const vendorRank = (id: string): number => {
    const v = (KEY_PROVIDER_IDS as readonly string[]).includes(id) ? id : SIGN_IN_VENDOR[id as SignInId];
    const i = (KEY_PROVIDER_IDS as readonly string[]).indexOf(v ?? "");
    return i < 0 ? KEY_PROVIDER_IDS.length : i;
  };
  const byVendor = <T extends ProviderId>(ids: readonly T[]): T[] => [...ids].sort((a, b) => vendorRank(a) - vendorRank(b));
  const order = settings.routeOrder ?? DEFAULT_ROUTE_ORDER;
  const setOrder = (routeOrder: RouteOrder) => api.saveSettings({ routeOrder }).then(refresh, msg.fail);
  const keyOnly = KEY_PROVIDER_IDS.filter((v) => !OFFERED_SIGN_INS.some((s) => SIGN_IN_VENDOR[s] === v)).map((v) => PROVIDERS[v].name);
  return (
    <>
      <Head title="Models & accounts" lead="How models are reached on this machine." />
      {msg.node}
      <RemoteReadOnly>
      <div className="cfg-cols">
        <Card label="Sign-ins">
          <p className="cfg-note">Runs the vendor's models on your plan.</p>
          {byVendor(OFFERED_SIGN_INS).map((p) => <ProviderRow key={p} provider={p} settings={settings} onChange={refresh} onError={msg.fail} />)}
          {keyOnly.length > 0 && <p className="cfg-note">{keyOnly.join(" and ")}: key only.</p>}
        </Card>
        <Card label="API keys">
          <p className="cfg-note">Stored on this machine, used by every project.</p>
          {byVendor(KEY_PROVIDER_IDS).map((p) => <ProviderRow key={p} provider={p} settings={settings} onChange={refresh} onError={msg.fail} />)}
        </Card>
      </div>
      <EndpointsCard onChange={refresh} />
      </RemoteReadOnly>
      <Card label="Models">
        <Row title="Route order" help="For models a sign-in and a key can both run.">
          <Seg label="Route order" value={order} options={ROUTE_ORDER_OPTIONS} onChange={(o) => void setOrder(o)} />
        </Row>
        <div className="scroll-x">
          <table className="cfg-table blocks">
            <thead>
              <tr><th>Model</th><th>Routes, in order</th><th className="r">Runs on</th></tr>
            </thead>
            <tbody>
              {[...(catalog?.providers ?? [])].sort((a, b) => vendorRank(a.id) - vendorRank(b.id)).flatMap((v) => v.models.map((m) => {
                // A custom endpoint runs its own models: it is their one route.
                const routes: Array<{ id: SignInId | "key" | "endpoint"; on: boolean }> = v.endpoint
                  ? [{ id: "endpoint", on: true }]
                  : routesInOrder(m.signIns, order).map((r) => ({ id: r, on: r === "key" ? v.connected : !!catalog!.signedIn[r] }));
                const runs = routes.find((r) => r.on);
                const routeName = (id: SignInId | "key" | "endpoint") => (id === "endpoint" ? v.name : id === "key" ? `${v.name} key` : ROUTE_NAME[id]);
                // An endpoint whose model list failed still runs the models it had, in a warning state.
                const failed = v.endpoint?.listError;
                return (
                  <tr key={`${v.id}:${m.id}`}>
                    <td><div><strong>{v.name} {m.name}</strong>{v.endpoint && <div className="dim small">Custom endpoint</div>}</div></td>
                    <td data-label="Routes">
                      {routes.map((r) => (
                        <div key={r.id} className="cfg-inline small">
                          <span className={`dot ${r.on ? (r.id === "endpoint" && failed ? "warn" : "ok") : ""}`} />
                          <span className={r.on ? "" : "dim"}>{routeName(r.id)}</span>
                        </div>
                      ))}
                    </td>
                    <td className="r small" data-label="Runs on">{runs ? (runs.id === "endpoint" && failed ? <span className="tag warn" title={failed}>{routeName(runs.id)}: models not read</span> : <span className="tag ok">{routeName(runs.id)}</span>) : <span className="dim">Not connected</span>}</td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
        <p className="cfg-note">Vendors with a key list their current models{catalog?.providers.some((p) => p.source === "default") ? "; others show a built-in list" : ""}.</p>
      </Card>
      {STUDIO_PLAN_AVAILABLE && (
        <>
          <AccountView />
          <details className="card advanced">
            <summary className="muted small">Advanced</summary>
            <RemoteReadOnly>
            <div className="cfg-inline">
              <span className="muted">Studio gateway</span>
              <input value={gatewayUrl} onChange={(e) => setGatewayUrl(e.target.value)} aria-label="Studio gateway URL" />
              <button onClick={() => api.saveSettings({ gatewayUrl }).then(() => msg.ok("Saved."), msg.fail)}>Save</button>
            </div>
            </RemoteReadOnly>
          </details>
        </>
      )}
    </>
  );
}

/** One sign-in or one vendor key: whether it is connected, and connecting or disconnecting it. */
export function ProviderRow({ provider, settings, onChange, onError }: {
  provider: ProviderId;
  settings: StudioSettings;
  onChange: () => void;
  onError: (e: Error) => void;
}) {
  const [open, setOpen] = useState(false);
  const connected = settings.connected[provider];
  const signIn = provider === "studio" || provider === "claude" || provider === "chatgpt";
  const status = provider === "claude" || provider === "chatgpt"
    ? signInStatus(settings, provider)
    : signIn
      ? settings.account ? accountSignedInAs(settings.account) : "Not signed in"
      : connected ? "Key saved" : "No key";
  const disconnect = () =>
    api.saveSettings(signIn ? { signOut: provider } : { keys: { [provider]: "" } }).then(onChange, onError);
  return (
    <div className="toggle-row inline">
      <span className={`dot ${connected ? "ok" : ""}`} style={{ marginTop: 6 }} />
      <div className="grow">
        <div className="t"><strong>{signIn ? ROUTE_NAME[provider as SignInId] : `${PROVIDERS[provider].name} key`}</strong> <span className="muted small">{status}</span></div>
        {signIn && !connected && <SignInForm id={provider} onDone={onChange} />}
        {!signIn && open && !connected && <KeyForm provider={provider} onSaved={() => { setOpen(false); onChange(); }} />}
      </div>
      {connected && provider === "studio" && settings.account?.via === "ue-mcp-login" ? (
        <span className="dim small">from ue-mcp login</span>
      ) : connected && provider === "claude" ? (
        <span className="dim small">from Claude Code <ClaudeLoginWhy /></span>
      ) : connected ? (
        <button onClick={() => void disconnect()}>{signIn ? "Sign out" : "Remove key"}</button>
      ) : signIn ? null : (
        <button onClick={() => setOpen(!open)}>{open ? "Cancel" : "Add key"}</button>
      )}
    </div>
  );
}
