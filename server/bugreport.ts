// Fehler melden oder Idee vorschlagen: Meldung mit optionalen Diagnosedaten als GitHub-Issue anlegen (Label bug bzw. enhancement).
// Weg 1: "gh issue create" mit dem angemeldeten GitHub-Konto dieses Rechners.
// Weg 2 (Rückfall): vorausgefüllte Seite "Neues Issue", die der Browser öffnet.
// Das Repo ist öffentlich: vor dem Senden wird alles Persönliche geschwärzt, und der Nutzer sieht vorher genau den Text.
import { createHmac, timingSafeEqual } from "crypto";
import type { Exec } from "./git.ts";

export type Kind = "bug" | "idea";
export type Report = { title: string; text: string; diag?: string; kind?: Kind };
export type Prepared = { repo: string; title: string; body: string; via: "gh" | "web"; why?: string; label?: string };
export const kindOf = (v: unknown): Kind => (v === "idea" ? "idea" : "bug");
const LABEL: Record<Kind, string> = { bug: "bug", idea: "enhancement" };
export class ReportError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const ESC = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Schlüssel, Tokens, Adressen und persönliche Pfade durch Platzhalter ersetzen.
// hosts: weitere Hostnamen (Adresse der App, Vorschau-Host, Cloudflare-Team-Domain), names: Ordnernamen der Projekte
export type RedactCtx = { home?: string; user?: string; host?: string; hosts?: string[]; names?: string[] };
// Geheimnisse: Schlüssel, Tokens, Passwörter, Zugangsdaten in Adressen. Gilt für jede Meldung, auch im privaten Repo.
const SECRET_RULES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<privater-schlüssel>"],
  [/\bsk-ant-[\w-]{10,}/g, "<schlüssel>"],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "<schlüssel>"],
  [/\bgsk_[A-Za-z0-9]{10,}/g, "<schlüssel>"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, "<schlüssel>"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "<schlüssel>"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "<schlüssel>"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "<schlüssel>"],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, "<schlüssel>"],
    // Telegram-Bot-Token auch mitten in Adressen (…/bot123456:AA…/sendMessage), daher kein \b davor
  [/(?<!\d)\d{6,12}:[A-Za-z0-9_-]{30,}/g, "<telegram-token>"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "<jwt>"],
  [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, "$1 <geheim>"],
    // Variablen wie CLOUDFLARE_API_TOKEN=… oder DB_PASSWORD=…: \b greift nach "_" nicht, daher eigene Regel
  [/\b((?:[A-Za-z0-9]+_)+(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)(?:_[A-Za-z0-9]+)*["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, "$1<geheim>"],
  [/\b((?:api[_-]?key|secret|token|password|passwort|pwd|auth)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, "$1<geheim>"],
  [/(https?:\/\/)[^\s/:@]+:[^\s/@]+@/g, "$1<zugang>@"],
];
export const redactSecrets = (t: string): string => SECRET_RULES.reduce((s, [re, rep]) => s.replace(re, rep), String(t));
// Persönliches für öffentliche Meldungen: Adressen, IPs, lange Kennungen
const PERSONAL_RULES: [RegExp, string][] = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<e-mail>"],
  [/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>"],
  [/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, "<ip>"],
  [/\b[0-9a-f]{41,}\b/gi, "<hex>"],   // 40 Zeichen bleiben: Commit-Kennungen
];
export function redact(t: string, ctx: RedactCtx = {}): string {
  let s = redactSecrets(t);
  for (const [re, rep] of PERSONAL_RULES) s = s.replace(re, rep);
  if (ctx.home && ctx.home.length > 1) s = s.replace(new RegExp(ESC(ctx.home), "g"), "~");
  s = s.replace(/\/home\/[^/\s]+/g, "/home/<user>").replace(/\/Users\/[^/\s]+/g, "/Users/<user>");
  if (ctx.user && ctx.user.length > 2) s = s.replace(new RegExp("\\b" + ESC(ctx.user) + "\\b", "gi"), "<user>");
  if (ctx.host && ctx.host.length > 2 && ctx.host !== "localhost") s = s.replace(new RegExp("\\b" + ESC(ctx.host) + "\\b", "gi"), "<host>");
  // Längere zuerst: aus "preview-herdr.example.com" darf nicht "preview-<host>" werden, nur weil "herdr.example.com" auch drinsteht
  const words = (list: string[] | undefined) => [...new Set((list || []).map(x => String(x || "").trim()).filter(x => x.length > 2 && x !== "localhost"))].sort((a, b) => b.length - a.length);
  // Nur ganze Wörter (kein Buchstabe davor oder danach), aber auch in "name-agent-1" oder "preview-host"
  for (const h of words(ctx.hosts)) s = s.replace(new RegExp("(?<![\\p{L}\\p{N}_])" + ESC(h) + "(?![\\p{L}\\p{N}_])", "giu"), "<host>");
  for (const n of words(ctx.names)) s = s.replace(new RegExp("(?<![\\p{L}\\p{N}_])" + ESC(n) + "(?![\\p{L}\\p{N}_])", "giu"), "<projekt>");
  return s;
}

export function issueBody(r: Report): string {
  return r.text.trim() + (r.diag ? "\n\n<details><summary>Diagnose</summary>\n\n```\n" + r.diag.trim() + "\n```\n</details>\n" : "\n") +
    (r.kind === "idea" ? "\n_Wunsch aus der App._\n" : "\n_Gemeldet aus der App._\n");
}

// GitHub begrenzt die Adresse; lange Diagnosen werden für den Rückfallweg gekürzt
export function newIssueUrl(repo: string, title: string, body: string, max = 7000, label?: string): string {
  let b = body;
  const url = () => "https://github.com/" + repo + "/issues/new?title=" + encodeURIComponent(title) + (label ? "&labels=" + encodeURIComponent(label) : "") + "&body=" + encodeURIComponent(b);
  while (url().length > max && b.length > 200) b = b.slice(0, Math.floor(b.length * 0.8)) + "\n…(gekürzt)";
  return url();
}

// Welcher Weg geht: gh installiert und angemeldet?
export async function ghReady(exec: Exec, gh: string | null): Promise<string | null> {
  if (!gh) return "gh ist nicht installiert";
  const r = await exec([gh, "auth", "status"], { timeoutMs: 15_000 });
  return r.code === 0 ? null : "gh ist nicht angemeldet";
}

export function prepare(r: Report, repo: string, ctx: RedactCtx, ghWhy: string | null): Prepared {
  const title = redact(String(r.title || "").trim(), ctx).slice(0, 200);
  const text = String(r.text || "").trim();
  if (title.length < 4) throw new ReportError(400, "Bitte einen kurzen Titel angeben");
  const kind = kindOf(r.kind);
  if (text.length < 10) throw new ReportError(400, kind === "idea" ? "Bitte beschreiben, was du dir wünschst" : "Bitte beschreiben, was passiert ist");
  if (text.length > 20_000) throw new ReportError(400, "Die Beschreibung ist zu lang");
  const body = issueBody({ title, kind, text: redact(text, ctx), diag: r.diag ? redact(r.diag, ctx).slice(-12_000) : undefined });
  const label = LABEL[kind];
  return ghWhy ? { repo, title, body, via: "web", why: ghWhy, label } : { repo, title, body, via: "gh", label };
}

// Vorschau und Absenden: gesendet wird genau der Text der Vorschau. Der Server versiegelt ihn (HMAC mit einem Schlüssel,
// den nur er kennt), der Client schickt Text und Siegel zurück. So weicht nichts ab (Diagnose neu erzeugt, Uhrzeit,
// Protokoll), und der Client kann keinen ungeschwärzten oder beliebigen Text unterschieben.
type Sealed = { repo: string; title: string; body: string; label?: string };
export function sealReport(key: Uint8Array, p: Sealed): string {
  return createHmac("sha256", key).update(JSON.stringify([p.repo, p.title, p.body, p.label || ""])).digest("base64url");
}
export function unsealReport(key: Uint8Array, b: { title?: unknown; body?: unknown; sig?: unknown; kind?: unknown }, repo: string, ghWhy: string | null): Prepared {
  if (typeof b.body !== "string" || typeof b.sig !== "string" || typeof b.title !== "string") throw new ReportError(400, "Bitte zuerst die Vorschau ansehen");
  const p: Sealed = { repo, title: b.title, body: b.body, label: LABEL[kindOf(b.kind)] };
  const want = Buffer.from(sealReport(key, p)), got = Buffer.from(b.sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw new ReportError(409, "Die Meldung passt nicht zur Vorschau, bitte Vorschau neu laden");
  return ghWhy ? { ...p, via: "web", why: ghWhy } : { ...p, via: "gh" };
}

export async function submit(exec: Exec, gh: string, p: Prepared): Promise<string> {
  const args = [gh, "issue", "create", "-R", p.repo, "--title", p.title, "--body", p.body];
  let r = await exec(p.label ? [...args, "--label", p.label] : args, { timeoutMs: 60_000 });
  // Label setzen dürfen nur Leute mit Schreibrechten im Repo: dann ohne Label anlegen
  if (r.code !== 0 && p.label && /label/i.test(r.err + r.out)) r = await exec(args, { timeoutMs: 60_000 });
  if (r.code !== 0) throw new ReportError(502, "GitHub hat die Meldung nicht angenommen: " + (r.err || r.out).trim().slice(0, 300));
  const url = (r.out.match(/https:\/\/github\.com\/\S+\/issues\/\d+/) || [""])[0];
  return url || r.out.trim();
}
