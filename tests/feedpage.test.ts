// Fenster des Chats (/feed?n=): nur das Ende des Verlaufs, more nur, solange Nachladen auch etwas bringt
import { test, expect } from "bun:test";
import { feedPage, FEED_MAX } from "../server/feedcache.ts";

const list = (n: number) => Array.from({ length: n }, (_, i) => i);

test("feedPage: Vorgabe 300 vom Ende, größeres Fenster per n", () => {
  expect(feedPage(list(700), null)).toEqual({ feed: list(700).slice(-300), more: true });
  expect(feedPage(list(700), "600")).toEqual({ feed: list(700).slice(-600), more: true });
  expect(feedPage(list(700), "900")).toEqual({ feed: list(700), more: false });
  expect(feedPage(list(300), "quatsch")).toEqual({ feed: list(300), more: false });
});

test("feedPage: am Höchstwert kein Knopf mehr, der nichts nachlädt", () => {
  const r = feedPage(list(FEED_MAX + 500), String(FEED_MAX + 300));
  expect(r.feed.length).toBe(FEED_MAX);
  expect(r.more).toBe(false);
});
