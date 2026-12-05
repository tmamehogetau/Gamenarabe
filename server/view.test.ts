import { describe, expect, it } from "vitest";
import { initialState, reduce } from "../src/game/game";
import type { Card, GameConfig } from "../src/game/types";
import { toClientView } from "./view";

const card = (id: number, title: string, date: string): Card => ({
  id,
  title,
  platform: null,
  date,
  fame: 3,
  series: "test",
});

const config: GameConfig = {
  playerNames: ["あき", "ばん"],
  targetCards: 5,
  tiers: [3],
  tokensEnabled: true,
};

function buildState() {
  const deck = Array.from({ length: 40 }, (_, i) => card(i + 1, `G${i}`, `19${String(80 + (i % 20)).padStart(2, "0")}-05-05`));
  return reduce(initialState(), { type: "start", config, deck });
}

describe("toClientView", () => {
  it("伏せカードの発売日を配信データに含めない", () => {
    const state = buildState();
    const view = toClientView(state, {
      code: "ABCD",
      youId: "p1",
      playerIds: ["p1", "p2"],
      connected: new Set(["p1", "p2"]),
    });
    expect(view.pending).not.toBeNull();
    expect(view.pending).toHaveProperty("title");
    expect(view.pending).not.toHaveProperty("date");
    // 伏せカードの塊のどこにも日付が現れないこと
    // （他の人の山は公開情報なので、同じ日付がそちらに出ることはある）
    expect(JSON.stringify(view.pending)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("山札の中身は枚数だけを渡す", () => {
    const state = buildState();
    const view = toClientView(state, {
      code: "ABCD",
      youId: "p1",
      playerIds: ["p1", "p2"],
      connected: new Set(["p1"]),
    });
    expect(view.deckCount).toBe(state.deck.length);
    expect(view).not.toHaveProperty("deck");
    // 山札のカードタイトルが漏れていないこと
    const secretTitles = state.deck.map((c) => c.title);
    const json = JSON.stringify(view);
    for (const title of secretTitles.slice(0, 5)) {
      expect(json.includes(`"${title}"`)).toBe(false);
    }
  });

  it("公開情報（手元の山・トークン・接続状態）は渡す", () => {
    const state = buildState();
    const view = toClientView(state, {
      code: "ABCD",
      youId: "p2",
      playerIds: ["p1", "p2"],
      connected: new Set(["p2"]),
    });
    expect(view.players).toHaveLength(2);
    expect(view.players[0].timeline[0].date).toBe(state.players[0].timeline[0].date);
    expect(view.players[0].connected).toBe(false);
    expect(view.players[1].connected).toBe(true);
    expect(view.youId).toBe("p2");
  });

  it("めくった後は結果として発売日を渡す", () => {
    let state = buildState();
    const pending = state.pending!;
    const player = state.players[0];
    const slot = pending.date < player.timeline[0].date ? 0 : 1;
    state = reduce(state, { type: "place", slot });
    const view = toClientView(state, {
      code: "ABCD",
      youId: "p1",
      playerIds: ["p1", "p2"],
      connected: new Set(["p1", "p2"]),
    });
    expect(view.result?.card.date).toBe(pending.date);
    expect(JSON.stringify(view)).toContain(pending.date);
  });
});
