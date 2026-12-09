// Git im Ordner eines Agents: Stand, Diff einer Datei, Push, Verwerfen, Commit
import type { Agent } from "../model.ts";
import { homeOf } from "../model.ts";
import { Activity, LABEL } from "../activity.ts";
import type { Features } from "../features.ts";
import { gitInfo, fileDiff, push as gitPush, commit as gitCommit, discard as gitDiscard, ciRuns, ciRun, ciRerun, ciLog, type Exec } from "../git.ts";
import { matchRoute, type Route } from "../route.ts";
import { json, fail } from "../http.ts";

// workDir: Ordner, in dem der Agent gerade arbeitet (z. B. sein Worktree); ohne Angabe der Startordner
export type GitDeps = { agentOf: (pane: string) => Agent | undefined; exec: Exec; activity: Activity; features: () => Features; workDir?: (a: Agent) => Promise<string | undefined>;
  // pushed: Branches, die der Agent selbst gepusht hat (für die CI auf seinem Branch)
  pushed?: (a: Agent) => Promise<string[]> };

export function gitRoutes(d: GitDeps): Route {
  const { agentOf, exec, activity } = d;
  const dirOf = async (a: Agent): Promise<string> => (d.workDir ? await d.workDir(a).catch(() => undefined) : undefined) || homeOf(a)!;
  return async (req, url) => {
    const p = url.pathname;
    const m = (re: RegExp) => matchRoute(p, re);
    const body = async () => { try { return await req.json(); } catch { return {}; } };
    let r: RegExpMatchArray | null;
    // Git-Stand des Agent-Ordners, Diff einer Datei, Push
    if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/git$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      return json(await gitInfo(exec, await dirOf(a), d.features().gh && url.searchParams.get("pr") !== "0"));
    }
    if (req.method === "GET" && (r = m(/^\/api\/agents\/([^/]+)\/git\/diff$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      return json(await fileDiff(exec, await dirOf(a), url.searchParams.get("path") || ""));
    }
    // CI (GitHub Actions): Läufe des Repositorys oder des Branches, ein Lauf mit Jobs, Fehlerzeilen eines Jobs,
    // fehlgeschlagene Jobs neu starten. Nur mit GitHub-Verbindung.
    if ((r = m(/^\/api\/agents\/([^/]+)\/git\/ci(?:\/(\d+))?(\/log|\/rerun)?$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      if (!d.features().gh) return fail(409, "Keine GitHub-Verbindung eingerichtet");
      const dir = await dirOf(a);
      if (req.method === "POST" && r[2] && r[3] === "/rerun") {
        await ciRerun(exec, dir, r[2]);
        activity.add({ s: "push", pane: a.id, project: a.project, w: "CI neu gestartet", d: "Lauf " + r[2] });
        return json({ ok: true });
      }
      if (req.method !== "GET" || r[3] === "/rerun") return fail(405, "Methode nicht erlaubt");
      if (!r[2]) {
        const scope = url.searchParams.get("scope") === "branch" ? "branch" : "all";
        const also = scope === "branch" && d.pushed ? await d.pushed(a).catch(() => []) : [];
        return json(await ciRuns(exec, dir, scope, url.searchParams.get("status") || "all", Date.now(), also));
      }
      if (!r[3]) return json(await ciRun(exec, dir, r[2]));
      return json(await ciLog(exec, dir, r[2], url.searchParams.get("job") || ""));
    }
    if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/git\/push$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      const out = await gitPush(exec, await dirOf(a));
      activity.add({ s: "push", pane: a.id, project: a.project, w: LABEL.push, d: out.split("\n")[0] || a.title });
      return json({ ok: true, out });
    }
    if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/git\/discard$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      const b = await body();
      await gitDiscard(exec, await dirOf(a), String(b.path || ""));
      activity.add({ s: "commit", pane: a.id, project: a.project, w: LABEL.discard, d: String(b.path || "").slice(0, 200) });
      return json({ ok: true });
    }
    if (req.method === "POST" && (r = m(/^\/api\/agents\/([^/]+)\/git\/commit$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      const b = await req.json().catch(() => ({}));
      const paths = Array.isArray(b.paths) ? b.paths.filter((x: unknown) => typeof x === "string").slice(0, 500) : undefined;
      const subject = await gitCommit(exec, await dirOf(a), String(b.message || ""), paths);
      activity.add({ s: "commit", pane: a.id, project: a.project, w: LABEL.commit, d: subject.slice(0, 200) });
      return json({ ok: true, subject });
    }
    return null;
  };
}
