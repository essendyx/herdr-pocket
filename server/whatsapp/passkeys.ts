// WhatsApp, Freigabe per Passkey: Jede Freigabe hängt an genau einer Handlung (diese Nachricht an diesen Chat, dieser Schalter).
// Die Challenge ist zufällig, gilt drei Minuten und einmal; was sie freigibt, steht nur hier im Speicher und kommt nicht vom Browser.
// Eigene Passkeys statt der Anmeldung der App: hinter Cloudflare Access oder ohne Anmeldung hat die App gar keine.
import { randomBytes } from "crypto";
import { authData, b64u, clientData, sha256, unb64u, verifySig } from "../localauth.ts";
import type { WaStore } from "./store.ts";
import { WaError } from "./errors.ts";

export type Action = { kind: "send"; draft: string; text: string; stamp: string } | { kind: "direct"; chat: string; stamp: string } | { kind: "notify"; chat: string; stamp: string } | { kind: "pk-add" } | { kind: "pk-del"; id: string };
export type Assertion = { id: string; clientDataJSON: string; authenticatorData: string; signature: string };
export type Registration = { id: string; clientDataJSON: string; authenticatorData: string; publicKey: string; alg: number; name?: string };
type Row = { id: string; key: string; alg: number; name: string; created: number; used: number; count: number };
// first: ohne Freigabe angefordert, gilt nur, solange es noch keinen Passkey gibt
type Reg = "register-first" | "register-next";
const isReg = (a: Action | Reg): a is Reg => typeof a === "string";
const TTL = 3 * 60_000;

export class WaPasskeys {
  private open = new Map<string, { action: Action | Reg; at: number }>();
  constructor(private store: WaStore, private origin: string, private now = () => Date.now()) {}
  get rpId() { try { return new URL(this.origin).hostname; } catch { return ""; } }
  // Browser erlauben Passkeys nur über HTTPS oder auf localhost, und nie für eine nackte IP-Adresse
  get possible() { return (/^https:/.test(this.origin) || this.rpId === "localhost") && !!this.rpId && !/^[\d.]+$|:/.test(this.rpId); }
  private rows() { return this.store.db.query("SELECT * FROM passkeys ORDER BY created").all() as Row[]; }
  list() { return this.rows().map(({ id, name, created, used }) => ({ id, name, created, used })); }

  private challenge(action: Action | Reg): string {
    const t = this.now();
    for (const [k, v] of this.open) if (t - v.at > TTL) this.open.delete(k);
    while (this.open.size >= 50) this.open.delete(this.open.keys().next().value!);
    const c = b64u(randomBytes(32));
    this.open.set(c, { action, at: t });
    return c;
  }
  private take(cd: Uint8Array): { challenge: string; action: Action | Reg } {
    let c = ""; try { c = String(JSON.parse(new TextDecoder().decode(cd)).challenge || ""); } catch {}
    const o = this.open.get(c); this.open.delete(c);
    if (!o || this.now() - o.at > TTL) throw new WaError(400, "Passkey-Anfrage abgelaufen, bitte noch einmal");
    return { challenge: c, action: o.action };
  }
  private need() { if (!this.possible) throw new WaError(409, "Passkeys brauchen die App über HTTPS mit einem Namen, nicht über eine IP-Adresse"); }

  // Handlung zur Freigabe vorlegen
  ask(action: Action) {
    this.need();
    const keys = this.rows();
    if (!keys.length) throw new WaError(409, "Erst einen Passkey für WhatsApp einrichten");
    return { challenge: this.challenge(action), rpId: this.rpId, timeout: TTL, userVerification: "required", allowCredentials: keys.map(k => ({ type: "public-key", id: k.id })) };
  }
  // Signatur prüfen; liefert die Handlung, die dazu vorgelegt wurde
  async confirm(b: Assertion): Promise<Action> {
    this.need();
    const cd = unb64u(b?.clientDataJSON), ad = unb64u(b?.authenticatorData), { challenge, action } = this.take(cd);
    if (isReg(action)) throw new WaError(400, "Passkey-Antwort hat den falschen Typ");
    const pk = this.rows().find(k => k.id === b.id);
    if (!pk) throw new WaError(403, "Dieser Passkey ist hier nicht eingetragen");
    clientData(cd, "webauthn.get", challenge, this.origin);
    const { count } = authData(ad, this.rpId);
    const data = new Uint8Array(ad.length + 32); data.set(ad); data.set(sha256(cd), ad.length);
    let ok = false; try { ok = await verifySig(pk, data, unb64u(b.signature)); } catch {}
    if (!ok) throw new WaError(403, "Passkey-Signatur stimmt nicht");
    if ((count || pk.count) && count <= pk.count) throw new WaError(403, "Passkey-Zähler stimmt nicht");
    this.store.db.query("UPDATE passkeys SET count=?, used=? WHERE id=?").run(count, this.now(), pk.id);
    return action;
  }
  // Der erste Passkey geht ohne Vorgänger, jeder weitere nur nach Freigabe mit einem vorhandenen (confirmed)
  registerOptions(confirmed: boolean) {
    this.need();
    const keys = this.rows();
    if (keys.length && !confirmed) throw new WaError(403, "Ein weiterer Passkey braucht die Freigabe mit einem vorhandenen");
    return {
      challenge: this.challenge(confirmed ? "register-next" : "register-first"), rp: { id: this.rpId, name: "WhatsApp" },
      user: { id: b64u(sha256("herdr-whatsapp").slice(0, 16)), name: "WhatsApp", displayName: "WhatsApp" },
      pubKeyCredParams: [-7, -8, -257].map(alg => ({ type: "public-key", alg })),
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      excludeCredentials: keys.map(k => ({ type: "public-key", id: k.id })), attestation: "none", timeout: TTL,
    };
  }
  register(b: Registration) {
    this.need();
    const cd = unb64u(b?.clientDataJSON), { challenge, action } = this.take(cd);
    if (!isReg(action)) throw new WaError(400, "Passkey-Antwort hat den falschen Typ");
    if (action === "register-first" && this.rows().length) throw new WaError(403, "Ein weiterer Passkey braucht die Freigabe mit einem vorhandenen");
    clientData(cd, "webauthn.create", challenge, this.origin);
    const { count } = authData(unb64u(b.authenticatorData), this.rpId);
    if (![-7, -8, -257].includes(Number(b.alg)) || !b.publicKey || !/^[\w-]{16,1400}$/.test(String(b.id))) throw new WaError(400, "Dieser Passkey wird nicht unterstützt");
    const name = String(b.name || "").trim().slice(0, 40) || "Passkey";
    this.store.db.query("INSERT INTO passkeys(id,key,alg,name,created,used,count) VALUES(?,?,?,?,?,0,?)").run(b.id, b.publicKey, Number(b.alg), name, this.now(), count);
    // Sonst könnte eine vorher geholte Anfrage gleich noch einen eintragen
    for (const [k, v] of this.open) if (isReg(v.action)) this.open.delete(k);
  }
  // Ohne Passkey weder Direktversand noch App-Meldungen: die Freischaltungen gehen mit dem letzten
  remove(id: string) {
    this.store.db.query("DELETE FROM passkeys WHERE id=?").run(id);
    if (!this.rows().length) this.store.db.query("UPDATE chats SET direct=0, notify=0").run();
  }
}
