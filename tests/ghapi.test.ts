import { test, expect } from "bun:test";
import { ghApi, ghStatusText, ghToken } from "../server/ghapi.ts";

const ok = (status = 200, h: Record<string, string> = {}) => new Response("{}", { status, headers: h });

test("ghApi: mit Token als Bearer, ohne Token ohne Kopfzeile", async () => {
  const seen: any[] = [];
  const f = (async (_u: string, o: any) => { seen.push(o.headers); return ok(); }) as any;
  await ghApi(f, "https://api.github.com/repos/a/b", "tok_123456789012345678901");
  await ghApi(f, "https://api.github.com/repos/a/b", "");
  expect(seen[0].authorization).toBe("Bearer tok_123456789012345678901");
  expect(seen[1].authorization).toBeUndefined();
  expect(seen[1]["user-agent"]).toBe("herdr-pocket");
});

test("ghApi: abgelehnter Token (401) führt zu einem zweiten Versuch ohne", async () => {
  const seen: any[] = [];
  const f = (async (_u: string, o: any) => { seen.push(o.headers); return ok(o.headers.authorization ? 401 : 200); }) as any;
  const r = await ghApi(f, "https://api.github.com/x", "tok_123456789012345678901");
  expect(r.status).toBe(200);
  expect(seen.length).toBe(2);
  expect(seen[1].authorization).toBeUndefined();
});

test("ghApi: Token nur an api.github.com", async () => {
  await expect(ghApi((async () => ok()) as any, "https://example.org/", "t")).rejects.toThrow();
});

test("ghToken: GH_TOKEN bzw. GITHUB_TOKEN haben Vorrang, in Tests sonst leer", () => {
  expect(ghToken({ GH_TOKEN: " abc " })).toBe("abc");
  expect(ghToken({ GITHUB_TOKEN: "def" })).toBe("def");
  expect(ghToken({ NODE_ENV: "test" })).toBe("");
});

test("ghStatusText: aufgebrauchte Grenze wird benannt", () => {
  expect(ghStatusText(ok(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1796917364" }))).toContain("aufgebraucht");
  expect(ghStatusText(ok(500))).toBe("GitHub antwortet mit 500");
});
