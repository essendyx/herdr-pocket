// Gemeinsame Antworten der Routen
export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
// Cloudflare ersetzt 502 und 504 vom Ursprung durch eine eigene HTML-Seite, dann sähe die App nur „Server nicht erreichbar“.
// Fehler eines Dienstes hinter der App (KI, Telegram, herdr) deshalb als 424 bzw. 503 melden, damit die Meldung ankommt.
export const fail = (status: number, error: string) => json({ error }, status === 502 ? 424 : status === 504 ? 503 : status);
export const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };
