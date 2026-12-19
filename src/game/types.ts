export type FameTier = 1 | 2 | 3;

export type GameMode = "versus" | "coop" | "survival";

export type CoopOutcome = "clear" | "gameover" | null;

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
  /** サバイバル時の各自の残りライフ（対戦・協力時は 0） */
  lives: number;
  /** 累計正解数 */
  correctCount: number;
};

export type Phase = "setup" | "placing" | "revealed" | "finished";

export type GameConfig = {
  playerNames: string[];
  /** ゲームモード（省略時は対戦） */
  mode?: GameMode;
  /** 何枚並べたら勝ち／クリアか（協力・ソロで 0 はエンドレス） */
  targetCards: number;
  /** 使う難易度（1=マニア, 2=標準, 3=定番） */
  tiers: FameTier[];
  /** トークン（不正解でもらえるパス用）を使うか */
  tokensEnabled: boolean;
  /** 協力・ソロ・サバイバル時の最大ライフ（省略時は 3） */
  maxLives?: number;
  /** サバイバル時に場へ提示する一定枚数（省略時は 5） */
  boardSize?: number;
};

export type Result = {
  card: Card;
  slot: number;
  correct: boolean;
  validSlots: number[];
  /** サバイバル正解時に場からランダムに抜かれたカード */
  removedCard?: Card;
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
  /** 協力・ソロ時の残りライフ（対戦時は 0） */
  lives: number;
  /** 協力・ソロ時の最大ライフ（対戦時は 0） */
  maxLives: number;
  /** 協力・ソロ時の累計ミス回数 */
  mistakes: number;
  /** 協力・ソロ時の終了結果（clear / gameover） */
  outcome: CoopOutcome;
  log: string[];
};

export const DEFAULT_CONFIG: GameConfig = {
  playerNames: ["プレイヤー1", "プレイヤー2"],
  mode: "versus",
  targetCards: 10,
  tiers: [3, 2],
  tokensEnabled: true,
  maxLives: 3,
};

