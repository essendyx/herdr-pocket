// Gepushte Branches je Agent, 24 Stunden gemerkt. Der Verlauf allein reicht nicht: nach /clear oder einer neuen Sitzung
// in derselben Pane fängt er leer an, die CI des eben gepushten Branches gehört aber weiter zum Agent (Chip im Chat).
// Nur im Speicher: nach einem Neustart der App zählt wieder, was der aktuelle Verlauf hergibt.
const DAY = 24 * 3600_000;

export class AgentBranches {
  private m = new Map<string, Map<string, number>>();
  // Neue Funde dazunehmen (neuere Zeit gewinnt), dann die jüngsten drei der letzten 24 Stunden, neueste zuerst
  merge(agent: string, found: { branch: string; at: number }[], now = Date.now()): string[] {
    let b = this.m.get(agent);
    if (!b) { b = new Map(); this.m.set(agent, b); }
    for (const f of found) if (f.at > (b.get(f.branch) || 0)) b.set(f.branch, f.at);
    for (const [k, at] of b) if (now - at > DAY) b.delete(k);
    if (!b.size) { this.m.delete(agent); return []; }
    // Höchstens 200 Agents merken, die ältesten fliegen raus
    if (this.m.size > 200) this.m.delete(this.m.keys().next().value!);
    return [...b].sort((x, y) => y[1] - x[1]).slice(0, 3).map(x => x[0]);
  }
}
