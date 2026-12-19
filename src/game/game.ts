import { insertAt, validSlots } from "./timeline";
import type { Card, GameConfig, GameState, Player, Result } from "./types";

export const MAX_TOKENS = 5;
/** サバイバルモードで場のカード総取っ替えに必要なトークン数 */
export const REFRESH_BOARD_COST = 2;
/** 自分の山がこの枚数に達するまでは、同じ年のカードを避けて配る */
export const SAME_YEAR_GUARD = 3;

export type Action =
  | { type: "start"; config: GameConfig; deck: Card[]; rand?: () => number }
  | { type: "place"; slot: number }
  | { type: "next" }
  | { type: "skip" }
  | { type: "refreshBoard" }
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

function isSurvivalMode(config: GameConfig): boolean {
  return config.mode === "survival";
}

function sortByDate(cards: Card[]): Card[] {
  return cards.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
}

function drawMany(
  deck: Card[],
  discard: Card[],
  count: number,
  rand: () => number,
): { cards: Card[]; deck: Card[]; discard: Card[] } {
  let pool = deck.slice();
  let trash = discard.slice();
  const picked: Card[] = [];
  for (let i = 0; i < count; i++) {
    const res = draw(pool, trash, rand);
    if (!res.card) break;
    picked.push(res.card);
    pool = res.deck;
    trash = res.discard;
  }
  return { cards: sortByDate(picked), deck: pool, discard: trash };
}

function nextAliveTurn(players: Player[], currentTurn: number): number {
  const n = players.length;
  for (let offset = 1; offset <= n; offset++) {
    const idx = (currentTurn + offset) % n;
    if (players[idx].lives > 0) return idx;
  }
  return currentTurn;
}

function startGame(config: GameConfig, deck: Card[], rand: () => number): GameState {
  const coop = isCoopMode(config);
  const survival = isSurvivalMode(config);
  const maxLives = coop || survival ? Math.max(1, Math.round(config.maxLives ?? 3)) : 0;
  const boardSize = survival ? Math.min(10, Math.max(3, Math.round(config.boardSize ?? 5))) : undefined;
  const normalizedConfig: GameConfig = {
    ...config,
    mode: survival ? "survival" : coop ? "coop" : "versus",
    maxLives: coop || survival ? maxLives : undefined,
    boardSize,
  };

  const initialTokens = normalizedConfig.tokensEnabled ? 2 : 0;
  const players: Player[] = normalizedConfig.playerNames.map((name, i) => ({
    id: i,
    name: name.trim() || `プレイヤー${i + 1}`,
    timeline: [],
    tokens: initialTokens,
    lives: survival ? maxLives : 0,
    correctCount: 0,
  }));

  let pool = shuffle(deck, rand);
  if (survival) {
    // サバイバルは一定枚数を時系列に並べて共通の場に提示する
    const initialBoard = sortByDate(pool.splice(0, boardSize!));
    for (const player of players) player.timeline = initialBoard;
  } else if (coop) {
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
  const goalText = survival
    ? `場${boardSize}枚・各自ライフ${maxLives}のサバイバル`
    : coop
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
    lives: coop ? maxLives : 0,
    maxLives,
    mistakes: 0,
    outcome: null,
    log: [`ゲーム開始（${goalText}）`],
  };
}

function advance(state: GameState, rand: () => number): GameState {
  const nextTurn = isSurvivalMode(state.config)
    ? nextAliveTurn(state.players, state.turn)
    : (state.turn + 1) % state.players.length;
  const drawn = draw(state.deck, state.discard, rand, avoidYearsFor(state, nextTurn));
  if (!drawn.card) {
    return {
      ...state,
      phase: "finished",
      turn: nextTurn,
      pending: null,
      outcome: isCoopMode(state.config) || isSurvivalMode(state.config) ? "clear" : state.outcome,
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
      const survival = isSurvivalMode(state.config);
      const player = state.players[state.turn];
      const pending = state.pending;
      const slots = validSlots(player.timeline, pending.date);
      const ok = slots.includes(action.slot);
      const result: Result = { card: pending, slot: action.slot, correct: ok, validSlots: slots };

      if (!ok) {
        // 不正解のときにトークンが1枚増える（お詫びのドロー）
        const tokens = state.config.tokensEnabled ? Math.min(MAX_TOKENS, player.tokens + 1) : player.tokens;

        if (survival) {
          const nextLives = Math.max(0, player.lives - 1);
          const players = withPlayers(state.players, state.turn, (p) => ({
            ...p,
            tokens,
            lives: nextLives,
          }));
          const alive = players.filter((p) => p.lives > 0);
          const isSolo = players.length === 1;
          const finished = isSolo ? alive.length === 0 : alive.length <= 1;
          const winner = !isSolo && finished ? alive[0] ?? null : null;
          const statusNote = nextLives === 0 ? "（脱落！）" : `（残りライフ ${nextLives}）`;
          return {
            ...state,
            phase: finished ? "finished" : "revealed",
            players,
            pending: null,
            discard: [...state.discard, pending],
            result,
            winner,
            mistakes: state.mistakes + 1,
            outcome: isSolo && finished ? "gameover" : null,
            log: [
              `${player.name} は ${action.slot + 1} 番目に置いた → 不正解（${pending.title} / ${pending.date}）${statusNote}${winner ? `／ ${winner.name} の勝利！` : ""}`,
              ...state.log,
            ].slice(0, 30),
          };
        }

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

      const inserted = insertAt(player.timeline, action.slot, pending);

      if (survival) {
        // 正解時は今差し込んだカード以外の中からランダムに1枚抜く
        const removableIndices = inserted.map((_, i) => i).filter((i) => i !== action.slot);
        let board = inserted;
        let removedCard: Card | undefined;
        let nextDiscard = state.discard;
        if (removableIndices.length > 0) {
          const pickIdx = removableIndices[Math.floor(rand() * removableIndices.length)];
          removedCard = inserted[pickIdx];
          board = inserted.filter((_, i) => i !== pickIdx);
          nextDiscard = [...state.discard, removedCard];
        }
        const players = state.players.map((p, i) => ({
          ...p,
          timeline: board,
          correctCount: i === state.turn ? p.correctCount + 1 : p.correctCount,
        }));
        const survivalResult: Result = { ...result, removedCard };
        const removeNote = removedCard ? `／「${removedCard.title}」が場から抜けた` : "";
        return {
          ...state,
          phase: "revealed",
          players,
          pending: null,
          discard: nextDiscard,
          result: survivalResult,
          log: [
            `${player.name} は ${action.slot + 1} 番目に置いた → 正解（${pending.title} / ${pending.date}）${removeNote}`,
            ...state.log,
          ].slice(0, 30),
        };
      }

      const players = coop
        ? state.players.map((p, i) => ({
            ...p,
            timeline: inserted,
            correctCount: i === state.turn ? p.correctCount + 1 : p.correctCount,
          }))
        : withPlayers(state.players, state.turn, (p) => ({
            ...p,
            timeline: inserted,
            correctCount: p.correctCount + 1,
          }));
      const cleared = state.config.targetCards > 0 && inserted.length >= state.config.targetCards;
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
        log: [`${player.name} がカードチェンジ（${skipped.title}）`, ...state.log].slice(0, 30),
      };
    }

    case "refreshBoard": {
      if (!isSurvivalMode(state.config)) return state;
      if (state.phase !== "placing" || !state.pending) return state;
      if (!state.config.tokensEnabled) return state;
      const player = state.players[state.turn];
      if (player.tokens < REFRESH_BOARD_COST) return state;
      const boardSize = state.config.boardSize ?? player.timeline.length;
      const oldBoard = player.timeline;
      const drawn = drawMany(state.deck, [...state.discard, ...oldBoard], boardSize, rand);
      if (drawn.cards.length === 0) return state;
      const nextTokens = player.tokens - REFRESH_BOARD_COST;
      const players = state.players.map((p, i) => ({
        ...p,
        timeline: drawn.cards,
        tokens: i === state.turn ? nextTokens : p.tokens,
      }));
      return {
        ...state,
        players,
        deck: drawn.deck,
        discard: drawn.discard,
        result: null,
        log: [`${player.name} が場のカードを総取っ替え！（★${REFRESH_BOARD_COST}消費）`, ...state.log].slice(0, 30),
      };
    }


    case "restart":
      return initialState();

    default:
      return state;
  }
}

