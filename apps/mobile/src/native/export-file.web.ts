/**
 * export-file.ts on the web harness and in tests: the file is downloaded, and
 * every save is kept on globalThis.__studioExports for tests to read.
 */
const g = globalThis as { __studioExports?: Array<{ fileName: string; mimeType: string; text: string; via: "folder" | "share" }> };

export async function saveToFolder(fileName: string, mimeType: string, text: string): Promise<string | null> {
  (g.__studioExports ??= []).push({ fileName, mimeType, text, via: "folder" });
  if (typeof document !== "undefined" && typeof URL.createObjectURL === "function") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: mimeType }));
    a.download = fileName;
    a.click();
  }
  return "Downloads";
}

const picks = globalThis as { __studioPickFile?: { name: string; text: string } | null };

/** Tests set globalThis.__studioPickFile to the file the picker returns. */
export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  return picks.__studioPickFile ?? null;
}

export async function shareText(fileName: string, text: string): Promise<void> {
  (g.__studioExports ??= []).push({ fileName, mimeType: "text/plain", text, via: "share" });
}
