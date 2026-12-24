// Seiten des Chats (/feed und /feed?before=): das Ende des Verlaufs, dann rückwärts bis zum Anfang
import { test, expect } from "bun:test";
import { feedPage, FEED_STEP } from "../server/feedcache.ts";

const list = (n: number) => Array.from({ length: n }, (_, i) => i);

test("feedPage: ohne before das Ende, from nennt die Stelle im ganzen Verlauf", () => {
  expect(feedPage(list(700), null)).toEqual({ feed: list(700).slice(-300), from: 400, more: true });
  expect(feedPage(list(300), null)).toEqual({ feed: list(300), from: 0, more: false });
  expect(feedPage([], null)).toEqual({ feed: [], from: 0, more: false });
});

test("feedPage: mit before die Seite davor, Unsinn gilt als Ende", () => {
  expect(feedPage(list(700), "400")).toEqual({ feed: list(700).slice(100, 400), from: 100, more: true });
  expect(feedPage(list(700), "100")).toEqual({ feed: list(100), from: 0, more: false });
  expect(feedPage(list(700), "0")).toEqual({ feed: [], from: 0, more: false });
  expect(feedPage(list(700), "quatsch").from).toBe(400);
  expect(feedPage(list(700), "9999").from).toBe(400);
});

test("feedPage: Seite für Seite kommt auch ein sehr langer Verlauf lückenlos bis zum Anfang", () => {
  const all = list(20_000);
  let p = feedPage(all, null), got = p.feed;
  for (let i = 0; p.more && i < 100; i++) { p = feedPage(all, String(p.from)); expect(p.feed.length).toBeLessThanOrEqual(FEED_STEP); got = p.feed.concat(got); }
  expect(got).toEqual(all);
});
