// Pfad gegen ein Muster prüfen und die Gruppen dekodieren. Nicht getroffene
// optionale Gruppen bleiben undefined (sonst würde daraus der Text "undefined").
export function matchRoute(p: string, re: RegExp): RegExpMatchArray | null {
  const x = p.match(re); if (!x) return null;
  try { return x.map(v => v === undefined ? v : decodeURIComponent(v)) as RegExpMatchArray; } catch { return null; }
}

// Routen eines Bereichs (server/routes/): Antwort, oder null, wenn der Bereich die Anfrage nicht kennt
export type Route = (req: Request, url: URL) => Promise<Response | null>;
