// Genaue Modell-ID für die Fernsteuerung (server/mcpmodel.ts): nur belegte IDs, nie aus dem Alias geraten
import { test, expect } from "bun:test";
import { exactModelId, modelAlias, configuredClaudeIds, newestPerAlias } from "../server/mcpmodel.ts";

test("exactModelId: bei Claude nur volle IDs, Zusätze weg; andere Arten haben schon IDs", () => {
  expect(exactModelId("claude", "claude-opus-5-5")).toBe("claude-opus-5-5");
  expect(exactModelId("claude", "claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5-20251001");
  expect(exactModelId("claude", "claude-opus-5-5[1m]")).toBe("claude-opus-5-5");
  expect(exactModelId("claude", "claude-opus-5-5-(1m-context)")).toBe("claude-opus-5-5");
  for (const x of ["opus", "<synthetic>", "", null, undefined]) expect(exactModelId("claude", x)).toBeNull();
  expect(exactModelId("codex", "gpt-6.2-sol")).toBe("gpt-6.2-sol");
  expect(exactModelId("opencode", "openai/gpt-6.2")).toBe("openai/gpt-6.2");
  expect(exactModelId("codex", null)).toBeNull();
});

test("modelAlias: Claude-Familie aus der ID, sonst unverändert", () => {
  expect(modelAlias("claude", "claude-opus-5-5")).toBe("opus");
  expect(modelAlias("claude", "claude-3-5-sonnet-20241022")).toBe("sonnet");
  expect(modelAlias("claude", "fable")).toBe("fable");
  expect(modelAlias("codex", "gpt-6.2-sol")).toBe("gpt-6.2-sol");
  expect(modelAlias("claude", null)).toBeNull();
});

test("configuredClaudeIds: ANTHROPIC_DEFAULT_*_MODEL aus Umgebung und settings.json, settings.json gewinnt", () => {
  const env = { ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5", ANTHROPIC_DEFAULT_HAIKU_MODEL: "haiku", ANTHROPIC_DEFAULT_SONNET_MODEL: "claude-sonnet-5" };
  const settings = JSON.stringify({ env: { ANTHROPIC_DEFAULT_OPUS_MODEL: "claude-opus-5-5[1m]" } });
  expect(configuredClaudeIds(env, settings)).toEqual({ opus: "claude-opus-5-5", sonnet: "claude-sonnet-5" });
  expect(configuredClaudeIds({}, "kaputt")).toEqual({});
});

test("newestPerAlias: je Familie die höchste Version aus den gesehenen IDs", () => {
  expect(newestPerAlias(["claude-opus-5", "claude-opus-5-5", "claude-sonnet-5-5", "claude-opus-4-1-20250805", "<synthetic>", null]))
    .toEqual({ opus: "claude-opus-5-5", sonnet: "claude-sonnet-5-5" });
});
