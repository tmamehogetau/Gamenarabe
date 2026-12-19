import { describe, expect, it } from "vitest";
import type { Card } from "../src/game/types";
import type { ServerMessage } from "./protocol";
import { Room, RoomError, RoomManager } from "./rooms";

const card = (id: number, date: string): Card => ({
  id,
  title: `G${id}`,
  platform: null,
  date,
  fame: 3,
  series: "test",
});

const deck = (n = 120) =>
  Array.from({ length: n }, (_, i) => card(i + 1, `19${String(60 + (i % 40)).padStart(2, "0")}-0${1 + (i % 9)}-1${i % 9}`));

function setup() {
  const manager = new RoomManager(deck());
  const room = manager.create();
  const a = room.takeSeat("あき");
  const b = room.takeSeat("ばん");
  return { manager, room, a, b };
}

const config = { targetCards: 5, tiers: [3] as const, tokensEnabled: true };

describe("Room", () => {
  it("4文字の部屋コードを発行し、作成者が部屋主になる", () => {
    const { room } = setup();
    expect(room.code).toMatch(/^[A-Z2-9]{4}$/);
    expect(room.hostSeat).toBe(0);
    expect(room.players()).toHaveLength(2);
  });

  it("最大6人まで入れる", () => {
    const { room } = setup();
    for (let i = 0; i < 4; i++) room.takeSeat(`p${i}`);
    expect(() => room.takeSeat("あふれる")).toThrow(RoomError);
  });

  it("2人未満では開始できない", () => {
    const manager = new RoomManager(deck());
    const room = manager.create();
    room.takeSeat("ひとり");
    expect(() => room.start(config)).toThrow(/2人以上/);
  });

  it("開始すると各プレイヤーに起点カードと手番が配られる", () => {
    const { room } = setup();
    room.start({ ...config, tiers: [3] });
    expect(room.started).toBe(true);
    expect(room.state?.players.map((p) => p.timeline.length)).toEqual([1, 1]);
    expect(room.state?.pending).not.toBeNull();
  });

  it("手番でない席の操作は拒否される", () => {
    const { room, a, b } = setup();
    room.start({ ...config, tiers: [3] });
    const turnSeat = room.currentTurnSeat()!;
    const otherSeat = turnSeat === a.seat ? b.seat : a.seat;
    expect(() => room.act(otherSeat, { t: "place", slot: 0 })).toThrow(/手番では/);
    expect(() => room.act(turnSeat, { t: "place", slot: 0 })).not.toThrow();
  });

  it("開始前の操作は拒否される", () => {
    const { room, a } = setup();
    expect(() => room.act(a.seat, { t: "place", slot: 0 })).toThrow(/まだ対戦が始まって/);
  });

  it("トークン無効ならスキップは状態を変えない", () => {
    const { room } = setup();
    room.start({ targetCards: 5, tiers: [3], tokensEnabled: false });
    const turnSeat = room.currentTurnSeat()!;
    const before = room.state!.pending?.id;
    expect(() => room.act(turnSeat, { t: "skip" })).toThrow(/今はできません/);
    expect(room.state!.pending?.id).toBe(before);
  });

  it("トークンで再接続すると同じ席に戻れる", () => {
    const { room, a } = setup();
    expect(room.resume(a.seatInfo.playerId, a.seatInfo.token)).toBe(a.seat);
    expect(() => room.resume(a.seatInfo.playerId, "でたらめ")).toThrow(/戻れません/);
  });

  it("ロビーには部屋主と接続状態が載る", () => {
    const { room, a } = setup();
    const lobby = room.lobby();
    if (lobby.t !== "lobby") throw new Error("lobby message expected");
    expect(lobby.seats).toHaveLength(2);
    expect(lobby.seats[0].host).toBe(true);
    expect(lobby.seats[0].playerId).toBe(a.seatInfo.playerId);
    expect(lobby.seats.every((s) => !s.connected)).toBe(true);
  });

  it("捨て札と山札の合計は減り続ける（無限増殖しない）", () => {
    const { room } = setup();
    room.start({ ...config, tiers: [3] });
    const total = () => (room.state?.deck.length ?? 0) + (room.state?.discard.length ?? 0);
    const before = total();
    let draws = 0;
    for (let i = 0; i < 12; i++) {
      const state = room.state!;
      const seat = room.currentTurnSeat()!;
      if (state.phase === "revealed") {
        room.act(seat, { t: "next" });
        draws += 1;
        continue;
      }
      if (state.phase !== "placing" || !state.pending) break;
      const pending = state.pending;
      const player = state.players[state.turn];
      const slot = pending.date < player.timeline[0].date ? 0 : 1;
      room.act(seat, { t: "place", slot });
      draws += 1;
    }
    expect(draws).toBeGreaterThan(0);
    expect(total()).toBeLessThanOrEqual(before);
  });
});

describe("RoomManager", () => {
  it("コードで部屋を引き当てられる（大文字小文字は無視）", () => {
    const manager = new RoomManager(deck());
    const room = manager.create();
    expect(manager.get(room.code.toLowerCase())).toBe(room);
    expect(manager.get("ZZZZ")).toBeNull();
  });

  it("誰も繋がっていない部屋は時間が経つと掃除される", () => {
    const manager = new RoomManager(deck());
    const room = manager.create();
    room.lastActivity = Date.now() - 1000 * 60 * 60 * 4;
    manager.sweep();
    expect(manager.size).toBe(0);
  });

  it("協力モード（エンドレス含む）で部屋を開始でき、ライフ情報が配信される", () => {
    const room = new Room("COOP", deck());
    const sentA: ServerMessage[] = [];
    const sentB: ServerMessage[] = [];
    room.takeSeat("あき").seatInfo.conn = { send: (m) => sentA.push(m) };
    room.takeSeat("ばん").seatInfo.conn = { send: (m) => sentB.push(m) };
    room.start({ mode: "coop", targetCards: 0, tiers: [3], tokensEnabled: true, maxLives: 5 });

    const stateMsg = [...sentA].reverse().find((m) => m.t === "state");
    expect(stateMsg?.t).toBe("state");
    if (stateMsg?.t === "state") {
      expect(stateMsg.view.config.mode).toBe("coop");
      expect(stateMsg.view.config.targetCards).toBe(0);
      expect(stateMsg.view.lives).toBe(5);
      expect(stateMsg.view.maxLives).toBe(5);
      expect(stateMsg.view.players[0].timeline).toEqual(stateMsg.view.players[1].timeline);
    }
  });

  it("開始時にプレイ順がシャッフルされ、手番席とプレイヤーIDの対応が一致する", () => {
    const { room, a, b } = setup();
    // rand=0 固定だと Fisher-Yates で [a, b] -> [b, a] に反転する
    room.start({ ...config, tiers: [3] }, () => 0);
    expect(room.turnOrder).toEqual([b.seat, a.seat]);
    expect(room.currentTurnSeat()).toBe(b.seat);
    expect(room.playerIds()).toEqual([b.seatInfo.playerId, a.seatInfo.playerId]);
    expect(room.state?.players.map((p) => p.name)).toEqual(["ばん", "あき"]);
  });

  it("サバイバルモードで開始でき、場の総取っ替えアクションが実行できる", () => {
    const { room } = setup();
    room.start({ mode: "survival", targetCards: 0, boardSize: 5, maxLives: 3, tiers: [3], tokensEnabled: true });
    expect(room.state?.config.mode).toBe("survival");
    expect(room.state?.players[0].timeline).toHaveLength(5);
    expect(room.state?.players[0].lives).toBe(3);

    const turnSeat = room.currentTurnSeat()!;
    const beforeBoard = room.state!.players[0].timeline.map((c) => c.id);
    room.act(turnSeat, { t: "refreshBoard" });
    expect(room.state!.players[0].timeline).toHaveLength(5);
    expect(room.state!.players[0].timeline.map((c) => c.id)).not.toEqual(beforeBoard);
  });
});
