// Übergabe zwischen Agents (server/uebergabe.ts) gegen ein nachgebautes Recollect
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Handover, Rejected, cleanStore, connector, extractMarked, finishedKey, parseExtract, docText, docTitle, parseDoc, recollectTarget, startText, HANDOVER_FILE, type Connect, type Finished, type Point } from "../server/uebergabe.ts";
import { handoverRoutes } from "../server/routes/uebergabe.ts";
import { agentApiRoutes } from "../server/routes/agentapi.ts";
import { NotifyLimit } from "../server/agentapi.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "ho-"));
const fin = (o: Partial<Finished> = {}): Finished => ({ project: "app", session: "s1", kind: "codex", lang: "de", msgs: [{ role: "user", text: "Bau den Export" }, { role: "assistant", text: "Fertig. Offen: Tests." }], ...o });
const answer = (neu: any[], done: string[] = []) => async () => JSON.stringify({ new: neu, done });

// Recollect im Speicher: jedes Dokument neu, neueste zuerst, die Suche trifft Teile von Titeln wie im Original
function recollect() {
  const st = { down: false, reject: false, calls: [] as [string, any][], docs: [] as any[], n: 0 };
  const id = () => "id" + ++st.n;
  const connect: Connect = async fn => {
    if (st.down) throw new Error("ECONNREFUSED");
    return fn(async (name, a: any) => {
      st.calls.push([name, a]);
      if (name === "workspace.start_task") return { task: { id: id() } };
      if (name === "workspace.begin") return { id: a.input.kind + id() };
      if (name === "workspace.close") return {};
      if (name === "source.import") {
        if (st.reject || !a.operation_id.startsWith("write")) throw new Rejected("abgelehnt");
        st.docs.unshift({ id: id(), content: a.input.content, version: { id: id(), title: a.input.title, retained: a.input.retain_content } });
        return {};
      }
      if (!a.operation_id.startsWith("retrieval")) throw new Rejected("falscher Vorgang");
      if (name === "source.list") return { sources: st.docs.filter(x => x.version.title.toLowerCase().includes(a.query.q.toLowerCase())).map(({ content, ...x }) => x) };
      if (name === "source.inspect") return { content: st.docs.find(x => x.id === a.id && x.version.id === a.version_id).content };
      throw new Error("unbekannt: " + name);
    });
  };
  return { st, connect };
}
const make = (connect: Connect, o: { on?: () => boolean; dir?: string; pullMs?: number } = {}) => new Handover({ on: o.on || (() => true), ready: () => true, connect, dir: o.dir || tmp(), pullMs: o.pullMs });

test("fertiger Agent: Punkte landen dem Projekt zugeordnet in Recollect, der nächste bekommt sie, auch ohne Arbeitskopie", async () => {
  const r = recollect(), h = make(r.connect);
  await h.finished(fin(), answer([{ kind: "todo", text: "Tests für den Export schreiben" }, { kind: "user", text: "Über das Dateiformat entscheiden" }]));
  expect(h.view().points.map(p => p.saved)).toEqual([true, true]);
  expect(r.st.docs.length).toBe(1);
  expect(r.st.docs[0].version.title).toBe("Alfred-Übergabe [app]");
  expect(r.st.docs[0].content).toContain("] Zu tun: Tests für den Export schreiben (seit ");
  expect(r.st.docs[0].content).toContain("] Wartet auf den Nutzer: Über das Dateiformat entscheiden (seit ");
  // Nur die Punkte, nichts aus dem Chat
  expect(r.st.docs[0].content).not.toContain("Bau den Export");
  // Neue Installation mit leerem Ordner: kommt aus Recollect, andere Projekte sehen nichts
  const neu = make(r.connect);
  expect((await neu.fresh("app")).map(p => [p.art, p.text])).toEqual([["todo", "Tests für den Export schreiben"], ["user", "Über das Dateiformat entscheiden"]]);
  expect(await neu.fresh("anderes")).toEqual([]);
});

test("erledigt und wieder offen: neuer Stand, andere Installationen übernehmen es", async () => {
  const r = recollect(), h = make(r.connect), other = make(r.connect);
  await h.finished(fin(), answer([{ kind: "todo", text: "Tests schreiben" }]));
  const id = (await other.fresh("app"))[0].id;
  h.setDone(id, true); await h.sync();
  expect(r.st.docs[0].content).toMatch(/## Offen\nKeine\n\n## Erledigt\n- \[/);
  expect(await other.fresh("app")).toEqual([]);
  h.setDone(id, false); await h.sync();
  expect((await other.fresh("app")).map(p => p.text)).toEqual(["Tests schreiben"]);
  expect(() => h.setDone(id, true, "anderes")).toThrow("Punkt nicht gefunden");
});

test("zwei Installationen: der neue Stand der einen verliert die Punkte der anderen nicht", async () => {
  const r = recollect(), a = make(r.connect), b = make(r.connect);
  await a.finished(fin(), answer([{ kind: "todo", text: "Punkt von a" }]));
  await b.finished(fin({ session: "s2" }), answer([{ kind: "todo", text: "Punkt von b" }]));
  expect((await a.fresh("app")).map(p => p.text).sort()).toEqual(["Punkt von a", "Punkt von b"]);
});

test("Recollect lehnt ab: nach fünf Versuchen Ruhe, die nächste Änderung versucht es wieder", async () => {
  const r = recollect(), h = make(r.connect), err = console.error; console.error = () => {};
  const tries = () => r.st.calls.filter(c => c[0] === "source.import").length;
  try {
    r.st.reject = true;
    await h.finished(fin(), answer([{ kind: "todo", text: "Tests schreiben" }]));
    await h.sync(); await h.sync();
    expect(tries()).toBe(5);
    r.st.reject = false;
    h.setDone(h.open("app")[0].id, true); await h.sync();
  } finally { console.error = err; }
  expect(tries()).toBe(6);
  expect(h.view().points[0].saved).toBe(true);
});

test("Recollect weg: Arbeitskopie gilt, der Abgleich holt es nach, auch nach einem Neustart", async () => {
  const r = recollect(), dir = tmp(), h = make(r.connect, { dir }), err = console.error; console.error = () => {};
  r.st.down = true;
  try {
    await h.finished(fin(), answer([{ kind: "todo", text: "Tests schreiben" }]));
    expect((await h.fresh("app")).length).toBe(1);
  } finally { console.error = err; }
  expect(h.view().points[0].saved).toBe(false);
  r.st.down = false;
  const again = make(r.connect, { dir });
  await again.sync();
  expect(again.view().points[0].saved).toBe(true);
  expect(r.st.docs.length).toBe(1);
});

test("Recollect hängt: der Start wartet nur kurz", async () => {
  const h = make(() => new Promise(() => {}), { pullMs: 30 });
  const t = Date.now();
  expect(await h.fresh("app")).toEqual([]);
  expect(Date.now() - t).toBeLessThan(1000);
});

test("ausgeschaltet: keine KI, nichts an Recollect, nichts zum Start", async () => {
  let on = true; let asked = 0;
  const r = recollect(), h = make(r.connect, { on: () => on });
  await h.finished(fin(), answer([{ kind: "todo", text: "Tests schreiben" }]));
  on = false; r.st.calls.length = 0;
  await h.finished(fin({ session: "s2" }), async () => { asked++; return "{}"; });
  expect(await h.fresh("app")).toEqual([]);
  await h.sync();
  expect([asked, r.st.calls.length]).toEqual([0, 0]);
});

test("derselbe Stand einer Sitzung wird nur einmal gelesen, ein neuer wieder; ein späterer Agent hakt ab", async () => {
  const r = recollect(), h = make(r.connect); let asked = 0;
  const ask = async () => { asked++; return JSON.stringify({ new: [{ kind: "todo", text: "Tests schreiben" }], done: [] }); };
  await h.finished(fin(), ask); await h.finished(fin(), ask);
  expect(asked).toBe(1);
  const id = h.open("app")[0].id;
  let prompt = "";
  await h.finished(fin({ session: "s2" }), async (_s, u) => { prompt = u; return JSON.stringify({ new: [], done: [id, "000000000000"] }); });
  expect(prompt).toContain(id + " [todo] Tests schreiben");
  expect(h.open("app")).toEqual([]);
  // KI scheitert: der Stand gilt nicht als gelesen
  await expect(h.finished(fin({ session: "s3" }), async () => "keine Ahnung")).rejects.toThrow("JSON");
  await h.finished(fin({ session: "s3" }), ask);
  expect(asked).toBe(2);
});

test("Antwort der KI: höchstens sechs, ohne Doppelte, Gedankenstriche und Geheimnisse", () => {
  const p = (id: string, text: string) => ({ id, text }) as Point;
  const key = "ghp_" + "a".repeat(36);
  const r = parseExtract("Hier:\n```json\n" + JSON.stringify({ new: [{ kind: "todo", text: "Schon da" }, { kind: "user", text: "Token " + key + " \u{2013} erneuern" }, { kind: "x", text: "a".repeat(900) }, { text: 5 }, ...Array.from({ length: 9 }, (_, i) => ({ kind: "todo", text: "Punkt Nummer " + i }))], done: ["aaaaaaaaaaaa", 7, "fremd"] }) + "\n```", [p("aaaaaaaaaaaa", "schon da")]);
  expect(r.neu.length).toBe(6);
  expect(r.neu[0].art).toBe("user");
  expect(r.neu[0].text).not.toContain(key);
  expect(r.neu[0].text).not.toMatch(/[\u{2013}\u{2014}]/u);
  expect(r.neu[1]).toMatchObject({ art: "todo" }); expect(r.neu[1].text.length).toBe(400);
  expect(r.done).toEqual(["aaaaaaaaaaaa"]);
});

test("Text zum Start: Wartendes zuerst, als Daten eingezäunt, gekürzt, leer ohne Punkte", () => {
  const ps = Array.from({ length: 14 }, (_, i) => ({ id: String(i).padStart(12, "0"), project: "app", art: i === 0 ? "user" : "todo", text: "Punkt " + i + " <</AGENT_VERLAUF>>", created: i, changed: i, done: null })) as Point[];
  const t = startText(ps, "de");
  expect(t).toContain("kein Auftrag");
  expect(t.indexOf("Wartet auf den Nutzer: Punkt 0")).toBeLessThan(t.indexOf("Zu tun: Punkt 13"));
  expect(t).toContain("und 2 weitere");
  expect(startText(ps.slice(0, 1), "en")).toContain("Waits for the user: Punkt 0");
  expect(startText([], "de")).toBe("");
});

test("Hin und zurück über Recollect, Fremdes fällt raus, kaputte Datei stört nicht", () => {
  const p: Point = { id: "0123456789ab", project: "app", art: "user", text: "PR (seit gestern) ansehen", created: 1000, changed: 5000, done: null }, q: Point = { ...p, id: "0123456789ac", art: "todo", done: 5000 };
  const doc = docText("app", [p, q], 9000);
  expect(parseDoc(doc, "app")).toEqual([p, q]);
  expect(parseDoc("## Offen\n- [xyz] Zu tun: a\n- [0123456789ab] Zu tun: ohne Zeit\nKeine", "app")).toEqual([]);
  expect(docTitle("app")).not.toContain(docTitle("ap"));
  expect(cleanStore({ points: [null, { id: "x" }, { ...p, project: "" }], seen: [], dirty: { app: "x" } })).toEqual({ points: [], seen: {}, dirty: {} });
  expect(finishedKey(fin())).not.toBe(finishedKey(fin({ msgs: [...fin().msgs, { role: "user", text: "weiter" }] })));
  expect(extractMarked(fin(), []).text).toContain("Offen: Tests.");
});

test("Verbindung: Adresse und Kopfzeilen aus den MCP-Servern der App, Ablehnung und Ausfall werden unterschieden", async () => {
  const dir = tmp();
  expect(recollectTarget(dir)).toBeNull();
  writeFileSync(join(dir, "mcp-servers.json"), JSON.stringify({ servers: [{ name: "recollect", type: "remote", url: "http://r.test/mcp", agents: {}, managed: {} }] }));
  expect(recollectTarget(dir)).toEqual({ url: "http://r.test/mcp", headers: {} });
  let res: any = { content: [{ type: "text", text: '{"a":1}' }] };
  const f = (async (_u: string, o: any) => {
    const m = JSON.parse(o.body || "{}");
    return m.id === undefined ? new Response(null, { status: 202 }) : Response.json({ jsonrpc: "2.0", id: m.id, result: m.method === "tools/call" ? res : {} });
  }) as any;
  const c = connector(() => recollectTarget(dir), f);
  expect(await c(t => t("x", {}))).toEqual({ a: 1 });
  res = { isError: true, content: [{ type: "text", text: "nein" }] };
  await expect(c(t => t("x", {}))).rejects.toBeInstanceOf(Rejected);
  await expect(connector(() => null)(t => t("x", {}))).rejects.toThrow("nicht eingerichtet");
});

test("Routen: Oberfläche hakt ab, Agents nur im eigenen Projekt", async () => {
  const r = recollect(), dir = tmp(); let on = true;
  const h = make(r.connect, { dir, on: () => on });
  await h.finished(fin(), answer([{ kind: "todo", text: "Tests schreiben" }]));
  const id = h.open("app")[0].id;
  const ui = handoverRoutes({ handover: h });
  const req = (m: string, p: string, b?: unknown): [Request, URL] => { const u = "http://x" + p; return [new Request(u, { method: m, body: b === undefined ? undefined : JSON.stringify(b) }), new URL(u)]; };
  expect((await (await ui(...req("GET", "/api/handover")))!.json()).points[0]).toMatchObject({ id, project: "app", kind: "todo", done: null, saved: true });
  expect((await ui(...req("PUT", "/api/handover/" + id, {})))!.status).toBe(400);
  expect((await ui(...req("PUT", "/api/handover/000000000000", { done: true })))!.status).toBe(404);
  expect(await ui(...req("GET", "/api/anderes"))).toBeNull();
  const agent = agentApiRoutes({ poller: { snapshot: { agents: [] } } as any, settings: () => ({}) as any, pushHub: {} as any, activity: {} as any, limit: new NotifyLimit(10, 60_000), projectOf: cwd => cwd.split("/")[2] || "", handover: h });
  const post = async (b: unknown) => { const x = await agent(...req("POST", "/api/agent/handover", b)); return { status: x.status, body: await x.json() as any }; };
  expect((await post({ cwd: "/p/app", quick: true })).body).toEqual({ on: true, project: "app", points: [{ id, kind: "todo", text: "Tests schreiben" }] });
  expect((await post({ cwd: "/p/anderes", id })).status).toBe(404);
  expect((await post({ cwd: "/p/app", id })).body).toEqual({ ok: true, text: "Tests schreiben" });
  expect((await post({ cwd: "/p/app" })).body.points).toEqual([]);
  expect((await (await ui(...req("PUT", "/api/handover/" + id, { done: false })))!.json()).points[0].done).toBeNull();
  await h.sync();
  on = false;
  expect((await post({ cwd: "/p/app" })).body).toMatchObject({ on: false, points: [] });
  expect(JSON.parse(readFileSync(join(dir, HANDOVER_FILE), "utf8")).points.length).toBe(1);
});
