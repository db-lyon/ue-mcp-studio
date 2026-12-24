/** What a Claude model id says: its family and version, so a new model needs no entry of its own in Studio. */

export interface ClaudeId {
  family: string;
  major: number;
  minor: number;
}

/** claude-opus-5-6, or claude-haiku-4-5-20251001 with its release date; null for any other shape. */
export function parseClaudeId(id: string): ClaudeId | null {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m && { family: m[1], major: Number(m[2]), minor: Number(m[3] ?? 0) };
}

/** Newest first, within a family. */
export const byVersion = (a: ClaudeId, b: ClaudeId): number => b.major - a.major || b.minor - a.minor;

/** "Opus 5.6" for claude-opus-5-6; null for an id that does not name a family and version. */
export function claudeName(id: string): string | null {
  const v = parseClaudeId(id);
  return v && `${v.family[0].toUpperCase()}${v.family.slice(1)} ${v.major}${v.minor ? `.${v.minor}` : ""}`;
}

/** A model as the Claude runtime's supportedModels() reports it. */
export interface RuntimeModel {
  value: string;
  resolvedModel?: string;
  displayName: string;
}

const bare = (id: string): string => id.replace(/\[1m\]$/, "");

/** How many versions of a family the picker offers: the runtime lists every one it can still run. */
const VERSIONS = 2;

/** The runtime's models for the picker: each once under its full id, the newest versions of each family. */
export function claudePickerModels(rows: readonly RuntimeModel[]): Array<{ id: string; name: string }> {
  const families = new Map<string, Array<{ id: string; name: string; version: ClaudeId }>>();
  for (const id of new Set(rows.map((r) => bare(r.resolvedModel || r.value)))) {
    const version = parseClaudeId(id);
    if (!version) continue;
    const list = families.get(version.family) ?? [];
    if (!list.some((m) => byVersion(m.version, version) === 0)) list.push({ id, name: claudeName(id)!, version });
    families.set(version.family, list);
  }
  return [...families.values()].flatMap((list) => list.sort((a, b) => byVersion(a.version, b.version)).slice(0, VERSIONS).map(({ id, name }) => ({ id, name })));
}

/** The runtime's id for the model asked for, with or without its context suffix or release date. Never another model. */
export function sameClaudeModel(wanted: string, ids: readonly string[]): string | null {
  const undated = (id: string) => bare(id).replace(/-\d{8}$/, "");
  return ids.find((x) => x === wanted) ?? ids.find((x) => bare(x) === bare(wanted)) ?? ids.find((x) => undated(x) === undated(wanted)) ?? null;
}
