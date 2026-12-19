import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClientView, SeatPublic, ServerMessage } from "../../server/protocol";
import { connect, type Net, type NetStatus } from "../net/socket";
import OnlineGame from "./OnlineGame";
import SoloMode from "./SoloMode";
import type { GameMode } from "../game/types";

const IDENTITY_KEY = "htster.online.v1";
const NAME_KEY = "htster.name.v1";

type Identity = { code: string; playerId: string; token: string };

function loadIdentity(): Identity | null {
  try {
    const raw = sessionStorage.getItem(IDENTITY_KEY);
    return raw ? (JSON.parse(raw) as Identity) : null;
  } catch {
    return null;
  }
}

export default function OnlineApp({ onExit }: { onExit?: () => void }) {
  const [status, setStatus] = useState<NetStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [lobby, setLobby] = useState<{ code: string; hostId: string; started: boolean; seats: SeatPublic[] } | null>(null);
  const [view, setView] = useState<ClientView | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(() => loadIdentity());
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
  const [joinCode, setJoinCode] = useState(() => new URLSearchParams(location.search).get("room") ?? "");
  const [waiting, setWaiting] = useState(false);
  const [solo, setSolo] = useState(false);
  const [stats, setStats] = useState<{ cards: number; tiers: { S: number; A: number; B: number } } | null>(null);
  const netRef = useRef<Net | null>(null);
  const identityRef = useRef<Identity | null>(identity);

  identityRef.current = identity;

  const onMessage = useCallback((message: ServerMessage) => {
    if (message.t === "welcome") {
      const next = { code: message.code, playerId: message.playerId, token: message.token };
      setIdentity(next);
      identityRef.current = next;
      sessionStorage.setItem(IDENTITY_KEY, JSON.stringify(next));
      setWaiting(false);
      setError(null);
      const url = new URL(location.href);
      url.searchParams.set("room", message.code);
      history.replaceState(null, "", url);
      return;
    }
    if (message.t === "lobby") {
      setLobby({ code: message.code, hostId: message.hostId, started: message.started, seats: message.seats });
      return;
    }
    if (message.t === "state") {
      setView(message.view);
      return;
    }
    if (message.t === "error") {
      setWaiting(false);
      setError(message.message);
    }
  }, []);

  // ロビーに出す本数はサーバーのデッキから取る（画面に固定値を書かない）
  useEffect(() => {
    let alive = true;
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (alive && typeof json?.cards === "number" && json?.tiers) setStats({ cards: json.cards, tiers: json.tiers });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const net = connect({
      onStatus: setStatus,
      onMessage,
      onOpen: () => {
        const saved = identityRef.current;
        if (saved) net.send({ t: "resume", code: saved.code, playerId: saved.playerId, token: saved.token });
      },
    });
    netRef.current = net;
    return () => net.close();
  }, [onMessage]);

  const send = useCallback((message: Parameters<Net["send"]>[0]) => {
    netRef.current?.send(message);
  }, []);

  const me = useMemo(() => lobby?.seats.find((s) => s.playerId === identity?.playerId) ?? null, [lobby, identity]);

  const create = () => {
    setError(null);
    setWaiting(true);
    localStorage.setItem(NAME_KEY, name);
    send({ t: "hello", name: name || "プレイヤー" });
  };

  const join = () => {
    setError(null);
    setWaiting(true);
    localStorage.setItem(NAME_KEY, name);
    send({ t: "hello", name: name || "プレイヤー", code: joinCode.trim().toUpperCase() });
  };

  const leaveRoom = () => {
    send({ t: "leave" });
    sessionStorage.removeItem(IDENTITY_KEY);
    setIdentity(null);
    setLobby(null);
    setView(null);
    const url = new URL(location.href);
    url.searchParams.delete("room");
    history.replaceState(null, "", url);
  };

  if (solo && !lobby) {
    return <SoloMode playerName={name} onBack={() => setSolo(false)} />;
  }

  if (!lobby) {
    return (
      <div className="entry">
        <header className="entry__hero">
          <div className="entry__title-row">
            <span className="entry__eyebrow">CHRONOLOGICAL GAME QUIZ</span>
            <span className="conn-badge">
              <span className={`dot dot--${status}`} />
              {status === "open" ? "サーバー接続中" : status === "connecting" ? "接続しています…" : "再接続中…"}
            </span>
          </div>
          <h1>発売日ならべ</h1>
          <p className="entry__lead">
            1983〜2026年のゲーム・主要ハード本体{" "}
            <b>{stats ? `${stats.cards.toLocaleString("ja-JP")}本` : "約31,000本"}</b>{" "}
            から出題。お題が発売された日を予想して、手元のタイムラインの正しい位置へ差し込んでいくオンライン対戦クイズです。
          </p>
        </header>

        {error && <p className="error error--banner">{error}</p>}

        <section className="panel entry__profile">
          <label className="entry__name-field">
            <span className="field-label">プレイヤー名</span>
            <input
              className="text"
              value={name}
              maxLength={12}
              placeholder="名前を入力（未入力なら「プレイヤー」）"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </section>

        <div className="entry__grid entry__grid--3">
          <section className="panel entry__card">
            <div className="entry__card-body">
              <span className="entry__step">SOLO CHALLENGE</span>
              <h2>1人で遊ぶ（ソロ）</h2>
              <p className="muted">
                部屋を作らず今すぐスタート。ライフ制で目標枚数クリアやエンドレス自己ベストに挑戦できます。
              </p>
            </div>
            <button
              type="button"
              className="primary"
              onClick={() => {
                localStorage.setItem(NAME_KEY, name);
                setSolo(true);
              }}
            >
              ソロで遊ぶ
            </button>
          </section>

          <section className="panel entry__card">
            <div className="entry__card-body">
              <span className="entry__step">HOST A ROOM</span>
              <h2>新しい部屋をつくる</h2>
              <p className="muted">
                4文字の部屋コードを発行します。友達にコードや招待URLを送って、2〜6人で対戦・協力できます。
              </p>
            </div>
            <button type="button" className="primary" disabled={status !== "open" || waiting} onClick={create}>
              新しい部屋を作る
            </button>
          </section>

          <section className="panel entry__card">
            <div className="entry__card-body">
              <span className="entry__step">JOIN WITH CODE</span>
              <h2>コードで部屋に入る</h2>
              <p className="muted">部屋主から共有された4文字のコードを入力して参加します。</p>
              <div className="join">
                <input
                  className="text text--code"
                  value={joinCode}
                  maxLength={4}
                  placeholder="ABCD"
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && status === "open" && !waiting && joinCode.trim().length === 4) {
                      join();
                    }
                  }}
                />
                <button
                  type="button"
                  className="primary join__btn"
                  disabled={status !== "open" || waiting || joinCode.trim().length !== 4}
                  onClick={join}
                >
                  参加する
                </button>
              </div>
            </div>
          </section>
        </div>

        <footer className="entry__rules">
          <div className="rule-item">
            <b>1. お題を見る</b>
            <span>タイトル（後発ハード版は末尾に機種名、ハード本体はバッジ付き）だけが表示され、発売日は伏せられています。</span>
          </div>
          <div className="rule-item">
            <b>2. 位置を選ぶ</b>
            <span>自分のタイムラインの「前・間・後」のどこに入るかを予想して配置します。</span>
          </div>
          <div className="rule-item">
            <b>3. 目標枚数で勝利</b>
            <span>正解すればカード獲得。間違えると★トークンが1枚もらえます。先に目標枚数を並べた人の勝ち！</span>
          </div>
        </footer>

        {onExit && (
          <button type="button" className="link" onClick={onExit}>
            ← 1台で遊ぶに戻る
          </button>
        )}
      </div>
    );
  }

  if (!view || view.phase === "setup") {
    return (
      <Lobby
        stats={stats}
        lobby={lobby}
        myId={identity?.playerId ?? ""}
        isHost={me ? lobby.hostId === me.playerId : false}
        onStart={(config) => send({ t: "start", config })}
        onLeave={leaveRoom}
        error={error}
      />
    );
  }

  return (
    <OnlineGame
      view={view}
      status={status}
      error={error}
      onPlace={(slot) => send({ t: "place", slot })}
      onSkip={() => send({ t: "skip" })}
      onRefreshBoard={() => send({ t: "refreshBoard" })}
      onNext={() => send({ t: "next" })}
      onLeave={leaveRoom}
      onRestart={() => {
        leaveRoom();
        onExit?.();
      }}
    />
  );
}

function Lobby({
  stats,
  lobby,
  myId,
  isHost,
  onStart,
  onLeave,
  error,
}: {
  stats: { cards: number; tiers: { S: number; A: number; B: number } } | null;
  lobby: { code: string; seats: SeatPublic[] };
  myId: string;
  isHost: boolean;
  onStart: (config: {
    mode: GameMode;
    targetCards: number;
    tiers: [1 | 2 | 3, ...(1 | 2 | 3)[]];
    tokensEnabled: boolean;
    maxLives?: number;
    boardSize?: number;
  }) => void;
  onLeave: () => void;
  error: string | null;
}) {
  const [mode, setMode] = useState<GameMode>("versus");
  const [targetCards, setTargetCards] = useState(10);
  const [maxLives, setMaxLives] = useState(5);
  const [boardSize, setBoardSize] = useState(5);
  const [difficulty, setDifficulty] = useState(1);
  const [tokensEnabled, setTokensEnabled] = useState(true);
  const [copied, setCopied] = useState<"link" | "code" | null>(null);

  const switchMode = (next: GameMode) => {
    setMode(next);
    if (next === "coop") {
      setTargetCards(15);
      setMaxLives(5);
    } else if (next === "survival") {
      setMaxLives(3);
    } else if (targetCards === 0 || targetCards > 15) {
      setTargetCards(10);
    }
  };

  const fmt = (n: number) => n.toLocaleString("ja-JP");
  const countOf = (tiers: (1 | 2 | 3)[]) => {
    if (!stats) return null;
    return tiers.reduce((sum, t) => sum + (t === 3 ? stats.tiers.S : t === 2 ? stats.tiers.A : stats.tiers.B), 0);
  };
  const TIERS: { label: string; sub: string; count: number | null; tiers: [1 | 2 | 3, ...(1 | 2 | 3)[]] }[] = [
    { label: "定番だけ", sub: "誰でも知ってる有名作＋主要ハード本体", count: countOf([3]), tiers: [3] },
    { label: "定番＋標準", sub: "定番に中堅タイトルも混ぜる", count: countOf([3, 2]), tiers: [3, 2] },
    { label: "全タイトル", sub: "マニア向け・リマスター・派生ハードも含む全部入り", count: countOf([3, 2, 1]), tiers: [3, 2, 1] },
  ];

  const link = `${location.origin}${location.pathname}?room=${lobby.code}`;

  const copyText = (text: string, kind: "link" | "code") => {
    void navigator.clipboard?.writeText(text);
    setCopied(kind);
    window.setTimeout(() => setCopied((prev) => (prev === kind ? null : prev)), 1800);
  };

  return (
    <div className="lobby">
      <header className="lobby__bar">
        <div>
          <span className="entry__eyebrow">WAITING LOBBY</span>
          <h1>対戦ロビー</h1>
        </div>
        <button type="button" className="ghost-btn" onClick={onLeave}>
          部屋を出る
        </button>
      </header>

      {error && <p className="error error--banner">{error}</p>}

      <div className="lobby__grid">
        <section className="panel lobby__left">
          <div className="code-card">
            <span className="field-label">ROOM CODE</span>
            <div className="code-card__row">
              <strong className="room-code">{lobby.code}</strong>
              <div className="code-card__actions">
                <button type="button" className="ghost-btn ghost-btn--sm" onClick={() => copyText(lobby.code, "code")}>
                  {copied === "code" ? "✓ コードをコピーしました" : "コードをコピー"}
                </button>
                <button type="button" className="ghost-btn ghost-btn--sm" onClick={() => copyText(link, "link")}>
                  {copied === "link" ? "✓ 招待URLをコピーしました" : "招待URLをコピー"}
                </button>
              </div>
            </div>
            <p className="code-card__url muted">{link}</p>
          </div>

          <div className="lobby__members">
            <div className="lobby__members-head">
              <h2>参加メンバー</h2>
              <span className="muted">{lobby.seats.length} / 6 人</span>
            </div>
            <ul className="seats">
              {lobby.seats.map((seat, idx) => (
                <li key={seat.playerId} className={seat.connected ? "" : "seat--off"}>
                  <span className="seat__no">{idx + 1}</span>
                  <span className="seat__name">{seat.name}</span>
                  {seat.playerId === myId && <span className="badge badge--you">あなた</span>}
                  {seat.host && <span className="badge badge--host">部屋主</span>}
                  {!seat.connected && <span className="seat__off">切断中</span>}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="panel lobby__right">
          <h2>ルール設定</h2>

          <div className="setting-group">
            <span className="field-label">ゲームモード</span>
            <div className="chips">
              {[
                { m: "versus" as const, label: "対戦", tag: "各自のタイムラインで競争" },
                { m: "coop" as const, label: "協力", tag: "全員で1本の年表を完成" },
                { m: "survival" as const, label: "サバイバル", tag: "一定の場から入れ替え・生き残り" },
              ].map(({ m, label, tag }) => (
                <button
                  key={m}
                  type="button"
                  disabled={!isHost}
                  className={`chip${mode === m ? " chip--on" : ""}`}
                  onClick={() => switchMode(m)}
                >
                  <b>{label}</b>
                  <small>{tag}</small>
                </button>
              ))}
            </div>
          </div>

          {mode === "survival" ? (
            <>
              <div className="setting-group">
                <span className="field-label">場のカード枚数（常に一定）</span>
                <div className="chips">
                  {[
                    { n: 3, tag: "やさしめ" },
                    { n: 5, tag: "標準" },
                    { n: 7, tag: "むずかしめ" },
                  ].map(({ n, tag }) => (
                    <button
                      key={n}
                      type="button"
                      disabled={!isHost}
                      className={`chip${boardSize === n ? " chip--on" : ""}`}
                      onClick={() => setBoardSize(n)}
                    >
                      <b>{n}枚</b>
                      <small>{tag}</small>
                    </button>
                  ))}
                </div>
              </div>
              <div className="setting-group">
                <span className="field-label">各自のライフ（0で脱落）</span>
                <div className="chips">
                  {[
                    { n: 1, tag: "一発勝負" },
                    { n: 3, tag: "標準" },
                    { n: 5, tag: "長め" },
                  ].map(({ n, tag }) => (
                    <button
                      key={n}
                      type="button"
                      disabled={!isHost}
                      className={`chip${maxLives === n ? " chip--on" : ""}`}
                      onClick={() => setMaxLives(n)}
                    >
                      <b>♥×{n}</b>
                      <small>{tag}</small>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="setting-group">
              <span className="field-label">{mode === "coop" ? "クリア条件（並べる枚数）" : "勝利条件（並べる枚数）"}</span>
              <div className="chips">
                {(mode === "coop"
                  ? [
                      { n: 10, tag: "短め" },
                      { n: 15, tag: "標準" },
                      { n: 20, tag: "じっくり" },
                      { n: 30, tag: "大長編" },
                      { n: 0, tag: "限界まで" },
                    ]
                  : [
                      { n: 5, tag: "短め" },
                      { n: 7, tag: "標準" },
                      { n: 10, tag: "公式ルール" },
                      { n: 15, tag: "じっくり" },
                    ]
                ).map(({ n, tag }) => (
                  <button
                    key={n}
                    type="button"
                    disabled={!isHost}
                    className={`chip${targetCards === n ? " chip--on" : ""}`}
                    onClick={() => setTargetCards(n)}
                  >
                    <b>{n === 0 ? "エンドレス" : `${n}枚`}</b>
                    <small>{tag}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === "coop" && (
            <div className="setting-group">
              <span className="field-label">チームライフ（ミス許容数）</span>
              <div className="chips">
                {[
                  { n: 3, tag: "ハード" },
                  { n: 5, tag: "標準" },
                  { n: 7, tag: "やさしめ" },
                ].map(({ n, tag }) => (
                  <button
                    key={n}
                    type="button"
                    disabled={!isHost}
                    className={`chip${maxLives === n ? " chip--on" : ""}`}
                    onClick={() => setMaxLives(n)}
                  >
                    <b>♥×{n}</b>
                    <small>{tag}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="setting-group">
            <span className="field-label">出題デッキ（知名度フィルタ）</span>
            <div className="tier-list">
              {TIERS.map((t, i) => (
                <button
                  key={t.label}
                  type="button"
                  disabled={!isHost}
                  className={`tier-option${difficulty === i ? " tier-option--on" : ""}`}
                  onClick={() => setDifficulty(i)}
                >
                  <div className="tier-option__top">
                    <b>{t.label}</b>
                    <span className="tier-option__count">{t.count === null ? "—" : `${fmt(t.count)}本`}</span>
                  </div>
                  <small>{t.sub}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="setting-group">
            <label className="toggle">
              <input
                type="checkbox"
                disabled={!isHost}
                checked={tokensEnabled}
                onChange={(e) => setTokensEnabled(e.target.checked)}
              />
              <span>
                <b>★トークンを使う</b>
                <small className="toggle__sub">（★1でパスして引き直し）</small>
              </span>
            </label>
          </div>

          {isHost ? (
            <button
              type="button"
              className="primary lobby__start"
              disabled={lobby.seats.length < 2}
              onClick={() =>
                onStart({
                  mode,
                  targetCards: mode === "survival" ? 0 : targetCards,
                  tiers: TIERS[difficulty].tiers,
                  tokensEnabled,
                  maxLives: mode === "coop" || mode === "survival" ? maxLives : undefined,
                  boardSize: mode === "survival" ? boardSize : undefined,
                })
              }
            >
              {lobby.seats.length < 2 ? "2人以上そろうと開始できます（待機中…）" : "この設定でゲーム開始！"}
            </button>
          ) : (
            <div className="lobby__wait-box">
              部屋主が設定を選んで開始するのを待っています…
            </div>
          )}
        </section>
      </div>
    </div>
  );
}



