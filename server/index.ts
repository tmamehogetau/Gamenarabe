import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { parseDeck, type DeckFile } from "../src/deck/deck";
import type { Card } from "../src/game/types";
import type { ClientMessage, ServerMessage } from "./protocol";
import { RoomManager, RoomError, type Connection, type Room } from "./rooms";

const PORT = Number(process.env.PORT ?? 8150);

/** バンドル後の server/dist/index.js からも、ソース実行の server/index.ts からも repo 直下を見つける。 */
function findRoot(start: string): string {
  for (const rel of ["..", "../..", "../../.."]) {
    const dir = resolve(start, rel);
    if (existsSync(resolve(dir, "package.json"))) return dir;
  }
  return resolve(start, "../..");
}

const ROOT = findRoot(import.meta.dirname);
const WEB_DIST = resolve(ROOT, "dist");
const HEARTBEAT_MS = 30_000;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

async function loadCards(): Promise<Card[]> {
  const candidates = [resolve(WEB_DIST, "deck.json"), resolve(ROOT, "public", "deck.json")];
  for (const file of candidates) {
    try {
      const json = JSON.parse(await readFile(file, "utf8")) as DeckFile;
      return parseDeck(json).cards;
    } catch {
      /* 次の候補へ */
    }
  }
  throw new Error("deck.json が見つかりません。先に npm run data:deck を実行してください。");
}

async function serveStatic(pathname: string, res: ServerResponse): Promise<void> {
  const rel = pathname === "/" ? "/index.html" : pathname;
  const filePath = resolve(WEB_DIST, "." + rel);
  if (!filePath.startsWith(WEB_DIST + sep)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  try {
    const data = await readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] ?? "application/octet-stream",
      "cache-control": extname(filePath) === ".html" ? "no-store" : "public, max-age=3600",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end("<h1>ビルドが見つかりません</h1><p><code>npm run build</code> を実行してから開き直してください。</p>");
  }
}

async function main(): Promise<void> {
  const deck = await loadCards();
  // ロビーに出す「定番◯本」等の数字はデッキから数える（画面側で固定値を持たない）
  const tiers = {
    S: deck.filter((c) => c.fame === 3).length,
    A: deck.filter((c) => c.fame === 2).length,
    B: deck.filter((c) => c.fame === 1).length,
  };
  let keepalives = 0;
  const rooms = new RoomManager(deck);

  const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    if (url.pathname === "/api/health") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(
        JSON.stringify({
          ok: true,
          rooms: rooms.size,
          cards: deck.length,
          tiers,
          keepalives,
          uptime: Math.round(process.uptime()),
        }),
      );
      return;
    }

    if (url.pathname === "/api/keepalive") {
      keepalives += 1;
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store, max-age=0" });
      res.end("ok");
      return;
    }

    void serveStatic(decodeURIComponent(url.pathname), res);
  });

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket) => {
    let room: Room | null = null;
    let seat = -1;

    const send = (message: ServerMessage): void => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const connection: Connection = { send };
    const fail = (code: string, message: string): void => send({ t: "error", code, message });

    const join = (target: Room, seatIndex: number): void => {
      room = target;
      seat = seatIndex;
      target.broadcast();
    };

    /** いま座っている席を抜ける（開始前なら席を空け、対戦中なら切断扱い）。 */
    const leaveCurrent = (): void => {
      if (!room) return;
      const current = room;
      const seatInfo = current.seats[seat];
      if (seatInfo && !current.started) {
        current.seats[seat] = null;
        const remaining = current.players();
        if (remaining.length === 0) {
          rooms.remove(current.code);
        } else {
          if (current.hostSeat === seat) current.hostSeat = remaining[0].seat;
          current.broadcast();
        }
      } else if (seatInfo) {
        seatInfo.conn = null;
        current.broadcast();
      }
      room = null;
      seat = -1;
    };

    const handle = (message: ClientMessage): void => {
      switch (message.t) {
        case "hello": {
          // すでに席にいる場合は、作り直しとみなして抜けてから入り直す
          if (room) leaveCurrent();
          const target = message.code ? rooms.get(String(message.code)) : rooms.create();
          if (!target) throw new RoomError("room_not_found", "そのルームコードは見つかりません");
          if (target.started) throw new RoomError("already_started", "この部屋はすでに対戦中です");
          const { seat: seatIndex, seatInfo } = target.takeSeat(message.name);
          seatInfo.conn = connection;
          target.lastActivity = Date.now();
          send({ t: "welcome", code: target.code, playerId: seatInfo.playerId, token: seatInfo.token, seat: seatIndex });
          join(target, seatIndex);
          return;
        }

        case "resume": {
          if (room) throw new RoomError("already_joined", "すでに部屋に入っています");
          const target = rooms.get(String(message.code));
          if (!target) throw new RoomError("room_not_found", "そのルームは残っていません（サーバーが再起動した可能性があります）");
          const seatIndex = target.resume(String(message.playerId), String(message.token));
          const seatInfo = target.seats[seatIndex]!;
          // 同じ席に別の接続が残っている場合は、そちらに「追い出された」ことを伝える
          if (seatInfo.conn && seatInfo.conn !== connection) {
            seatInfo.conn.send({
              t: "error",
              code: "seat_taken",
              message: "別の画面で同じ席に入り直したため、この画面は操作できません。再読み込みしてください。",
            });
          }
          seatInfo.conn = connection;
          target.lastActivity = Date.now();
          send({ t: "welcome", code: target.code, playerId: seatInfo.playerId, token: seatInfo.token, seat: seatIndex });
          join(target, seatIndex);
          return;
        }

        case "start": {
          if (!room) throw new RoomError("no_session", "先に部屋へ入ってください");
          if (room.seats[room.hostSeat]?.conn !== connection) {
            throw new RoomError("not_host", "開始できるのは部屋主だけです");
          }
          room.start(message.config);
          room.broadcast();
          return;
        }

        case "place":
        case "skip":
        case "refreshBoard":
        case "next": {
          if (!room) throw new RoomError("no_session", "先に部屋へ入ってください");
          room.act(seat, message);
          return;
        }

        case "ping": {
          send({ t: "pong" });
          return;
        }

        case "leave": {
          leaveCurrent();
          return;
        }

        default:
          throw new RoomError("unknown_message", "不明なメッセージです");
      }
    };

    ws.on("message", (raw) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(String(raw)) as ClientMessage;
      } catch {
        fail("bad_json", "メッセージを解釈できませんでした");
        return;
      }
      try {
        handle(message);
      } catch (error) {
        if (error instanceof RoomError) fail(error.code, error.message);
        else {
          console.error("unhandled action error", error);
          fail("internal", "サーバー内部エラーが起きました");
        }
      }
    });

    // 無音で切られないためのハートビート
    const alive = ws as WebSocket & { isAlive?: boolean };
    alive.isAlive = true;
    ws.on("pong", () => {
      alive.isAlive = true;
    });

    ws.on("close", () => {
      if (!room) return;
      const seatInfo = room.seats[seat];
      if (seatInfo && seatInfo.conn === connection) {
        seatInfo.conn = null;
        room.lastActivity = Date.now();
        room.broadcast();
      }
      room = null;
      seat = -1;
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const alive = ws as WebSocket & { isAlive?: boolean };
      if (alive.isAlive === false) {
        ws.terminate();
        continue;
      }
      alive.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  setInterval(() => rooms.sweep(), 60_000).unref();

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`htster server: http://localhost:${PORT} (cards: ${deck.length})`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});


