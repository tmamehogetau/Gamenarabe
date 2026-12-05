import { correctSlot, insertAt, validSlots } from "./timeline";
import type { Card, GameConfig, GameState, Player } from "./types";

export const MAX_TOKENS = 5;
export const BUY_COST = 3;

export type Action =
  | { type: "start"; config: GameConfig; deck: Card[]; rand?: () => number }
  | { type: "place"; slot: number }
  | { type: "next" }
  | { type: "skip" }
  | { type: "buy" }
  | { type: "restart" };

export function shuffle<T>(items: T[], rand: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function initialState(): GameState {
  return {
    phase: "setup",
    config: { playerNames: [], targetCards: 10, tiers: [3, 2], tokensEnabled: true },
    players: [],
    deck: [],
    discard: [],
    turn: 0,
    pending: null,
    result: null,
    winner: null,
    log: [],
  };
}

function draw(deck: Card[], discard: Card[], rand: () => number): { card: Card | null; deck: Card[]; discard: Card[] } {
  const pool = deck.slice();
  let trash = discard.slice();
  if (pool.length === 0) {
    if (trash.length === 0) return { card: null, deck: [], discard: [] };
    pool.push(...shuffle(trash, rand));
    trash = [];
  }
  const card = pool.shift() ?? null;
  return { card, deck: pool, discard: trash };
}

function withPlayers(players: Player[], index: number, patch: (p: Player) => Player): Player[] {
  return players.map((p, i) => (i === index ? patch(p) : p));
}

function startGame(config: GameConfig, deck: Card[], rand: () => number): GameState {
  const players: Player[] = config.playerNames.map((name, i) => ({
    id: i,
    name: name.trim() || `プレイヤー${i + 1}`,
    timeline: [],
    tokens: config.tokensEnabled ? 2 : 0,
  }));

  let pool = shuffle(deck, rand);
  // 各プレイヤーの起点カードを1枚ずつ配る
  for (const player of players) {
    const first = pool.shift();
    if (first) player.timeline = [first];
  }

  const drawn = draw(pool, [], rand);
  return {
    ...initialState(),
    phase: drawn.card ? "placing" : "finished",
    config,
    players,
    deck: drawn.deck,
    discard: drawn.discard,
    turn: 0,
    pending: drawn.card,
    result: null,
    winner: null,
    log: [`ゲーム開始（${config.targetCards}枚そろえたら勝ち）`],
  };
}

function advance(state: GameState, rand: () => number): GameState {
  const nextTurn = (state.turn + 1) % state.players.length;
  const drawn = draw(state.deck, state.discard, rand);
  if (!drawn.card) {
    return { ...state, phase: "finished", turn: nextTurn, pending: null };
  }
  return {
    ...state,
    phase: "placing",
    turn: nextTurn,
    pending: drawn.card,
    deck: drawn.deck,
    discard: drawn.discard,
    result: null,
  };
}

export function reduce(state: GameState, action: Action, rand: () => number = Math.random): GameState {
  switch (action.type) {
    case "start":
      return startGame(action.config, action.deck, action.rand ?? rand);

    case "place": {
      if (state.phase !== "placing" || !state.pending) return state;
      const player = state.players[state.turn];
      const pending = state.pending;
      const slots = validSlots(player.timeline, pending.date);
      const ok = slots.includes(action.slot);
      const result = { card: pending, slot: action.slot, correct: ok, validSlots: slots };

      if (!ok) {
        return {
          ...state,
          phase: "revealed",
          pending: null,
          discard: [...state.discard, pending],
          result,
          log: [
            `${player.name} は ${action.slot + 1} 番目に置いた → 不正解（${pending.title} / ${pending.date}）`,
            ...state.log,
          ].slice(0, 30),
        };
      }

      const timeline = insertAt(player.timeline, action.slot, pending);
      const tokens = state.config.tokensEnabled ? Math.min(MAX_TOKENS, player.tokens + 1) : player.tokens;
      const players = withPlayers(state.players, state.turn, (p) => ({ ...p, timeline, tokens }));
      const won = timeline.length >= state.config.targetCards;
      const me = players[state.turn];

      return {
        ...state,
        phase: won ? "finished" : "revealed",
        players,
        pending: null,
        result,
        winner: won ? me : null,
        log: [
          `${player.name} は ${action.slot + 1} 番目に置いた → 正解（${pending.title} / ${pending.date}）${won ? "／ 勝ち！" : ""}`,
          ...state.log,
        ].slice(0, 30),
      };
    }

    case "next": {
      if (state.phase !== "revealed") return state;
      return advance(state, rand);
    }

    case "skip": {
      if (state.phase !== "placing" || !state.pending) return state;
      if (!state.config.tokensEnabled) return state;
      const player = state.players[state.turn];
      if (player.tokens < 1) return state;
      const players = withPlayers(state.players, state.turn, (p) => ({ ...p, tokens: p.tokens - 1 }));
      const skipped = state.pending;
      const drawn = draw(state.deck, [...state.discard, skipped], rand);
      return {
        ...state,
        players,
        pending: drawn.card,
        deck: drawn.deck,
        discard: drawn.discard,
        result: null,
        log: [`${player.name} がスキップ（${skipped.title}）`, ...state.log].slice(0, 30),
      };
    }

    case "buy": {
      if (state.phase !== "placing" || !state.pending) return state;
      if (!state.config.tokensEnabled) return state;
      const player = state.players[state.turn];
      if (player.tokens < BUY_COST) return state;
      const pending = state.pending;
      const slot = correctSlot(player.timeline, pending.date) ?? player.timeline.length;
      const timeline = insertAt(player.timeline, slot, pending);
      const players = withPlayers(state.players, state.turn, (p) => ({
        ...p,
        timeline,
        tokens: p.tokens - BUY_COST,
      }));
      const won = timeline.length >= state.config.targetCards;
      return {
        ...state,
        phase: won ? "finished" : "revealed",
        players,
        pending: null,
        winner: won ? players[state.turn] : null,
        result: { card: pending, slot, correct: true, validSlots: validSlots(player.timeline, pending.date) },
        log: [`${player.name} がトークン${BUY_COST}枚で獲得（${pending.title} / ${pending.date}）`, ...state.log].slice(0, 30),
      };
    }

    case "restart":
      return initialState();

    default:
      return state;
  }
}
