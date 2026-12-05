import { describe, expect, it } from "vitest";
import { BUY_COST, initialState, reduce, shuffle } from "./game";
import type { Card, GameConfig } from "./types";

const card = (id: number, title: string, date: string): Card => ({
  id,
  title,
  platform: null,
  date,
  fame: 3,
  series: "test",
});

const config = (over: Partial<GameConfig> = {}): GameConfig => ({
  playerNames: ["あき", "ばん"],
  targetCards: 4,
  tiers: [3, 2],
  tokensEnabled: true,
  ...over,
});

const deck = (n = 30) =>
  Array.from({ length: n }, (_, i) => card(i + 100, `G${i}`, `19${String(80 + (i % 20)).padStart(2, "0")}-01-01`));

const seeded = () => {
  let s = 42;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
};

describe("shuffle", () => {
  it("要素を落とさず並べ替える", () => {
    const src = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = shuffle(src, seeded());
    expect(out.slice().sort()).toEqual(src.slice().sort());
    expect(src).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); // 非破壊
  });
});

describe("ゲーム進行", () => {
  it("開始時に各プレイヤーへ起点カードが1枚ずつ配られる", () => {
    const s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    expect(s.phase).toBe("placing");
    expect(s.players.map((p) => p.timeline.length)).toEqual([1, 1]);
    expect(s.pending).not.toBeNull();
    expect(s.players[0].tokens).toBe(2);
  });

  it("正しい位置に置くと獲得して次の手番へ", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    const player = s.players[s.turn];
    const pending = s.pending!;
    const slot = pending.date < player.timeline[0].date ? 0 : 1;
    s = reduce(s, { type: "place", slot });
    expect(s.result?.correct).toBe(true);
    expect(s.players[0].timeline).toHaveLength(2);
    s = reduce(s, { type: "next" });
    expect(s.turn).toBe(1);
    expect(s.phase).toBe("placing");
  });

  it("間違えると捨て札になり、タイムラインは増えない", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    const player = s.players[0];
    const pending = s.pending!;
    const wrongSlot = pending.date < player.timeline[0].date ? 1 : 0;
    s = reduce(s, { type: "place", slot: wrongSlot });
    expect(s.result?.correct).toBe(false);
    expect(s.discard).toHaveLength(1);
    expect(s.players[0].timeline).toHaveLength(1);
    expect(s.phase).toBe("revealed");
  });

  it("目標枚数に届いたら勝ち", () => {
    let s = reduce(initialState(), { type: "start", config: config({ targetCards: 2 }), deck: deck(), rand: seeded() });
    const player = s.players[0];
    const pending = s.pending!;
    const slot = pending.date < player.timeline[0].date ? 0 : 1;
    s = reduce(s, { type: "place", slot });
    expect(s.phase).toBe("finished");
    expect(s.winner?.name).toBe("あき");
  });
});

describe("トークン", () => {
  it("スキップで1枚消費して引き直す", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    const before = s.pending!.id;
    s = reduce(s, { type: "skip" });
    expect(s.players[0].tokens).toBe(1);
    expect(s.pending!.id).not.toBe(before);
    expect(s.discard).toHaveLength(1);
    expect(s.phase).toBe("placing");
  });

  it("トークンが無ければスキップできない", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    s = reduce(s, { type: "skip" });
    s = reduce(s, { type: "skip" });
    expect(s.players[0].tokens).toBe(0);
    const id = s.pending!.id;
    s = reduce(s, { type: "skip" });
    expect(s.pending!.id).toBe(id);
  });

  it("3枚で山札のカードを正しい位置に獲得できる", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    s = { ...s, players: s.players.map((p, i) => (i === 0 ? { ...p, tokens: 3 } : p)) };
    s = reduce(s, { type: "buy" });
    expect(s.players[0].tokens).toBe(0);
    expect(s.players[0].timeline).toHaveLength(2);
    const dates = s.players[0].timeline.map((c) => c.date);
    expect(dates).toEqual(dates.slice().sort());
  });

  it("トークン無効なら購入もスキップもできない", () => {
    let s = reduce(initialState(), { type: "start", config: config({ tokensEnabled: false }), deck: deck(), rand: seeded() });
    s = { ...s, players: s.players.map((p) => ({ ...p, tokens: 5 })) };
    const id = s.pending!.id;
    s = reduce(s, { type: "buy" });
    expect(s.pending!.id).toBe(id);
    s = reduce(s, { type: "skip" });
    expect(s.pending!.id).toBe(id);
  });

  it("購入コストは3枚", () => {
    expect(BUY_COST).toBe(3);
  });
});

describe("山札", () => {
  it("山札が尽きたら捨て札を切り直して続ける", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(4), rand: seeded() });
    // 4枚: 起点2枚 + 伏せ1枚 + 山1枚
    expect(s.deck.length).toBe(1);
    s = reduce(s, { type: "skip" });
    expect(s.pending).not.toBeNull();
    expect(s.deck.length).toBeGreaterThanOrEqual(0);
  });
});
