import { describe, expect, it } from "vitest";
import {
  compareDate,
  correctSlot,
  eraLabel,
  formatDate,
  insertAt,
  isSlotValid,
  validSlots,
  weekday,
} from "./timeline";
import type { Card } from "./types";

const card = (title: string, date: string): Card => ({
  id: Math.abs([...title].reduce((a, c) => a + c.charCodeAt(0), 0)),
  title,
  platform: null,
  date,
  fame: 3,
  series: "test",
});

describe("compareDate", () => {
  it("年が同じでも日付で前後が決まる", () => {
    expect(compareDate("1995-03-11", "1995-12-15")).toBe(-1);
    expect(compareDate("1995-12-15", "1995-03-11")).toBe(1);
    expect(compareDate("1995-03-11", "1995-03-11")).toBe(0);
  });
});

describe("isSlotValid", () => {
  const timeline = [card("A", "1990-01-01"), card("B", "1995-06-01")];

  it("同じ年の別日は前後が決まる", () => {
    // 1995-03-01 は B(1995-06-01) より前なので slot 1 だけが正解、slot 2 は不正解
    expect(isSlotValid(timeline, 1, "1995-03-01")).toBe(true);
    expect(isSlotValid(timeline, 2, "1995-03-01")).toBe(false);
    // 1995-12-01 は B より後なので slot 2
    expect(isSlotValid(timeline, 2, "1995-12-01")).toBe(true);
    expect(isSlotValid(timeline, 1, "1995-12-01")).toBe(false);
    expect(validSlots(timeline, "1995-03-01")).toEqual([1]);
    expect(validSlots(timeline, "1995-12-01")).toEqual([2]);
  });

  it("同じ日付どうしはどの位置でも正解", () => {
    expect(validSlots(timeline, "1995-06-01")).toEqual([1, 2]);
    expect(validSlots(timeline, "1990-01-01")).toEqual([0, 1]);
  });

  it("端は外側だけ許す", () => {
    expect(isSlotValid(timeline, 0, "1980-01-01")).toBe(true);
    expect(isSlotValid(timeline, 0, "1990-01-02")).toBe(false);
    expect(isSlotValid(timeline, 2, "2000-01-01")).toBe(true);
  });

  it("範囲外のスロットは不正解", () => {
    expect(isSlotValid(timeline, -1, "1995-01-01")).toBe(false);
    expect(isSlotValid(timeline, 3, "1995-01-01")).toBe(false);
    expect(isSlotValid(timeline, 1.5, "1995-01-01")).toBe(false);
  });

  it("空のタイムラインは 0 だけ", () => {
    expect(validSlots([], "1995-01-01")).toEqual([0]);
  });
});

describe("correctSlot / insertAt", () => {
  it("正解が複数あるときは一番前を返す", () => {
    const tl = [card("A", "1995-06-01")];
    expect(correctSlot(tl, "1995-06-01")).toBe(0);
    expect(correctSlot(tl, "2000-01-01")).toBe(1);
  });

  it("差し込んだタイムラインは日付順を保つ", () => {
    const tl = [card("A", "1990-01-01"), card("C", "2000-01-01")];
    const next = insertAt(tl, 1, card("B", "1995-01-01"));
    expect(next.map((c) => c.date)).toEqual(["1990-01-01", "1995-01-01", "2000-01-01"]);
    expect(tl).toHaveLength(2); // 元配列は不変
  });
});

describe("表示ヘルパ", () => {
  it("日付と曜日と元号", () => {
    expect(formatDate("1995-03-11")).toBe("1995年3月11日");
    expect(weekday("1995-03-11")).toBe("土");
    expect(eraLabel("1995-03-11")).toBe("平成7年");
    expect(eraLabel("1988-02-10")).toBe("昭和63年");
    expect(eraLabel("2020-03-20")).toBe("令和2年");
  });
});
