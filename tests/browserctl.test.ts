import { test, expect } from "bun:test";
import { browserStatus, restartBrowser, toolPath, type Run } from "../server/browserctl.ts";

// Gefälschte Befehle: Antworten je nach Befehlsanfang, alle Aufrufe werden mitgeschrieben
function fakeRun(answers: Record<string, { code?: number; out: string }>) {
  const calls: string[][] = [];
  const run: Run = async cmd => {
    calls.push(cmd);
    const k = Object.keys(answers).find(k => cmd.join(" ").startsWith(k));
    return k ? { code: answers[k].code ?? 0, out: answers[k].out } : { code: 1, out: "unbekannt" };
  };
  return { run, calls };
}

test("browserStatus: Container und DevTools, kein Agent wird gefragt", async () => {
  const { run, calls } = fakeRun({ "docker inspect": { out: "running 2026-11-23T03:00:40.48Z\n" } });
  const cdp = (async (u: string) => { expect(u).toBe("http://127.0.0.1:9223/json/version"); return Response.json({ Browser: "Chrome/158.0.1" }); }) as any;
  const s = await browserStatus(run, cdp, { cdpUrl: "http://127.0.0.1:9223/" });
  expect(s).toEqual({ container: { state: "running", since: "2026-11-23T03:00:40.48Z" }, cdp: { ok: true, browser: "Chrome/158.0.1" } });
  expect(calls.map(c => c[0])).toEqual(["docker"]);
});

test("browserStatus: alles aus, ohne Absturz", async () => {
  const { run } = fakeRun({ "docker inspect": { code: 1, out: "Error: No such object: browser" } });
  const cdp = (async () => { throw new Error("ECONNREFUSED"); }) as any;
  const s = await browserStatus(run, cdp);
  expect(s.container).toEqual({ state: "fehlt", since: null });
  expect(s.cdp).toEqual({ ok: false, browser: null });
});

test("restartBrowser: docker restart des Containers browser", async () => {
  const { run, calls } = fakeRun({ "docker restart browser": { out: "browser\n" } });
  await restartBrowser(run);
  expect(calls).toEqual([["docker", "restart", "browser"]]);
  const bad = fakeRun({ "docker restart": { code: 1, out: "Error response from daemon" } });
  await expect(restartBrowser(bad.run)).rejects.toThrow("Error response from daemon");
});

test("toolPath: ~/.local/bin und die neueste nvm-Node-Version vor dem Pfad des Dienstes", () => {
  const p = toolPath("/home/alex", "/usr/bin:/bin", ["v20.1.0", "v22.23.3", "v22.9.0"]);
  expect(p).toBe("/home/alex/.local/bin:/home/alex/.nvm/versions/node/v22.23.3/bin:/usr/bin:/bin");
  expect(toolPath("/home/alex", "/usr/bin", [])).toBe("/home/alex/.local/bin:/usr/bin");
});

test("restartBrowser im Docker-Betrieb: Auftrag an ctl statt docker", async () => {
  const { run, calls } = fakeRun({});
  const sent: string[] = [];
  await restartBrowser(run, async (cmd: string) => { sent.push(cmd); return { ok: true, msg: "ok" }; });
  expect(calls).toEqual([]);
  expect(sent).toEqual(["restart-browser"]);
  await expect(restartBrowser(run, async () => ({ ok: false, msg: "Neustart des Browsers ging nicht" }))).rejects.toThrow("Neustart des Browsers ging nicht");
});

test("browserStatus im Docker-Betrieb: kein docker inspect, Zustand aus dem DevTools-Port", async () => {
  const { run, calls } = fakeRun({});
  const up = (async () => new Response(JSON.stringify({ Browser: "Chrome/158" }))) as any;
  const s = await browserStatus(run, up, { docker: true });
  expect(calls.some(c => c[0] === "docker")).toBe(false);
  expect(s.container.state).toBe("running");
  const down = (async () => { throw new Error("weg"); }) as any;
  expect((await browserStatus(run, down, { docker: true })).container.state).toBe("fehlt");
});
