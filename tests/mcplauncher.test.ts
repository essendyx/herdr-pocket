import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ensureLauncher } from "../server/mcplauncher.ts";

test("Starter: Inhalt, 755, unverändert beim zweiten Aufruf", async () => {
  const home = mkdtempSync(join(tmpdir(), "lh-"));
  const p = ensureLauncher({ home, appRoot: "/opt/app", bun: "/usr/bin/bun", docker: false });
  expect(p).toBe(join(home, ".local/bin/herdr-mcp-bridge"));
  expect(readFileSync(p, "utf8")).toContain('exec "/usr/bin/bun" "/opt/app/bin/mcp-bridge.ts" "$@"');
  expect(statSync(p).mode & 0o777).toBe(0o755);
  const m = statSync(p).mtimeMs;
  await Bun.sleep(20);
  ensureLauncher({ home, appRoot: "/opt/app", bun: "/usr/bin/bun", docker: false });
  expect(statSync(p).mtimeMs).toBe(m);
});

test("Starter im Docker-Betrieb: fester Pfad im Image", () => {
  expect(ensureLauncher({ home: "/x", appRoot: "/opt/herdr-pocket", bun: "bun", docker: true })).toBe("/opt/herdr-pocket/bin/herdr-mcp-bridge");
});
