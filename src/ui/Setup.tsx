import { useEffect, useState } from "react";
import type { FameTier, GameConfig } from "../game/types";

type Props = {
  onStart: (config: GameConfig) => void;
  poolSize: number;
  source: string;
  onOnline: () => void;
};

const DIFFICULTIES: { label: string; note: string; tiers: FameTier[] }[] = [
  { label: "定番だけ", note: "誰でも知ってる作品のみ", tiers: [3] },
  { label: "定番＋標準", note: "ほどよく混ざる", tiers: [3, 2] },
  { label: "全部", note: "マニア向けも含める", tiers: [3, 2, 1] },
];

const STORAGE_KEY = "htster.setup.v1";

type Stored = {
  names: string[];
  targetCards: number;
  difficulty: number;
  tokensEnabled: boolean;
};

export default function Setup({ onStart, poolSize, source, onOnline }: Props) {
  const [stored] = useState<Stored>(() => {
    const fallback: Stored = { names: ["あき", "ばん"], targetCards: 10, difficulty: 1, tokensEnabled: true };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<Stored>) } : fallback;
    } catch {
      return fallback;
    }
  });

  const [names, setNames] = useState<string[]>(stored.names);
  const [targetCards, setTargetCards] = useState(stored.targetCards);
  const [difficulty, setDifficulty] = useState(stored.difficulty);
  const [tokensEnabled, setTokensEnabled] = useState(stored.tokensEnabled);

  useEffect(() => {
    const payload: Stored = { names, targetCards, difficulty, tokensEnabled };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }, [names, targetCards, difficulty, tokensEnabled]);

  function setName(index: number, value: string) {
    setNames((prev) => prev.map((n, i) => (i === index ? value : n)));
  }

  function setPlayerCount(count: number) {
    setNames((prev) => {
      if (prev.length === count) return prev;
      if (prev.length > count) return prev.slice(0, count);
      const next = prev.slice();
      for (let i = prev.length; i < count; i++) next.push(`プレイヤー${i + 1}`);
      return next;
    });
  }

  const start = () => {
    const config: GameConfig = {
      playerNames: names,
      targetCards,
      tiers: DIFFICULTIES[difficulty].tiers,
      tokensEnabled,
    };
    onStart(config);
  };

  return (
    <div className="setup">
      <header className="setup__head">
        <h1>発売日ならべ</h1>
        <p className="muted">
          ゲームの発売日を、手元の山の正しい位置に差し込んでいく。{targetCards}枚そろえた人の勝ち。
        </p>
      </header>

      <section className="panel">
        <h2>プレイヤー</h2>
        <div className="chips" role="group" aria-label="人数">
          {[2, 3, 4, 5, 6].map((n) => (
            <button
              key={n}
              type="button"
              className={`chip${names.length === n ? " chip--on" : ""}`}
              onClick={() => setPlayerCount(n)}
            >
              {n}人
            </button>
          ))}
        </div>
        <div className="names">
          {names.map((name, i) => (
            <label key={i} className="names__row">
              <span className="names__no">{i + 1}</span>
              <input
                value={name}
                maxLength={12}
                onChange={(e) => setName(i, e.target.value)}
                placeholder={`プレイヤー${i + 1}`}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>目標枚数</h2>
        <div className="chips">
          {[5, 7, 10, 15].map((n) => (
            <button
              key={n}
              type="button"
              className={`chip${targetCards === n ? " chip--on" : ""}`}
              onClick={() => setTargetCards(n)}
            >
              {n}枚
            </button>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>難易度</h2>
        <div className="chips">
          {DIFFICULTIES.map((d, i) => (
            <button
              key={d.label}
              type="button"
              className={`chip${difficulty === i ? " chip--on" : ""}`}
              onClick={() => setDifficulty(i)}
            >
              {d.label}
              <small>{d.note}</small>
            </button>
          ))}
        </div>
        <label className="toggle">
          <input
            type="checkbox"
            checked={tokensEnabled}
            onChange={(e) => setTokensEnabled(e.target.checked)}
          />
          <span>トークンを使う（不正解でもらえて、1枚でパス）</span>
        </label>
      </section>

      <button type="button" className="primary" onClick={start}>
        はじめる
      </button>

      <button type="button" className="online-link" onClick={onOnline}>
        オンラインで遊ぶ（別々の端末から）
      </button>

      <footer className="setup__foot muted">
        <p>収録 {poolSize.toLocaleString("ja-JP")} 本</p>
        <p>出典: {source}</p>
      </footer>
    </div>
  );
}

