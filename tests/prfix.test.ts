// Agent des PR-Wächters (server/prfix.ts): Projekt finden, warten statt doppelt arbeiten, Auftrag
import { expect, test } from "bun:test";
import { fixable, fixBranch, fixPrompt, mustWait, projectFor } from "../server/prfix.ts";
import type { PrInfo } from "../server/prwatch.ts";
import type { Agent } from "../server/model.ts";

const p: PrInfo = { repo: "me/shop", number: 7, title: "Kasse", url: "https://github.com/me/shop/pull/7", draft: false, labels: [], mergeable: "conflict", state: "DIRTY", review: "", ci: "fail", failed: ["Tests"], auto: true, autoAllowed: true, sha: "abcdef1234567", runs: [5], method: "SQUASH", head: "feature/kasse", base: "main", fork: false };
const ag = (x: Partial<Agent>): Agent => ({ id: "w1:p1", kind: "claude", ws: "w1", tab: "t", project: "shop", cwd: "/src/shop", title: "", status: "working", sessionId: "s1", since: 0, ...x });

test("Geeignet: nur eigener Branch im selben Repo mit harmlosem Namen", () => {
  expect(fixable(p)).toBe(true); expect(fixBranch(p)).toBe("autofix/pr-7-abcdef1");
  for (const x of [{ fork: true }, { head: "a;rm -rf ~" }, { head: "-x" }, { head: "" }, { base: "$(id)" }, { sha: "" }]) expect(fixable({ ...p, ...x })).toBe(false);
});

test("Projekt über origin, Groß- und Kleinschreibung egal", async () => {
  const url: Record<string, string> = { "/src/a": "https://github.com/me/andere.git", "/src/b": "git@github.com:Me/Shop.git" };
  const exec = async (c: string[]) => { const u = url[c[2]]; return { code: u ? 0 : 1, out: (u || "") + "\n", err: "" }; };
  expect(await projectFor(exec, "/src", ["ohne", "a", "b"], "me/shop")).toBe("b");
  expect(await projectFor(exec, "/src", ["ohne", "a"], "me/shop")).toBeNull();
});

test("Warten: Agent am selben Branch, früherer Agent des Wächters, Obergrenzen", () => {
  const ref = { main: "/src/shop", branch: "feature/kasse", dir: "", at: 1, by: ["s1"] };
  expect(mustWait(p, "shop", [], [], 5)).toBe(false);
  expect(mustWait(p, "shop", [ag({})], [ref], 5)).toBe(true);
  expect(mustWait(p, "shop", [ag({ status: "done" })], [ref], 5)).toBe(false);
  expect(mustWait(p, "shop", [ag({})], [{ ...ref, main: "/src/anderes" }], 5)).toBe(false);
  expect(mustWait(p, "shop", [ag({ branch: "feature/kasse" })], [], 5)).toBe(true);
  expect(mustWait(p, "shop", [ag({ status: "done", cwd: "/src/shop-autofix-pr-7-1234567" })], [], 5)).toBe(true);
  const other = (n: number) => ag({ id: "w" + n, project: "x", cwd: "/src/x-autofix-pr-" + n + "-1234567" });
  expect(mustWait(p, "shop", [other(1)], [], 5)).toBe(false); expect(mustWait(p, "shop", [other(1), other(2)], [], 5)).toBe(true);
  expect(mustWait(p, "shop", [ag({ project: "y", cwd: "/src/y" })], [], 1)).toBe(true);
});

test("Auftrag: Befehle für Konflikt und rote CI, ohne Titel aus GitHub", () => {
  for (const l of ["de", "en"] as const) {
    const c = fixPrompt(p, "conflict", l), r = fixPrompt(p, "ci-failed", l);
    for (const t of [c, r]) { expect(t).toContain("git reset --hard origin/feature/kasse"); expect(t).toContain("git push origin HEAD:refs/heads/feature/kasse"); expect(t).not.toContain("Kasse"); }
    expect(c).toContain("origin/main"); expect(r).toContain("gh run view 5 -R me/shop --log-failed");
  }
});

test("Hauptbranch: eigener Branch und eigener PR, nie auf den Hauptbranch pushen, nur ein Agent je Repo", () => {
  const m: PrInfo = { ...p, main: true, number: 9, title: "CI", head: "main", url: "https://github.com/me/shop/actions/runs/5" };
  expect(fixable(m)).toBe(true); expect(fixBranch(m)).toBe("autofix/main-9-abcdef1");
  for (const l of ["de", "en"] as const) {
    const t = fixPrompt(m, "ci-failed", l);
    for (const x of ["git reset --hard origin/main", "git push -u origin HEAD", "gh pr create -R me/shop --base main", "gh run view 5 -R me/shop --log-failed"]) expect(t).toContain(x);
    expect(t).not.toContain("HEAD:refs/heads/main");
  }
  expect(mustWait(m, "shop", [ag({ status: "done", cwd: "/src/shop-autofix-main-8-1234567" })], [], 5)).toBe(true);
  expect(mustWait(m, "shop", [ag({ status: "done", cwd: "/src/shop-autofix-pr-7-1234567" })], [], 5)).toBe(false);
  expect(mustWait(m, "shop", [ag({ branch: "main" })], [], 5)).toBe(true);
});
