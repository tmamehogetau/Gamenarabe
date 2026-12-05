import { useEffect } from "react";
import OnlineApp from "./ui/OnlineApp";
import { startKeepalive } from "./net/keepalive";

/**
 * 入口はオンライン対戦のみ。
 * 部屋を作る／コードで参加する画面から始まり、以降はすべてサーバーと WebSocket で進む。
 * （1台で回すローカル対戦の画面は src/ui/Setup.tsx などに残してあるが、ここからは繋いでいない）
 */
export default function App() {
  // 無料プランのスリープで部屋が消えないよう、開いている間は定期的に起こしておく
  useEffect(() => startKeepalive(), []);

  return (
    <div className="app">
      <OnlineApp />
    </div>
  );
}
