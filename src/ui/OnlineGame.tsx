import { useEffect } from "react";
import type { ClientView } from "../../server/protocol";
import { eraLabel, formatDate, formatNumeric, weekday } from "../game/timeline";
import type { Card } from "../game/types";
import GameCard from "./GameCard";

export type SoloMeta = {
  bestCards: number;
  bestUnit?: string;
  isNewBest: boolean;
  onReplay: () => void;
};

type Props = {
  view: ClientView;
  status: "connecting" | "open" | "closed";
  error?: string | null;
  soloMeta?: SoloMeta;
  onPlace: (slot: number) => void;
  onSkip: () => void;
  onRefreshBoard?: () => void;
  onNext: () => void;
  onLeave: () => void;
  onRestart: () => void;
};

/** 伏せカードは date を持たないので、表示用に空の日付で包む。 */
function asHiddenCard(pending: NonNullable<ClientView["pending"]>): Card {
  return { ...pending, date: "" };
}

function shortSlashDate(iso: string): string {
  return formatNumeric(iso).replaceAll(".", "/");
}

function slotRangeHint(prevDate: string | undefined, nextDate: string | undefined): string {
  if (!prevDate && !nextDate) return "最初の1枚として配置";
  if (!prevDate && nextDate) return `${shortSlashDate(nextDate)} より前`;
  if (prevDate && !nextDate) return `${shortSlashDate(prevDate)} より後`;
  if (prevDate === nextDate) return `${shortSlashDate(prevDate!)} と同日`;
  return `${shortSlashDate(prevDate!)} 〜 ${shortSlashDate(nextDate!)} の間`;
}

export default function OnlineGame({ view, status, error, soloMeta, onPlace, onSkip, onRefreshBoard, onNext, onLeave, onRestart }: Props) {
  const isCoop = view.config.mode === "coop";
  const isSurvival = view.config.mode === "survival";
  const isSharedBoard = isCoop || isSurvival;
  const isSolo = Boolean(soloMeta);
  const isEndless = isCoop && view.config.targetCards === 0;
  const current = view.players[view.turn];
  const me = view.players.find((p) => p.id === view.youId);
  const isMyTurn = current?.id === view.youId;
  const placed = view.phase === "revealed";
  const finished = view.phase === "finished";
  const winner = view.players.find((p) => p.id === view.winnerId) ?? null;
  const wrongSlot = placed && view.result && !view.result.correct ? view.result.validSlots[0] : null;

  // 右カラムは「自分（相手手番のとき）」を最上段に固定し、そのあと他プレイヤーを並べる
  const others = view.players
    .filter((p) => p.id !== current?.id)
    .sort((a, b) => (a.id === view.youId ? -1 : b.id === view.youId ? 1 : 0));

  const slotCount = (current?.timeline.length ?? 0) + 1;

  // PC向けキーボード操作: 数字キー(1..9, 0=10)で配置、Space/Enterで「次の人へ」
  useEffect(() => {
    if (!isMyTurn || finished) return;
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (!placed) {
        if (e.key >= "1" && e.key <= "9") {
          const idx = Number(e.key) - 1;
          if (idx < slotCount) {
            e.preventDefault();
            onPlace(idx);
          }
        } else if (e.key === "0" && slotCount >= 10) {
          e.preventDefault();
          onPlace(9);
        }
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [isMyTurn, placed, finished, slotCount, onPlace, onNext]);

  if (finished) {
    if (isSurvival) {
      const board = view.players[0]?.timeline ?? [];
      const bestUnit = soloMeta?.bestUnit ?? "問";
      const sortedPlayers = view.players
        .slice()
        .sort((a, b) => (b.lives !== a.lives ? b.lives - a.lives : b.correctCount - a.correctCount));
      return (
        <div className="game game--over">
          <header className="over__head">
            <p className="over__label">
              {isSolo ? "SURVIVAL FINISH" : "SURVIVAL WINNER"}
              {soloMeta?.isNewBest && <span className="badge badge--new-best">NEW BEST!</span>}
            </p>
            <h1>
              {isSolo
                ? `${me?.correctCount ?? 0}問 正解！`
                : winner
                  ? `${winner.name} の勝利！`
                  : "サバイバル終了"}
            </h1>
            <p className="muted">
              {isSolo ? (
                <>
                  場 {view.config.boardSize ?? board.length} 枚 ／ ミス <b>{view.mistakes}</b> 回 ／ 自己ベスト{" "}
                  <b>
                    {soloMeta?.bestCards ?? 0}
                    {bestUnit}
                  </b>
                </>
              ) : (
                <>最後まで生き残ったプレイヤーの勝ちです（場 {view.config.boardSize ?? board.length} 枚）</>
              )}
            </p>
          </header>

          {view.result && !view.result.correct && (
            <section className="panel over__last-miss">
              <span className="over__last-miss-tag">最後のカード（不正解）</span>
              <strong>{view.result.card.title}</strong>
              <span className="muted">
                {formatDate(view.result.card.date)}（{weekday(view.result.card.date)}）
              </span>
            </section>
          )}

          {!isSolo && (
            <div className="over__grid">
              {sortedPlayers.map((p) => (
                <section key={p.id} className={`over__col${p.id === view.winnerId ? " over__col--win" : ""}`}>
                  <div className="over__col-head">
                    <h2>
                      {p.name}
                      {p.id === view.youId && <span className="badge badge--you">あなた</span>}
                    </h2>
                    <span className="over__count">
                      {p.lives > 0 ? `♥×${p.lives}` : "脱落"} ／ <b>{p.correctCount}</b>問正解
                    </span>
                  </div>
                </section>
              ))}
            </div>
          )}

          <div className="over__grid over__grid--single">
            <section className="over__col">
              <div className="over__col-head">
                <h2>終了時の場</h2>
                <span className="over__count">{board.length} 枚</span>
              </div>
              <div className="other__cards">
                {board.map((card, i) => (
                  <GameCard key={`${card.id}-${i}`} card={card} showDate index={i + 1} />
                ))}
              </div>
            </section>
          </div>

          <div className="over__actions">
            {soloMeta && (
              <button type="button" className="primary primary--inline" onClick={soloMeta.onReplay}>
                もう1回遊ぶ
              </button>
            )}
            <button
              type="button"
              className={soloMeta ? "ghost-btn" : "primary primary--inline"}
              onClick={onRestart}
            >
              {isSolo ? "設定へ戻る" : "ロビーへ戻る"}
            </button>
          </div>
        </div>
      );
    }

    if (isCoop) {
      const sharedTimeline = view.players[0]?.timeline ?? [];
      const cleared = view.outcome === "clear";
      const label = cleared ? "CLEAR!" : isEndless ? "FINISH" : "GAME OVER";
      const headline = cleared
        ? isSolo
          ? "目標クリア！"
          : "協力クリア達成！"
        : isEndless
          ? `${sharedTimeline.length}枚 達成！`
          : "ライフが尽きました…";
      return (
        <div className="game game--over">
          <header className="over__head">
            <p className="over__label">
              {label}
              {soloMeta?.isNewBest && <span className="badge badge--new-best">NEW BEST!</span>}
            </p>
            <h1>{headline}</h1>
            <p className="muted">
              到達 <b>{sharedTimeline.length}</b> 枚 ／ ミス <b>{view.mistakes}</b> 回 ／ 残りライフ{" "}
              <b>
                {view.lives}/{view.maxLives}
              </b>
              {soloMeta && (
                <>
                  {" "}
                  ／ 自己ベスト <b>{soloMeta.bestCards}</b> 枚
                </>
              )}
            </p>
          </header>

          {!cleared && view.result && !view.result.correct && (
            <section className="panel over__last-miss">
              <span className="over__last-miss-tag">最後のカード（不正解）</span>
              <strong>{view.result.card.title}</strong>
              <span className="muted">
                {formatDate(view.result.card.date)}（{weekday(view.result.card.date)}）
              </span>
            </section>
          )}

          <div className="over__grid over__grid--single">
            <section className={`over__col${cleared ? " over__col--win" : ""}`}>
              <div className="over__col-head">
                <h2>{isSolo ? "完成したタイムライン" : "みんなのタイムライン"}</h2>
                <span className="over__count">
                  {isEndless ? `${sharedTimeline.length} 枚` : `${sharedTimeline.length} / ${view.config.targetCards} 枚`}
                </span>
              </div>
              <div className="other__cards">
                {sharedTimeline.map((card, i) => (
                  <GameCard key={`${card.id}-${i}`} card={card} showDate index={i + 1} tone={cleared ? "ok" : "default"} />
                ))}
              </div>
            </section>
          </div>

          <div className="over__actions">
            {soloMeta && (
              <button type="button" className="primary primary--inline" onClick={soloMeta.onReplay}>
                もう1回遊ぶ
              </button>
            )}
            <button
              type="button"
              className={soloMeta ? "ghost-btn" : "primary primary--inline"}
              onClick={onRestart}
            >
              {isSolo ? "設定へ戻る" : "ロビーへ戻る"}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="game game--over">
        <header className="over__head">
          <p className="over__label">FINISH</p>
          <h1>{winner ? `${winner.name} の勝利！` : "引き分け"}</h1>
          <p className="muted">
            {winner
              ? `目標の ${view.config.targetCards} 枚をすべて正しい時系列で並べ切りました`
              : "山札が尽きました"}
          </p>
        </header>
        <div className="over__grid">
          {view.players.map((p) => (
            <section key={p.id} className={`over__col${p.id === view.winnerId ? " over__col--win" : ""}`}>
              <div className="over__col-head">
                <h2>
                  {p.name}
                  {p.id === view.youId && <span className="badge badge--you">あなた</span>}
                </h2>
                <span className="over__count">
                  {p.timeline.length} / {view.config.targetCards} 枚
                </span>
              </div>
              <div className="other__cards">
                {p.timeline.map((card, i) => (
                  <GameCard
                    key={`${card.id}-${i}`}
                    card={card}
                    showDate
                    index={i + 1}
                    compact={p.id !== view.winnerId}
                    tone={p.id === view.winnerId ? "ok" : "default"}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
        <button type="button" className="primary primary--inline" onClick={onRestart}>
          ロビーへ戻る
        </button>
      </div>
    );
  }

  const timeline = current?.timeline ?? [];
  const nodes: React.ReactNode[] = [];
  if (current) {
    timeline.forEach((card, i) => {
      const prevDate = timeline[i - 1]?.date;
      const nextDate = card.date;
      nodes.push(
        <Slot
          key={`slot-${i}`}
          slot={i}
          interactive={isMyTurn && !placed}
          onPlace={onPlace}
          chosen={view.result?.slot === i}
          correct={Boolean(view.result?.correct && view.result.slot === i)}
          revealed={placed}
          rangeHint={slotRangeHint(prevDate, nextDate)}
          pendingTitle={view.pending?.title}
        />,
      );
      const isNew =
        placed && view.result?.correct && view.result.card.id === card.id && (isSurvival || i === view.result.slot);
      if (wrongSlot === i && view.result) {
        nodes.push(
          <div key={`ghost-${i}`} className="ghost">
            <span className="ghost__label">正解の位置はここでした</span>
            <GameCard card={view.result.card} showDate tone="ghost" />
          </div>,
        );
      }
      nodes.push(
        <GameCard key={`card-${card.id}-${i}`} card={card} showDate index={i + 1} tone={isNew ? "ok" : "default"} />,
      );
    });
    const lastPrev = timeline[timeline.length - 1]?.date;
    nodes.push(
      <Slot
        key={`slot-${timeline.length}`}
        slot={timeline.length}
        interactive={isMyTurn && !placed}
        onPlace={onPlace}
        chosen={view.result?.slot === timeline.length}
        correct={Boolean(view.result?.correct && view.result.slot === timeline.length)}
        revealed={placed}
        rangeHint={slotRangeHint(lastPrev, undefined)}
        pendingTitle={view.pending?.title}
      />,
    );
    if (wrongSlot === timeline.length && view.result) {
      nodes.push(
        <div key="ghost-tail" className="ghost">
          <span className="ghost__label">正解の位置はここでした</span>
          <GameCard card={view.result.card} showDate tone="ghost" />
        </div>,
      );
    }
  }

  return (
    <div className={`game${isMyTurn ? " game--my-turn" : ""}`}>
      <header className="topbar">
        <div className="topbar__left">
          {isSolo ? (
            <div className="room-pill room-pill--solo">
              <span className="room-pill__label">{isSurvival ? "SURVIVAL" : "SOLO"}</span>
              <strong className="room-pill__code">
                BEST {soloMeta?.bestCards ?? 0}
                {soloMeta?.bestUnit ?? "枚"}
              </strong>
            </div>
          ) : (
            <div className="room-pill">
              <span className={`dot dot--${status}`} />
              <span className="room-pill__label">{isSurvival ? "SURVIVAL" : isCoop ? "CO-OP" : "ROOM"}</span>
              <strong className="room-pill__code">{view.code}</strong>
            </div>
          )}
          <div className={`turn-banner${isMyTurn ? " turn-banner--mine" : ""}`}>
            <span className="turn-banner__badge">
              {isSolo
                ? isSurvival
                  ? "SURVIVAL"
                  : isEndless
                    ? "ENDLESS"
                    : "CHALLENGE"
                : isMyTurn
                  ? "YOUR TURN"
                  : "WAITING"}
            </span>
            <span className="turn-banner__text">
              {isMyTurn
                ? placed
                  ? "判定結果を確認して次へ進めてください"
                  : isSolo
                    ? "中央のタイムラインから入れる場所をクリック！"
                    : "あなたの手番です — 中央のタイムラインから入れる場所をクリック！"
                : `${current?.name ?? "—"} さんの手番です`}
            </span>
          </div>
        </div>

        {isSurvival && isSolo && me ? (
          <div className="coop-hud" aria-label="サバイバルステータス">
            <div className="coop-hud__stat">
              <span className="coop-hud__label">正解</span>
              <strong className="coop-hud__val">
                {me.correctCount}
                <small>問</small>
              </strong>
            </div>
            <div className="coop-hud__stat" aria-label={`残りライフ ${me.lives} / ${view.maxLives}`}>
              <span className="coop-hud__label">ライフ</span>
              <div className="hearts">
                {Array.from({ length: view.maxLives }, (_, i) => (
                  <span key={i} className={`heart${i < me.lives ? " heart--on" : ""}`}>
                    ♥
                  </span>
                ))}
              </div>
            </div>
            {view.config.tokensEnabled && (
              <div className="coop-hud__stat" aria-label={`ストック ${me.tokens}枚`}>
                <span className="coop-hud__label">★</span>
                <strong className="coop-hud__val">×{me.tokens}</strong>
              </div>
            )}
          </div>
        ) : isSurvival ? (
          <div className="scoreboard" role="list" aria-label="サバイバル状況">
            {view.players.map((p, idx) => {
              const active = idx === view.turn;
              const isYou = p.id === view.youId;
              const dead = p.lives <= 0;
              return (
                <div
                  key={p.id}
                  role="listitem"
                  className={`score-pill${active ? " score-pill--active" : ""}${isYou ? " score-pill--you" : ""}${dead ? " score-pill--dead" : ""}`}
                  title={p.connected ? "" : "切断中"}
                >
                  <div className="score-pill__top">
                    <span className="score-pill__name">
                      {active && <span className="score-pill__turn-dot" aria-hidden="true" />}
                      {p.name}
                      {isYou && <small className="score-pill__you">あなた</small>}
                    </span>
                    <span className="score-pill__num">
                      {dead ? <small className="seat__off">脱落</small> : <b>{p.correctCount}問</b>}
                    </span>
                  </div>
                  <div className="hearts hearts--sm" aria-label={`残りライフ ${p.lives} / ${view.maxLives}`}>
                    {Array.from({ length: view.maxLives }, (_, i) => (
                      <span key={i} className={`heart${i < p.lives ? " heart--on" : ""}`}>
                        ♥
                      </span>
                    ))}
                  </div>
                  {view.config.tokensEnabled && (
                    <div className="score-pill__tokens" aria-label={`ストック ${p.tokens}枚`}>
                      <span>★×{p.tokens}</span>
                      {!p.connected && <span className="seat__off">切断</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : isCoop ? (
          <div className="coop-hud" aria-label="協力モードステータス">
            <div className="coop-hud__stat">
              <span className="coop-hud__label">{isEndless ? "記録" : "進捗"}</span>
              <strong className="coop-hud__val">
                {timeline.length}
                {!isEndless && <small>/{view.config.targetCards}</small>}
                <small>枚</small>
              </strong>
            </div>
            <div className="coop-hud__stat" aria-label={`残りライフ ${view.lives} / ${view.maxLives}`}>
              <span className="coop-hud__label">ライフ</span>
              <div className="hearts">
                {Array.from({ length: view.maxLives }, (_, i) => (
                  <span key={i} className={`heart${i < view.lives ? " heart--on" : ""}`}>
                    ♥
                  </span>
                ))}
              </div>
            </div>
            {view.config.tokensEnabled && me && (
              <div className="coop-hud__stat" aria-label={`共有トークン ${me.tokens}枚`}>
                <span className="coop-hud__label">★</span>
                <strong className="coop-hud__val">×{me.tokens}</strong>
              </div>
            )}
            {!isSolo && (
              <div className="coop-members" role="list" aria-label="参加メンバー">
                {view.players.map((p, idx) => (
                  <span
                    key={p.id}
                    role="listitem"
                    className={`coop-member${idx === view.turn ? " coop-member--active" : ""}${!p.connected ? " coop-member--off" : ""}`}
                  >
                    {idx === view.turn && <span className="score-pill__turn-dot" aria-hidden="true" />}
                    {p.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="scoreboard" role="list" aria-label="スコアボード">
            {view.players.map((p, idx) => {
              const active = idx === view.turn;
              const isYou = p.id === view.youId;
              const pct = Math.min(100, Math.round((p.timeline.length / view.config.targetCards) * 100));
              return (
                <div
                  key={p.id}
                  role="listitem"
                  className={`score-pill${active ? " score-pill--active" : ""}${isYou ? " score-pill--you" : ""}`}
                  title={p.connected ? "" : "切断中"}
                >
                  <div className="score-pill__top">
                    <span className="score-pill__name">
                      {active && <span className="score-pill__turn-dot" aria-hidden="true" />}
                      {p.name}
                      {isYou && <small className="score-pill__you">あなた</small>}
                    </span>
                    <span className="score-pill__num">
                      <b>{p.timeline.length}</b>/{view.config.targetCards}
                    </span>
                  </div>
                  <div className="score-pill__bar">
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  {view.config.tokensEnabled && (
                    <div className="score-pill__tokens" aria-label={`トークン ${p.tokens}枚`}>
                      <span>★×{p.tokens}</span>
                      {!p.connected && <span className="seat__off">切断</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="topbar__right">
          <span className="deck-stat" title="山札の残り枚数">
            山札 <b>{view.deckCount.toLocaleString("ja-JP")}</b>
          </span>
          <button type="button" className="ghost-btn ghost-btn--sm" onClick={onLeave}>
            {isSolo ? "設定へ戻る" : "退出"}
          </button>
        </div>
      </header>

      {error && <p className="error error--banner">{error}</p>}

      <div className={`game__grid${isSharedBoard ? " game__grid--coop" : ""}`}>
        <aside className="game__side">
          {view.pending && (
            <section className={`spotlight${isMyTurn ? " spotlight--active" : ""}`}>
              <div className="spotlight__head">
                <span className="spotlight__tag">{isMyTurn ? "お題カード" : `${current?.name} さんのお題`}</span>
                <span className="spotlight__sub">いつ発売された？</span>
              </div>
              <GameCard card={asHiddenCard(view.pending)} showDate={false} tone="pending" />
              <p className="spotlight__guide">
                {isMyTurn ? (
                  <>
                    中央の <b>「ここに入れる」</b> をクリックするか、数字キー <kbd>1</kbd>〜
                    <kbd>{Math.min(slotCount, 9)}</kbd> で配置できます
                  </>
                ) : (
                  <>{current?.name} さんが入れる場所を選んでいます…</>
                )}
              </p>
            </section>
          )}

          {placed && view.result && (
            <section className={`verdict${view.result.correct ? " verdict--ok" : " verdict--bad"}`}>
              <div className="verdict__header">
                <span className="verdict__badge">{view.result.correct ? "CORRECT!" : "MISS..."}</span>
                <p className="verdict__title">{view.result.correct ? "正解！カード獲得" : "ざんねん！位置ちがい"}</p>
              </div>
              <div className="verdict__reveal">
                <p className="verdict__card-title">{view.result.card.title}</p>
                <p className="verdict__date">
                  {formatDate(view.result.card.date)}（{weekday(view.result.card.date)}）
                  <span className="verdict__era">{eraLabel(view.result.card.date)}</span>
                </p>
              </div>
              <p className="verdict__note">
                {view.result.correct
                  ? isSurvival
                    ? view.result.removedCard
                      ? `正解！代わりに「${view.result.removedCard.title}（${view.result.removedCard.date.slice(0, 4)}年）」が場から抜けました`
                      : "正解！場に加わりました"
                    : isCoop
                      ? isSolo
                        ? "タイムラインに加わりました"
                        : "みんなのタイムラインに加わりました"
                      : `${current?.name} さんのタイムラインに加わりました`
                  : `[${view.result.slot + 1}] に置きましたが、正解は [${view.result.validSlots[0] + 1}] の位置でした${
                      isSurvival
                        ? current && current.lives <= 0
                          ? "（ライフ0で脱落！）"
                          : `（残りライフ ${current?.lives ?? 0}）`
                        : isCoop
                          ? `（残りライフ ${view.lives}）`
                          : ""
                    }`}
              </p>
              {isMyTurn ? (
                <button type="button" className="primary verdict__next" onClick={onNext}>
                  {isSolo ? "次のカードへ" : "次の手番へ進む"} <kbd>Enter</kbd>
                </button>
              ) : (
                <p className="verdict__wait">{current?.name} さんが確認して次へ進めます…</p>
              )}
            </section>
          )}

          {view.config.tokensEnabled && me && (
            <section className="panel token-box">
              <div className="token-box__head">
                <h2>{isCoop && !isSolo ? "チームのトークン" : isSurvival ? "あなたのストック" : "あなたのトークン"}</h2>
                <div className="tokens" aria-label={`トークン ${me.tokens} / 5`}>
                  {Array.from({ length: 5 }, (_, i) => (
                    <span key={i} className={`token${i < me.tokens ? " token--on" : ""}`} />
                  ))}
                  <span className="tokens__count">{me.tokens} / 5</span>
                </div>
              </div>
              {isMyTurn && !placed ? (
                <div className="token-box__actions">
                  <button
                    type="button"
                    className="action-btn"
                    disabled={me.tokens < 1}
                    onClick={onSkip}
                    title="今のカードを捨てて別のカードを引き直します"
                  >
                    <span className="action-btn__title">{isSurvival ? "カードをチェンジ" : "パスして引き直す"}</span>
                    <span className="action-btn__cost">★1 消費</span>
                  </button>
                  {isSurvival && onRefreshBoard && (
                    <button
                      type="button"
                      className="action-btn"
                      disabled={me.tokens < 2}
                      onClick={onRefreshBoard}
                      title="場のカードをすべて捨てて、新しく引き直します"
                    >
                      <span className="action-btn__title">場のカード総取っ替え</span>
                      <span className="action-btn__cost">★2 消費</span>
                    </button>
                  )}
                </div>
              ) : (
                <p className="token-box__hint">
                  {isSurvival
                    ? "自分の手番で ★1: カードチェンジ / ★2: 場のカード総取っ替え（不正解で ★+1）"
                    : "自分の手番で ★1 を使ってパス（引き直し）ができます（不正解すると ★+1）"}
                </p>
              )}
            </section>
          )}

          {view.log.length > 0 && (
            <section className="panel panel--tight panel--log">
              <h2>直近のログ</h2>
              <ul className="log">
                {view.log.slice(0, 6).map((line, i) => (
                  <li key={i} className={i === 0 ? "log__latest" : undefined}>
                    {line}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>

        <main className="game__main">
          <div className="section-head">
            <h2 className="col-title">
              <span className="col-title__who">
                {isSurvival
                  ? "現在の場（共通タイムライン）"
                  : isSolo
                    ? "あなたのタイムライン"
                    : isCoop
                      ? "みんなのタイムライン"
                      : `${current?.name ?? "—"} のタイムライン`}
                {!isSharedBoard && isMyTurn && <span className="badge badge--you">あなた</span>}
              </span>
              <span className="col-title__count">
                <b>{current?.timeline.length ?? 0}</b>
                {!isEndless && !isSurvival && <> / {view.config.targetCards}</>} 枚
              </span>
            </h2>
            <span className="axis-hint">▲ 古い（過去） ─── 新しい（未来） ▼</span>
          </div>

          <section className="timeline" aria-label={isSharedBoard ? "共通タイムライン" : `${current?.name} の山`}>
            {nodes}
          </section>
        </main>

        {!isSharedBoard && (
          <aside className="game__others">
            <div className="section-head">
              <h2 className="col-title">
                <span>{isMyTurn ? "ほかのプレイヤーの山" : "あなた・他プレイヤーの山"}</span>
              </h2>
            </div>
            {others.length === 0 && <p className="muted">まだ他のプレイヤーがいません</p>}
            <div className="others-list">
              {others.map((p) => {
                const isYou = p.id === view.youId;
                return (
                  <div key={p.id} className={`other${isYou ? " other--you" : ""}`}>
                    <div className="other__head">
                      <span className="other__name">
                        <b>{p.name}</b>
                        {isYou && <span className="badge badge--you">あなたの山</span>}
                      </span>
                      <span className="other__stats">
                        {view.config.tokensEnabled && <span className="other__token">★{p.tokens}</span>}
                        <span className="other__count">
                          <b>{p.timeline.length}</b>/{view.config.targetCards}枚
                        </span>
                        {!p.connected && <span className="seat__off">切断中</span>}
                      </span>
                    </div>
                    <div className="other__cards">
                      {p.timeline.map((card, i) => (
                        <GameCard key={`${card.id}-${i}`} card={card} showDate compact index={i + 1} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

function Slot({
  slot,
  interactive,
  revealed,
  chosen,
  correct,
  rangeHint,
  pendingTitle,
  onPlace,
}: {
  slot: number;
  interactive: boolean;
  revealed: boolean;
  chosen: boolean;
  correct: boolean;
  rangeHint: string;
  pendingTitle?: string;
  onPlace: (slot: number) => void;
}) {
  const num = slot + 1;
  const keyLabel = num <= 9 ? String(num) : num === 10 ? "0" : null;

  if (interactive) {
    return (
      <button
        type="button"
        className="slot"
        onClick={() => onPlace(slot)}
        aria-label={`${num}番目に入れる（${rangeHint}）`}
      >
        <span className="slot__num">{keyLabel ?? num}</span>
        <span className="slot__body">
          <span className="slot__cta">ここに入れる</span>
          <span className="slot__range">{rangeHint}</span>
          {pendingTitle && <span className="slot__preview">「{pendingTitle}」をここへ配置</span>}
        </span>
        <span className="slot__arrow">＋ 配置</span>
      </button>
    );
  }
  if (!revealed) {
    return (
      <div className="slot slot--passive" aria-hidden="true">
        <span className="slot__dot" />
      </div>
    );
  }
  if (!chosen) {
    return <div className="slot slot--idle" aria-hidden="true" />;
  }
  return (
    <div className={`slot slot--mark${correct ? " slot--ok" : " slot--bad"}`}>
      {correct ? `✓ [${num}] 正解の位置！` : `✕ [${num}] 選んだ位置（不正解）`}
    </div>
  );
}


