import type { Card, FameTier, GameConfig, GameState } from "../src/game/types";

/** クライアントへ配る伏せカード。date は意図的に持たせない（めくるまで答えを送らない）。 */
export type PendingView = {
  id: number;
  title: string;
  platform: string | null;
  fame: FameTier;
  series: string;
};

export type PlayerView = {
  id: string;
  name: string;
  timeline: Card[];
  tokens: number;
  lives: number;
  correctCount: number;
  connected: boolean;
};

export type ResultView = {
  card: Card;
  slot: number;
  correct: boolean;
  validSlots: number[];
  removedCard?: Card;
};

export type ClientView = {
  code: string;
  youId: string;
  phase: GameState["phase"];
  config: GameConfig;
  players: PlayerView[];
  turn: number;
  pending: PendingView | null;
  result: ResultView | null;
  deckCount: number;
  discardCount: number;
  winnerId: string | null;
  lives: number;
  maxLives: number;
  mistakes: number;
  outcome: GameState["outcome"];
  log: string[];
};

export type SeatPublic = {
  seat: number;
  playerId: string;
  name: string;
  connected: boolean;
  host: boolean;
};

export type ServerMessage =
  | { t: "welcome"; code: string; playerId: string; token: string; seat: number }
  | { t: "lobby"; code: string; hostId: string; started: boolean; seats: SeatPublic[] }
  | { t: "state"; view: ClientView }
  | { t: "error"; code: string; message: string }
  | { t: "pong" };

export type ClientMessage =
  | { t: "hello"; name: string; code?: string }
  | { t: "resume"; code: string; playerId: string; token: string }
  | { t: "start"; config: Omit<GameConfig, "playerNames"> }
  | { t: "place"; slot: number }
  | { t: "skip" }
  | { t: "refreshBoard" }
  | { t: "next" }
  | { t: "ping" }
  | { t: "leave" };

