import type { GameState } from "../game/types";
import GameCard from "./GameCard";

export default function GameOver({ state, onRestart }: { state: GameState; onRestart: () => void }) {
  const winner = state.winner ?? state.players.reduce((a, b) => (a.timeline.length >= b.timeline.length ? a : b));

  return (
    <div className="over">
      <header className="over__head">
        <p className="over__label">勝ち</p>
        <h1>{winner.name}</h1>
        <p className="muted">
          {winner.timeline.length}枚そろえた（目標 {state.config.targetCards}枚）
        </p>
      </header>

      <section className="timeline">
        {winner.timeline.map((card, i) => (
          <div key={`${card.id}-${i}`} className="over__row">
            <span className="over__no">{i + 1}</span>
            <div>
              <GameCard card={card} showDate tone="ok" compact />
            </div>
          </div>
        ))}
      </section>

      <button type="button" className="primary" onClick={onRestart}>
        もう一度
      </button>
    </div>
  );
}
