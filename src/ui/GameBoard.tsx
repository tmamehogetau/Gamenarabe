import type { Dispatch, ReactNode } from "react";
import { BUY_COST } from "../game/game";
import { formatDate, weekday } from "../game/timeline";
import type { Action } from "../game/game";
import type { Card, GameState } from "../game/types";
import GameCard from "./GameCard";

type Props = {
  state: GameState;
  dispatch: Dispatch<Action>;
};

export default function GameBoard({ state, dispatch }: Props) {
  const player = state.players[state.turn];
  const placing = state.phase === "placing";
  const revealed = state.phase === "revealed";
  const pending = state.pending;
  const result = state.result;
  const wrongCorrectSlot = revealed && result && !result.correct ? result.validSlots[0] : null;

  const nodes: ReactNode[] = [];
  player.timeline.forEach((card, i) => {
    nodes.push(
      <Slot
        key={`slot-${i}`}
        slot={i}
        placing={placing}
        revealed={revealed}
        chosen={result?.slot === i}
        correct={Boolean(result?.correct && result.slot === i)}
        onPlace={(slot) => dispatch({ type: "place", slot })}
      />,
    );
    const isNew = revealed && result?.correct && result.card.id === card.id && i === result.slot;
    if (wrongCorrectSlot === i && result) {
      nodes.push(<GhostCard key={`ghost-${i}`} label="本来はここ" card={result.card} />);
    }
    nodes.push(<GameCard key={`card-${card.id}-${i}`} card={card} showDate tone={isNew ? "ok" : "default"} />);
  });
  nodes.push(
    <Slot
      key={`slot-${player.timeline.length}`}
      slot={player.timeline.length}
      placing={placing}
      revealed={revealed}
      chosen={result?.slot === player.timeline.length}
      correct={Boolean(result?.correct && result.slot === player.timeline.length)}
      onPlace={(slot) => dispatch({ type: "place", slot })}
    />,
  );
  if (wrongCorrectSlot === player.timeline.length && result) {
    nodes.push(<GhostCard key="ghost-tail" label="本来はここ" card={result.card} />);
  }

  const tokens = player.tokens;

  return (
    <div className="board">
      <header className="board__head">
        <div className="turn">
          <span className="turn__label">手番</span>
          <span className="turn__name">{player.name}</span>
        </div>
        <div className="scores">
          {state.players.map((p, i) => (
            <span key={p.id} className={`score${i === state.turn ? " score--on" : ""}`}>
              <b>{p.name}</b>
              <span>
                {p.timeline.length}/{state.config.targetCards}
              </span>
            </span>
          ))}
        </div>
      </header>

      {placing && pending && (
        <section className="pending">
          <p className="pending__hint">この作品の 発売日 は？</p>
          <GameCard card={pending} showDate={false} tone="pending" />
          <p className="pending__where">下の「ここに置く」で位置を決める</p>
        </section>
      )}

      {revealed && result && (
        <section className={`verdict${result.correct ? " verdict--ok" : " verdict--bad"}`}>
          <p className="verdict__title">{result.correct ? "正解！" : "ちがう…"}</p>
          <p className="verdict__card">
            {result.card.title}
            <span className="verdict__date">
              {formatDate(result.card.date)}（{weekday(result.card.date)}）
            </span>
          </p>
          <p className="verdict__note">
            {result.correct
              ? "そのまま山に加わった"
              : `${result.slot + 1}番目に置いたけど、正しい位置は ${result.validSlots[0] + 1}番目だった`}
          </p>
          <button type="button" className="primary" onClick={() => dispatch({ type: "next" })}>
            次の人へ
          </button>
        </section>
      )}

      <section className="timeline" aria-label={`${player.name} の山`}>
        {nodes}
      </section>

      {placing && state.config.tokensEnabled && (
        <footer className="actions">
          <div className="tokens" aria-label="トークン">
            {Array.from({ length: 5 }, (_, i) => (
              <span key={i} className={`token${i < tokens ? " token--on" : ""}`} />
            ))}
            <span className="tokens__count">{tokens}/5</span>
          </div>
          <button
            type="button"
            className="ghost-btn"
            disabled={tokens < 1}
            onClick={() => dispatch({ type: "skip" })}
          >
            スキップ（1枚）
          </button>
          <button
            type="button"
            className="ghost-btn"
            disabled={tokens < BUY_COST}
            onClick={() => dispatch({ type: "buy" })}
          >
            トークン{BUY_COST}枚で獲得
          </button>
        </footer>
      )}

      <p className="board__deck muted">山札 {state.deck.length.toLocaleString("ja-JP")} 枚</p>
    </div>
  );
}

function Slot({
  slot,
  placing,
  revealed,
  chosen,
  correct,
  onPlace,
}: {
  slot: number;
  placing: boolean;
  revealed: boolean;
  chosen: boolean;
  correct: boolean;
  onPlace: (slot: number) => void;
}) {
  if (placing) {
    return (
      <button type="button" className="slot" onClick={() => onPlace(slot)}>
        <span className="slot__line" />
        <span className="slot__label">ここに置く</span>
        <span className="slot__line" />
      </button>
    );
  }
  if (!revealed) return <div className="slot slot--idle" />;
  return (
    <div className={`slot slot--mark${correct ? " slot--ok" : chosen ? " slot--bad" : ""}`}>
      {chosen ? (correct ? "正解" : "選んだ位置") : ""}
    </div>
  );
}

function GhostCard({ label, card }: { label: string; card: Card }) {
  return (
    <div className="ghost">
      <span className="ghost__label">{label}</span>
      <GameCard card={card} showDate tone="ghost" compact />
    </div>
  );
}
