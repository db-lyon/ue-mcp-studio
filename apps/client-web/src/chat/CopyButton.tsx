import { useState } from "react";
import { COPIED_MS, NO_COPY_ATTR } from "@ue-mcp-studio/client-core";

/** A button that puts `text` on the clipboard and says so for a moment: the copy glyph when `icon`, else its label. */
export function CopyButton({ text, className, label, done, icon }: { text: string; className: string; label: string; done: string; icon?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    }, () => undefined);
  };
  const said = copied ? done : label;
  return (
    <button type="button" className={className} aria-label={said} title={said} onClick={copy} {...{ [NO_COPY_ATTR]: "" }}>
      {icon ? (
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {copied ? <path d="M3.5 8.5l3 3 6-7" /> : <><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 3.5v-.5A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" /></>}
        </svg>
      ) : said}
    </button>
  );
}
