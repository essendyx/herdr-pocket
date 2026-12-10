// Einrichtungsassistent: Stand der Konten, Anmeldung über die CLIs, Browser für die Agents an und aus
import { markSetupDone } from "../setup.ts";
import { Accounts, AccountError, ACCOUNT_PROVIDERS, canLogout, type AccountProvider } from "../accounts.ts";
import { BrowserPower, PowerError } from "../browserpower.ts";
import type { Route } from "../route.ts";
import { json, fail } from "../http.ts";

type BrowserView = { available: boolean; reason: string | null; ctl: boolean };
export type SetupDeps = { stateDir: string; setupView: () => Promise<unknown>; browserView: () => Promise<BrowserView>; power: BrowserPower | null; accounts: Accounts; accountChanged?: (p: AccountProvider) => void };

export function setupRoutes(d: SetupDeps): Route {
  const { stateDir: STATE_DIR, setupView, browserView, power, accounts } = d;
  // Einstellungen, Konten: wechseln und abmelden (Anmelden läuft über dieselben Endpunkte wie im Assistenten)
  const SETTINGS_ACCOUNTS = ACCOUNT_PROVIDERS.filter(canLogout);
  return async (req, url) => {
    const p = url.pathname;
    const body = async () => { try { return await req.json(); } catch { return {}; } };
    // Einrichtungsassistent: Stand der Konten, Anmeldung über die CLIs, „fertig“ merkt sich der Server
    if (req.method === "GET" && p === "/api/setup") return json(await setupView());
    if (req.method === "POST" && p === "/api/setup/done") { markSetupDone(STATE_DIR); return json({ ok: true }); }
    if (req.method === "GET" && p === "/api/browser/power") return json(await browserView());
    if (req.method === "POST" && p === "/api/browser/power") {
      const v = await browserView();
      if (!power || !v.available) return fail(409, v.reason || "Nicht verfügbar");
      if (!v.ctl) return fail(503, "Der Steuerdienst ctl läuft nicht");
      const b = await body();
      if (typeof b?.on !== "boolean") return fail(400, "on fehlt");
      try { power.start(b.on); } catch (e) { if (e instanceof PowerError) return fail(e.status, e.message); throw e; }
      return json(await browserView());
    }
    if (req.method === "GET" && p === "/api/settings/accounts") {
      const acc = await Promise.all(SETTINGS_ACCOUNTS.map(x => accounts.status(x)));
      return json({ accounts: acc, logins: Object.fromEntries(SETTINGS_ACCOUNTS.map(x => [x, accounts.view(x)])) });
    }
    const lo = p.match(/^\/api\/settings\/accounts\/([a-z]+)\/logout$/);
    if (lo && req.method === "POST") {
      const prov = lo[1] as AccountProvider;
      if (!SETTINGS_ACCOUNTS.includes(prov)) return fail(404, "Unbekanntes Konto");
      try { const b = await body(); const a = await accounts.logout(prov, { revoke: b?.revoke === true }); d.accountChanged?.(prov); return json(a); }
      catch (e) { if (e instanceof AccountError) return fail(e.status, e.message); throw e; }
    }
    const lm = p.match(/^\/api\/setup\/login\/([a-z]+)(\/code)?$/);
    if (lm) {
      const prov = lm[1] as AccountProvider;
      if (!ACCOUNT_PROVIDERS.includes(prov)) return fail(404, "Unbekanntes Konto");
      try {
        if (!lm[2] && req.method === "POST") return json(await accounts.start(prov));
        if (!lm[2] && req.method === "GET") return json(accounts.view(prov));
        if (!lm[2] && req.method === "DELETE") { accounts.cancel(prov); return json(accounts.view(prov)); }
        if (lm[2] && req.method === "POST") { const b = await body(); return json(await accounts.submitCode(prov, typeof b?.code === "string" ? b.code : "")); }
      } catch (e) {
        if (e instanceof AccountError) return fail(e.status, e.message);
        throw e;
      }
    }
    return null;
  };
}
