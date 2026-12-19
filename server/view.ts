import type { GameState } from "../src/game/types";
import type { ClientView, PendingView, PlayerView } from "./protocol";

/**
 * サーバーの内部状態から、その席に見せてよい情報だけを取り出す。
 *
 * 伏せカードの発売日と山札の中身は**絶対に**含めない。
 * 含めるとブラウザの開発者ツールから答えが読めてしまう。
 */
export function toClientView(
  state: GameState,
  options: {
    code: string;
    youId: string;
    playerIds: string[];
    connected: Set<string>;
  },
): ClientView {
  const { code, youId, playerIds, connected } = options;

  const players: PlayerView[] = state.players.map((p, i) => ({
    id: playerIds[i] ?? `seat-${i}`,
    name: p.name,
    timeline: p.timeline,
    tokens: p.tokens,
    lives: p.lives,
    correctCount: p.correctCount,
    connected: connected.has(playerIds[i] ?? ""),
  }));

  const pending: PendingView | null = state.pending
    ? {
        id: state.pending.id,
        title: state.pending.title,
        platform: state.pending.platform,
        fame: state.pending.fame,
        series: state.pending.series,
      }
    : null;

  const winnerIndex = state.winner ? state.players.indexOf(state.winner) : -1;

  return {
    code,
    youId,
    phase: state.phase,
    config: state.config,
    players,
    turn: state.turn,
    pending,
    result: state.result,
    deckCount: state.deck.length,
    discardCount: state.discard.length,
    winnerId: winnerIndex >= 0 ? playerIds[winnerIndex] ?? null : null,
    lives: state.lives,
    maxLives: state.maxLives,
    mistakes: state.mistakes,
    outcome: state.outcome,
    log: state.log,
  };
}
