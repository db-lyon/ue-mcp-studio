import { useEffect, useState } from "react";
import { IMAGE_EDGES, MAX_SUBAGENTS_PER_TURN, UNLIMITED_SUBAGENTS, anythingConnected, type ImageSize, type KeyProviderId, type NativeOverview, type StudioSettings, type SubagentMode, type UsageSettings } from "@ue-mcp-studio/shared";
import { DEFAULT_MODEL_NOTE, WORKER_CHOICES_HELP, WORKER_NOTE, WORKER_SCOPE_HELP, WORKER_SCOPE_OPTIONS, withWorkerChoice } from "@ue-mcp-studio/client-core";
import { api, notThere } from "../../api";
import { EffortPicker, ModelPicker } from "../ModelPicker";
import { Head, type SettingsSection } from "../SettingsHub";
import { NativePanel } from "./NativePanel";
import { Card, NumberField, Row, Seg, Switch, useMessage } from "./controls";

export const IMAGE_SIZES: ReadonlyArray<{ id: ImageSize; name: string }> = [
  { id: "small", name: `Small ${IMAGE_EDGES.small}\u00a0px` },
  { id: "standard", name: `Standard ${IMAGE_EDGES.standard}\u00a0px` },
  { id: "full", name: `Full ${IMAGE_EDGES.full}\u00a0px` },
];

const SAME = "Same as main agent";

export const CONCURRENCY_HELP = "Most subagents one turn runs at once. Extra ones wait for a free slot. -1 for no limit.";

export const STARTS: ReadonlyArray<{ id: SubagentMode; name: string }> = [
  { id: "off", name: "Never" },
  { id: "asked", name: "When you ask" },
  { id: "automatic", name: "When work splits into independent parts" },
];

/**
 * Agents: the model every chat runs on, and what each vendor's own project
 * files give its models (instructions, subagents and skills), read only, and
 * the model, effort and start of Studio's own worker.
 */
export function AgentsSection({ onSection }: { onSection: (s: SettingsSection) => void }) {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [native, setNative] = useState<NativeOverview | null>(null);
  const msg = useMessage();
  const loadNative = () => api.native().then(setNative, (e: Error) => (notThere(e) ? setNative(null) : msg.fail(e)));
  useEffect(() => {
    api.settings().then(setSettings, msg.fail);
    void loadNative();
  }, []);
  const saveUsage = (u: Partial<UsageSettings>) => api.saveSettings({ usage: u }).then((s) => {
    setSettings(s);
    void loadNative();
  }, msg.fail);
  if (!settings) return <>{msg.node ?? <p className="muted">Loading</p>}</>;
  const anything = anythingConnected(settings);
  const workerOff = settings.usage.subagents === "off";
  return (
    <>
      <Head title="Agents" lead="The chat model, the worker, and the project's agent files (read only)." />
      {msg.node}
      <Card label="Main agent">
        <p className="muted small">{DEFAULT_MODEL_NOTE}</p>
        <div className="cfg-inline">
          <ModelPicker settings={settings} onSettings={setSettings} />
          <EffortPicker settings={settings} onSettings={setSettings} />
        </div>
        {settings.route === null && !anything && (
          <p className="banner warn small" style={{ marginTop: 10 }}>
            No model connected. <button className="link" onClick={() => onSection("models")}>Connect a sign-in or API key</button>.
          </p>
        )}
        {settings.route === null && anything && (
          <p className="banner warn small" style={{ marginTop: 10 }}>
            This model is not connected. <button className="link" onClick={() => onSection("models")}>Connect it</button> or pick another.
          </p>
        )}
        <Row title="Screenshot size" help="Longest side of images shown to agents. Larger costs more tokens.">
          <Seg label="Screenshot size" value={settings.usage.imageSize} options={IMAGE_SIZES} onChange={(v) => void saveUsage({ imageSize: v })} />
        </Row>
      </Card>

      <Card label="Worker">
        <p className="muted small">{WORKER_NOTE}</p>
        <div className="cfg-inline">
          <ModelPicker
            settings={settings}
            onSettings={setSettings}
            disabled={workerOff}
            follow={{
              label: "Worker model",
              same: SAME,
              // Any vendor's model: one of another vendor than the main agent's runs on its own sign-in or key.
              value: settings.usage.subagentModel?.model ?? null,
              vendor: settings.usage.subagentModel?.provider ?? null,
              anyVendor: true,
              onPick: (model, vendor) => saveUsage({ subagentModel: model && vendor ? { provider: vendor as KeyProviderId, model } : null }),
            }}
          />
          <EffortPicker
            settings={settings}
            onSettings={setSettings}
            disabled={workerOff}
            follow={{ label: "Worker effort", same: SAME, value: settings.usage.subagentEffort, onPick: (effort) => saveUsage({ subagentEffort: effort }) }}
          />
        </div>
        <Row title="Starts" help="Never: the agent starts no workers, including subagents defined in the project's agent files.">
          <Seg label="Worker starts" value={settings.usage.subagents} options={STARTS} onChange={(v) => void saveUsage({ subagents: v })} />
        </Row>
        <Row title="Models the agent may choose" help={WORKER_CHOICES_HELP}>
          <div className="cfg-inline">
            {settings.usage.workerChoices.map((c) => (
              <span key={`${c.provider}/${c.model}`} className="attach-chip">
                <span className="attach-name">{c.model}</span>
                <button
                  className="attach-remove"
                  disabled={workerOff}
                  aria-label={`Remove ${c.model}`}
                  title={`Remove ${c.model}`}
                  onClick={() => void saveUsage({ workerChoices: settings.usage.workerChoices.filter((x) => x !== c) })}
                >
                  {"×"}
                </button>
              </span>
            ))}
            <ModelPicker
              settings={settings}
              onSettings={setSettings}
              disabled={workerOff}
              follow={{
                label: "Add a model the agent may choose",
                same: "Add a model",
                value: null,
                anyVendor: true,
                onPick: async (model, vendor) => {
                  if (model && vendor) await saveUsage({ workerChoices: withWorkerChoice(settings.usage.workerChoices, { provider: vendor as KeyProviderId, model }) });
                },
              }}
            />
          </div>
        </Row>
        <Row title="Scope" help={WORKER_SCOPE_HELP}>
          <Seg label="Worker scope" value={settings.usage.workerScope} options={WORKER_SCOPE_OPTIONS} disabled={workerOff} onChange={(v) => void saveUsage({ workerScope: v })} />
        </Row>
        <Row inline title="Concurrency" help={CONCURRENCY_HELP}>
          {settings.usage.subagentsPerTurn === UNLIMITED_SUBAGENTS && <span className="muted small">No limit</span>}
          <NumberField
            label="Concurrency"
            value={settings.usage.subagentsPerTurn}
            min={1}
            max={MAX_SUBAGENTS_PER_TURN}
            extra={UNLIMITED_SUBAGENTS}
            disabled={workerOff}
            onSave={(n) => n !== null && void saveUsage({ subagentsPerTurn: n })}
          />
        </Row>
      </Card>

      <div className="cfg-block-head">
        <Row inline title="Project agent files" help="Instructions, subagents and skills from the project and your home folder.">
          <Switch label="Read the project's agent files" on={settings.usage.projectInstructions} onChange={(v) => void saveUsage({ projectInstructions: v })} />
        </Row>
      </div>
      {native && settings.usage.projectInstructions && <NativePanel overview={native} onConnect={() => onSection("models")} />}
    </>
  );
}
