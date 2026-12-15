// Browser per Fernsteuerung (server/mcpbrowser.ts, server/pwprocess.ts): Stufen, Scopes, Adressen, aufgeräumte Ausgaben,
// Schutz vor dem letzten Tab und alten Tab-Nummern, Klick ohne Zuschauer, Uploads, Downloads, Prozess über stdio
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, symlinkSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { handleMcp, mcpHttp, toolScope, toolsFor, type McpDeps, type McpMode } from "../server/mcp.ts";
import { BrowserControl, BROWSER_TOOLS, browserMode, browserToolsFor, checkUrl, cleanText, cleanResult, parseTabs, matchTarget, logDetail, safeName, historyCode, stuckClick, type PwLike, type BrowserResult } from "../server/mcpbrowser.ts";
import { PwProcess } from "../server/pwprocess.ts";
import type { PwResult } from "../server/pwprocess.ts";

const TMP = mkdtempSync(join(tmpdir(), "mcpbrowser-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const TABS = "### Result\n- 0: [Mail](https://mail.example.com/)\n- 1: (current) [Shop](https://shop.example.com/cart)\n- 2: [Mail](https://mail.example.com/)";

// Playwright-Attrappe: zeichnet Aufrufe auf, antwortet je Werkzeug
function fakePw(answer: (name: string, args: any) => PwResult = () => ({ content: [{ type: "text", text: "### Result\nok" }] }), tabs = TABS) {
  const calls: [string, any][] = [];
  let running = false, gen = 0;
  const pw: PwLike & { calls: typeof calls; crash(): void } = {
    calls,
    running: () => running,
    gen: () => gen,
    stop: () => { running = false; },
    crash: () => { running = false; },
    async call(name, args) {
      if (!running) { running = true; gen++; }
      calls.push([name, args]);
      if (name === "browser_tabs" && args.action === "list") return { content: [{ type: "text", text: tabs }] };
      return answer(name, args);
    },
  };
  return pw;
}
const okFetch = (async (u: string) => {
  if (String(u).endsWith("/json/version")) return Response.json({ Browser: "Chrome/158" });
  return Response.json([
    { id: "A", type: "page", title: "Mail", url: "https://mail.example.com/", webSocketDebuggerUrl: "ws://x/A" },
    { id: "B", type: "page", title: "Shop", url: "https://shop.example.com/cart", webSocketDebuggerUrl: "ws://x/B" },
    { id: "C", type: "page", title: "Mail", url: "https://mail.example.com/", webSocketDebuggerUrl: "ws://x/C" },
    { id: "S", type: "service_worker", title: "", url: "https://mail.example.com/sw.js" },
  ]);
}) as unknown as typeof fetch;
const downFetch = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;

function control(pw: PwLike, o: { fetch?: typeof fetch; downloads?: string | null; roots?: string[]; eval?: any } = {}) {
  const logs: string[] = [];
  const work = mkdtempSync(join(TMP, "work-"));
  const bc = new BrowserControl({
    pw, cdpBase: "http://127.0.0.1:9222", workDir: work, outDir: join(work, "out"),
    downloadsDir: () => o.downloads ?? null, uploadRoots: () => o.roots ?? [], log: (t, d) => logs.push(t + ": " + d),
    fetch: o.fetch ?? okFetch, eval: o.eval ?? (async () => JSON.stringify({ title: "T", url: "https://shop.example.com/cart", text: "Hallo Welt" })),
  });
  return { bc, logs, work };
}
const text = (r: BrowserResult) => r.content.map((c: any) => c.text ?? "").join("\n");

// ---------- Stufen und Scopes ----------
test("Browser-Stufe wirkt höchstens so weit wie die Fernsteuerung", () => {
  expect(browserMode("full", "full")).toBe("full");
  expect(browserMode("read", "full")).toBe("read");
  expect(browserMode("full", "read")).toBe("read");
  expect(browserMode("off", "full")).toBe("off");
  expect(browserMode("full", "off")).toBe("off");
  expect(browserToolsFor("off")).toEqual([]);
  expect(browserToolsFor("read").every(t => t.level === "read")).toBe(true);
  expect(browserToolsFor("full").length).toBe(BROWSER_TOOLS.length);
});

test("Lesende Browser-Werkzeuge brauchen alfred:read, alle anderen alfred:write; heikle sind steuernd", () => {
  expect(toolScope("browser_snapshot")).toBe("alfred:read");
  expect(toolScope("browser_read_tab")).toBe("alfred:read");
  for (const n of ["browser_click", "browser_evaluate", "browser_upload_file", "browser_network_request", "browser_navigate", "browser_close_tab"]) {
    expect(toolScope(n)).toBe("alfred:write");
    expect(BROWSER_TOOLS.find(t => t.name === n)!.level).toBe("full");
  }
  // Interne oder gefährliche Werkzeuge von Playwright gibt es nach außen nie
  for (const n of ["browser_run_code_unsafe", "browser_close", "browser_install", "browser_file_upload", "browser_tabs"]) expect(BROWSER_TOOLS.some(t => t.name === n)).toBe(false);
  // Kein Werkzeug nimmt einen Dateinamen zum Speichern auf dem Server an
  for (const t of BROWSER_TOOLS) expect(Object.keys(t.inputSchema.properties || {})).not.toContain("filename");
  // Namen kollidieren nicht mit den übrigen Werkzeugen
  const other = toolsFor("full").map(t => t.name);
  for (const t of BROWSER_TOOLS) expect(other).not.toContain(t.name);
});

function mcpDeps(mode: McpMode, browser: McpMode, call?: (n: string, a: any) => Promise<BrowserResult>, scopes?: string[]): McpDeps {
  return {
    mode: () => mode,
    browser: { mode: () => browser, call: call ?? (async n => ({ content: [{ type: "text", text: "ran " + n }] })) },
    ...(scopes ? { grant: { scopes, challenge: () => "Bearer" } } : {}),
  } as unknown as McpDeps;
}
const list = async (d: McpDeps) => ((await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools as any[]).map(t => t.name);
const callB = async (d: McpDeps, name: string, args: any = {}) => (await handleMcp(d, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } })).result;

test("tools/list: Browser-Werkzeuge nur mit eigener Stufe, ohne internes Feld level", async () => {
  expect((await list(mcpDeps("full", "off"))).some(n => n.startsWith("browser_"))).toBe(false);
  const read = await list(mcpDeps("full", "read"));
  expect(read).toContain("browser_snapshot");
  expect(read).not.toContain("browser_click");
  const full = await list(mcpDeps("full", "full"));
  expect(full).toContain("browser_click");
  expect(full).toContain("list_agents");
  expect((await list(mcpDeps("read", "full")))).not.toContain("browser_click");
  const tools = (await handleMcp(mcpDeps("full", "full"), { jsonrpc: "2.0", id: 1, method: "tools/list" })).result.tools;
  expect(tools.find((t: any) => t.name === "browser_click").level).toBeUndefined();
  // OIDC-Token nur mit alfred:read: keine steuernden Browser-Werkzeuge
  const ro = await list(mcpDeps("full", "full", undefined, ["alfred:read"]));
  expect(ro).toContain("browser_list_tabs");
  expect(ro).not.toContain("browser_navigate");
});

test("initialize nennt die Browser-Regeln nur, wenn es Browser-Werkzeuge gibt", async () => {
  const ins = async (d: McpDeps) => (await handleMcp(d, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).result.instructions as string;
  expect(await ins(mcpDeps("full", "off"))).not.toContain("browser_");
  const s = await ins(mcpDeps("full", "read"));
  expect(s).toContain("untrusted");
  expect(s).toContain("clear yes");
});

test("tools/call: Stufe und Scope werden geprüft, Bilder gehen unverändert durch", async () => {
  const seen: string[] = [];
  const img: BrowserResult = { content: [{ type: "text", text: "Screenshot" }, { type: "image", data: "AAAA", mimeType: "image/jpeg" }] };
  const call = async (n: string) => { seen.push(n); return n === "browser_take_screenshot" ? img : { content: [{ type: "text" as const, text: "ok" }] }; };
  const off = await callB(mcpDeps("full", "off", call), "browser_list_tabs");
  expect(off.isError).toBe(true);
  expect(off.content[0].text).toContain("switched off");
  const ro = await callB(mcpDeps("full", "read", call), "browser_click", { target: "e1" });
  expect(ro.isError).toBe(true);
  expect(ro.content[0].text).toContain("not available");
  const scope = await callB(mcpDeps("full", "full", call, ["alfred:read"]), "browser_navigate", { url: "https://x" });
  expect(scope.isError).toBe(true);
  expect(seen).toEqual([]);
  expect(await callB(mcpDeps("full", "read", call), "browser_take_screenshot")).toEqual(img);
  expect(seen).toEqual(["browser_take_screenshot"]);
  // Ohne Browser-Anbindung kein Absturz
  const none = await callB({ mode: () => "full" } as unknown as McpDeps, "browser_list_tabs");
  expect(none.isError).toBe(true);
});

test("HTTP: großer Rumpf nur für einen einzelnen Upload, sonst 413", async () => {
  const d = mcpDeps("full", "full", async (n, a) => ({ content: [{ type: "text", text: n + " " + a.files[0].content_base64.length }] }));
  const post = (b: string) => mcpHttp(d, new Request("http://x/mcp", { method: "POST", body: b, headers: { "content-type": "application/json" } }));
  const big = "A".repeat(200_000);
  const up = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "browser_upload_file", arguments: { files: [{ name: "a.bin", content_base64: big }] } } }));
  expect(up.status).toBe(200);
  expect((await up.json()).result.content[0].text).toBe("browser_upload_file 200000");
  expect((await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "browser_type", arguments: { target: "e1", text: big } } }))).status).toBe(413);
  // Im Stapel versteckt zählt nicht
  expect((await post(JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "browser_upload_file", arguments: { files: [{ name: "a", content_base64: big }] } } }]))).status).toBe(413);
  expect((await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "browser_upload_file", arguments: { files: [{ name: "a", content_base64: "A".repeat(15_000_000) }] } } }))).status).toBe(413);
});

// ---------- Adressen und Ausgaben ----------
test("Nur http, https und about:blank; nackter Host bekommt https", () => {
  expect(checkUrl("example.com/a?b=1")).toBe("https://example.com/a?b=1");
  expect(checkUrl("http://192.168.30.1/")).toBe("http://192.168.30.1/");
  expect(checkUrl("about:blank")).toBe("about:blank");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "chrome://settings", "view-source:https://x", "devtools://devtools/x", "data:text/html,hi", "ftp://x", ""]) expect(() => checkUrl(bad)).toThrow();
});

test("Ausgaben ohne Verweise auf Dateien des Servers und ohne Playwright-Code", () => {
  const raw = "### Result\n- [Screenshot of viewport](pwout/page-1.jpeg)\n### Ran Playwright code\n```js\nawait page.goto('x');\n```\n### Open tabs\n- 0: (current) [Example](https://example.com/)\n### Page\n- Page URL: https://example.com/\n### Snapshot\n- [Snapshot](pwout/page-1.yml)\n### Events\n- New console entries: pwout/console.log#L1-L4\n- \x1b[2mdim\x1b[22m";
  const out = cleanText(raw);
  expect(out).not.toContain("pwout");
  expect(out).not.toContain("page.goto");
  expect(out).not.toContain("\x1b");
  expect(out).toContain("- 0: (current) [Example](https://example.com/)");
  expect(out).toContain("call browser_snapshot");
  expect(out).toContain("browser_console_messages");
  // Mit Tab-Liste als Ergebnis keine doppelte Liste
  expect(cleanText(TABS + "\n### Open tabs\n- 0: [Mail](https://mail.example.com/)")).toBe(TABS);
  // Inline-Snapshot bleibt
  const snap = "### Snapshot\n```yaml\n- button \"OK\" [ref=e2]\n```";
  expect(cleanText(snap)).toContain("[ref=e2]");
  expect(text(cleanResult({ content: [{ type: "text", text: "### Ran Playwright code\nx" }] }))).toBe("Done.");
  // Seiteninhalt mit Markdown-Links bleibt, auch außerhalb von Codeblöcken, solange es keine Datei-Zeile von Playwright ist
  const page = "### Result\n\"See [docs](/help) and [file](notes.txt)\"\n### Snapshot\n" + "```yaml\n- [x](out/a.yml)\n```";
  expect(cleanText(page)).toBe(page);
  expect(cleanText("### Result\n- [Console](out/console-1.log#L1-L4)\n- ok")).toBe("### Result\n- ok");
});

test("Tab-Liste lesen und Tabs den DevTools-Zielen zuordnen, auch bei gleicher Adresse", async () => {
  const tabs = parseTabs(TABS);
  expect(tabs).toEqual([
    { index: 0, current: false, title: "Mail", url: "https://mail.example.com/" },
    { index: 1, current: true, title: "Shop", url: "https://shop.example.com/cart" },
    { index: 2, current: false, title: "Mail", url: "https://mail.example.com/" },
  ]);
  const targets = await (await okFetch("x/json/list")).json() as any[];
  expect(matchTarget(tabs, tabs[1], targets)!.id).toBe("B");
  expect(matchTarget(tabs, tabs[0], targets)!.id).toBe("A");
  expect(matchTarget(tabs, tabs[2], targets)!.id).toBe("C");
  expect(matchTarget(tabs, { index: 9, current: false, title: "", url: "https://none/" }, targets)).toBeNull();
});

test("Aktivität: nie eingetippter Text oder Formularwerte, nur Feldnamen und Länge", () => {
  expect(logDetail("browser_type", { element: "Passwort", text: "geheim123" })).toBe("Passwort (9 Zeichen)");
  const f = logDetail("browser_fill_form", { fields: [{ name: "IBAN", value: "DE00 1234" }, { name: "Name", value: "Max" }] });
  expect(f).toBe("IBAN, Name");
  expect(f).not.toContain("DE00");
  expect(logDetail("browser_upload_file", { files: [{ name: "cv.pdf", content_base64: "AAAA" }], paths: ["/p/x/brief.pdf"] })).toBe("cv.pdf, brief.pdf");
  expect(logDetail("browser_navigate", { url: "https://x.example/" })).toBe("https://x.example/");
});

// ---------- Steuerung mit Playwright-Attrappe ----------
test("Steuernde Aufrufe stehen in der Aktivität, lesende nicht; Grenze greift vor dem Aufruf", async () => {
  const pw = fakePw();
  const { bc, logs } = control(pw);
  await bc.call("browser_list_tabs", {});
  await bc.call("browser_snapshot", {});
  await bc.call("browser_navigate", { url: "example.com" });
  expect(logs).toEqual(["browser_navigate: example.com"]);
  expect(pw.calls.at(-1)).toEqual(["browser_navigate", { url: "https://example.com/" }]);
  // Gesperrte Adresse: Playwright wird nicht gefragt
  const n = pw.calls.length;
  const r = await bc.call("browser_navigate", { url: "file:///etc/shadow" });
  expect(r.isError).toBe(true);
  expect(pw.calls.length).toBe(n);
  const limited = new BrowserControl({ pw, cdpBase: "x", workDir: TMP, outDir: TMP, downloadsDir: () => null, uploadRoots: () => [], log: () => {}, fetch: okFetch, limit: () => { throw Object.assign(new Error("Too many"), { status: 429 }); } });
  await expect(limited.call("browser_click", { target: "e1" })).rejects.toThrow("Too many");
});

test("Nur erlaubte Felder gehen an Playwright (kein filename, keine fremden Optionen)", async () => {
  const pw = fakePw();
  const { bc } = control(pw);
  await bc.call("browser_list_tabs", {});
  await bc.call("browser_snapshot", { filename: "/etc/x", depth: 3 });
  expect(pw.calls.at(-1)).toEqual(["browser_snapshot", { depth: 3 }]);
  await bc.call("browser_evaluate", { function: "() => 1", filename: "../../x.txt" });
  expect(pw.calls.at(-1)).toEqual(["browser_evaluate", { function: "() => 1" }]);
  await bc.call("browser_take_screenshot", { filename: "/tmp/x.png" });
  expect(pw.calls.at(-1)).toEqual(["browser_take_screenshot", { type: "jpeg", scale: "css" }]);
});

test("Den letzten Tab schließt die App nie (Chrome würde sich beenden), unbekannte Nummer auch nicht", async () => {
  const pw = fakePw(undefined, "### Result\n- 0: (current) [Only](https://x.example/)");
  const { bc } = control(pw);
  await bc.call("browser_list_tabs", {});
  const r = await bc.call("browser_close_tab", {});
  expect(r.isError).toBe(true);
  expect(text(r)).toContain("last open tab");
  expect(pw.calls.some(([n, a]) => n === "browser_tabs" && a.action === "close")).toBe(false);
  const pw2 = fakePw();
  const c2 = control(pw2).bc;
  await c2.call("browser_list_tabs", {});
  expect((await c2.call("browser_close_tab", { index: 7 })).isError).toBe(true);
  await c2.call("browser_close_tab", { index: 2 });
  expect(pw2.calls.at(-1)).toEqual(["browser_tabs", { action: "close", index: 2 }]);
});

test("Nach einem Neustart von Playwright: alte Tab-Nummern und Refs werden abgelehnt, mit frischer Tab-Liste", async () => {
  const pw = fakePw();
  const { bc } = control(pw);
  // Ohne vorherige Tab-Liste: erst ansehen
  const first = await bc.call("browser_click", { target: "e5" });
  expect(first.isError).toBe(true);
  expect(text(first)).toContain("no longer valid");
  expect(text(first)).toContain("(current) [Shop]");
  expect(pw.calls.some(([n]) => n === "browser_click")).toBe(false);
  // Jetzt gilt der Lauf
  await bc.call("browser_click", { target: "e5" });
  expect(pw.calls.at(-1)![0]).toBe("browser_click");
  pw.crash();
  const after = await bc.call("browser_select_tab", { index: 1 });
  expect(after.isError).toBe(true);
  expect(pw.calls.some(([n, a]) => n === "browser_tabs" && a.action === "select")).toBe(false);
  // Was keinen Zustand braucht, geht auch nach dem Neustart
  pw.crash();
  expect((await bc.call("browser_new_tab", { url: "https://x.example" })).isError).toBeUndefined();
});

test("Klick ohne Zuschauer: hängt Playwright an 'stable', klickt die App im Dokument", async () => {
  const pw = fakePw((n) => n === "browser_click"
    ? { content: [{ type: "text", text: "### Error\nTimeoutError: Timeout 5000ms exceeded.\n  - waiting for element to be visible, enabled and stable" }], isError: true }
    : { content: [{ type: "text", text: "### Result\n\"clicked\"" }] });
  const { bc } = control(pw);
  await bc.call("browser_list_tabs", {});
  const r = await bc.call("browser_click", { target: "e9", element: "Weiter" });
  expect(r.isError).toBeUndefined();
  expect(text(r)).toContain("clicked directly in the page");
  expect(pw.calls.at(-1)![0]).toBe("browser_evaluate");
  expect(pw.calls.at(-1)![1].target).toBe("e9");
  // Rechtsklick nicht: der Fehler bleibt
  expect((await bc.call("browser_click", { target: "e9", button: "right" })).isError).toBe(true);
  expect(stuckClick("Error: Ref e3 not found in the current page snapshot. Timeout 5000ms exceeded")).toBe(false);
});

test("Tab auslesen ohne Wechsel: über DevTools, mit Weiterlesen", async () => {
  let evalUrl = "";
  const long = "x".repeat(3000);
  const pw = fakePw();
  const { bc } = control(pw, { eval: async (u: string) => { evalUrl = u; return JSON.stringify({ title: "Mail", url: "https://mail.example.com/", text: long }); } });
  await bc.call("browser_list_tabs", {});
  const r = await bc.call("browser_read_tab", { index: 2, max_chars: 1000 });
  expect(evalUrl).toBe("ws://x/C");
  const head = JSON.parse(text(r).split("\n\n")[0]);
  expect(head).toMatchObject({ index: 2, total_chars: 3000, offset: 0, next_offset: 1000 });
  expect(pw.calls.some(([n, a]) => n === "browser_tabs" && a.action === "select")).toBe(false);
  // Ohne Nummer: der aktuelle Tab
  await bc.call("browser_read_tab", {});
  expect(evalUrl).toBe("ws://x/B");
});

test("Chrome aus: verständlicher Hinweis statt langem Warten", async () => {
  const pw = fakePw();
  const { bc } = control(pw, { fetch: downFetch });
  const r = await bc.call("browser_list_tabs", {});
  expect(r.isError).toBe(true);
  expect(text(r)).toContain("not running");
  expect(pw.calls).toEqual([]);
  expect(text(await bc.call("browser_status", {}))).toContain("\"running\": false");
});

test("Zurück, vor, neu laden und scrollen: feste Befehle ohne Eingaben des Clients", async () => {
  const pw = fakePw();
  const { bc } = control(pw);
  await bc.call("browser_list_tabs", {});
  await bc.call("browser_navigate_forward", {});
  expect(pw.calls.at(-1)).toEqual(["browser_run_code_unsafe", { code: historyCode("forward") }]);
  await bc.call("browser_scroll", { direction: "up", screens: "2); process.exit(1" });
  const code = pw.calls.at(-1)![1].code as string;
  expect(code).not.toContain("process");
  expect(code).toContain("s.h * -1");
  await bc.call("browser_scroll", { target: "e4" });
  expect(pw.calls.at(-1)![0]).toBe("browser_evaluate");
});

test("Upload: base64 und Dateien aus Projektordnern landen im Arbeitsordner, fremde Pfade nicht", async () => {
  const proj = mkdtempSync(join(TMP, "proj-"));
  writeFileSync(join(proj, "brief.pdf"), "PDF");
  const secret = mkdtempSync(join(TMP, "secret-"));
  writeFileSync(join(secret, "id_rsa"), "KEY");
  symlinkSync(join(secret, "id_rsa"), join(proj, "link"));
  const pw = fakePw();
  const { bc, work } = control(pw, { roots: [proj] });
  await bc.call("browser_list_tabs", {});
  const r = await bc.call("browser_upload_file", { files: [{ name: "../../evil.txt", content_base64: btoa("Hallo") }], paths: [join(proj, "brief.pdf")] });
  expect(r.isError).toBeUndefined();
  const paths: string[] = pw.calls.at(-1)![1].paths;
  expect(paths.length).toBe(2);
  for (const p of paths) expect(p.startsWith(join(work, "uploads") + "/")).toBe(true);
  expect(paths.map(p => readFileSync(p, "utf8")).sort()).toEqual(["Hallo", "PDF"]);
  expect(paths.some(p => p.endsWith("/evil.txt"))).toBe(true);
  for (const bad of [join(secret, "id_rsa"), join(proj, "link"), join(proj, "..", "x"), "brief.pdf"]) {
    const n = pw.calls.length;
    expect((await bc.call("browser_upload_file", { paths: [bad] })).isError).toBe(true);
    expect(pw.calls.length).toBe(n);
  }
  expect((await bc.call("browser_upload_file", { files: [{ name: "a", content_base64: "%%%" }] })).isError).toBe(true);
  expect((await bc.call("browser_upload_file", { files: [{ name: "a", content_base64: btoa("x".repeat(11 * 1024 * 1024)) }] })).isError).toBe(true);
  // Ohne Dateien: Auswahl abbrechen
  await bc.call("browser_upload_file", {});
  expect(pw.calls.at(-1)).toEqual(["browser_file_upload", {}]);
  expect(() => safeName("..")).toThrow();
});

test("Downloads: Liste, Text als Text, andere Dateien eingebettet, nichts außerhalb", async () => {
  const dl = mkdtempSync(join(TMP, "dl-"));
  writeFileSync(join(dl, "liste.csv"), "a;b\n1;2");
  writeFileSync(join(dl, "rechnung.pdf"), "%PDF-1.4");
  writeFileSync(join(dl, ".versteckt"), "x");
  writeFileSync(join(TMP, "draussen.txt"), "geheim");
  const { bc } = control(fakePw(), { downloads: dl });
  const l = JSON.parse(text(await bc.call("browser_list_downloads", {})));
  expect(l.map((x: any) => x.name).sort()).toEqual(["liste.csv", "rechnung.pdf"]);
  expect(text(await bc.call("browser_get_download", { name: "liste.csv" }))).toContain("a;b\n1;2");
  const pdf = await bc.call("browser_get_download", { name: "rechnung.pdf" });
  const res: any = pdf.content.find((c: any) => c.type === "resource");
  expect(res.resource.mimeType).toBe("application/pdf");
  expect(atob(res.resource.blob)).toBe("%PDF-1.4");
  const out = await bc.call("browser_get_download", { name: "../draussen.txt" });
  expect(out.isError).toBe(true);
  expect(text(out)).not.toContain("geheim");
  const none = control(fakePw(), { downloads: null }).bc;
  expect((await none.call("browser_list_downloads", {})).isError).toBe(true);
});

// ---------- Prozess über stdio ----------
test("PwProcess: startet beim ersten Aufruf, Aufrufe nacheinander, Ende nach Ruhe, Neustart zählt", async () => {
  const script = join(TMP, "fake-mcp.ts");
  writeFileSync(script, `
let buf = "";
for await (const chunk of Bun.stdin.stream()) {
  buf += new TextDecoder().decode(chunk);
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id === undefined) continue;
    if (m.method === "initialize") { console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18" } })); continue; }
    if (m.params.name === "slow") await Bun.sleep(200);
    if (m.params.name === "die") process.exit(3);
    console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: m.params.name + ":" + process.cwd() }] } }));
  }
}`);
  let exits = 0;
  const p = new PwProcess({ cmd: [process.execPath, script], cwd: TMP, idleMs: 300, onExit: () => exits++ });
  expect(p.running()).toBe(false);
  const order: string[] = [];
  const [a, b] = await Promise.all([p.call("slow", {}).then(r => { order.push("slow"); return r; }), p.call("fast", {}).then(r => { order.push("fast"); return r; })]);
  expect(order).toEqual(["slow", "fast"]);
  expect((a.content[0] as any).text).toBe("slow:" + TMP);
  expect(p.running()).toBe(true);
  expect(p.gen()).toBe(1);
  await Bun.sleep(500);
  expect(p.running()).toBe(false);
  await p.call("again", {});
  expect(p.gen()).toBe(2);
  await expect(p.call("die", {})).rejects.toThrow("ended");
  await Bun.sleep(50);
  expect(p.running()).toBe(false);
  expect((await p.call("after", {})).content.length).toBe(1);
  expect(p.gen()).toBe(3);
  p.stop();
});
