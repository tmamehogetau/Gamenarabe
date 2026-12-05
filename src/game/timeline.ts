import type { Card } from "./types";

/** ISO 日付は文字列比較でそのまま日付順になる */
export function compareDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * timeline の slot 位置（0 = 先頭, length = 末尾）に date を差し込んで
 * 並び順が崩れないかを判定する。
 * 同じ日付どうしは前後どちらでも正解（本家の「同年は順不同」を日付単位にしたもの）。
 */
export function isSlotValid(timeline: Card[], slot: number, date: string): boolean {
  if (!Number.isInteger(slot) || slot < 0 || slot > timeline.length) return false;
  const prev = timeline[slot - 1]?.date;
  const next = timeline[slot]?.date;
  if (prev !== undefined && prev > date) return false;
  if (next !== undefined && date > next) return false;
  return true;
}

export function validSlots(timeline: Card[], date: string): number[] {
  const out: number[] = [];
  for (let slot = 0; slot <= timeline.length; slot++) {
    if (isSlotValid(timeline, slot, date)) out.push(slot);
  }
  return out;
}

/** 正解の代表位置（正しい位置が複数あるときは一番前） */
export function correctSlot(timeline: Card[], date: string): number | null {
  const slots = validSlots(timeline, date);
  return slots.length ? slots[0] : null;
}

export function insertAt(timeline: Card[], slot: number, card: Card): Card[] {
  const next = timeline.slice();
  next.splice(slot, 0, card);
  return next;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

function parts(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
}

/** 1995-03-11 -> 1995年3月11日 */
export function formatDate(iso: string): string {
  const { y, m, d } = parts(iso);
  return `${y}年${m}月${d}日`;
}

/** 1995-03-11 -> 1995.03.11 */
export function formatNumeric(iso: string): string {
  const { y, m, d } = parts(iso);
  return `${y}.${String(m).padStart(2, "0")}.${String(d).padStart(2, "0")}`;
}

/** 1995-03-11 -> 土 */
export function weekday(iso: string): string {
  const { y, m, d } = parts(iso);
  const t = Date.UTC(y, m - 1, d);
  return WEEKDAYS[new Date(t).getUTCDay()];
}

/** 1995-03-11 -> 平成7年 */
const ERAS: { name: string; start: string }[] = [
  { name: "令和", start: "2019-05-01" },
  { name: "平成", start: "1989-01-08" },
  { name: "昭和", start: "1926-12-25" },
];

export function eraLabel(iso: string): string {
  const { y } = parts(iso);
  for (const era of ERAS) {
    if (iso >= era.start) {
      const startYear = parts(era.start).y;
      const n = y - startYear + 1;
      return `${era.name}${n === 1 ? "元" : n}年`;
    }
  }
  return "";
}

export function yearOf(iso: string): number {
  return Number(iso.slice(0, 4));
}
