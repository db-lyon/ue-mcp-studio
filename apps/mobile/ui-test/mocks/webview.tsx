/**
 * react-native-webview for component tests and the visual QA page: an
 * iframe holding the page, with a stand-in for the native postMessage
 * channel. Inside, `window.ReactNativeWebView.postMessage` reaches the
 * host's onMessage; injectJavaScript runs in the frame. Tests read each
 * mounted WebView's props and injected scripts from `webViews`.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

type Props = {
  source: { html: string };
  injectedJavaScriptBeforeContentLoaded?: string;
  onMessage?: (e: { nativeEvent: { data: string } }) => void;
  testID?: string;
  accessibilityLabel?: string;
  onShouldStartLoadWithRequest?: (r: { url: string }) => boolean;
  allowFileAccess?: boolean;
  originWhitelist?: string[];
};

export const webViews: Array<{ props: Props; injected: string[] }> = [];
let next = 0;

export const WebView = forwardRef<{ injectJavaScript(s: string): void }, Props>(function WebView(props, ref) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const id = useRef(`rnwv-${next++}`).current;
  const entry = useRef<{ props: Props; injected: string[] }>({ props, injected: [] }).current;
  entry.props = props;
  useEffect(() => {
    webViews.push(entry);
    const on = (e: MessageEvent) => {
      const d = e.data as { rnwv?: string; data?: string } | null;
      if (d && d.rnwv === id && typeof d.data === "string") entry.props.onMessage?.({ nativeEvent: { data: d.data } });
    };
    window.addEventListener("message", on);
    return () => {
      window.removeEventListener("message", on);
      webViews.splice(webViews.indexOf(entry), 1);
    };
  }, []);
  useImperativeHandle(ref, () => ({
    injectJavaScript: (s: string) => {
      entry.injected.push(s);
      try {
        (frame.current?.contentWindow as unknown as { eval?: (s: string) => unknown } | null)?.eval?.(s);
      } catch {
        // A frame that has not loaded yet.
      }
    },
  }));
  // A WebView's page is its own top window: parent is the page itself, and only the native channel reaches the app.
  const channel = `<script>(function(){var host=parent;window.ReactNativeWebView={postMessage:function(s){host.postMessage({rnwv:${JSON.stringify(id)},data:s},"*")}};try{window.parent=window}catch(e){}})();${props.injectedJavaScriptBeforeContentLoaded ?? ""}</script>`;
  const html = props.source.html.replace(/<head[^>]*>/i, (h) => h + channel);
  return <iframe ref={frame} data-testid={props.testID} title={props.accessibilityLabel} srcDoc={html.includes(channel) ? html : channel + html} style={{ width: "100%", height: "100%", border: 0 }} />;
});

export default WebView;
