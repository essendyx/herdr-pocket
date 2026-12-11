// Ungenutzte Tabs im Chrome des Browsers (DevTools-Port) schließen, einstellbar unter Einstellungen > Browser.
// Ein Tab gilt als benutzt, solange er der sichtbare Tab ist oder seine Adresse oder sein Titel sich ändert (so auch,
// wenn ein Agent ihn über den MCP-Server steuert). Die Zeit zählt ab dem ersten Blick der App auf den Tab, nach einem
// Neustart von App oder Chrome schließt also nichts sofort. Der letzte offene Tab bleibt immer stehen, ebenso Tabs auf
// der Ausnahmeliste (keep): ein Eintrag ohne "/" gilt für den Host samt Subdomains, sonst als Anfang der Adresse.

export type TabsConfig = { on: boolean; minutes: number; keep: string[] };
export const DEFAULT_TABS: TabsConfig = { on: true, minutes: 30, keep: [] };
export const MIN_MINUTES = 5, MAX_MINUTES = 1440, MAX_KEEP = 50;
export class TabsConfigError extends Error {}

const noScheme = (u: string) => u.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").toLowerCase();
const KEEP_ENTRY = /^[^\s]{1,200}$/;
function cleanKeep(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  const out: string[] = [];
  for (const e of x) {
    const v = typeof e === "string" ? noScheme(e).replace(/\/+$/, "") : "";
    if (v && KEEP_ENTRY.test(v) && !out.includes(v)) out.push(v);
  }
  return out.slice(0, MAX_KEEP);
}
// Steht der Tab auf der Ausnahmeliste?
export function isKept(url: string, keep: string[]): boolean {
  const u = noScheme(url), host = u.split(/[/?#]/)[0].replace(/:\d+$/, "");
  return keep.some(k => k.includes("/") ? u.startsWith(k) : host === k || host.endsWith("." + k) || u.split(/[/?#]/)[0] === k);
}

// Gespeicherten Stand lesen: Ungültiges fällt still auf den Standard zurück
export function loadTabsConfig(x: any): TabsConfig {
  const m = Number(x?.minutes);
  return {
    on: typeof x?.on === "boolean" ? x.on : DEFAULT_TABS.on,
    minutes: Number.isInteger(m) && m >= MIN_MINUTES && m <= MAX_MINUTES ? m : DEFAULT_TABS.minutes,
    keep: cleanKeep(x?.keep),
  };
}
// Eingabe aus den Einstellungen: streng prüfen. Ohne keep (ältere Oberfläche) bleibt die bisherige Liste.
export function parseTabsConfig(x: any, prev: TabsConfig = DEFAULT_TABS): TabsConfig {
  if (typeof x?.on !== "boolean") throw new TabsConfigError("Schalter für ungenutzte Tabs fehlt");
  const m = Number(x?.minutes);
  if (!Number.isInteger(m) || m < MIN_MINUTES || m > MAX_MINUTES) throw new TabsConfigError("Minuten zwischen 5 und 1440 angeben");
  let keep = prev.keep;
  if (x.keep !== undefined) {
    if (!Array.isArray(x.keep) || x.keep.some((e: unknown) => typeof e !== "string")) throw new TabsConfigError("Ausnahmeliste ist ungültig");
    const raw = x.keep.map((e: string) => e.trim()).filter(Boolean);
    if (raw.length > MAX_KEEP) throw new TabsConfigError("Höchstens 50 Adressen auf der Ausnahmeliste");
    if (raw.some((e: string) => !KEEP_ENTRY.test(noScheme(e)))) throw new TabsConfigError("Adressen ohne Leerzeichen angeben, eine pro Zeile");
    keep = cleanKeep(raw);
  }
  return { on: x.on, minutes: m, keep };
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
    const stale = tabs.filter(t => !isKept(t.url, cfg.keep) && now - used(t.id) >= cfg.minutes * 60_000).sort((a, b) => used(b.id) - used(a.id));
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
