// Kompakter Diff für das MCP-Werkzeug agent_diff: git status, Änderungen im Arbeitsordner und, auf einem eigenen Branch,
// die Commits gegenüber dem Hauptbranch, dazu ein gekürzter Patch und ein offener PR. Nur lesend, ohne Netz (kein fetch);
// der PR kommt aus gitInfo (gh, eine Minute zwischengespeichert). Inhalte von Dateien, die nach Schlüssel oder
// Zugangsdaten aussehen, stehen nie im Patch, nur ihr Name in der Liste.
import { basename } from "path";
import { gitInfo, hardened, type Exec, type GitInfo, type PullRequest } from "./git.ts";

export type DiffFile = { path: string; status?: string; added?: number; removed?: number; binary?: boolean; hidden?: boolean };
export type AgentDiff = {
  repo: true; root: string; branch: string | null; upstream: string | null; ahead: number; behind: number;
  changes: DiffFile[];                                  // nicht committet (auch unverfolgt)
  base: string | null; commits: string[]; branchFiles: DiffFile[];   // eigener Branch gegenüber base
  patch: string; patchOf: "changes" | "branch" | null; truncated: boolean; omitted: string[];
  pr: PullRequest | null;
} | { repo: false };

const SECRETISH = /(^\.env(\..*)?$|\.env$|\.(pem|key|p12|pfx|jks|kdbx|keystore|tokens)$|^id_(rsa|ed25519|ecdsa)|secret|credential|token[^/]*\.json$)/i;
export const secretish = (path: string) => SECRETISH.test(basename(path));

const DIFF = ["diff", "--no-color", "--no-ext-diff", "--no-textconv"];
export const PATCH_LINES = 200, PATCH_CHARS = 8000, FILE_LINES = 50, MAX_FILES = 40, MAX_UNTRACKED = 5;

// --numstat -z: "<plus>\t<minus>\t<pfad>\0" oder bei Umbenennung "<plus>\t<minus>\t\0<alt>\0<neu>\0"; Binär hat "-"
export function parseNumstat(out: string): DiffFile[] {
  const parts = out.split("\0");
  const files: DiffFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i]);
    if (!m) continue;
    let path = m[3];
    if (!path) { path = parts[i + 2] ?? ""; i += 2; }
    if (!path) continue;
    const binary = m[1] === "-";
    files.push({ path, ...(binary ? { binary: true } : { added: Number(m[1]), removed: Number(m[2]) }) });
  }
  return files;
}

// Patch kürzen: Kopfzeilen (index, ---/+++ ) weg, je Datei höchstens FILE_LINES Zeilen, insgesamt PATCH_LINES und PATCH_CHARS
export function compactPatch(raw: string, limits = { lines: PATCH_LINES, chars: PATCH_CHARS, perFile: FILE_LINES }): { patch: string; truncated: boolean; omitted: string[] } {
  const blocks: { name: string; lines: string[]; head: boolean }[] = [];
  for (const l of raw.split("\n")) {
    const h = /^diff --git "?a\/.*? "?b\/(.*?)"?$/.exec(l);
    if (h) { blocks.push({ name: h[1], lines: ["### " + h[1]], head: true }); continue; }
    const cur = blocks[blocks.length - 1];
    if (!cur) continue;
    // Kopf bis zum ersten Hunk: nur Hinweise wie "new file" oder "Binary files" behalten; danach jede Zeile, auch "--- x"
    if (cur.head) {
      if (l.startsWith("@@")) cur.head = false;
      else if (!/^(new file|deleted file|rename from|rename to|Binary files)/.test(l)) continue;
    }
    cur.lines.push(l);
  }
  const out: string[] = [], omitted: string[] = [];
  let chars = 0, truncated = false;
  for (const b of blocks) {
    while (b.lines.length && b.lines[b.lines.length - 1] === "") b.lines.pop();
    let ls = b.lines;
    if (ls.length > limits.perFile) { ls = [...ls.slice(0, limits.perFile), `… ${b.lines.length - limits.perFile} more lines`]; truncated = true; }
    const size = ls.reduce((s, x) => s + x.length + 1, 0);
    if (out.length + ls.length > limits.lines || chars + size > limits.chars) { omitted.push(b.name); truncated = true; continue; }
    out.push(...ls); chars += size;
  }
  return { patch: out.join("\n"), truncated, omitted };
}

async function git(exec: Exec, root: string, S: string[], args: string[], ok = [0]) {
  const r = await exec(["git", "-C", root, ...S, ...args], { timeoutMs: 15_000 });
  return ok.includes(r.code) ? r.out : null;
}

// Hauptbranch zum Vergleich: origin/HEAD, sonst origin/main, origin/master, main, master (lokaler Stand, kein fetch)
async function baseRef(exec: Exec, root: string, S: string[], branch: string | null): Promise<string | null> {
  const head = (await git(exec, root, S, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]))?.trim().replace(/^refs\/remotes\//, "");
  for (const c of [head, "origin/main", "origin/master", "main", "master"]) {
    if (!c || c === branch) continue;
    if (await git(exec, root, S, ["rev-parse", "--verify", "--quiet", c + "^{commit}"]) !== null) return c;
  }
  return null;
}

export async function agentDiff(exec: Exec, cwd: string, withPr = true): Promise<AgentDiff> {
  const info: GitInfo = await gitInfo(exec, cwd, withPr);
  if (!info.repo) return { repo: false };
  const root = info.root, st = info.status;
  const S = await hardened(exec, root);
  const hasHead = await git(exec, root, S, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== null;
  const mark = (f: DiffFile) => secretish(f.path) ? { ...f, hidden: true } : f;

  // Nicht Committetes: Zahlen aus numstat gegen HEAD, Art aus git status, unverfolgte Dateien dazu
  const kind = new Map(st.files.map(f => [f.path, f.kind]));
  const tracked = hasHead && st.files.some(f => f.kind !== "unverfolgt") ? parseNumstat(await git(exec, root, S, [...DIFF, "--numstat", "-z", "HEAD"]) || "") : [];
  const untracked = st.files.filter(f => f.kind === "unverfolgt").map(f => ({ path: f.path, status: f.kind }));
  const changes: DiffFile[] = [...tracked.map(f => ({ ...f, status: kind.get(f.path) })), ...untracked.filter(u => !tracked.some(t => t.path === u.path))]
    .concat(hasHead ? [] : st.files.filter(f => f.kind !== "unverfolgt").map(f => ({ path: f.path, status: f.kind })))
    .map(mark);

  // Eigener Branch: Commits und Dateien gegenüber dem Hauptbranch (ab dem gemeinsamen Vorfahren)
  const base = hasHead ? await baseRef(exec, root, S, st.branch) : null;
  let commits: string[] = [], branchFiles: DiffFile[] = [];
  if (base) {
    const log = await git(exec, root, S, ["log", "--no-color", "--format=%h %s", "-20", base + "..HEAD"]);
    commits = (log || "").split("\n").filter(Boolean);
    if (commits.length) branchFiles = parseNumstat(await git(exec, root, S, [...DIFF, "--numstat", "-z", base + "...HEAD"]) || "").map(mark);
  }

  // Patch: offene Änderungen, sonst der Branch; ohne versteckte Dateien, höchstens MAX_FILES
  let raw = "", patchOf: "changes" | "branch" | null = null;
  const show = (fs: DiffFile[]) => fs.filter(f => !f.hidden && !f.binary).slice(0, MAX_FILES).map(f => f.path);
  if (changes.length) {
    patchOf = "changes";
    const t = show(changes.filter(f => f.status !== "unverfolgt" && f.added !== undefined));
    if (t.length) raw = (await git(exec, root, S, [...DIFF, "HEAD", "--", ...t])) || "";
    for (const p of show(changes.filter(f => f.status === "unverfolgt")).slice(0, MAX_UNTRACKED)) {
      // --no-index meldet 1, wenn es Unterschiede gibt
      const r = await git(exec, root, S, [...DIFF, "--no-index", "--", "/dev/null", p], [0, 1]);
      if (r) raw += (raw && !raw.endsWith("\n") ? "\n" : "") + r;
    }
  } else if (branchFiles.length) {
    patchOf = "branch";
    const t = show(branchFiles);
    if (t.length) raw = (await git(exec, root, S, [...DIFF, base + "...HEAD", "--", ...t])) || "";
  }
  const { patch, truncated, omitted } = compactPatch(raw);
  return {
    repo: true, root, branch: st.branch, upstream: st.upstream, ahead: st.ahead, behind: st.behind,
    changes, base: commits.length ? base : null, commits, branchFiles, patch, patchOf, truncated, omitted, pr: info.pr,
  };
}
