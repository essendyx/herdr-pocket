// Eingehende Webhooks (webhooks.ts): Verwaltung für die Einstellungen (mit Anmeldung der App) und der offene Eingang
// POST /api/hook/<id>/<token> oder /api/hook/<id> mit "Authorization: Bearer <token>" bzw. "X-Webhook-Token: <token>".
// Der Eingang kennt nur das Token. Er schreibt es nirgends hin und antwortet bei falscher Kennung und falschem Token gleich.
import { TEMPLATES } from "../webhooktext.ts";
import { DELAYS, LIMITS, MAX_AGENTS, SAMPLES, WebhookError, previewHook, goneText, mergeWebhook, resolveAgent, newToken, parseReport, tokenHash, tokenOk, type HookChecks, type Live, type Run, type Webhook, type Webhooks } from "../webhooks.ts";
import type { Lang } from "../i18n.ts";
import { type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type WebhookRouteDeps = {
  hooks: Webhooks; list: () => Webhook[]; save: (l: Webhook[]) => void; checks: HookChecks; lang: () => Lang;
  origin: () => string; live: (r: Run) => Live; devices: () => number;
};
const BASE = "/api/webhooks";

// Höchstens max Bytes lesen, null: zu groß. content-length allein reicht nicht, es kann fehlen oder lügen
export async function readLimited(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") || 0) > max) return null;
  if (!req.body) return "";
  const parts: Uint8Array[] = []; let n = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

export function webhookIntake(d: Pick<WebhookRouteDeps, "hooks" | "list">): Route {
  return async (req, url) => {
    const m = url.pathname.match(/^\/api\/hook\/([a-f0-9]{12})(?:\/([\w-]{20,100}))?\/?$/);
    const token = m?.[2] || req.headers.get("x-webhook-token") || (req.headers.get("authorization") || "").match(/^Bearer\s+(\S+)$/i)?.[1] || "";
    const h = m ? d.list().find(x => x.id === m[1]) : undefined;
    if (!tokenOk(h, token.slice(0, 200)) || !h || req.method !== "POST") return fail(404, "Nicht gefunden");
    if (d.hooks.limited(h.id)) return fail(429, "Zu viele Meldungen, bitte langsamer");
    if (!/^application\/json\b/i.test(req.headers.get("content-type") || "")) return fail(415, "JSON erwartet");
    const text = await readLimited(req, LIMITS.body);
    if (text === null) return fail(413, "Meldung ist zu groß");
    let body: unknown; try { body = JSON.parse(text); } catch { return fail(400, "Kein JSON"); }
    try { return json({ ok: true, result: d.hooks.receive(h, parseReport(h.kind, body)) }, 202); }
    catch (e) { if (e instanceof WebhookError) return fail(e.status, e.message); throw e; }
  };
}

export function webhookRoutes(d: WebhookRouteDeps): Route {
  const pub = ({ hash, ...h }: Webhook) => {
    // now: womit er jetzt starten würde, gone: was von der Wahl nicht mehr geht (null: kein Agent möglich)
    const now = resolveAgent(h, d.checks);
    return { ...h, protection: now?.protection || "none", now: now && { engine: now.engine, model: now.model, effort: now.effort, mode: now.mode }, gone: now ? goneText(now, d.lang()) : "" };
  };
  const view = () => {
    const runs = new Map(d.hooks.state.runs.map(r => [r.id, r]));
    return {
      hooks: d.list().map(pub), open: d.hooks.state.incidents.filter(i => !i.test && i.status === "down").map(i => ({ hook: i.hook, service: i.service, since: i.since, n: i.n, state: i.state })),
      log: d.hooks.state.log.map(e => { const r = e.run ? runs.get(e.run) : undefined; return { ...e, ...(r ? { pane: r.pane, dir: r.dir, level: r.level, protection: r.protection, live: d.live(r) } : {}) }; }),
      base: d.origin() + "/api/hook/", projects: d.checks.projects(), engines: d.checks.engines().map(e => ({ id: e, protection: d.checks.protection(e) })), standard: d.checks.standard(), templates: TEMPLATES[d.lang() === "en" ? "en" : "de"], sample: SAMPLES.json, promptMax: LIMITS.prompt, delays: DELAYS, maxAgents: MAX_AGENTS, devices: d.devices(),
    };
  };
  const put = (h: Webhook) => d.save(d.list().some(x => x.id === h.id) ? d.list().map(x => (x.id === h.id ? h : x)) : [...d.list(), h]);
  // Die Adresse mit dem Token gibt es genau hier und nur einmal
  const fresh = (h: Webhook) => { const token = newToken(); put({ ...h, hash: tokenHash(token), tokenAt: Date.now() }); return json({ ...view(), created: { id: h.id, url: d.origin() + "/api/hook/" + h.id + "/" + token, short: d.origin() + "/api/hook/" + h.id, token } }); };
  return async (req, url) => {
    if (url.pathname !== BASE && !url.pathname.startsWith(BASE + "/")) return null;
    const [id, act, more] = url.pathname.slice(BASE.length + 1).split("/"), body = async () => await req.json().catch(() => ({})) as any;
    try {
      if (!id) {
        if (req.method === "GET") return json(view());
        if (req.method !== "POST") return fail(405, "Methode nicht erlaubt");
        return fresh(mergeWebhook(await body(), undefined, d.checks, d.lang()));
      }
      // Vorschau mit den Angaben aus dem Editor, auch vor dem Speichern
      if (id === "preview" && !act) { if (req.method !== "POST") return fail(405, "Methode nicht erlaubt"); return json(previewHook(await body(), e => d.checks.protection(e || d.checks.standard()), d.lang())); }
      if (id === "runs" && act && more === "lift") { if (req.method !== "POST") return fail(405, "Methode nicht erlaubt"); d.hooks.lift(act); return json(view()); }
      const h = d.list().find(x => x.id === id);
      if (!h) return fail(404, "Diesen Webhook gibt es nicht mehr");
      if (!act && req.method === "PUT") { put(mergeWebhook(await body(), h, d.checks, d.lang())); return json(view()); }
      if (!act && req.method === "DELETE") { d.save(d.list().filter(x => x.id !== id)); d.hooks.removed(id); return json(view()); }
      if (act === "token" && req.method === "POST") return fresh(h);
      if (act === "test" && req.method === "POST") { d.hooks.test(h, (await body()).agent === true); return json(view()); }
      return fail(405, "Methode nicht erlaubt");
    } catch (e) { if (e instanceof WebhookError) return fail(e.status, e.message); throw e; }
  };
}
