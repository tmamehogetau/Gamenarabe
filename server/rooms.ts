import { randomUUID } from "node:crypto";
import { initialState, reduce, shuffle } from "../src/game/game";
import { filterByTiers } from "../src/deck/loadDeck";
import type { Card, FameTier, GameConfig, GameState } from "../src/game/types";
import type { ClientMessage, ServerMessage } from "./protocol";
import { toClientView } from "./view";

export const MAX_SEATS = 6;
const IDLE_MS = 1000 * 60 * 60 * 3;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export interface Connection {
  send(message: ServerMessage): void;
}

export interface Seat {
  playerId: string;
  name: string;
  token: string;
  conn: Connection | null;
}

export class RoomError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function sanitizeName(input: unknown): string {
  if (typeof input !== "string") return "プレイヤー";
  const cleaned = input.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 12);
  return cleaned.length > 0 ? cleaned : "プレイヤー";
}

function sanitizeConfig(raw: unknown): Omit<GameConfig, "playerNames"> {
  const input = (raw ?? {}) as Partial<GameConfig>;
  const mode = input.mode === "coop" ? "coop" : input.mode === "survival" ? "survival" : "versus";
  const rawTarget = Number(input.targetCards ?? 10);
  // 協力モードのみ 0（エンドレス）を許可し、上限も長丁場に対応させる
  const maxTarget = mode === "coop" ? 50 : 20;
  const targetCards =
    mode === "survival"
      ? 0
      : mode === "coop" && rawTarget === 0
        ? 0
        : Math.min(maxTarget, Math.max(3, Math.round(rawTarget) || 10));
  const tiers = Array.isArray(input.tiers)
    ? ([...new Set(input.tiers.filter((t): t is FameTier => t === 1 || t === 2 || t === 3))] as FameTier[])
    : ([3, 2] as FameTier[]);
  const maxLives =
    mode === "coop" || mode === "survival"
      ? Math.min(10, Math.max(1, Math.round(Number(input.maxLives ?? 3)) || 3))
      : undefined;
  const boardSize =
    mode === "survival" ? Math.min(10, Math.max(3, Math.round(Number(input.boardSize ?? 5)) || 5)) : undefined;
  return {
    mode,
    targetCards,
    tiers: tiers.length ? tiers : [3, 2],
    tokensEnabled: input.tokensEnabled !== false,
    maxLives,
    boardSize,
  };
}

export class Room {
  readonly code: string;
  readonly seats: (Seat | null)[] = Array.from({ length: MAX_SEATS }, () => null);
  state: GameState | null = null;
  /** 開始時にシャッフルされたプレイ順（席番号の配列）。未開始時は空。 */
  turnOrder: number[] = [];
  hostSeat = 0;
  lastActivity = Date.now();

  constructor(
    code: string,
    private readonly deck: Card[],
  ) {
    this.code = code;
  }

  players(): { seat: number; seatInfo: Seat }[] {
    return this.seats.flatMap((seatInfo, seat) => (seatInfo ? [{ seat, seatInfo }] : []));
  }

  /** 開始後はシャッフルされたプレイ順、開始前は着席順で返す。 */
  orderedPlayers(): { seat: number; seatInfo: Seat }[] {
    if (this.turnOrder.length === 0) return this.players();
    return this.turnOrder.flatMap((seat) => {
      const seatInfo = this.seats[seat];
      return seatInfo ? [{ seat, seatInfo }] : [];
    });
  }

  /** 現在の手番の席番号を返す（未開始時は null）。 */
  currentTurnSeat(): number | null {
    if (!this.state) return null;
    return this.orderedPlayers()[this.state.turn]?.seat ?? null;
  }

  get started(): boolean {
    return this.state !== null;
  }

  takeSeat(name: string): { seat: number; seatInfo: Seat } {
    const index = this.seats.findIndex((s) => s === null);
    if (index < 0) throw new RoomError("room_full", "この部屋は満員です（6人まで）");
    const seatInfo: Seat = { playerId: randomUUID(), name: sanitizeName(name), token: randomUUID(), conn: null };
    this.seats[index] = seatInfo;
    if (this.players().length === 1) this.hostSeat = index;
    return { seat: index, seatInfo };
  }

  resume(playerId: string, token: string): number {
    const seat = this.seats.findIndex((s) => s !== null && s.playerId === playerId && s.token === token);
    if (seat < 0) throw new RoomError("bad_token", "この部屋には戻れません");
    return seat;
  }

  start(raw: unknown, rand: () => number = Math.random): void {
    const seated = this.players();
    if (seated.length < 2) throw new RoomError("not_enough_players", "2人以上で開始できます");
    // 毎試合プレイ順をランダムにする（部屋主が常に先手にならないように）
    const ordered = shuffle(seated, rand);
    this.turnOrder = ordered.map(({ seat }) => seat);
    const config: GameConfig = { ...sanitizeConfig(raw), playerNames: ordered.map(({ seatInfo }) => seatInfo.name) };
    const pool = filterByTiers(this.deck, config.tiers);
    const minCards =
      config.mode === "survival"
        ? (config.boardSize ?? 5) + 5
        : config.mode === "coop"
          ? Math.max(config.targetCards, 5) + 1
          : ordered.length * 2 + config.targetCards;
    if (pool.length < minCards) {
      throw new RoomError("deck_too_small", "この難易度ではカードが足りません。難易度を上げてください");
    }
    const started = reduce(initialState(), { type: "start", config, deck: pool, rand });
    const orderLabel = ordered.map(({ seatInfo }) => seatInfo.name).join(" → ");
    this.state = {
      ...started,
      log: [`プレイ順: ${orderLabel}`, ...started.log].slice(0, 30),
    };
    this.lastActivity = Date.now();
    this.broadcast();
  }

  /** 手番の席だけが操作できる。それ以外は弾く。 */
  act(seat: number, message: ClientMessage): void {
    const state = this.state;
    if (!state) throw new RoomError("not_started", "まだ対戦が始まっていません");
    const turnSeat = this.currentTurnSeat();
    if (turnSeat !== seat) throw new RoomError("not_your_turn", "手番ではありません");

    let next: GameState;
    switch (message.t) {
      case "place":
        if (!Number.isInteger(message.slot)) throw new RoomError("bad_slot", "位置が不正です");
        next = reduce(state, { type: "place", slot: message.slot });
        break;
      case "skip":
        next = reduce(state, { type: "skip" });
        break;
      case "refreshBoard":
        next = reduce(state, { type: "refreshBoard" });
        break;
      case "next":
        next = reduce(state, { type: "next" });
        break;
      default:
        throw new RoomError("unknown_action", "不明な操作です");
    }
    if (next === state) throw new RoomError("rejected", "その操作は今はできません");
    this.state = next;
    this.lastActivity = Date.now();
    this.broadcast();
  }

  playerIds(): string[] {
    return this.orderedPlayers().map(({ seatInfo }) => seatInfo.playerId);
  }

  connectedIds(): Set<string> {
    return new Set(this.players().filter(({ seatInfo }) => seatInfo.conn).map(({ seatInfo }) => seatInfo.playerId));
  }

  lobby(): ServerMessage {
    return {
      t: "lobby",
      code: this.code,
      hostId: this.seats[this.hostSeat]?.playerId ?? "",
      started: this.started,
      seats: this.players().map(({ seat, seatInfo }) => ({
        seat,
        playerId: seatInfo.playerId,
        name: seatInfo.name,
        connected: seatInfo.conn !== null,
        host: seat === this.hostSeat,
      })),
    };
  }

  broadcast(): void {
    const lobby = this.lobby();
    const playerIds = this.playerIds();
    const connected = this.connectedIds();
    for (const { seatInfo } of this.players()) {
      if (!seatInfo.conn) continue;
      seatInfo.conn.send(lobby);
      if (this.state) {
        seatInfo.conn.send({
          t: "state",
          view: toClientView(this.state, {
            code: this.code,
            youId: seatInfo.playerId,
            playerIds,
            connected,
          }),
        });
      }
    }
  }
}

function newCode(): string {
  let code = "";
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  constructor(private readonly deck: Card[]) {}

  create(): Room {
    let code = newCode();
    while (this.rooms.has(code)) code = newCode();
    const room = new Room(code, this.deck);
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | null {
    return this.rooms.get(code.toUpperCase()) ?? null;
  }

  remove(code: string): void {
    this.rooms.delete(code);
  }

  sweep(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      const alive = room.players().some(({ seatInfo }) => seatInfo.conn !== null);
      if (!alive && now - room.lastActivity > IDLE_MS) this.remove(code);
    }
  }

  get size(): number {
    return this.rooms.size;
  }
}

