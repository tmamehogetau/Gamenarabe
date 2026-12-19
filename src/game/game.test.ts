import { describe, expect, it } from "vitest";
import { initialState, reduce, shuffle, SAME_YEAR_GUARD } from "./game";
import { validSlots } from "./timeline";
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
  it("不正解だとトークンが1枚増える", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    const before = s.players[0].tokens;
    const pending = s.pending!;
    const wrongSlot = pending.date < s.players[0].timeline[0].date ? 1 : 0;
    s = reduce(s, { type: "place", slot: wrongSlot });
    expect(s.result?.correct).toBe(false);
    expect(s.players[0].tokens).toBe(before + 1);
  });

  it("正解ではトークンが増えない", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    const before = s.players[0].tokens;
    const pending = s.pending!;
    const slot = pending.date < s.players[0].timeline[0].date ? 0 : 1;
    s = reduce(s, { type: "place", slot });
    expect(s.result?.correct).toBe(true);
    expect(s.players[0].tokens).toBe(before);
  });

  it("不正解でもトークンは5枚を超えない", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    s = { ...s, players: s.players.map((p, i) => (i === 0 ? { ...p, tokens: 5 } : p)) };
    const pending = s.pending!;
    const wrongSlot = pending.date < s.players[0].timeline[0].date ? 1 : 0;
    s = reduce(s, { type: "place", slot: wrongSlot });
    expect(s.players[0].tokens).toBe(5);
  });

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

  it("トークン無効ならスキップできない", () => {
    let s = reduce(initialState(), { type: "start", config: config({ tokensEnabled: false }), deck: deck(), rand: seeded() });
    s = { ...s, players: s.players.map((p) => ({ ...p, tokens: 5 })) };
    const id = s.pending!.id;
    s = reduce(s, { type: "skip" });
    expect(s.pending!.id).toBe(id);
  });
});

describe("同じ年を避ける配り方", () => {
  it("山が3枚未満のあいだは、同じ年のカードが配られない", () => {
    // すべて1990年のカードと、1999年のカードを混ぜた山
    const mixed = [
      ...Array.from({ length: 6 }, (_, i) => card(200 + i, `S${i}`, "1990-04-01")),
      ...Array.from({ length: 6 }, (_, i) => card(300 + i, `T${i}`, "1999-07-01")),
    ];
    let s = reduce(initialState(), { type: "start", config: config(), deck: mixed, rand: seeded() });
    const startYear = s.players[0].timeline[0].date.slice(0, 4);
    expect(s.players[0].timeline).toHaveLength(1);
    expect(s.pending!.date.slice(0, 4)).not.toBe(startYear);
  });

  it("山が3枚になったら同じ年も出る", () => {
    let s = reduce(initialState(), { type: "start", config: config(), deck: deck(), rand: seeded() });
    s = { ...s, players: s.players.map((p, i) => (i === 0 ? { ...p, timeline: [
      card(900, "A", "1990-01-01"),
      card(901, "B", "1991-01-01"),
      card(902, "C", "1992-01-01"),
    ] } : p)) };
    expect(s.players[0].timeline.length).toBeGreaterThanOrEqual(SAME_YEAR_GUARD);
    const next = reduce(s, { type: "next" });
    expect(next.pending).not.toBeNull();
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

describe("協力モード・ソロモード", () => {
  const coopConfig = (over: Partial<GameConfig> = {}): GameConfig => ({
    playerNames: ["あき", "ばん"],
    mode: "coop",
    targetCards: 3,
    tiers: [3],
    tokensEnabled: true,
    maxLives: 2,
    ...over,
  });

  it("全員で共通のタイムライン1本を共有し、目標枚数に達するとクリアになる", () => {
    let s = reduce(initialState(), { type: "start", config: coopConfig(), deck: deck(10), rand: seeded() });
    expect(s.lives).toBe(2);
    expect(s.maxLives).toBe(2);
    expect(s.players[0].timeline).toEqual(s.players[1].timeline);
    expect(s.players[0].timeline).toHaveLength(1);

    // 2回正解して 1 -> 2 -> 3 枚でクリア
    for (let step = 0; step < 2; step++) {
      const slot = validSlots(s.players[s.turn].timeline, s.pending!.date)[0];
      s = reduce(s, { type: "place", slot });
      expect(s.players[0].timeline).toEqual(s.players[1].timeline);
      if (step === 0) s = reduce(s, { type: "next" }, seeded());
    }
    expect(s.phase).toBe("finished");
    expect(s.outcome).toBe("clear");
    expect(s.winner).toBeNull();
    expect(s.players[0].timeline).toHaveLength(3);
  });

  it("不正解でライフが減って共有トークンが増え、ライフ0でゲームオーバーになる", () => {
    let s = reduce(initialState(), { type: "start", config: coopConfig({ maxLives: 2 }), deck: deck(10), rand: seeded() });
    const wrongSlot = (state: typeof s) => {
      const valid = validSlots(state.players[state.turn].timeline, state.pending!.date);
      const all = Array.from({ length: state.players[state.turn].timeline.length + 1 }, (_, i) => i);
      return all.find((i) => !valid.includes(i))!;
    };

    // 1回目のミス: ライフ 2 -> 1、共有トークン 2 -> 3
    s = reduce(s, { type: "place", slot: wrongSlot(s) });
    expect(s.phase).toBe("revealed");
    expect(s.lives).toBe(1);
    expect(s.mistakes).toBe(1);
    expect(s.players[0].tokens).toBe(3);
    expect(s.players[1].tokens).toBe(3);

    s = reduce(s, { type: "next" }, seeded());
    // 共有トークンでスキップすると全員分が減る
    s = reduce(s, { type: "skip" }, seeded());
    expect(s.players[0].tokens).toBe(2);
    expect(s.players[1].tokens).toBe(2);

    // 2回目のミス: ライフ 1 -> 0 でゲームオーバー
    s = reduce(s, { type: "place", slot: wrongSlot(s) });
    expect(s.phase).toBe("finished");
    expect(s.lives).toBe(0);
    expect(s.outcome).toBe("gameover");
  });

  it("ソロ・エンドレス（targetCards=0）では枚数上限なく続けられる", () => {
    let s = reduce(initialState(), {
      type: "start",
      config: coopConfig({ playerNames: ["ソロ"], targetCards: 0, maxLives: 3 }),
      deck: deck(10),
      rand: seeded(),
    });
    for (let step = 0; step < 4; step++) {
      const slot = validSlots(s.players[0].timeline, s.pending!.date)[0];
      s = reduce(s, { type: "place", slot });
      expect(s.phase).toBe("revealed");
      expect(s.outcome).toBeNull();
      s = reduce(s, { type: "next" }, seeded());
    }
    expect(s.players[0].timeline).toHaveLength(5);
    expect(s.turn).toBe(0);
  });
});

describe("サバイバルモード", () => {
  const survivalConfig = (over: Partial<GameConfig> = {}): GameConfig => ({
    playerNames: ["あき", "ばん"],
    mode: "survival",
    targetCards: 0,
    boardSize: 5,
    maxLives: 2,
    tiers: [3],
    tokensEnabled: true,
    ...over,
  });

  it("開始時に場へ一定枚数が時系列順に提示され、正解すると差し込んだカード以外から1枚抜かれる", () => {
    let s = reduce(initialState(), { type: "start", config: survivalConfig(), deck: deck(20), rand: seeded() });
    expect(s.players[0].timeline).toHaveLength(5);
    expect(s.players[0].timeline).toEqual(s.players[1].timeline);
    expect(s.players[0].lives).toBe(2);
    expect(s.players[1].lives).toBe(2);

    const insertedCard = s.pending!;
    const slot = validSlots(s.players[0].timeline, insertedCard.date)[0];
    s = reduce(s, { type: "place", slot }, seeded());

    expect(s.phase).toBe("revealed");
    expect(s.result?.correct).toBe(true);
    expect(s.result?.removedCard).toBeDefined();
    // 抜かれたカードは今差し込んだカード以外であり、場の枚数は5枚のまま
    expect(s.result?.removedCard?.id).not.toBe(insertedCard.id);
    expect(s.players[0].timeline).toHaveLength(5);
    expect(s.players[0].timeline.some((c) => c.id === insertedCard.id)).toBe(true);
    expect(s.players[0].timeline.some((c) => c.id === s.result?.removedCard?.id)).toBe(false);
    expect(s.players[0].correctCount).toBe(1);
    expect(s.players[1].timeline).toEqual(s.players[0].timeline);
  });

  it("不正解で各自のライフが減り、最後の1人が生き残ると勝利になる", () => {
    let s = reduce(initialState(), {
      type: "start",
      config: survivalConfig({ maxLives: 1 }),
      deck: deck(20),
      rand: seeded(),
    });
    const valid = validSlots(s.players[0].timeline, s.pending!.date);
    const all = Array.from({ length: s.players[0].timeline.length + 1 }, (_, i) => i);
    const wrong = all.find((i) => !valid.includes(i))!;

    s = reduce(s, { type: "place", slot: wrong });
    expect(s.phase).toBe("finished");
    expect(s.players[0].lives).toBe(0);
    expect(s.players[1].lives).toBe(1);
    expect(s.winner?.name).toBe("ばん");
  });

  it("ストック★2消費で場のカードを総取っ替えできる", () => {
    let s = reduce(initialState(), { type: "start", config: survivalConfig(), deck: deck(30), rand: seeded() });
    const oldIds = s.players[0].timeline.map((c) => c.id);
    const pendingId = s.pending!.id;

    s = reduce(s, { type: "refreshBoard" }, seeded());
    expect(s.players[0].tokens).toBe(0);
    expect(s.players[1].tokens).toBe(2);
    expect(s.players[0].timeline).toHaveLength(5);
    expect(s.players[0].timeline).toEqual(s.players[1].timeline);
    expect(s.players[0].timeline.map((c) => c.id)).not.toEqual(oldIds);
    // 引いていたお題カードはそのまま維持される
    expect(s.pending?.id).toBe(pendingId);
    // 新しい場も日付順に並んでいる
    const dates = s.players[0].timeline.map((c) => c.date);
    expect(dates).toEqual(dates.slice().sort());
  });
});


