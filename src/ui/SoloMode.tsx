import { useEffect, useMemo, useState } from "react";
import { filterByTiers, loadDeck, type Deck } from "../deck/loadDeck";
import { initialState, reduce } from "../game/game";
import type { FameTier, GameConfig, GameState } from "../game/types";
import { toClientView } from "../../server/view";
import OnlineGame from "./OnlineGame";

const SOLO_PREFS_KEY = "htster.solo.prefs.v1";
const SOLO_BEST_KEY = "htster.solo.best.v1";

type SoloStyle = "coop" | "survival";

type SoloPrefs = {
  style: SoloStyle;
  targetCards: number;
  boardSize: number;
  difficulty: number;
  maxLives: number;
  tokensEnabled: boolean;
};

const TIERS: { label: string; sub: string; tiers: [FameTier, ...FameTier[]] }[] = [
  { label: "定番だけ", sub: "誰でも知ってる有名作＋主要ハード本体", tiers: [3] },
  { label: "定番＋標準", sub: "定番に中堅タイトルも混ぜる", tiers: [3, 2] },
  { label: "全タイトル", sub: "マニア向け・リマスター・派生ハードも含む全部入り", tiers: [3, 2, 1] },
];

const TARGET_OPTIONS = [
  { n: 5, tag: "短め" },
  { n: 7, tag: "標準" },
  { n: 10, tag: "公式" },
  { n: 15, tag: "じっくり" },
  { n: 20, tag: "ロング" },
  { n: 0, tag: "限界まで" },
];

const BOARD_OPTIONS = [
  { n: 3, tag: "やさしめ" },
  { n: 5, tag: "標準" },
  { n: 7, tag: "むずかしめ" },
];

const LIFE_OPTIONS = [
  { n: 1, tag: "一発勝負" },
  { n: 3, tag: "標準" },
  { n: 5, tag: "やさしめ" },
];

function loadPrefs(): SoloPrefs {
  const fallback: SoloPrefs = {
    style: "coop",
    targetCards: 10,
    boardSize: 5,
    difficulty: 0,
    maxLives: 3,
    tokensEnabled: true,
  };
  try {
    const raw = localStorage.getItem(SOLO_PREFS_KEY);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<SoloPrefs>) } : fallback;
  } catch {
    return fallback;
  }
}

function loadBestMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SOLO_BEST_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export default function SoloMode({ playerName, onBack }: { playerName: string; onBack: () => void }) {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<SoloPrefs>(() => loadPrefs());
  const [bestMap, setBestMap] = useState<Record<string, number>>(() => loadBestMap());
  const [state, setState] = useState<GameState | null>(null);
  const [isNewBest, setIsNewBest] = useState(false);

  useEffect(() => {
    let alive = true;
    loadDeck()
      .then((d) => {
        if (alive) setDeck(d);
      })
      .catch((e: unknown) => {
        if (alive) setLoadError(e instanceof Error ? e.message : "デッキの読み込みに失敗しました");
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SOLO_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* プライベートブラウズ等で保存不可なら無視 */
    }
  }, [prefs]);

  const tierCounts = useMemo(() => {
    if (!deck) return null;
    return TIERS.map((t) => filterByTiers(deck.cards, t.tiers).length);
  }, [deck]);

  const isSurvival = prefs.style === "survival";
  const bestKey = isSurvival
    ? `survival:${prefs.difficulty}:${prefs.boardSize}:${prefs.maxLives}`
    : `${prefs.difficulty}:${prefs.targetCards}:${prefs.maxLives}`;
  const currentBest = bestMap[bestKey] ?? 0;

  const startRun = () => {
    if (!deck) return;
    const chosen = TIERS[prefs.difficulty] ?? TIERS[0];
    const pool = filterByTiers(deck.cards, chosen.tiers);
    const config: GameConfig = {
      playerNames: [playerName.trim() || "プレイヤー"],
      mode: isSurvival ? "survival" : "coop",
      targetCards: isSurvival ? 0 : prefs.targetCards,
      boardSize: isSurvival ? prefs.boardSize : undefined,
      tiers: chosen.tiers,
      tokensEnabled: prefs.tokensEnabled,
      maxLives: prefs.maxLives,
    };
    setIsNewBest(false);
    setState(reduce(initialState(), { type: "start", config, deck: pool }));
  };

  const applyAction = (action: Parameters<typeof reduce>[1]) => {
    setState((prev) => {
      if (!prev) return prev;
      const next = reduce(prev, action);
      // ゲーム終了時に自己ベストを更新（サバイバルは正解数、通常は到達枚数）
      if (prev.phase !== "finished" && next.phase === "finished") {
        const achieved = isSurvival
          ? next.players[0]?.correctCount ?? 0
          : next.players[0]?.timeline.length ?? 0;
        if (achieved > currentBest) {
          const updated = { ...bestMap, [bestKey]: achieved };
          setBestMap(updated);
          setIsNewBest(true);
          try {
            localStorage.setItem(SOLO_BEST_KEY, JSON.stringify(updated));
          } catch {
            /* 保存不可なら無視 */
          }
        }
      }
      return next;
    });
  };

  if (state) {
    const view = toClientView(state, {
      code: "SOLO",
      youId: "solo",
      playerIds: ["solo"],
      connected: new Set(["solo"]),
    });
    const liveScore = isSurvival
      ? view.players[0]?.correctCount ?? 0
      : view.players[0]?.timeline.length ?? 0;
    return (
      <OnlineGame
        view={view}
        status="open"
        soloMeta={{
          bestCards: Math.max(currentBest, liveScore),
          bestUnit: isSurvival ? "問" : "枚",
          isNewBest,
          onReplay: startRun,
        }}
        onPlace={(slot) => applyAction({ type: "place", slot })}
        onSkip={() => applyAction({ type: "skip" })}
        onRefreshBoard={() => applyAction({ type: "refreshBoard" })}
        onNext={() => applyAction({ type: "next" })}
        onLeave={() => setState(null)}
        onRestart={() => setState(null)}
      />
    );
  }

  return (
    <div className="lobby">
      <header className="lobby__bar">
        <div>
          <span className="entry__eyebrow">SOLO CHALLENGE</span>
          <h1>1人で遊ぶ（ソロ）</h1>
        </div>
        <button type="button" className="ghost-btn" onClick={onBack}>
          ← タイトルへ戻る
        </button>
      </header>

      {loadError && <p className="error error--banner">{loadError}</p>}

      <section className="panel solo-setup">
        <div className="solo-setup__head">
          <h2>ルール設定</h2>
          <span className="solo-best-pill">
            この条件の自己ベスト <b>{currentBest}</b> {isSurvival ? "問" : "枚"}
          </span>
        </div>

        <div className="setting-group">
          <span className="field-label">遊び方</span>
          <div className="chips">
            {[
              { s: "coop" as const, label: "タイムライン", tag: "1枚から伸ばしていく" },
              { s: "survival" as const, label: "サバイバル", tag: "一定の場から入れ替え" },
            ].map(({ s, label, tag }) => (
              <button
                key={s}
                type="button"
                className={`chip${prefs.style === s ? " chip--on" : ""}`}
                onClick={() => setPrefs((p) => ({ ...p, style: s }))}
              >
                <b>{label}</b>
                <small>{tag}</small>
              </button>
            ))}
          </div>
        </div>

        {isSurvival ? (
          <div className="setting-group">
            <span className="field-label">場のカード枚数（常に一定）</span>
            <div className="chips">
              {BOARD_OPTIONS.map(({ n, tag }) => (
                <button
                  key={n}
                  type="button"
                  className={`chip${prefs.boardSize === n ? " chip--on" : ""}`}
                  onClick={() => setPrefs((p) => ({ ...p, boardSize: n }))}
                >
                  <b>{n}枚</b>
                  <small>{tag}</small>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="setting-group">
            <span className="field-label">クリア条件（並べる枚数）</span>
            <div className="chips">
              {TARGET_OPTIONS.map(({ n, tag }) => (
                <button
                  key={n}
                  type="button"
                  className={`chip${prefs.targetCards === n ? " chip--on" : ""}`}
                  onClick={() => setPrefs((p) => ({ ...p, targetCards: n }))}
                >
                  <b>{n === 0 ? "エンドレス" : `${n}枚`}</b>
                  <small>{tag}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="setting-group">
          <span className="field-label">ライフ（ミス許容数）</span>
          <div className="chips">
            {LIFE_OPTIONS.map(({ n, tag }) => (
              <button
                key={n}
                type="button"
                className={`chip${prefs.maxLives === n ? " chip--on" : ""}`}
                onClick={() => setPrefs((p) => ({ ...p, maxLives: n }))}
              >
                <b>♥×{n}</b>
                <small>{tag}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="setting-group">
          <span className="field-label">出題デッキ（知名度フィルタ）</span>
          <div className="tier-list">
            {TIERS.map((t, i) => (
              <button
                key={t.label}
                type="button"
                className={`tier-option${prefs.difficulty === i ? " tier-option--on" : ""}`}
                onClick={() => setPrefs((p) => ({ ...p, difficulty: i }))}
              >
                <div className="tier-option__top">
                  <b>{t.label}</b>
                  <span className="tier-option__count">
                    {tierCounts ? `${tierCounts[i].toLocaleString("ja-JP")}本` : "読込中…"}
                  </span>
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
              checked={prefs.tokensEnabled}
              onChange={(e) => setPrefs((p) => ({ ...p, tokensEnabled: e.target.checked }))}
            />
            <span>
              <b>★トークンを使う</b>
              <small className="toggle__sub">（初期★2・ミスで★+1／★1でパスして引き直し）</small>
            </span>
          </label>
        </div>

        <button type="button" className="primary lobby__start" disabled={!deck} onClick={startRun}>
          {deck ? "ソロチャレンジ開始！" : "デッキを読み込んでいます…"}
        </button>
      </section>
    </div>
  );
}
