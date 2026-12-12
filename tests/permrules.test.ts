import { test, expect } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseDialog } from "../server/prompt.ts";
import { alwaysOption, listRules, addRule, removeRule, checkClaudeRule, checkCodexPrefix, parseCodexRule, claudeGlobalPath, claudeProjectPath, codexRulesPath } from "../server/permrules.ts";
import { answerLabel } from "../server/activity.ts";
import { permRuleRoutes } from "../server/routes/permrules.ts";

const fx = (p: string) => Bun.file(import.meta.dir + "/fixtures/" + p).text();
const dlg = async (p: string) => parseDialog(await fx(p))!;

test("alwaysOption: Claude, dauerhafte Regel ist Option 2", async () => {
  expect(alwaysOption(await dlg("screens/screen-bash-vollbild-2.1.341.txt"))).toEqual({ n: 2, scope: "persist" });
  expect(alwaysOption(await dlg("screens/screen-bash.txt"))).toEqual({ n: 2, scope: "persist" });
});

test("alwaysOption: Claude-Dateifreigabe mit Moduswechsel hat keine Regel-Option", async () => {
  expect(alwaysOption(await dlg("screens/screen-write.txt"))).toBeNull();
});

test("alwaysOption: Codex Befehl dauerhaft, Patch nur Sitzung, MCP lieber dauerhaft als Sitzung", async () => {
  expect(alwaysOption(await dlg("dialogs/cx-approve.txt"))).toEqual({ n: 2, scope: "persist" });
  expect(alwaysOption(await dlg("dialogs/cx-patch.txt"))).toEqual({ n: 2, scope: "session" });
  expect(alwaysOption(await dlg("dialogs/cx-mcp-approve.txt"))).toEqual({ n: 3, scope: "persist" });
  expect(alwaysOption(await dlg("dialogs/cx-grant.txt"))).toEqual({ n: 3, scope: "session" });
});

test("alwaysOption: opencode Allow always gilt bis zum Neustart, Antigravity dauerhaft vor Unterhaltung", async () => {
  expect(alwaysOption(await dlg("dialogs/oc-approve.txt"))).toEqual({ n: 2, scope: "session" });
  expect(alwaysOption(await dlg("agy/perm.txt"))).toEqual({ n: 3, scope: "persist" });
});

test("alwaysOption: nur bei Freigaben", () => {
  expect(alwaysOption({ kind: "question", title: "", options: ["Always allow", "No"] })).toBeNull();
  expect(alwaysOption({ kind: "permission", title: "", options: ["Yes", "No"] })).toBeNull();
});

test("answerLabel: Regel-Option als eigene Antwort", () => {
  expect(answerLabel(2, undefined, { n: 2, scope: "persist" })).toBe("Immer erlaubt");
  expect(answerLabel(2, undefined, { n: 2, scope: "session" })).toBe("Für die Sitzung erlaubt");
  expect(answerLabel(1, undefined, { n: 2, scope: "persist" })).toBe("Option 1 gewählt");
  expect(answerLabel("esc", undefined, { n: 2, scope: "persist" })).toBe("Abgelehnt");
});

test("Formatprüfung der Regeln", () => {
  expect(checkClaudeRule(" Bash(bun test:*) ")).toBe("Bash(bun test:*)");
  expect(checkClaudeRule("Read")).toBe("Read");
  expect(checkClaudeRule("mcp__browser__browser_click")).toBe("mcp__browser__browser_click");
  expect(checkClaudeRule("WebFetch(domain:example.org)")).toBe("WebFetch(domain:example.org)");
  for (const bad of ["", "bash(x)", "Bash(", "Bash()", "Bash(a)\nRead", "x".repeat(400)]) expect(() => checkClaudeRule(bad)).toThrow();
  expect(checkCodexPrefix("git  status")).toEqual(["git", "status"]);
  for (const bad of ["", "rm -rf $HOME", "echo 'x'", "a; b", "a | b"]) expect(() => checkCodexPrefix(bad)).toThrow();
  expect(parseCodexRule('prefix_rule(pattern=["cat", "notiz.txt"], decision="allow")')).toEqual({ pattern: ["cat", "notiz.txt"], decision: "allow" });
  expect(parseCodexRule("# Kommentar")).toBeNull();
});

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "permrules-"));
  const home = join(root, "home"), proj = join(root, "src", "app");
  mkdirSync(home, { recursive: true }); mkdirSync(proj, { recursive: true });
  return { h: { home, codexHome: join(home, ".codex") }, proj };
}

test("Claude: Regel hinzufügen und löschen, andere Felder bleiben erhalten", () => {
  const { h, proj } = sandbox();
  const g = claudeGlobalPath(h);
  mkdirSync(join(h.home, ".claude"));
  writeFileSync(g, JSON.stringify({ model: "opus", permissions: { allow: ["Read"], deny: ["Bash(rm:*)"], defaultMode: "default" }, hooks: { Stop: [] } }));
  addRule("claude:global", "Bash(bun test:*)", ["claude"], [], h);
  addRule("claude:global", "Bash(bun test:*)", ["claude"], [], h);
  let j = JSON.parse(readFileSync(g, "utf8"));
  expect(j).toEqual({ model: "opus", permissions: { allow: ["Read", "Bash(bun test:*)"], deny: ["Bash(rm:*)"], defaultMode: "default" }, hooks: { Stop: [] } });
  removeRule("claude:global", "Read", ["claude"], [], h);
  j = JSON.parse(readFileSync(g, "utf8"));
  expect(j.permissions.allow).toEqual(["Bash(bun test:*)"]);
  expect(j.permissions.deny).toEqual(["Bash(rm:*)"]);
  expect(() => removeRule("claude:global", "Read", ["claude"], [], h)).toThrow("Regel nicht gefunden");
  // Projektdatei wird mit .claude angelegt
  addRule("claude:project:" + proj, "Bash(git status:*)", ["claude"], [proj], h);
  expect(JSON.parse(readFileSync(claudeProjectPath(proj), "utf8"))).toEqual({ permissions: { allow: ["Bash(git status:*)"] } });
  const list = listRules(["claude"], [proj], h);
  expect(list.map(f => [f.id, f.rules.map(r => r.rule)])).toEqual([["claude:global", ["Bash(bun test:*)"]], ["claude:project:" + proj, ["Bash(git status:*)"]]]);
});

test("Claude: ungültiges JSON wird angezeigt, aber nie überschrieben", () => {
  const { h } = sandbox();
  mkdirSync(join(h.home, ".claude"));
  writeFileSync(claudeGlobalPath(h), "{ kaputt");
  const f = listRules(["claude"], [], h)[0];
  expect(f.error).toBe("Ungültiges JSON");
  expect(f.editable).toBe(false);
  expect(() => addRule("claude:global", "Read", ["claude"], [], h)).toThrow("kein gültiges JSON");
  expect(readFileSync(claudeGlobalPath(h), "utf8")).toBe("{ kaputt");
});

test("Unbekannte Projekte und nicht eingerichtete Agents werden abgelehnt", () => {
  const { h, proj } = sandbox();
  expect(() => addRule("claude:project:" + proj, "Read", ["claude"], [], h)).toThrow("Regeldatei nicht gefunden");
  expect(() => addRule("claude:project:/etc", "Read", ["claude"], [proj], h)).toThrow("Regeldatei nicht gefunden");
  expect(() => addRule("codex:global", "git status", ["claude"], [], h)).toThrow("Regeldatei nicht gefunden");
  expect(() => addRule("opencode:global", "x", ["opencode"], [], h)).toThrow("Regeldatei nicht gefunden");
  expect(existsSync(claudeProjectPath(proj))).toBe(false);
});

test("Codex: Regeln in default.rules, Kommentare und andere Zeilen bleiben", () => {
  const { h } = sandbox();
  const p = codexRulesPath(h);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, '# eigene\nprefix_rule(pattern=["cat", "notiz.txt"], decision="allow")\nprefix_rule(pattern=["rm"], decision="forbidden")');
  addRule("codex:global", "git status", ["codex"], [], h);
  addRule("codex:global", "git status", ["codex"], [], h);
  expect(readFileSync(p, "utf8")).toBe('# eigene\nprefix_rule(pattern=["cat", "notiz.txt"], decision="allow")\nprefix_rule(pattern=["rm"], decision="forbidden")\nprefix_rule(pattern=["git", "status"], decision="allow")\n');
  expect(listRules(["codex"], [], h)[0].rules).toEqual([{ rule: "cat notiz.txt", decision: "allow" }, { rule: "rm", decision: "forbidden" }, { rule: "git status", decision: "allow" }]);
  removeRule("codex:global", "cat notiz.txt", ["codex"], [], h);
  expect(readFileSync(p, "utf8")).toBe('# eigene\nprefix_rule(pattern=["rm"], decision="forbidden")\nprefix_rule(pattern=["git", "status"], decision="allow")\n');
  expect(() => removeRule("codex:global", "rm", ["codex"], [], h, "allow")).toThrow("Regel nicht gefunden");
});

test("opencode: Regeln aus opencode.json nur anzeigen", () => {
  const { h, proj } = sandbox();
  mkdirSync(join(h.home, ".config", "opencode"), { recursive: true });
  writeFileSync(join(h.home, ".config", "opencode", "opencode.json"), JSON.stringify({ permission: { bash: { "*": "allow", "rm *": "ask" }, edit: "ask" } }));
  writeFileSync(join(proj, "opencode.json"), JSON.stringify({ permission: "allow" }));
  const l = listRules(["opencode"], [proj], h);
  expect(l.map(f => [f.id, f.editable, f.rules])).toEqual([
    ["opencode:global", false, [{ rule: "bash: *", decision: "allow" }, { rule: "bash: rm *", decision: "ask" }, { rule: "edit", decision: "ask" }]],
    ["opencode:project:" + proj, false, [{ rule: "*", decision: "allow" }]],
  ]);
});

test("Route: anzeigen, hinzufügen, Fehler mit Status", async () => {
  const { h } = sandbox();
  const r = permRuleRoutes({ kinds: () => ["claude"], projects: () => [], ...h });
  const call = (method: string, body?: unknown) => r(new Request("http://x/api/permrules", { method, body: body ? JSON.stringify(body) : undefined }), new URL("http://x/api/permrules"));
  expect(await r(new Request("http://x/api/other"), new URL("http://x/api/other"))).toBeNull();
  let res = (await call("POST", { file: "claude:global", rule: "Bash(bun test:*)" }))!;
  expect(res.status).toBe(200);
  expect((await res.json()).files[0].rules).toEqual([{ rule: "Bash(bun test:*)", decision: "allow" }]);
  res = (await call("POST", { file: "claude:global", rule: "bash" }))!;
  expect(res.status).toBe(400);
  res = (await call("DELETE", { file: "claude:global", rule: "Bash(bun test:*)" }))!;
  expect((await res.json()).files[0].rules).toEqual([]);
});
