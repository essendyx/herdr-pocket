// Verlorener Passkey: löscht alle WhatsApp-Passkeys und Freischaltungen (Direktversand, App-Meldungen), danach lässt sich in der App ein
// neuer einrichten. Kopplung und Verlauf bleiben. Aufruf auf dem Server: bun bin/whatsapp-passkeys-reset.ts --ja
import { existsSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { Database } from "bun:sqlite";

const file = join(process.env.HERDR_APP_STATE || join(homedir(), ".config", "herdr-app"), "whatsapp", "whatsapp.db");
if (!existsSync(file)) { console.error("Keine WhatsApp-Daten gefunden: " + file); process.exit(1); }
if (process.argv[2] !== "--ja") { console.error("Löscht alle WhatsApp-Passkeys und Freischaltungen. Zum Bestätigen mit --ja aufrufen."); process.exit(1); }
const db = new Database(file); db.exec("PRAGMA busy_timeout=5000");
db.transaction(() => { db.exec("DELETE FROM passkeys"); db.exec("UPDATE chats SET direct=0");
  if ((db.query("PRAGMA table_info(chats)").all() as any[]).some(c => c.name === "notify")) db.exec("UPDATE chats SET notify=0"); })();
console.log("Erledigt. Jetzt in der App unter Einstellungen, Verbindungen, WhatsApp einen neuen Passkey einrichten.");
