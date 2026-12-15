import { test, expect, beforeEach } from "bun:test";
import { mkdtempSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { loadServers, saveServers, readSecretHeaders, writeSecretHeaders, readSecretEnv, writeSecretEnv, validateServer, publicView, McpServerError, serversReadable, type McpServer } from "../server/mcpservers.ts";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "mcps-")); });
const mode = (p: string) => statSync(p).mode & 0o777;
const S = (o: Partial<McpServer> = {}): McpServer => ({ name: "obsidian", type: "remote", url: "http://192.0.2.12:8110/obsidian/mcp", agents: { claude: true }, managed: {}, ...o });

test("Liste speichern und laden, Rechte 600", () => {
  expect(loadServers(dir)).toEqual([]);
  saveServers(dir, [S()]);
  expect(loadServers(dir)).toEqual([S()]);
  expect(mode(join(dir, "mcp-servers.json"))).toBe(0o600);
});

test("kaputte Liste ergibt leere Liste", async () => {
  await Bun.write(join(dir, "mcp-servers.json"), "{kaputt");
  expect(loadServers(dir)).toEqual([]);
});

test("Geheimnisse: Kopfzeilen und Variablen, Rechte 700 und 600, null löscht", () => {
  writeSecretHeaders(dir, "obsidian", { Authorization: "Bearer abc" });
  expect(readSecretHeaders(dir, "obsidian")).toEqual({ Authorization: "Bearer abc" });
  expect(mode(join(dir, "mcp-secrets"))).toBe(0o700);
  expect(mode(join(dir, "mcp-secrets", "obsidian"))).toBe(0o600);
  writeSecretEnv(dir, "rea", { API_KEY: "x=y" });
  expect(readSecretEnv(dir, "rea")).toEqual({ API_KEY: "x=y" });
  writeSecretHeaders(dir, "obsidian", null);
  expect(readSecretHeaders(dir, "obsidian")).toEqual({});
});

const ctx = { existing: [S({ name: "paperless" })], selfUrls: ["https://alfred-mcp.example.org"], appPort: 7683 };

test("validateServer akzeptiert entfernte und lokale Server", () => {
  expect(validateServer(S(), ctx).url).toBe("http://192.0.2.12:8110/obsidian/mcp");
  const l = validateServer({ name: "rea", type: "local", command: "rea", args: ["mcp"], agents: { claude: true } }, ctx);
  expect(l).toMatchObject({ name: "rea", type: "local", command: "rea", args: ["mcp"], managed: {} });
});

test("validateServer lehnt ab", () => {
  const bad = [
    S({ name: "Browser" }), S({ name: "herdr" }), S({ name: "paperless" }),
    S({ url: "ftp://x/mcp" }), S({ url: "http://localhost:7683/mcp" }), S({ url: "http://127.0.0.1:7683/x" }),
    S({ url: "http://[::1]:7683/" }), S({ url: "https://alfred-mcp.example.org/mcp" }),
    { name: "rea", type: "local", agents: {} },
  ];
  for (const b of bad) expect(() => validateServer(b, ctx)).toThrow(McpServerError);
  // browser ist ein normaler Name (früher vergeben)
  expect(validateServer(S({ name: "browser" }), ctx).name).toBe("browser");
  // Ändern unter gleichem Namen ist erlaubt
  expect(validateServer(S({ name: "paperless" }), { ...ctx, editing: "paperless" }).name).toBe("paperless");
});

test("publicView ohne Token, hasSecret", () => {
  expect(publicView(dir, S()).hasSecret).toBe(false);
  writeSecretHeaders(dir, "obsidian", { Authorization: "Bearer geheim" });
  const v = publicView(dir, S());
  expect(v.hasSecret).toBe(true);
  expect(JSON.stringify(v)).not.toContain("geheim");
});

test("Fix: managed aus der Eingabe wird ignoriert", () => {
  expect(validateServer(S({ managed: { claude: true } }), ctx).managed).toEqual({});
});

test("Fix: eigene LAN-Adresse, Hostname, 127/8 und IPv4-gemappt mit App-Port abgelehnt", () => {
  const c = { ...ctx, localHosts: ["192.0.2.21", "alfred-vm"] };
  for (const u of ["http://192.0.2.21:7683/mcp", "http://alfred-vm:7683/mcp", "http://127.0.0.2:7683/", "http://[::ffff:127.0.0.1]:7683/"])
    expect(() => validateServer(S({ url: u }), c)).toThrow(McpServerError);
  expect(validateServer(S({ url: "http://192.0.2.21:8110/mcp" }), c).url).toBe("http://192.0.2.21:8110/mcp");
});

test("Fix: env-Werte in publicView maskiert, beschädigte Liste erkennbar", async () => {
  const v = publicView(dir, { name: "rea", type: "local", command: "rea", args: [], env: { A: "klartext" }, agents: {}, managed: {} });
  expect(JSON.stringify(v)).not.toContain("klartext");
  expect(serversReadable(dir)).toBe(true);
  await Bun.write(join(dir, "mcp-servers.json"), "{kaputt");
  expect(serversReadable(dir)).toBe(false);
});
