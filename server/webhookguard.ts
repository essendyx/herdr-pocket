// Wächter über die Werkzeuge eines Agents, den ein Webhook gestartet hat (webhooks.ts). Läuft bei Claude Code als
// PreToolUse-Hook (bin/webhook-guard.ts) vor jedem Werkzeugaufruf, auch in Unteragents.
//
// Grundsatz: eine Liste dessen, was sicher nur liest. Was der Wächter nicht eindeutig versteht (Variablen, Klammern,
// Umleitungen, unbekannte Befehle und Schalter), gilt als verändernd. Stufen:
//   report  nur lesen, alles andere wird abgelehnt
//   fix     lesen und einzelne Dienste neu starten (begrenzt), alles andere fragt den Nutzer
//   ask     lesen, alles andere fragt den Nutzer (der Nutzer hat "report" für diesen Vorfall gelockert)
// Der Wächter liest nur Text: Was ein erlaubter Befehl auf dem Zielsystem wirklich tut (umgebogener Alias, eigenes Skript mit
// dem Namen eines Standardbefehls, ExecStart eines Dienstes), sieht er nicht.
export type Level = "report" | "fix" | "ask";
export const LEVELS: Level[] = ["report", "fix", "ask"];
// hosts: Adressen aus der Meldung, die der Agent abfragen darf; tools: zusätzlich erlaubte Werkzeuge (Name oder Anfang mit *)
export type Guard = { level: Level; hosts: string[]; tools: string[] };
export type Verdict = { kind: "read" } | { kind: "restart"; targets: string[] } | { kind: "other"; why: string };
export type Decision = { d: "allow" | "deny" | "ask" | null; why: string; restarts?: string[] };
export const MAX_RESTARTS = 2;

const READ: Verdict = { kind: "read" };
const other = (why: string): Verdict => ({ kind: "other", why });

// ---------- Zerlegen ----------
// Einfache Befehle einer Zeile als Wörter, null: enthält etwas, das der Wächter nicht sicher versteht
export function splitCommand(cmd: string): string[][] | null {
  if (cmd.length > 4000 || /[^\P{Cc}\t\n]/u.test(cmd)) return null;
  const out: string[][] = [];
  let words: string[] = [], cur = "", has = false, quoted = false, redir = false;
  const word = (): boolean => {
    if (!has) return !redir;
    if (redir) { redir = false; if (cur !== "/dev/null") return false; }
    else words.push(cur);
    cur = ""; has = false; quoted = false;
    return true;
  };
  const end = (): boolean => { if (!word() || !words.length) return false; out.push(words); words = []; return true; };
  const s = cmd.trim();
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return null; cur += s.slice(i + 1, e); has = quoted = true; i = e; continue; }
    if (c === '"') {
      has = quoted = true;
      for (i++; ; i++) {
        if (i >= s.length) return null;
        const x = s[i];
        if (x === '"') break;
        if (x === "`" || (x === "$" && !/["\s]/.test(s[i + 1] || ""))) return null;
        if (x === "\\" && /["\\$`]/.test(s[i + 1] || "")) { cur += s[++i]; continue; }
        if (x === "\\" && s[i + 1] === "\n") return null;
        cur += x;
      }
      continue;
    }
    if (c === "\\") { if (n === undefined || n === "\n") return null; cur += n; has = quoted = true; i++; continue; }
    if (/[$`(){}]/.test(c)) return null;
    if ((c === "#" || c === "!") && !has) return null;
    if (c === " " || c === "\t") { if (redir && !has) continue; if (!word()) return null; continue; }
    if (c === "\n") {
      if (!word()) return null;
      if (words.length) { out.push(words); words = []; }
      continue;
    }
    if (c === "<") { if (/[<(&>]/.test(n || "") || (has && !quoted && /^\d+$/.test(cur)) || !word()) return null; redir = true; continue; }
    if (c === ">" || (c === "&" && n === ">")) {
      if (c === "&") { if (!word()) return null; i++; }
      // 2>: die Ziffer gehört zur Umleitung, nicht zum Befehl
      else if (has && !quoted && /^[12]$/.test(cur)) { cur = ""; has = false; }
      else if (!word()) return null;
      if (redir) return null;
      if (s[i + 1] === ">") i++;
      if (s[i + 1] === "|" || s[i + 1] === "(") return null;
      if (s[i + 1] === "&") { if (!/^[12](?=$|[\s;|&])/.test(s.slice(i + 2))) return null; i += 2; continue; }
      redir = true; continue;
    }
    if (c === "&") { if (n !== "&") return null; i++; if (!end() || !s.slice(i + 1).trim()) return null; continue; }
    if (c === "|") { if (n === "&") return null; if (n === "|") i++; if (!end() || !s.slice(i + 1).trim()) return null; continue; }
    if (c === ";") { if (n === ";" || n === "&" || !end()) return null; continue; }
    cur += c; has = true;
  }
  if (!word()) return null;
  if (words.length) out.push(words);
  return out.length ? out : null;
}

// ---------- Ziele im Netz ----------
// Eigenes Netz, Namen ohne Punkt (SSH-Alias, Containername), interne Endungen und die Adressen aus der Meldung.
// Sonst könnte ein untergeschobener Text den Agent dazu bringen, Gelesenes an eine fremde Adresse zu schicken.
export function hostAllowed(raw: string, hosts: string[]): boolean {
  const h = raw.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h || h.length > 253) return false;
  if (hosts.some(x => x.toLowerCase() === h)) return true;
  if (h.includes(":")) return /^[0-9a-f:]+$/.test(h) && (h === "::1" || /^(f[cd][0-9a-f]{2}|fe80):/.test(h));
  const ip = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ip) {
    const [a, b, c, d] = ip.slice(1).map(Number);
    if ([a, b, c, d].some((x, i) => x > 255 || (ip[i + 1].length > 1 && ip[i + 1][0] === "0"))) return false;
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
  }
  if (!/^[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?$/.test(h) || /^(0x[0-9a-f]+|[\d.x]+)$/.test(h)) return false;
  return !h.includes(".") || /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(h);
}
// Eigene Eingänge der App: ein Agent darf keine Meldungen auslösen (Schleife)
const OWN_PATH = /\/(api\/(hook|agent|webhooks)|mcp)(\/|$)/i;
export function urlAllowed(raw: string, hosts: string[]): boolean {
  let u: URL, path: string;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : "http://" + raw); path = decodeURIComponent(u.pathname); } catch { return false; }
  return /^https?:$/.test(u.protocol) && !u.username && !u.password && hostAllowed(u.hostname, hosts) && !OWN_PATH.test(path);
}

// Dateien mit Zugangsdaten: gehören nicht in den Verlauf eines Agents, dessen Auftrag von außen kommt
const SECRET = /(^|\/)(\.ssh(\/(?!config$|known_hosts)|$)|\.gnupg(\/|$)|\.tokens(\/|$)|\.aws(\/|$)|\.netrc$|\.pgpass$|\.git-credentials$|\.env(\.|$)|agent-token$|streamdeck-token$|ai-key$|smtp-pass$|auth\.json$|\.?credentials(\.json)?$|shadow-?$)|\.(pem|key|p12|pfx|kdbx)$|(^|\/)proc\/[^/]+\/environ/i;
export const secretPath = (p: string) => SECRET.test(p);

// ---------- Befehle ----------
type Check = (a: string[], g: Guard) => Verdict;
const flags = (a: string[]) => a.filter(x => x.startsWith("-") && x !== "-");
const plain = (a: string[]) => a.filter(x => !x.startsWith("-") || x === "-");
const ok = (cond: boolean, why: string): Verdict => (cond ? READ : other(why));
// Liest immer nur, egal mit welchen Schaltern
const any: Check = () => READ;
// Alles außer diesen Schaltern
const without = (bad: RegExp): Check => a => ok(!a.some(x => bad.test(x)), "Schalter, der etwas ändert");
const verbs = (re: RegExp): Check => a => ok(re.test(a[0] || ""), "Unterbefehl, der nicht nur liest");

const UNIT = /^[\w@.:-]+$/;
// Ein Neustart davon kann die Verbindung kappen, den ganzen Rechner treffen oder die App selbst beenden
const CRITICAL = /^(ssh|sshd|network\S*|systemd-\S*|dbus\S*|docker|containerd|podman|firewalld|ufw|nftables|iptables|wg-quick\S*|tailscaled|herdr\S*|alfred\S*|user@\S*|libvirtd|pve\S*|corosync|zfs\S*|\S+\.(target|slice|mount|scope|swap|device))(\.service)?$/i;
function restart(names: string[]): Verdict {
  if (!names.length || names.length > 3) return other("Neustart ohne genaue Angabe eines Dienstes");
  if (!names.every(n => UNIT.test(n) && !n.startsWith("-"))) return other("Neustart mit unklarem Dienstnamen");
  // Einheiten, die beim Start mehr tun als einen Dienst hochzufahren (Updates, Sicherungen, Aufräumen, Ausschalten)
  if (names.some(n => /upgrade|update|watchtower|backup|restore|clean|prune|purge|delete|migrat|reboot|poweroff|shutdown|halt/i.test(n))) return other("Neustart einer Einheit, die nach ihrem Namen Daten oder Versionen ändert");
  const c = names.find(n => CRITICAL.test(n));
  return c ? other("Neustart von " + c + " kann die Verbindung oder den ganzen Rechner treffen") : { kind: "restart", targets: names };
}

const systemctl: Check = a => {
  if (a.some(x => /^(-H|-M|--host|--machine|--root|--image|-f|--force)/.test(x))) return other("systemctl mit diesem Schalter");
  const rest: string[] = [];
  for (let i = 0; i < a.length; i++) { if (/^(-n|-p|-t|-o|--lines|--property|--type|--state|--output)$/.test(a[i])) i++; else if (!a[i].startsWith("-")) rest.push(a[i]); }
  const verb = rest[0];
  if (/^(restart|try-restart|start|reload|reload-or-restart)$/.test(verb || "")) return a.every(x => !x.startsWith("-") || /^(--user|--no-pager|-q|--quiet|--no-block|--no-ask-password)$/.test(x)) ? restart(rest.slice(1)) : other("systemctl mit diesem Schalter");
  return ok(!verb || /^(status|show|is-active|is-failed|is-enabled|is-system-running|cat|list-units|list-unit-files|list-timers|list-sockets|list-dependencies|list-jobs)$/.test(verb), "systemctl " + verb);
};

const DOCKER_READ = /^(ps|logs|inspect|images|stats|top|version|info|port|diff)$/;
function dockerRestart(r: string[]): Verdict {
  const names: string[] = [];
  for (let i = 0; i < r.length; i++) { if (/^(-t|--time|--timeout)$/.test(r[i]) && /^\d+$/.test(r[i + 1] || "")) i++; else names.push(r[i]); }
  return restart(names);
}
const docker: Check = a => {
  const [v, ...r] = a, sub = r[0] || "";
  if (!v || v.startsWith("-")) return ok(a.length === 1 && /^(-v|--version)$/.test(v || ""), "docker mit globalem Schalter");
  if (DOCKER_READ.test(v)) return READ;
  if (v === "restart" || v === "start") return dockerRestart(r);
  if (v === "container") return /^(ls|list|ps|logs|inspect|stats|top|port|diff)$/.test(sub) ? READ : /^(restart|start)$/.test(sub) ? dockerRestart(r.slice(1)) : other("docker container " + sub);
  if (/^(network|volume|image|service|node|stack)$/.test(v)) return ok(/^(ls|list|inspect|ps|history)$/.test(sub), "docker " + v + " " + sub);
  if (v === "system") return ok(/^(df|info)$/.test(sub), "docker system " + sub);
  if (v === "compose") return compose(r);
  return other("docker " + v);
};
function compose(a: string[]): Verdict {
  let i = 0;
  for (; i < a.length && a[i].startsWith("-"); i++) { if (/^(-f|--file|-p|--project-name|--project-directory|--profile)$/.test(a[i])) i++; else return other("docker compose mit diesem Schalter"); }
  const v = a[i] || "", r = a.slice(i + 1);
  if (v === "config") return ok(!r.some(x => /^(-o|--output|--lock)/.test(x)), "docker compose config mit Ausgabe in eine Datei");
  if (/^(ps|logs|ls|top|images|version|port|stats)$/.test(v)) return READ;
  return v === "restart" || v === "start" ? dockerRestart(r) : other("docker compose " + v);
}

const service: Check = a => (a.length === 1 && a[0] === "--status-all") || (a.length === 2 && a[1] === "status" && UNIT.test(a[0])) ? READ
  : a.length === 2 && /^(restart|start|reload)$/.test(a[1]) ? restart([a[0]]) : other("service " + a.join(" "));

const CURL_ARG: Record<string, (v: string) => boolean> = {
  m: v => /^\d+(\.\d+)?$/.test(v), w: v => !v.startsWith("@") && !/%\s*output/i.test(v), o: v => v === "/dev/null", X: v => /^(GET|HEAD)$/.test(v), H: v => /^(host|accept|user-agent):/i.test(v),
};
const CURL_LONG: Record<string, string> = { "max-time": "m", "connect-timeout": "m", retry: "m", "write-out": "w", output: "o", request: "X", header: "H" };
const curl: Check = (a, g) => {
  const urls: string[] = [];
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    if (x.startsWith("--")) {
      const n = x.slice(2);
      if (/^(silent|show-error|fail|fail-with-body|head|insecure|location|verbose|include|ipv4|ipv6|compressed|http1\.1|http2)$/.test(n)) continue;
      if (Object.hasOwn(CURL_LONG, n) && a[i + 1] !== undefined && CURL_ARG[CURL_LONG[n]](a[++i])) continue;
      return other("curl " + x);
    }
    if (x.startsWith("-") && x.length > 1) {
      for (let k = 1; k < x.length; k++) {
        if (/[sSfILkvi46]/.test(x[k])) continue;
        if (!Object.hasOwn(CURL_ARG, x[k])) return other("curl -" + x[k]);
        const v = x.slice(k + 1) || a[++i];
        if (v === undefined || !CURL_ARG[x[k]](v)) return other("curl -" + x[k]);
        break;
      }
      continue;
    }
    urls.push(x);
  }
  if (!urls.length) return other("curl ohne Adresse");
  return ok(urls.every(u => urlAllowed(u, g.hosts)), "Adresse außerhalb des eigenen Netzes");
};
// Prüfbefehle für das Netz: jedes Wort, das kein Schalter ist, muss ein erlaubtes Ziel oder eine Zahl sein
const net = (allowed: RegExp, words = /^\d+(-\d+)?$/): Check => (a, g) => {
  let target = false;
  for (const x of a) {
    if (x.startsWith("-") || x.startsWith("+")) { if (!allowed.test(x)) return other("Schalter " + x); continue; }
    if (words.test(x)) continue;
    if (!hostAllowed(x.replace(/^@/, ""), g.hosts)) return other("Adresse außerhalb des eigenen Netzes");
    target = true;
  }
  return ok(target, "ohne Ziel");
};
const DNS_WORDS = /^(\d+|a|aaaa|any|cname|mx|ns|ptr|soa|srv|txt|caa|in)$/i;

const ssh: Check = (a, g) => {
  let i = 0;
  for (; i < a.length && a[i].startsWith("-"); i++) {
    if (/^-[Tqnx46]+$/.test(a[i])) continue;
    if (a[i] === "-p" && /^\d+$/.test(a[i + 1] || "")) { i++; continue; }
    if (a[i] === "-l" && /^\w[\w.-]*$/.test(a[i + 1] || "")) { i++; continue; }
    if (a[i] === "-o" && /^(BatchMode=yes|ConnectTimeout=\d+|ConnectionAttempts=\d+)$/.test(a[i + 1] || "")) { i++; continue; }
    return other("ssh " + a[i]);
  }
  const host = a[i] || "", cmd = a.slice(i + 1).join(" ");
  if (host.includes("://") || !hostAllowed(host.replace(/^\w[\w.-]*@/, ""), g.hosts)) return other("ssh zu einem Rechner außerhalb des eigenen Netzes");
  // Die Gegenseite zerlegt die Wörter noch einmal, also genauso prüfen
  const v = cmd ? classify(cmd, g) : other("ssh ohne Befehl");
  return v.kind === "restart" ? { kind: "restart", targets: v.targets.map(t => host + ":" + t) } : v;
};

const ip: Check = a => {
  const w = plain(a);
  if (flags(a).some(f => !/^-(4|6|s|d|o|br|brief|c|color|j|json|p|h|details|statistics|stats)$/.test(f))) return other("ip mit diesem Schalter");
  return ok(/^(a|addr|address|r|route|l|link|n|neigh|neighbour|ru|rule)$/.test(w[0] || "") && (w.length === 1 || /^(s|sh|show|l|ls|list|get)$/.test(w[1])), "ip " + w.join(" "));
};
const sed: Check = a => ok(a[0] === "-n" && /^(\d+|\$)(,(\d+|\$))?p$/.test(a[1] || "") && a.slice(2).every(x => !x.startsWith("-")), "sed nur als sed -n '1,20p'");
const awk: Check = a => {
  let i = 0;
  for (; i < a.length && a[i].startsWith("-F"); i++) if (a[i] === "-F") i++;
  const prog = a[i] || "";
  return ok(!!prog && !prog.startsWith("-") && !/system|getline|close|fflush|ENVIRON|[>|@]/.test(prog) && a.slice(i + 1).every(x => !x.startsWith("-")), "awk mit Ausgabe oder Befehlsaufruf");
};
const openssl: Check = (a, g) => {
  const [v, ...r] = a;
  if (v === "s_client") {
    let target = false;
    for (let i = 0; i < r.length; i++) {
      if (/^-(connect|servername)$/.test(r[i])) { if (!hostAllowed((r[i + 1] || "").replace(/:\d+$/, ""), g.hosts)) return other("Adresse außerhalb des eigenen Netzes"); target ||= r[i] === "-connect"; i++; continue; }
      if (!/^-(showcerts|brief|status|tls1_[23]|verify_quiet|quiet)$/.test(r[i])) return other("openssl s_client " + r[i]);
    }
    return ok(target, "openssl s_client ohne Ziel");
  }
  if (v === "x509") return ok(r.every((x, i) => /^-(noout|text|dates|enddate|startdate|subject|issuer|serial|fingerprint|checkend|in|ext)$/.test(x) || (!x.startsWith("-") && /^-(in|checkend|ext)$/.test(r[i - 1] || ""))), "openssl x509 mit diesem Schalter");
  return ok(v === "version", "openssl " + v);
};
// sudo und timeout reichen nur weiter
const sudo: Check = (a, g) => { let i = 0; while (a[i] === "-n") i++; return a[i] && !a[i].startsWith("-") ? simple(a.slice(i), g) : other("sudo mit diesem Schalter"); };
const timeout: Check = (a, g) => (/^\d+(\.\d+)?[sm]?$/.test(a[0] || "") && a[1] ? simple(a.slice(1), g) : other("timeout mit diesem Schalter"));

const COMMANDS: Record<string, Check> = {
  cat: any, head: any, tail: any, grep: any, egrep: any, fgrep: any, zgrep: any, zcat: any, ls: any, stat: any, wc: any, cut: any, tr: any, nl: any, cmp: any, diff: any, column: any,
  uptime: any, whoami: any, id: any, uname: any, free: any, df: any, du: any, ps: any, pgrep: any, netstat: any, lsof: any, lsblk: any, findmnt: any, nproc: any, lscpu: any, lsmod: any, vmstat: any, w: any, who: any, last: any,
  echo: any, true: any, false: any, pwd: any, which: any, basename: any, dirname: any, realpath: any, readlink: any, jq: a => ok(!a.some(x => /\benv\b|\$ENV|\b(input_filename|debug|stderr)\b/.test(x)), "jq mit Umgebungsvariablen"), printf: without(/^-v/), test: any, cd: any,
  sort: without(/^(-[a-zA-Z]*[oST]|--(output|compress|temp|files0))/), uniq: a => ok(plain(a).length <= 1, "uniq mit Ausgabedatei"), file: without(/^(-[a-zA-Z]*C|--compile)/),
  date: a => ok(a.every((x, i) => /^(\+|-[uIR]|--utc|--iso|--rfc|--date=)/.test(x) || /^(-d|--date)$/.test(x) || /^(-d|--date)$/.test(a[i - 1] || "")), "date mit diesem Schalter"),
  hostname: a => ok(a.every(x => /^(-[fIisdA]|--(fqdn|all-ip-addresses|short|ip-address))$/.test(x)), "hostname setzen"),
  mount: a => ok(!a.length, "mount"), sleep: a => ok(a.length === 1 && /^\d{1,2}s?$/.test(a[0]), "sleep zu lang"),
  ss: without(/^(-[a-zA-Z]*[KD]|--(kill|diag))/), dmesg: without(/^(-[a-zA-Z]*[cCDEn]|--(clear|read-clear|console))/),
  journalctl: without(/^--(rotate|vacuum|flush|sync|relinquish|smart-relinquish|setup-keys|update-catalog|cursor-file)/),
  rg: without(/^--(pre|hostname-bin)/), find: without(/^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls)$/),
  git: a => ok(/^(status|log|show|diff|rev-parse|ls-files|blame)$/.test(a[0] || "") && !a.some(x => /^--(output|ext-diff|textconv|no-index|open)/.test(x) || /^-O/.test(x)), "git " + a[0]),
  kubectl: a => ok(/^(get|describe|logs|top|version|events)$/.test(a[0] || "") && !a.some(x => /secret/i.test(x) || /^--(raw|kubeconfig|server|token)/.test(x)), "kubectl " + a[0]),
  pct: verbs(/^(list|status|config|df)$/), qm: verbs(/^(list|status|config)$/), pvesh: verbs(/^(get|ls)$/), zpool: verbs(/^(status|list|iostat)$/), zfs: verbs(/^(list|get)$/),
  systemctl, docker, service, curl, ssh, ip, sed, awk, openssl, sudo, timeout,
  ping: (a, g) => a.some(x => /^-c/.test(x)) ? net(/^-(4|6|n|q|c|W|w|c\d+|W\d+|w\d+)$/)(a, g) : other("ping nur mit -c"),
  dig: net(/^(\+[\w=]+|-(4|6|x|t|p))$/, DNS_WORDS), nslookup: net(/^-(type|query|timeout)=\w+$/, DNS_WORDS), host: net(/^-(4|6|a|v|t|W)$/, DNS_WORDS),
  traceroute: net(/^-(4|6|n|I|T|m|w|q|p)$/), tracepath: net(/^-(4|6|n|b|m)$/), nc: (a, g) => a.some(x => /^-[a-zA-Z]*z/.test(x)) ? net(/^-[zvnuw46]+\d*$/)(a, g) : other("nc nur mit -z"),
};

function simple(w: string[], g: Guard): Verdict {
  const name = w[0].replace(/^\/(usr\/)?(local\/)?s?bin\//, ""), a = w.slice(1);
  if (!Object.hasOwn(COMMANDS, name)) return other("Befehl " + name.slice(0, 40) + " ist nicht als lesend bekannt");
  if (name !== "ssh" && a.some(x => secretPath(x) || secretPath(x.replace(/^[^=]*=/, "")))) return other("Datei mit Zugangsdaten");
  return COMMANDS[name](a, g);
}
export function classify(cmd: string, g: Guard): Verdict {
  const parts = splitCommand(cmd);
  if (!parts) return other("Befehl mit Variablen, Klammern, Umleitungen oder Hintergrund");
  const targets: string[] = [];
  for (const w of parts) {
    const v = simple(w, g);
    if (v.kind === "other") return v;
    if (v.kind === "restart") targets.push(...v.targets);
  }
  return targets.length ? { kind: "restart", targets } : READ;
}

// ---------- Werkzeuge ----------
const HARMLESS = new Set(["Glob", "Grep", "LS", "Read", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "TaskOutput", "TaskStop", "BashOutput", "KillShell", "ToolSearch", "ListMcpResourcesTool", "WebSearch", "Agent", "Task",
  "mcp__herdr__notify_user", "mcp__herdr__end_session", "mcp__herdr__list_open_points", "mcp__herdr__list_agents"]);
// Hüllen um andere Werkzeuge (Code Mode): führen selbst nichts aus, jeder Aufruf darin kommt einzeln beim Wächter vorbei
const WRAPPER = new Set(["REPL", "Poll"]);
export const toolListed = (name: string, list: string[]) => list.some(t => (t.endsWith("*") ? name.startsWith(t.slice(0, -1)) : name === t));

// used: Neustarts, die dieser Vorfall schon hatte
export function decide(name: string, input: any, g: Guard, used: number): Decision {
  const i = input && typeof input === "object" ? input : {};
  // Fragen an den Nutzer laufen ihren normalen Weg
  if (name === "AskUserQuestion" || name === "ExitPlanMode") return { d: null, why: "" };
  let v: Verdict;
  if (name === "Bash" || name === "Monitor") v = typeof i.command === "string" ? classify(i.command, g) : other("kein Befehl");
  else if (name === "WebFetch") v = ok(urlAllowed(String(i.url || ""), g.hosts), "Adresse außerhalb des eigenen Netzes");
  else if ((name === "Agent" || name === "Task") && i.isolation === "remote") v = other("Agent außerhalb dieses Rechners");
  else if (HARMLESS.has(name)) v = ok(![i.file_path, i.path, i.pattern, i.glob].some(x => typeof x === "string" && secretPath(x)), "Datei mit Zugangsdaten");
  else if (WRAPPER.has(name) || toolListed(name, g.tools)) v = READ;
  else v = other("Werkzeug " + name.slice(0, 60) + " ist nicht als lesend bekannt");

  if (v.kind === "read") return { d: "allow", why: "liest nur" };
  if (g.level === "report") return { d: "deny", why: (v.kind === "restart" ? "Neustart" : v.why) + ". Dieser Agent darf nur untersuchen. Führe es nicht auf anderem Weg aus, sondern nenne es im Ergebnis als Vorschlag. Lesende Befehle bitte einfach halten, ohne Variablen, Klammern und Umleitungen." };
  if (v.kind === "restart") {
    if (g.level === "fix" && used + v.targets.length <= MAX_RESTARTS) return { d: "allow", why: "Neustart " + v.targets.join(", "), restarts: v.targets };
    return { d: "ask", why: g.level === "fix" ? "Schon " + used + " Neustarts in diesem Vorfall, weitere brauchen dein Ja" : "Neustart braucht dein Ja", restarts: v.targets };
  }
  return { d: "ask", why: v.why + ". Braucht dein Ja." };
}
