// Ungenutzte Tabs im Chrome des Browsers (DevTools-Port) schließen, einstellbar unter Einstellungen > Browser.
// Ein Tab gilt als benutzt, solange er der sichtbare Tab ist oder seine Adresse oder sein Titel sich ändert (so auch,
// wenn ein Agent ihn über den MCP-Server steuert). Die Zeit zählt ab dem ersten Blick der App auf den Tab, nach einem
// Neustart von App oder Chrome schließt also nichts sofort. Der letzte offene Tab bleibt immer stehen.

export type TabsConfig = { on: boolean; minutes: number };
export const DEFAULT_TABS: TabsConfig = { on: true, minutes: 30 };
export const MIN_MINUTES = 5, MAX_MINUTES = 1440;
export class TabsConfigError extends Error {}

// Gespeicherten Stand lesen: Ungültiges fällt still auf den Standard zurück
export function loadTabsConfig(x: any): TabsConfig {
  const m = Number(x?.minutes);
  return {
    on: typeof x?.on === "boolean" ? x.on : DEFAULT_TABS.on,
    minutes: Number.isInteger(m) && m >= MIN_MINUTES && m <= MAX_MINUTES ? m : DEFAULT_TABS.minutes,
  };
}
// Eingabe aus den Einstellungen: streng prüfen
export function parseTabsConfig(x: any): TabsConfig {
  if (typeof x?.on !== "boolean") throw new TabsConfigError("Schalter für ungenutzte Tabs fehlt");
  const m = Number(x?.minutes);
  if (!Number.isInteger(m) || m < MIN_MINUTES || m > MAX_MINUTES) throw new TabsConfigError("Minuten zwischen 5 und 1440 angeben");
  return { on: x.on, minutes: m };
}

export type Tab = { id: string; url: string; title: string; visible: boolean };

export class TabSweeper {
  private seen = new Map<string, { url: string; title: string; used: number }>();

  // Merkt sich die Nutzung und liefert die Tabs, die zu schließen sind
  decide(tabs: Tab[], now: number, cfg: TabsConfig): string[] {
    const ids = new Set(tabs.map(t => t.id));
    for (const id of [...this.seen.keys()]) if (!ids.has(id)) this.seen.delete(id);
    for (const t of tabs) {
      const s = this.seen.get(t.id);
      if (!s || t.visible || s.url !== t.url || s.title !== t.title) this.seen.set(t.id, { url: t.url, title: t.title, used: now });
    }
    if (!cfg.on || tabs.length < 2) return [];
    const used = (id: string) => this.seen.get(id)!.used;
    const stale = tabs.filter(t => now - used(t.id) >= cfg.minutes * 60_000).sort((a, b) => used(b.id) - used(a.id));
    // Alle ungenutzt: der zuletzt benutzte bleibt
    if (stale.length === tabs.length) stale.shift();
    return stale.map(t => t.id);
  }
}

const ID = /^[0-9A-Fa-f]{8,64}$/;

// Offene Tabs (nur echte Seiten, keine Hintergrundseiten von Erweiterungen) samt Sichtbarkeit
export async function readTabs(base: string, fetchFn: typeof fetch = fetch, visibleFn = isVisible): Promise<Tab[]> {
  const r = await fetchFn(base + "/json/list", { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error("DevTools antwortet mit " + r.status);
  const list = await r.json();
  if (!Array.isArray(list)) return [];
  const pages = list.filter((t: any) => t && t.type === "page" && typeof t.id === "string" && ID.test(t.id));
  return Promise.all(pages.map(async (t: any) => ({
    id: t.id, url: String(t.url || ""), title: String(t.title || ""),
    visible: await visibleFn(wsUrl(base, t.id)).catch(() => false),
  })));
}

// Verbindung immer über die eingestellte Adresse, nicht über die, die Chrome in webSocketDebuggerUrl nennt
export function wsUrl(base: string, id: string) { return base.replace(/^http/, "ws") + "/devtools/page/" + id; }

// document.visibilityState einer Seite; hängt sie (eingefroren), gilt sie als nicht sichtbar
export function isVisible(url: string, timeoutMs = 3000): Promise<boolean> {
  return new Promise(resolve => {
    let done = false;
    const ws = new WebSocket(url);
    const end = (v: boolean) => { if (done) return; done = true; clearTimeout(timer); try { ws.close(); } catch {} resolve(v); };
    const timer = setTimeout(() => end(false), timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "document.visibilityState", returnByValue: true } }));
    ws.onmessage = e => {
      let m: any; try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.id === 1) end(m.result?.result?.value === "visible");
    };
    ws.onerror = () => end(false);
    ws.onclose = () => end(false);
  });
}

export async function closeTab(base: string, id: string, fetchFn: typeof fetch = fetch) {
  if (!ID.test(id)) return false;
  const r = await fetchFn(base + "/json/close/" + id, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  return !!r && r.ok;
}

// Ein Durchgang: Tabs lesen, entscheiden, schließen. Liefert die geschlossenen Tabs.
export async function sweepTabs(base: string, sweeper: TabSweeper, cfg: TabsConfig, now = Date.now(), fetchFn: typeof fetch = fetch, visibleFn = isVisible) {
  const tabs = await readTabs(base, fetchFn, visibleFn);
  const ids = sweeper.decide(tabs, now, cfg);
  const closed: Tab[] = [];
  for (const id of ids) if (await closeTab(base, id, fetchFn)) closed.push(tabs.find(t => t.id === id)!);
  return closed;
}
