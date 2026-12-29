// WhatsApp: Einstellungen, Kopplung und Freigaben aus der angemeldeten App (/api/whatsapp/<Aufruf>), Zustand für eine Überwachung
// und die Werkzeuge der Agents (/api/agent/whatsapp/<Aufruf>, nur mit agent-token vom selben Rechner).
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";
import { qrSvg } from "../qr.ts";
import { WaError } from "../whatsapp/errors.ts";
import { AGENT_OPS, USER_OPS, type WhatsApp } from "../whatsapp.ts";

type Deps = { wa: WhatsApp; on: () => boolean; setOn: (on: boolean) => void };
const err = (e: unknown) => { if (e instanceof WaError) return fail(e.status, e.message); throw e; };
const bodyOf = async (req: Request) => { const b = await req.json().catch(() => ({})); return b && typeof b === "object" ? b : {}; };

export function whatsappRoutes(d: Deps): Route {
  return async (req, url) => {
    const p = url.pathname;
    if (!p.startsWith("/api/whatsapp")) return null;
    if (req.method === "PUT" && p === "/api/whatsapp") { d.setOn((await bodyOf(req)).on === true); return json({ on: d.on() }); }
    if (req.method === "GET" && p === "/api/whatsapp") {
      if (!d.on()) return json({ on: false });
      try {
        const { qr, ...v } = await d.wa.call("user", "view", {});
        return json({ on: true, ...v, ...(qr ? { svg: qrSvg(qr) } : {}) });
      } catch (e) { if (e instanceof WaError && e.status >= 500) return json({ on: true, state: "starting", passkeys: [], drafts: [], direct: [] }); return err(e); }
    }
    const op = p.slice("/api/whatsapp/".length);
    if (req.method === "POST" && op !== "view" && USER_OPS.includes(op)) {
      try { return json(await d.wa.call("user", op, await bodyOf(req))); } catch (e) { return err(e); }
    }
    return fail(404, "Nicht gefunden");
  };
}

// Für /api/agent/whatsapp/*: die Anmeldung mit agent-token hat main.ts schon geprüft. Die Antwort nennt nie eine Telefonnummer.
export async function agentWhatsapp(d: Pick<Deps, "wa" | "on">, req: Request, op: string): Promise<Response> {
  if (req.method === "GET" && op === "on") return json({ on: d.on() });
  if (req.method !== "POST" || !AGENT_OPS.includes(op)) return fail(404, "Nicht gefunden");
  try { return json(await d.wa.call("agent", op, await bodyOf(req))); } catch (e) { return err(e); }
}

// Zustand ohne Inhalte: 200, wenn verbunden oder ausgeschaltet, sonst 503
export function whatsappHealth(d: Pick<Deps, "wa" | "on">): Response {
  if (!d.on()) return json({ ok: true, on: false });
  const { state, reason, since } = d.wa.last;
  return json({ ok: state === "open", on: true, state, ...(reason ? { reason } : {}), since: new Date(since).toISOString() }, state === "open" ? 200 : 503);
}
