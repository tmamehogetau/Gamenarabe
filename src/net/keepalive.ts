const PING_MS = 5 * 60 * 1000;

/**
 * 無料プランのスリープ対策。
 *
 * Render の Free インスタンスは一定時間アクセスが無いと停止する。
 * 停止するとメモリ上の部屋ごと消えて対戦がリセットされるため、
 * 画面を開いている間は 5 分おきに `/api/keepalive` を叩いて起こしておく。
 *
 * タブが裏に回っている間は送らない（無駄なリクエストを避ける）。
 * 表に戻ってきたときは即座に 1 回送る。
 *
 * 戻り値は停止関数（React のクリーンアップ用）。
 */
export function startKeepalive(): () => void {
  let timer: number | null = null;
  let stopped = false;

  const ping = (): void => {
    if (stopped) return;
    if (document.visibilityState !== "visible") return;
    void fetch("/api/keepalive", { cache: "no-store", keepalive: true }).catch(() => {
      /* オフライン時は無視。次の周期で再試行される */
    });
  };

  const onVisibilityChange = (): void => {
    if (document.visibilityState === "visible") ping();
  };

  ping();
  timer = window.setInterval(ping, PING_MS);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    stopped = true;
    if (timer !== null) window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
