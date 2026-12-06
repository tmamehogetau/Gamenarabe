export type FameTier = 1 | 2 | 3;

export type Card = {
  id: number;
  title: string;
  platform: string | null;
  /** ISO 形式 (YYYY-MM-DD)。文字列比較で日付順になる。 */
  date: string;
  fame: FameTier;
  series: string;
};

export type Player = {
  id: number;
  name: string;
  timeline: Card[];
  tokens: number;
};

export type Phase = "setup" | "placing" | "revealed" | "finished";

export type GameConfig = {
  playerNames: string[];
  /** 何枚並べたら勝ちか */
  targetCards: number;
  /** 使う難易度（1=マニア, 2=標準, 3=定番） */
  tiers: FameTier[];
  /** トークン（不正解でもらえるパス用）を使うか */
  tokensEnabled: boolean;
};

export type Result = {
  card: Card;
  slot: number;
  correct: boolean;
  validSlots: number[];
};

export type GameState = {
  phase: Phase;
  config: GameConfig;
  players: Player[];
  deck: Card[];
  discard: Card[];
  turn: number;
  pending: Card | null;
  result: Result | null;
  winner: Player | null;
  log: string[];
};

export const DEFAULT_CONFIG: GameConfig = {
  playerNames: ["プレイヤー1", "プレイヤー2"],
  targetCards: 10,
  tiers: [3, 2],
  tokensEnabled: true,
};

