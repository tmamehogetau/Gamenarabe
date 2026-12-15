import { insertAt, validSlots } from "./timeline";
import type { Card, GameConfig, GameState, Player } from "./types";

export const MAX_TOKENS = 5;
/** 自分の山がこの枚数に達するまでは、同じ年のカードを避けて配る */
export const SAME_YEAR_GUARD = 3;

export type Action =
  | { type: "start"; config: GameConfig; deck: Card[]; rand?: () => number }
  | { type: "place"; slot: number }
  | { type: "next" }
  | { type: "skip" }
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
    config: { playerNames: [], mode: "versus", targetCards: 10, tiers: [3, 2], tokensEnabled: true, maxLives: 3 },
    players: [],
    deck: [],
    discard: [],
    turn: 0,
    pending: null,
    result: null,
    winner: null,
    lives: 0,
    maxLives: 0,
    mistakes: 0,
    outcome: null,
    log: [],
  };
}

/**
 * 山札から1枚引く。
 * avoidYears に入っている年（＝自分の山にある年）のカードは、
 * 山の枚数が少ないうちは避けて山札の末尾へ回す。
 */
function draw(
  deck: Card[],
  discard: Card[],
  rand: () => number,
  avoidYears: Set<string> = new Set(),
): { card: Card | null; deck: Card[]; discard: Card[] } {
  let pool = deck.slice();
  let trash = discard.slice();
  if (pool.length === 0) {
    if (trash.length === 0) return { card: null, deck: [], discard: [] };
    pool = shuffle(trash, rand);
    trash = [];
  }
  let attempts = 0;
  while (attempts < pool.length) {
    const card = pool.shift()!;
    if (avoidYears.has(card.date.slice(0, 4))) {
      pool.push(card);
      attempts += 1;
      continue;
    }
    return { card, deck: pool, discard: trash };
  }
  // 全部その年だった場合はそのまま配る（無限ループを避ける）
  const card = pool.shift() ?? null;
  return { card, deck: pool, discard: trash };
}

/** そのプレイヤーが「同じ年を避ける」対象になっているか。山が3枚未満のときだけ避ける */
function avoidYearsFor(state: GameState, playerIndex: number): Set<string> {
  const timeline = state.players[playerIndex]?.timeline ?? [];
  if (timeline.length >= SAME_YEAR_GUARD) return new Set();
  return new Set(timeline.map((c) => c.date.slice(0, 4)));
}

function withPlayers(players: Player[], index: number, patch: (p: Player) => Player): Player[] {
  return players.map((p, i) => (i === index ? patch(p) : p));
}

function isCoopMode(config: GameConfig): boolean {
  return config.mode === "coop";
}

function startGame(config: GameConfig, deck: Card[], rand: () => number): GameState {
  const coop = isCoopMode(config);
  const maxLives = coop ? Math.max(1, Math.round(config.maxLives ?? 3)) : 0;
  const normalizedConfig: GameConfig = {
    ...config,
    mode: coop ? "coop" : "versus",
    maxLives: coop ? maxLives : undefined,
  };

  const initialTokens = normalizedConfig.tokensEnabled ? 2 : 0;
  const players: Player[] = normalizedConfig.playerNames.map((name, i) => ({
    id: i,
    name: name.trim() || `プレイヤー${i + 1}`,
    timeline: [],
    tokens: initialTokens,
  }));

  let pool = shuffle(deck, rand);
  if (coop) {
    // 協力・ソロは全員で1本の共通タイムラインを並べる
    const first = pool.shift();
    const shared = first ? [first] : [];
    for (const player of players) player.timeline = shared;
  } else {
    // 対戦は各プレイヤーの起点カードを1枚ずつ配る
    for (const player of players) {
      const first = pool.shift();
      if (first) player.timeline = [first];
    }
  }

  const drawn = draw(pool, [], rand, avoidYearsFor({ ...initialState(), players }, 0));
  const goalText = coop
    ? normalizedConfig.targetCards > 0
      ? `${normalizedConfig.targetCards}枚クリアを目指そう（ライフ${maxLives}）`
      : `エンドレス挑戦（ライフ${maxLives}）`
    : `${normalizedConfig.targetCards}枚そろえたら勝ち`;

  return {
    ...initialState(),
    phase: drawn.card ? "placing" : "finished",
    config: normalizedConfig,
    players,
    deck: drawn.deck,
    discard: drawn.discard,
    turn: 0,
    pending: drawn.card,
    result: null,
    winner: null,
    lives: maxLives,
    maxLives,
    mistakes: 0,
    outcome: null,
    log: [`ゲーム開始（${goalText}）`],
  };
}

function advance(state: GameState, rand: () => number): GameState {
  const nextTurn = (state.turn + 1) % state.players.length;
  const drawn = draw(state.deck, state.discard, rand, avoidYearsFor(state, nextTurn));
  if (!drawn.card) {
    return {
      ...state,
      phase: "finished",
      turn: nextTurn,
      pending: null,
      outcome: isCoopMode(state.config) ? "clear" : state.outcome,
    };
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
      const coop = isCoopMode(state.config);
      const player = state.players[state.turn];
      const pending = state.pending;
      const slots = validSlots(player.timeline, pending.date);
      const ok = slots.includes(action.slot);
      const result = { card: pending, slot: action.slot, correct: ok, validSlots: slots };

      if (!ok) {
        // 不正解のときにトークンが1枚増える（お詫びのドロー）
        const tokens = state.config.tokensEnabled ? Math.min(MAX_TOKENS, player.tokens + 1) : player.tokens;
        const players = coop
          ? state.players.map((p) => ({ ...p, tokens }))
          : withPlayers(state.players, state.turn, (p) => ({ ...p, tokens }));

        if (coop) {
          const lives = Math.max(0, state.lives - 1);
          const gameOver = lives <= 0;
          return {
            ...state,
            phase: gameOver ? "finished" : "revealed",
            players,
            pending: null,
            discard: [...state.discard, pending],
            result,
            lives,
            mistakes: state.mistakes + 1,
            outcome: gameOver ? "gameover" : null,
            log: [
              `${player.name} は ${action.slot + 1} 番目に置いた → 不正解（${pending.title} / ${pending.date}）残りライフ ${lives}${gameOver ? "／ ゲームオーバー" : ""}`,
              ...state.log,
            ].slice(0, 30),
          };
        }

        return {
          ...state,
          phase: "revealed",
          players,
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
      const players = coop
        ? state.players.map((p) => ({ ...p, timeline }))
        : withPlayers(state.players, state.turn, (p) => ({ ...p, timeline }));
      const cleared = state.config.targetCards > 0 && timeline.length >= state.config.targetCards;
      const me = players[state.turn];

      return {
        ...state,
        phase: cleared ? "finished" : "revealed",
        players,
        pending: null,
        result,
        winner: !coop && cleared ? me : null,
        outcome: coop && cleared ? "clear" : null,
        log: [
          `${player.name} は ${action.slot + 1} 番目に置いた → 正解（${pending.title} / ${pending.date}）${cleared ? (coop ? "／ クリア！" : "／ 勝ち！") : ""}`,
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
      const coop = isCoopMode(state.config);
      const player = state.players[state.turn];
      if (player.tokens < 1) return state;
      const nextTokens = player.tokens - 1;
      const players = coop
        ? state.players.map((p) => ({ ...p, tokens: nextTokens }))
        : withPlayers(state.players, state.turn, (p) => ({ ...p, tokens: nextTokens }));
      const skipped = state.pending;
      const drawn = draw(state.deck, [...state.discard, skipped], rand, avoidYearsFor(state, state.turn));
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


    case "restart":
      return initialState();

    default:
      return state;
  }
}

