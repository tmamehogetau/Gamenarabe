import type { ClientMessage, ServerMessage } from "../../server/protocol";

export type NetStatus = "connecting" | "open" | "closed";

export interface Net {
  send(message: ClientMessage): void;
  close(): void;
  isOpen(): boolean;
}

type Handlers = {
  onStatus(status: NetStatus): void;
  onMessage(message: ServerMessage): void;
  onOpen(): void;
};

const PING_MS = 25_000;

/** 同一オリジンの /ws に繋ぎ、切れたら自動で再接続する。 */
export function connect(handlers: Handlers): Net {
  let socket: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let retryTimer: number | null = null;
  let pingTimer: number | null = null;

  const stopPing = (): void => {
    if (pingTimer !== null) window.clearInterval(pingTimer);
    pingTimer = null;
  };

  const open = (): void => {
    if (closed) return;
    handlers.onStatus("connecting");
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${location.host}/ws`);
    socket = ws;

    ws.addEventListener("open", () => {
      attempt = 0;
      handlers.onStatus("open");
      stopPing();
      pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "ping" }));
      }, PING_MS);
      handlers.onOpen();
    });

    ws.addEventListener("message", (event) => {
      try {
        handlers.onMessage(JSON.parse(String(event.data)) as ServerMessage);
      } catch {
        /* 壊れたメッセージは無視 */
      }
    });

    ws.addEventListener("close", () => {
      stopPing();
      if (closed) return;
      handlers.onStatus("closed");
      attempt += 1;
      retryTimer = window.setTimeout(open, Math.min(1000 * attempt, 5000));
    });

    ws.addEventListener("error", () => ws.close());
  };

  open();

  return {
    send(message) {
      if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    isOpen() {
      return socket !== null && socket.readyState === WebSocket.OPEN;
    },
    close() {
      closed = true;
      stopPing();
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      socket?.close();
    },
  };
}
