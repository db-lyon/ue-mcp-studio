/**
 * Whether a shell command or a file change stays inside the project folder,
 * for the "Allow in project" approval rule. A file change names its path. A
 * command is read for the paths it names and the programs it starts:
 *
 * - Anything that writes, or could write, outside the folder asks: a path
 *   outside it, a redirect to one, or a path that only resolves when the
 *   command runs (a home folder, an environment variable, a substitution).
 * - A program that runs code the command line does not show (an interpreter,
 *   a shell, a script file) asks wherever it runs, because what the code opens
 *   cannot be read from the command (#674).
 * - A program that only reads (ls, cat, grep, find without -delete or -exec)
 *   may name paths outside the folder, such as the engine's source, without
 *   asking (#554). Its output still asks when redirected outside.
 *
 * This decides when to ask. It does not sandbox the programs a command starts.
 */
import * as path from "node:path";
import { resolvePath } from "./local-tools.js";

const caseless = process.platform === "win32";

/** True when `p` is the project folder or under it. */
export function insideProject(projectDir: string, p: string): boolean {
  const root = path.resolve(projectDir);
  const target = path.resolve(p);
  const [a, b] = caseless ? [root.toLowerCase(), target.toLowerCase()] : [root, target];
  const rel = path.relative(a, b);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Text that only becomes a path when the command runs. */
const DYNAMIC = /(^|[^\w])~|\$HOME\b|\$\{HOME\}|\$env:|\$\{env:|%[A-Za-z_][\w()]*%|\$\(|`|\$\{?(?:USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|TMPDIR|ProgramFiles|SystemRoot|windir)\b/i;

/** Places a command may name that are not files on disk. */
const HARMLESS = new Set(["/dev/null", "nul", "/dev/stdout", "/dev/stderr"]);

/** Programs that run code the command line does not show: they ask wherever they run. */
const RUNS_CODE = new Set([
  "python", "python2", "python3", "py", "pythonw", "node", "deno", "bun", "ruby", "perl", "php", "lua", "rscript", "java", "osascript",
  "powershell", "pwsh", "cmd", "bash", "sh", "zsh", "dash", "fish", "ksh", "wsl", "cscript", "wscript", "mshta", "rundll32",
  "eval", "source", ".", "xargs", "invoke-expression", "iex", "start-process", "invoke-command", "icm",
]);

/** A program named by its script file: it runs whatever the file says. */
const SCRIPT_FILE = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|pyw|js|mjs|cjs|ts|rb|pl|php|lua|vbs|vbe|wsf|jse)$/i;

/** Programs that only read what they name: outside paths do not ask, unless their output goes outside. */
const READS_ONLY = new Set([
  "ls", "dir", "cat", "type", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "ag", "find", "wc", "stat", "file", "du", "df",
  "tree", "diff", "cmp", "md5sum", "sha1sum", "sha256sum", "realpath", "readlink", "basename", "dirname", "test", "[", "pwd", "echo", "printf",
  "which", "where", "get-content", "gc", "get-childitem", "gci", "select-string", "sls", "test-path", "get-item", "gi", "resolve-path", "get-filehash",
]);

/** find's actions that change or run something. */
const FIND_ACTS = new Set(["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprint0", "-fprintf", "-fls"]);

/** Words before the program that do not change what runs. */
const WRAPPERS = new Set(["env", "time", "nice", "nohup", "sudo", "command", "builtin", "exec", "start", "call"]);

interface Token {
  text: string;
  quoted: boolean;
  /** The target of an output redirect (`>`, `>>`). */
  out: boolean;
}

/** The command split into its simple commands, each a list of words, respecting quotes and redirects. */
function segments(command: string): Token[][] {
  const out: Token[][] = [];
  let seg: Token[] = [];
  let cur = "";
  let quoted = false;
  let started = false;
  let nextOut = false;
  const endToken = () => {
    if (started) seg.push({ text: cur, quoted, out: nextOut });
    if (started) nextOut = false;
    cur = "";
    quoted = false;
    started = false;
  };
  const endSegment = () => {
    endToken();
    if (seg.length) out.push(seg);
    seg = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === '"' || c === "'") {
      const close = command.indexOf(c, i + 1);
      const end = close < 0 ? command.length : close;
      cur += command.slice(i + 1, end);
      quoted = true;
      started = true;
      i = end;
      continue;
    }
    if (/\s/.test(c) && c !== "\n") {
      endToken();
      continue;
    }
    if (c === ">" || (c === "&" && command[i + 1] === ">")) {
      // A file descriptor number before > is not a word: 2>file.
      if (/^\d+$/.test(cur) && !quoted) {
        cur = "";
        started = false;
      }
      endToken();
      if (c === "&") i++;
      if (command[i + 1] === ">") i++;
      // >&1 duplicates a descriptor; it names no file.
      if (command[i + 1] === "&") {
        i++;
        while (/[\d-]/.test(command[i + 1] ?? "")) i++;
        continue;
      }
      nextOut = true;
      continue;
    }
    if (c === ";" || c === "|" || c === "&" || c === "\n" || c === "(" || c === ")") {
      endSegment();
      continue;
    }
    if (c === "<") {
      endToken();
      continue;
    }
    cur += c;
    started = true;
  }
  endSegment();
  return out;
}

/** The words of a token that could be paths: split on spaces, quotes, redirects, pipes and assignments. */
function words(text: string): string[] {
  return text.split(/[\s"'|;&<>(),=]+/).filter(Boolean);
}

/** A word that names a place: absolute, a UNC share, or climbing with `..`. */
function namesPlace(w: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(w) || /^[\\/]/.test(w) || /(^|[\\/])\.\.([\\/]|$)/.test(w);
}

/** A quoted word that is one path, spaces and all, rather than code that holds paths. */
const wholePath = (t: Token): boolean => t.quoted && namesPlace(t.text) && !/[()'",;=<>|]/.test(t.text);

/** The places a token names that are not inside the project; "unc" for a network share. */
function outsidePlaces(projectDir: string, t: Token): string[] {
  const found: string[] = [];
  for (const raw of wholePath(t) ? [t.text] : words(t.text)) {
    // A URL is not a path. A cmd-style switch such as /s reads as a root path and asks.
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) continue;
    if (HARMLESS.has(raw.toLowerCase())) continue;
    if (!namesPlace(raw)) continue;
    if (raw.startsWith("\\\\") || raw.startsWith("//")) found.push("unc");
    else if (!insideProject(projectDir, resolvePath(projectDir, raw))) found.push(raw);
  }
  return found;
}

/** The program a simple command starts, lower case without its folder or .exe, and where its arguments begin. */
function programOf(seg: Token[]): { name: string; file: string; at: number } | null {
  let i = 0;
  while (i < seg.length && !seg[i].quoted && /^[A-Za-z_]\w*=/.test(seg[i].text)) i++;
  while (i < seg.length && WRAPPERS.has(seg[i].text.toLowerCase())) i++;
  if (i >= seg.length) return null;
  const file = seg[i].text;
  const name = (file.split(/[\\/]/).pop() ?? file).toLowerCase().replace(/\.exe$/, "");
  return { name, file, at: i };
}

/**
 * Why a command asks under "Allow in project", worded to follow "it", or null
 * when it stays inside the project folder.
 */
export function commandOutsideReason(projectDir: string, command: string): string | null {
  if (DYNAMIC.test(command)) return "names a path that is only known when it runs";
  // A bare cd goes to the home folder.
  if (/(^|[;&|]\s*)cd\s*($|[;&|])/.test(command.trim())) return "changes to the home folder";
  for (const seg of segments(command)) {
    const program = programOf(seg);
    if (program && (RUNS_CODE.has(program.name) || SCRIPT_FILE.test(program.file))) return `runs ${program.name}, which can open files anywhere`;
    const readsOnly = !!program && READS_ONLY.has(program.name) && !(program.name === "find" && seg.some((t) => FIND_ACTS.has(t.text)));
    for (const t of seg) {
      const places = outsidePlaces(projectDir, t);
      if (places.length === 0) continue;
      if (places.includes("unc")) return "names a network share";
      if (t.out) return `writes to ${places[0]}, outside the project`;
      if (!readsOnly) return `names ${places[0]}, outside the project`;
    }
  }
  return null;
}

/** True when nothing in the command reaches outside the project folder. */
export function commandInsideProject(projectDir: string, command: string): boolean {
  return commandOutsideReason(projectDir, command) === null;
}

/**
 * Why a call asks under "Allow in project", worded to follow "it", or null
 * when it stays inside the project folder. Code a ue-mcp action runs in the
 * editor can open anything, so it always asks.
 */
export function callOutsideReason(projectDir: string, name: string, input: Record<string, unknown>): string | null {
  if (name === "shell") return typeof input.command === "string" ? commandOutsideReason(projectDir, input.command) : "has no command";
  if (name === "write_file" || name === "edit_file") {
    return typeof input.path === "string" && insideProject(projectDir, resolvePath(projectDir, input.path)) ? null : "changes a file outside the project";
  }
  return "runs code in the editor, which can open files anywhere";
}

/** Whether a shell, write_file or edit_file call stays inside the project folder. */
export function callInsideProject(projectDir: string, name: string, input: Record<string, unknown>): boolean {
  return callOutsideReason(projectDir, name, input) === null;
}
