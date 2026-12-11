/**
 * The phone app's own update (#657), in About: checks the Studio release on
 * the install's channel, says what it found, and downloads and installs a
 * newer APK. Nothing is said to be up to date until GitHub has answered.
 */
import { useEffect, useState } from "react";
import { Linking, View } from "react-native";
import { canSelfUpdate, checkForUpdate, installUpdate, installedCode } from "../native/app-update";
import { megabytes, type AppUpdate, type UpdateChannel } from "../native/app-update-pick";
import { Banner, bannerText, Button, Card, font, Loading, T, useTheme } from "../ui";

type State =
  | { kind: "checking" }
  | { kind: "current"; channel: UpdateChannel }
  | { kind: "available"; channel: UpdateChannel; update: AppUpdate }
  | { kind: "installing"; update: AppUpdate }
  | { kind: "handed"; update: AppUpdate }
  | { kind: "failed"; error: string; update?: AppUpdate };

const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : "The update check did not finish.");

export function AppUpdateCard() {
  const t = useTheme();
  const [state, setState] = useState<State>({ kind: "checking" });
  const [attempt, setAttempt] = useState(0);
  const small = { ...font(t, "sans", 400, 12, t.base.lineHeight / t.base.size), color: t.c.dim };

  useEffect(() => {
    if (!canSelfUpdate()) return;
    let live = true;
    setState({ kind: "checking" });
    checkForUpdate().then(
      ({ channel, update }) => live && setState(update ? { kind: "available", channel, update } : { kind: "current", channel }),
      (e) => live && setState({ kind: "failed", error: errorText(e) }),
    );
    return () => void (live = false);
  }, [attempt]);

  if (!canSelfUpdate()) return null;
  const install = async (u: AppUpdate) => {
    setState({ kind: "installing", update: u });
    try {
      await installUpdate(u);
      setState({ kind: "handed", update: u });
    } catch (e) {
      setState({ kind: "failed", error: `The update was not installed: ${errorText(e)}`, update: u });
    }
  };
  const channelName = (c: UpdateChannel) => (c === "beta" ? "beta" : "stable");

  return (
    <Card style={{ padding: 14, gap: 10 }}>
      {state.kind === "checking" ? <Loading>Checking for an app update</Loading> : null}
      {state.kind === "current" ? <T style={small}>{`This app is up to date on the ${channelName(state.channel)} channel (build ${installedCode()}).`}</T> : null}
      {state.kind === "available" ? (
        <>
          <T>{`Build ${state.update.versionCode} is ready, from Studio ${state.update.studio}${state.update.prerelease ? " (beta)" : ""}.`}</T>
          <T style={small}>{`You have build ${installedCode()}. Android asks once to allow installs from UE-MCP Studio, then installs it over this app.${state.update.size ? ` ${megabytes(state.update.size)}.` : ""}`}</T>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button title="Download and install" variant="primary" onPress={() => void install(state.update)} />
            {state.update.notesUrl ? <Button title="What's new" onPress={() => void Linking.openURL(state.update.notesUrl!)} /> : null}
          </View>
        </>
      ) : null}
      {state.kind === "installing" ? <Loading>{`Downloading build ${state.update.versionCode}`}</Loading> : null}
      {state.kind === "handed" ? (
        <>
          <T style={small}>{`Android's installer has build ${state.update.versionCode}. Confirm there to finish; the app restarts on the new build.`}</T>
          <Button title="Open the installer again" onPress={() => void install(state.update)} style={{ alignSelf: "flex-start" }} />
        </>
      ) : null}
      {state.kind === "failed" ? (
        <Banner kind="bad" role="alert" style={{ gap: 8, marginBottom: 0 }}>
          <T style={{ ...small, color: bannerText(t, "bad") }}>{state.error}</T>
          <Button title="Try again" onPress={() => (state.update ? void install(state.update) : setAttempt((n) => n + 1))} style={{ alignSelf: "flex-start" }} />
        </Banner>
      ) : null}
    </Card>
  );
}
