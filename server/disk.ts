// Belegung der Root-Partition für die Leiste über den Statuszahlen, gerechnet und gerundet wie `df -h /`:
// Prozent = belegt / (belegt + für Nutzer frei), aufgerundet (ohne den für root reservierten Teil);
// belegt, frei und gesamt in GiB, aufgerundet, unter 10 mit einer Nachkommastelle. Im Container zeigt / auf die Platte des Servers.
import { statfsSync } from "fs";

export type RootDisk = { pct: number; used: number; free: number; total: number };
type Fs = { blocks: number; bfree: number; bavail: number; bsize: number };

const gib = (bytes: number) => { const n = bytes / 2 ** 30, tenth = Math.ceil(n * 10) / 10; return tenth < 10 ? tenth : Math.ceil(n); };

// null: nicht abrufbar oder unbrauchbar, die App blendet die Leiste dann aus
export function rootDisk(stat: (p: string) => Fs = statfsSync): RootDisk | null {
  try {
    const s = stat("/"), used = s.blocks - s.bfree, room = used + s.bavail;
    if (!(room > 0) || !(used >= 0) || !Number.isFinite(s.bavail * s.bsize)) return null;
    return { pct: Math.ceil(used * 100 / room), used: gib(used * s.bsize), free: gib(s.bavail * s.bsize), total: gib(s.blocks * s.bsize) };
  } catch { return null; }
}
