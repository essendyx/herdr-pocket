// Belegung der Root-Partition für die Leiste über den Statuszahlen, gerechnet und gerundet wie `df -h /`:
// Prozent = belegt / (belegt + für Nutzer frei), aufgerundet (ohne den für root reservierten Teil);
// frei in GiB, aufgerundet, unter 10 mit einer Nachkommastelle. Im Container zeigt / auf die Platte des Servers.
import { statfsSync } from "fs";

export type RootDisk = { pct: number; free: number };
type Fs = { blocks: number; bfree: number; bavail: number; bsize: number };

// null: nicht abrufbar oder unbrauchbar, die App blendet die Leiste dann aus
export function rootDisk(stat: (p: string) => Fs = statfsSync): RootDisk | null {
  try {
    const s = stat("/"), used = s.blocks - s.bfree, room = used + s.bavail, gib = s.bavail * s.bsize / 2 ** 30;
    if (!(room > 0) || !(used >= 0) || !Number.isFinite(gib)) return null;
    const tenth = Math.ceil(gib * 10) / 10;
    return { pct: Math.ceil(used * 100 / room), free: tenth < 10 ? tenth : Math.ceil(gib) };
  } catch { return null; }
}
