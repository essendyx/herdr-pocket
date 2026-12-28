// Dateien im Ordner eines Agents (Tab Dateien): Ordner, Suche, Lesen, Ansehen, Herunterladen (auch als ZIP), Speichern
import type { Agent } from "../model.ts";
import { homeOf } from "../model.ts";
import { Activity, LABEL } from "../activity.ts";
import { listDir, searchFiles, readFile, rawFile, rawHeaders, type RawFile, parseRange, saveFile, rootOf, dropFileCache, FileError } from "../files.ts";
import { collectZip, zipStream, zipName } from "../zip.ts";
import type { Exec } from "../git.ts";
import { matchRoute, type Route } from "../route.ts";
import { json, fail } from "../http.ts";

export type FileDeps = { agentOf: (pane: string) => Agent | undefined; exec: Exec; activity: Activity; projectsRoot?: () => string };

// Datei roh ausliefern, auch in Teilen (Range)
function sendRaw(req: Request, f: RawFile, download: boolean): Response {
  const h = rawHeaders(f, download);
  const rg = parseRange(req.headers.get("range"), f.size);
  if (rg === "bad") return new Response(null, { status: 416, headers: { ...h, "content-range": "bytes */" + f.size } });
  const [a, b] = rg || [0, f.size - 1];
  const head = { ...h, "content-length": String(Math.max(0, b - a + 1)), ...(rg ? { "content-range": `bytes ${a}-${b}/${f.size}` } : {}) };
  const data = req.method === "HEAD" || f.size === 0 ? null : rg ? Bun.file(f.path).slice(a, b + 1) : Bun.file(f.path);
  return new Response(data, { status: rg ? 206 : 200, headers: head });
}

export function fileRoutes(d: FileDeps): Route {
  const { agentOf, exec, activity } = d;
  // Einmal-Links für ZIP-Downloads: Ticket -> Agent und Auswahl, zehn Minuten gültig
  const zipTickets = new Map<string, { at: number; agent: string; paths: string[] }>();
  return async (req, url) => {
    const p = url.pathname;
    const m = (re: RegExp) => matchRoute(p, re);
    const body = async () => { try { return await req.json(); } catch { return {}; } };
    let r: RegExpMatchArray | null;
    // Dateipfad aus dem Chat (web/app/core.js, pathLinks): Pfad relativ zum Projektordner aller Projekte, öffnet im neuen Tab
    if ((req.method === "GET" || req.method === "HEAD") && p === "/api/files/open" && d.projectsRoot) {
      try { return sendRaw(req, rawFile(rootOf(d.projectsRoot()), url.searchParams.get("path") || "", true), false); }
      catch (e) { if (e instanceof FileError) return fail(e.status, e.message); throw e; }
    }
    // Dateien im Agent-Ordner (Tab Dateien): Ordner, Suche nach Namen, Lesen, ansehen oder herunterladen, Speichern
    if ((r = m(/^\/api\/agents\/([^/]+)\/fs\/(list|search|read|raw|save|zip)$/))) {
      const a = agentOf(r[1]); if (!a) return fail(404, "Agent nicht gefunden");
      const op = r[2], q = url.searchParams;
      try {
        const root = rootOf(homeOf(a)!);
        if (req.method === "GET" && op === "list") return json(listDir(root, q.get("path") || ""));
        if (req.method === "GET" && op === "search") return json(await searchFiles(root, q.get("q") || "", exec));
        if (req.method === "GET" && op === "read") return json(readFile(root, q.get("path") || ""));
        if ((req.method === "GET" || req.method === "HEAD") && op === "raw") {
          return sendRaw(req, rawFile(root, q.get("path") || ""), q.get("dl") === "1");
        }
        // ZIP: erst die Auswahl prüfen und einen kurzlebigen Link holen (POST), dann lädt der Browser ihn wie eine Datei
        if (req.method === "POST" && op === "zip") {
          const b = await body();
          const paths = Array.isArray(b.paths) ? b.paths.map(String) : [];
          const z = collectZip(root, paths);
          for (const [k, v] of zipTickets) if (Date.now() - v.at > 600_000) zipTickets.delete(k);
          if (zipTickets.size > 50) zipTickets.delete(zipTickets.keys().next().value!);
          const t = crypto.randomUUID();
          zipTickets.set(t, { at: Date.now(), agent: a.id, paths });
          return json({ url: "/api/agents/" + encodeURIComponent(a.id) + "/fs/zip?t=" + t, files: z.items.filter(i => !i.dir).length, bytes: z.bytes });
        }
        if (req.method === "GET" && op === "zip") {
          const tk = zipTickets.get(q.get("t") || "");
          if (!tk || tk.agent !== a.id || Date.now() - tk.at > 600_000) return fail(404, "Download-Link abgelaufen, bitte neu auswählen");
          const z = collectZip(root, tk.paths);
          const name = zipName(a.project || "", tk.paths, z.base);
          return new Response(zipStream(z.items), { headers: {
            "content-type": "application/zip", "cache-control": "no-store", "x-content-type-options": "nosniff",
            "content-disposition": "attachment; filename=\"" + name.replace(/[^\x20-\x7e]|["\\]/g, "_") + "\"; filename*=UTF-8''" + encodeURIComponent(name),
          } });
        }
        if (req.method === "POST" && op === "save") {
          const b = await body();
          const out = saveFile(root, b.path, { text: b.text, base: b.base, eol: b.eol, create: b.create === true, force: b.force === true });
          if (out.created) dropFileCache(root);
          // Mehrmals Speichern derselben Datei ergibt einen Eintrag (innerhalb von zehn Minuten)
          const last = activity.recent(1)[0];
          if (out.created || !(last && last.s === "file" && last.pane === a.id && last.d === out.path && Date.now() - Date.parse(last.t) < 600_000))
            activity.add({ s: "file", pane: a.id, project: a.project, w: out.created ? LABEL.fileNew : LABEL.fileSave, d: out.path.slice(0, 200) });
          return json(out);
        }
        return fail(404, "Nicht gefunden");
      } catch (e) { if (e instanceof FileError) return json({ ...e.extra, error: e.message }, e.status); throw e; }
    }
    return null;
  };
}
