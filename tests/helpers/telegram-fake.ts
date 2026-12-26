// Vom Testserver vorab geladen: fängt Aufrufe an api.telegram.org ab und schreibt sie nach $HOME/telegram.jsonl
import { appendFileSync } from "fs";
import { join } from "path";
const real = globalThis.fetch;
globalThis.fetch = (async (u: any, i?: any) => {
  const url = String(u?.url || u);
  if (!url.startsWith("https://api.telegram.org/")) return real(u, i);
  appendFileSync(join(process.env.HOME!, "telegram.jsonl"), String(i?.body || "{}") + "\n");
  return Response.json({ ok: true, result: { title: "Gruppe" } });
}) as typeof fetch;
