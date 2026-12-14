// Modell aus dem Claude-Verlauf: die Angabe zum Sitzungsstart zählt schon vor der ersten Antwort, <synthetic> nie
import { test, expect } from "bun:test";
import { parseTranscript } from "../server/transcript.ts";

const lines = (...o: any[]) => o.map(x => JSON.stringify(x)).join("\n");
const identity = { type: "attachment", timestamp: "2026-12-14T10:00:00Z", attachment: { type: "model", identity: { modelId: "claude-opus-5-5[1m]", marketingName: "Opus 5.5" } } };

test("Modell-ID aus der Angabe zum Sitzungsstart", () => {
  expect(parseTranscript(lines(identity)).model).toBe("claude-opus-5-5");
});

test("Meldungen ohne Modell (<synthetic>) lassen das Modell stehen", () => {
  const a = (model: string) => ({ type: "assistant", timestamp: "2026-12-14T10:01:00Z", message: { model, content: [{ type: "text", text: "x" }] } });
  expect(parseTranscript(lines(a("claude-sonnet-5-5"), a("<synthetic>"))).model).toBe("claude-sonnet-5-5");
});
