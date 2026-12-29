// Web-Oberfläche: Einstellungen, MCP-Server für die Agents (kompakte Liste). Server-Attrappe in helpers/web.ts
import { test, expect, afterEach } from "bun:test";
import { eventually, openSettings, calls, fake, useWebServer } from "./helpers/web.ts";

useWebServer();

afterEach(() => { fake.MCPS = null; fake.MCPCHECK = null; fake.MCPCHECK_DELAY = 0; fake.MCPIMPORT = null; fake.MCPTAKE = null; });
const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));
const MCPS = () => ({ kinds: ["claude", "codex", "opencode"], importable: ["rea", "paperless2"], servers: [
  { name: "obsidian", type: "remote", url: "http://192.0.2.12:8110/obsidian/mcp", agents: { claude: true, codex: true }, managed: { claude: true }, hasSecret: true,
    state: { claude: "eingetragen", codex: "belegt", opencode: "fehlt" } },
  { name: "browser", type: "local", command: "npx", args: ["-y", "@playwright/mcp@0.0.84", "--cdp-endpoint", "http://127.0.0.1:9222"], env: {}, agents: { claude: true }, managed: { claude: true }, hasSecret: false,
    state: { claude: "eingetragen", codex: "fehlt", opencode: "fehlt" } },
  { name: "paperless", type: "remote", url: "http://192.0.2.12:8110/paperless/mcp", agents: { claude: true, opencode: true }, managed: { claude: true }, hasSecret: false,
    state: { claude: "eingetragen", codex: "fehlt", opencode: "fehler" } },
] });
const rowOf = (d: any, n: string) => d.querySelector('[data-mcpl="' + n + '"]');

test("MCP-Server: eine kompakte Zeile je Server, browser wie jeder andere, Haken je Agent, keine Entfernen-Knöpfe", async () => {
  fake.MCPS = MCPS();
  const w = await openSettings(); await tick();
  const d = w.document;
  const g = d.getElementById("mcpsGroup")!;
  expect(g.querySelectorAll(".mcpl").length).toBe(3);
  const ob = rowOf(d, "obsidian");
  expect(ob.querySelector(".mcpl-name").textContent).toBe("obsidian");
  expect(ob.querySelector(".mcpl-tgt").getAttribute("title")).toBe("http://192.0.2.12:8110/obsidian/mcp");
  // grauer Punkt: noch nicht getestet
  expect(ob.querySelector(".mcpl-dot").className).toBe("mcpl-dot");
  // ein Haken je eingeschalteter Agent-Art, kurze Namen
  expect([...ob.querySelectorAll(".mcpl-chip")].map((c: any) => c.textContent)).toEqual(["Claude", "Codex", "OpenCode"]);
  expect([...ob.querySelectorAll(".mcpl-chip")].map((c: any) => c.getAttribute("aria-checked"))).toEqual(["true", "true", "false"]);
  expect([...ob.querySelectorAll(".mcpl-btns button")].map((b: any) => b.textContent)).toEqual(["Testen", "Bearbeiten"]);
  // browser: Befehl samt Argumenten als Ziel, sonst wie jede andere Zeile
  const br = rowOf(d, "browser");
  expect(br.querySelector(".mcpl-tgt").textContent).toBe("npx -y @playwright/mcp@0.0.84 --cdp-endpoint http://127.0.0.1:9222");
  expect(br.querySelectorAll(".mcpl-chip").length).toBe(3);
  expect(br.querySelector("[data-mcps-test]")).not.toBeNull();
  // Probleme: belegt mit Übernehmen, Fehler nur als Hinweis; nicht angehakte Arten sind nie ein Problem
  const busy = ob.querySelector('[data-kind="codex"].mcpl-chip');
  expect(busy.classList.contains("warn")).toBe(true);
  expect(busy.getAttribute("title")).toContain("eigenen Eintrag");
  expect(ob.querySelector(".mcpl-prob").textContent).toContain("Codex: eigener Eintrag gleichen Namens");
  expect(rowOf(d, "paperless").querySelector('[data-kind="opencode"].mcpl-chip').classList.contains("warn")).toBe(true);
  expect(rowOf(d, "paperless").querySelector(".mcpl-prob [data-mcps-take]")).toBeNull();
  expect(br.querySelector(".mcpl-prob")).toBeNull();
  // weg: alte Schalter, Zustandstexte je Agent und Entfernen-Knöpfe
  expect(g.querySelector(".switch")).toBeNull();
  expect(g.querySelector("[data-mcps-rmkind]")).toBeNull();
  expect(g.textContent).not.toContain("Einträge bei");
  expect(g.textContent).not.toContain("eingetragen");
  expect(g.textContent).not.toContain("fehlt noch");
  expect(g.textContent).toContain("Laufende Agents sehen Änderungen erst beim nächsten Start");
  calls.length = 0;
  (ob.querySelector("[data-mcps-take]") as any).click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/obsidian/takeover")!.body).toEqual({ kind: "codex" });
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: Haken setzen trägt ein, Haken weg schickt den Agent als aus", async () => {
  fake.MCPS = MCPS();
  const w = await openSettings(); await tick();
  const d = w.document;
  calls.length = 0;
  (rowOf(d, "obsidian").querySelector('[data-kind="opencode"].mcpl-chip') as any).click(); await tick();
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/obsidian")!.body).toEqual({ name: "obsidian", type: "remote", url: "http://192.0.2.12:8110/obsidian/mcp", agents: { claude: true, codex: true, opencode: true } });
  calls.length = 0;
  (rowOf(d, "obsidian").querySelector('[data-kind="claude"].mcpl-chip') as any).click(); await tick();
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/obsidian")!.body.agents).toEqual({ claude: false, codex: true });
  // lokaler Server: der Haken schickt weder Variablen noch geheime Namen
  calls.length = 0;
  (rowOf(d, "browser").querySelector('[data-kind="codex"].mcpl-chip') as any).click(); await tick();
  const b = calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/browser")!.body;
  expect(b).toEqual({ name: "browser", type: "local", command: "npx", args: ["-y", "@playwright/mcp@0.0.84", "--cdp-endpoint", "http://127.0.0.1:9222"], agents: { claude: true, codex: true } });
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: Bearbeiten öffnet den Editor direkt unter der Zeile, nur einer offen, Speichern, Abbrechen", async () => {
  fake.MCPS = MCPS();
  const w = await openSettings(); await tick();
  const d = w.document;
  (rowOf(d, "obsidian").querySelector("[data-mcps-edit]") as any).click(); await tick(20);
  let ed = d.querySelectorAll(".mcpl-ed");
  expect(ed.length).toBe(1);
  expect(rowOf(d, "obsidian").nextElementSibling).toBe(ed[0]);
  expect((d.getElementById("mcpsName") as any).readOnly).toBe(true);
  expect((d.getElementById("mcpsName") as any).value).toBe("obsidian");
  expect((d.getElementById("mcpsUrl") as any).value).toBe("http://192.0.2.12:8110/obsidian/mcp");
  expect(d.getElementById("mcpsToken")!.getAttribute("placeholder")).toBe("leer lassen: bleibt");
  expect(d.querySelector("[data-mcps-tokdel]")!.textContent).toBe("Token entfernen");
  expect([...d.querySelectorAll("[data-mcps-type]")].map((b: any) => b.textContent)).toEqual(["URL", "Befehl"]);
  expect(d.querySelector("[data-mcps-new]")).not.toBeNull();
  // zweiter Editor schließt den ersten
  (rowOf(d, "browser").querySelector("[data-mcps-edit]") as any).click(); await tick(20);
  ed = d.querySelectorAll(".mcpl-ed");
  expect(ed.length).toBe(1);
  expect(rowOf(d, "browser").nextElementSibling).toBe(ed[0]);
  expect((d.getElementById("mcpsCmd") as any).value).toBe("npx");
  expect((d.getElementById("mcpsArgs") as any).value).toBe("-y\n@playwright/mcp@0.0.84\n--cdp-endpoint\nhttp://127.0.0.1:9222");
  expect(d.getElementById("mcpsEnv")).toBeNull();
  (d.getElementById("mcpsArgs") as any).value = "-y\n@playwright/mcp@0.0.90";
  (d.getElementById("mcpsSecret") as any).value = "DEBUG=pw\nKEY=geheim";
  calls.length = 0;
  (d.querySelector("[data-mcps-save]") as any).click(); await tick();
  const b = calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/browser")!.body;
  expect(b).toEqual({ name: "browser", type: "local", command: "npx", args: ["-y", "@playwright/mcp@0.0.90"], agents: { claude: true }, env: {}, secretEnv: ["DEBUG", "KEY"], secretEnvValues: { DEBUG: "pw", KEY: "geheim" } });
  expect(d.querySelector(".mcpl-ed")).toBeNull();
  // Abbrechen schließt ohne Anfrage
  (rowOf(d, "paperless").querySelector("[data-mcps-edit]") as any).click(); await tick(20);
  expect(d.querySelector("[data-mcps-tokdel]")).toBeNull();
  calls.length = 0;
  (d.querySelector("[data-mcps-cancel]") as any).click(); await tick(20);
  expect(d.querySelector(".mcpl-ed")).toBeNull();
  expect(calls.filter(c => c.m !== "GET").length).toBe(0);
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: Token entfernen und Löschen erst beim zweiten Tippen", async () => {
  fake.MCPS = MCPS();
  const w = await openSettings(); await tick();
  const d = w.document;
  (rowOf(d, "obsidian").querySelector("[data-mcps-edit]") as any).click(); await tick(20);
  calls.length = 0;
  (d.querySelector("[data-mcps-tokdel]") as any).click(); await tick();
  expect(calls.find(c => c.m === "PUT" && c.p === "/api/mcp-servers/obsidian")!.body.token).toBeNull();
  calls.length = 0;
  (d.querySelector('[data-mcps-del="obsidian"]') as any).click(); await tick(20);
  expect(calls.some(c => c.m === "DELETE")).toBe(false);
  expect(d.querySelector('[data-mcps-del="obsidian"]')!.textContent).toBe("Wirklich löschen?");
  (d.querySelector('[data-mcps-del="obsidian"]') as any).click(); await tick();
  expect(calls.some(c => c.m === "DELETE" && c.p === "/api/mcp-servers/obsidian")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: hinzufügen öffnet den Editor am Ende, alle Agents angehakt, ohne Token kein Token", async () => {
  fake.MCPS = MCPS();
  const w = await openSettings(); await tick();
  const d = w.document;
  const add = d.querySelector("[data-mcps-new]") as any;
  expect(add.textContent).toBe("+ MCP-Server hinzufügen");
  add.click(); await tick(20);
  const ed = d.querySelector(".mcpl-ed")!;
  expect(d.querySelector("#mcpsGroup .mcpl-list")!.nextElementSibling).toBe(ed);
  expect(d.querySelector("[data-mcps-new]")).toBeNull();
  expect(ed.querySelector("[data-mcps-del]")).toBeNull();
  expect((d.getElementById("mcpsName") as any).readOnly).toBe(false);
  (d.getElementById("mcpsName") as any).value = "neu";
  (d.getElementById("mcpsUrl") as any).value = "http://192.0.2.5/mcp";
  calls.length = 0;
  (d.querySelector("[data-mcps-save]") as any).click(); await tick();
  expect(calls.find(c => c.m === "POST" && c.p === "/api/mcp-servers")!.body).toEqual({ name: "neu", type: "remote", url: "http://192.0.2.5/mcp", agents: { claude: true, codex: true, opencode: true } });
  // Befehl statt URL
  (d.querySelector("[data-mcps-new]") as any).click(); await tick(20);
  (d.querySelector('[data-mcps-type="local"]') as any).click(); await tick(20);
  (d.getElementById("mcpsName") as any).value = "rea";
  (d.getElementById("mcpsCmd") as any).value = "rea";
  (d.getElementById("mcpsArgs") as any).value = "mcp\n--titel mit leer\n";
  calls.length = 0;
  (d.querySelector("[data-mcps-save]") as any).click(); await tick();
  expect(calls.find(c => c.m === "POST" && c.p === "/api/mcp-servers")!.body).toEqual({ name: "rea", type: "local", command: "rea", args: ["mcp", "--titel mit leer"], agents: { claude: true, codex: true, opencode: true } });
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: Testen zeigt grün mit Anzahl Werkzeuge oder rot mit Grund, für jede Art gleich", async () => {
  fake.MCPS = MCPS();
  const w = await openSettings(); await tick();
  const d = w.document;
  fake.MCPCHECK = { ok: true, tools: 21, at: 1 }; fake.MCPCHECK_DELAY = 150;
  calls.length = 0;
  (rowOf(d, "browser").querySelector("[data-mcps-test]") as any).click(); await tick(30);
  expect(rowOf(d, "browser").querySelector(".mcpl-dot").classList.contains("busy")).toBe(true);
  await tick(250);
  await eventually(() => {
    expect(calls.some(c => c.m === "POST" && c.p === "/api/mcp-servers/browser/check")).toBe(true);
    expect(rowOf(d, "browser").querySelector(".mcpl-dot").classList.contains("ok")).toBe(true);
    expect(rowOf(d, "browser").querySelector(".mcpl-res").textContent).toBe("ok, 21 Werkzeuge");
    expect(rowOf(d, "browser").querySelector(".mcpl-err")).toBeNull();
  });
  fake.MCPCHECK = { ok: false, error: "HTTP 401", at: 1 }; fake.MCPCHECK_DELAY = 0;
  (rowOf(d, "obsidian").querySelector("[data-mcps-test]") as any).click(); await tick();
  const dot = rowOf(d, "obsidian").querySelector(".mcpl-dot");
  expect(dot.classList.contains("bad")).toBe(true);
  expect(dot.getAttribute("title")).toBe("HTTP 401");
  expect(rowOf(d, "obsidian").querySelector(".mcpl-err").textContent).toBe("HTTP 401");
  // das Ergebnis des anderen Servers bleibt stehen
  expect(rowOf(d, "browser").querySelector(".mcpl-dot").classList.contains("ok")).toBe(true);
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: eine Zeile zum Übernehmen aus Claude Code, nur wenn es etwas gibt", async () => {
  fake.MCPS = MCPS();
  let w = await openSettings(); await tick();
  let d = w.document;
  const imp = d.querySelectorAll(".mcpl-imp");
  expect(imp.length).toBe(1);
  expect(imp[0].textContent).toContain("In Claude Code gefunden: rea, paperless2");
  expect(d.querySelector("#mcpsGroup .mcpl-list")!.previousElementSibling).toBe(imp[0]);
  calls.length = 0;
  (d.querySelector("[data-mcps-import]") as any).click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/import")!.body).toEqual({ names: ["rea", "paperless2"] });
  await w.happyDOM.abort(); w.close();
  fake.MCPS = { ...MCPS(), importable: [] };
  w = await openSettings(); await tick();
  d = w.document;
  expect(d.querySelector(".mcpl-imp")).toBeNull();
  expect(d.getElementById("mcpsGroup")!.textContent).not.toContain("In Claude Code gefunden");
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: Übernehmen warnt bei Servern mit eigener Anmeldung, erst dann mit force", async () => {
  fake.MCPS = MCPS(); fake.MCPIMPORT = { imported: ["rea"], signIn: ["paperless2"] };
  const w = await openSettings(); await tick();
  const d = w.document;
  (d.querySelector("[data-mcps-import]") as any).click(); await tick();
  const sheet = d.querySelector("#sheetHost .sheet")!;
  expect(sheet.textContent).toContain("paperless2");
  expect(sheet.textContent).toContain("Anmeldung");
  expect(sheet.textContent).not.toContain("rea");
  const btns = [...sheet.querySelectorAll(".stack button")] as any[];
  expect(btns.map(b => b.textContent)).toEqual(["So lassen", "Trotzdem übernehmen"]);
  calls.length = 0;
  btns[0].click(); await tick();
  expect(calls.some(c => c.p === "/api/mcp-servers/import")).toBe(false);
  expect(d.querySelector("#sheetHost .sheet")).toBeNull();
  (d.querySelector("[data-mcps-import]") as any).click(); await tick();
  calls.length = 0; fake.MCPIMPORT = null;
  ([...d.querySelectorAll("#sheetHost .stack button")] as any[])[1].click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/import")!.body).toEqual({ names: ["paperless2"], force: true });
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: einzelnen Eintrag übernehmen fragt bei eigener Anmeldung nach", async () => {
  fake.MCPS = MCPS(); fake.MCPTAKE = { state: "belegt", signIn: true };
  const w = await openSettings(); await tick();
  const d = w.document;
  (rowOf(d, "obsidian").querySelector("[data-mcps-take]") as any).click(); await tick();
  expect(d.querySelector("#sheetHost .sheet")!.textContent).toContain("Codex");
  calls.length = 0; fake.MCPTAKE = null;
  ([...d.querySelectorAll("#sheetHost .stack button")] as any[])[1].click(); await tick();
  expect(calls.find(c => c.p === "/api/mcp-servers/obsidian/takeover")!.body).toEqual({ kind: "codex", force: true });
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: leere Liste und nur eingeschaltete Agent-Arten", async () => {
  fake.MCPS = { kinds: ["agy"], importable: [], servers: [] };
  let w = await openSettings(); await tick();
  expect(w.document.getElementById("mcpsGroup")!.textContent).toContain("Noch keine MCP-Server");
  await w.happyDOM.abort(); w.close();
  fake.MCPS = { kinds: ["agy"], importable: [], servers: [{ name: "x", type: "remote", url: "http://192.0.2.1/mcp", agents: { claude: true, agy: true }, managed: {}, hasSecret: false, state: { agy: "eingetragen" } }] };
  w = await openSettings(); await tick();
  expect([...w.document.querySelectorAll(".mcpl-chip")].map((c: any) => c.textContent)).toEqual(["Antigravity"]);
  await w.happyDOM.abort(); w.close();
});

test("MCP-Server: der eigene Server der App steht als feste Zeile oben, ohne Bearbeiten, mit Reparieren nur bei Bedarf", async () => {
  fake.MCPS = { ...MCPS(), self: { agents: { claude: "ok", codex: "ok", opencode: "ok" }, whatsapp: true } };
  let w = await openSettings(); await tick();
  let r = rowOf(w.document, "herdr");
  expect(w.document.querySelector("#mcpsGroup .mcpl")).toBe(r);
  expect(r.querySelector(".mcpl-tgt").textContent).toContain("WhatsApp");
  expect([...r.querySelectorAll(".mcpl-chip")].map((c: any) => c.getAttribute("aria-checked"))).toEqual(["true", "true", "true"]);
  expect([...r.querySelectorAll("button")].map((b: any) => b.textContent)).toEqual(["Testen"]);
  r.querySelector("[data-mcps-test]").click(); await tick();
  expect(calls.some((c: any) => c.p === "/api/mcp-servers/herdr/check")).toBe(true);
  expect(rowOf(w.document, "herdr").querySelector(".mcpl-res").textContent).toContain("3");
  fake.MCPS = { ...MCPS(), self: { agents: { claude: "ok", codex: "missing", opencode: "taken" }, whatsapp: false } };
  w = await openSettings(); await tick(); r = rowOf(w.document, "herdr");
  expect(r.querySelector(".mcpl-tgt").textContent).not.toContain("WhatsApp");
  expect(r.querySelector(".mcpl-prob").textContent).toContain("Codex: fehlt");
  r.querySelector("[data-mcps-repair]").click(); await tick();
  expect(calls.some((c: any) => c.p === "/api/mcp-servers/self/repair")).toBe(true);
});
