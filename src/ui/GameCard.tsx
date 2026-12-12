import { eraLabel, formatNumeric, weekday, yearOf } from "../game/timeline";
import type { Card } from "../game/types";

type Props = {
  card: Card;
  showDate: boolean;
  tone?: "default" | "pending" | "ghost" | "ok" | "bad";
  compact?: boolean;
  index?: number;
};

function decadeClass(iso: string): string {
  if (!iso) return "decade--unknown";
  const y = yearOf(iso);
  if (y < 1990) return "decade--80s";
  if (y < 2000) return "decade--90s";
  if (y < 2010) return "decade--00s";
  if (y < 2020) return "decade--10s";
  return "decade--20s";
}

function fameLabel(fame: Card["fame"]): string {
  if (fame === 3) return "定番";
  if (fame === 2) return "標準";
  return "マニア";
}

export default function GameCard({ card, showDate, tone = "default", compact = false, index }: Props) {
  const numeric = showDate && card.date ? formatNumeric(card.date) : "";
  const year = numeric ? numeric.slice(0, 4) : "";
  const md = numeric ? numeric.slice(5).replace(".", "/") : "";
  const era = showDate && card.date ? eraLabel(card.date) : "";
  const dow = showDate && card.date ? weekday(card.date) : "";
  const decade = showDate ? decadeClass(card.date) : "decade--unknown";

  const isHardware = card.series === "ゲームハード";
  const showSeries = !compact && !isHardware && Boolean(card.series) && card.series !== card.title;
  const showMeta = isHardware || showSeries || tone === "pending";

  return (
    <div className={`card card--${tone} ${decade}${compact ? " card--compact" : ""}`}>
      {typeof index === "number" && <span className="card__index">#{index}</span>}
      <div className="card__date">
        {showDate ? (
          <>
            <span className="card__year">{year}</span>
            <span className="card__md">
              {md}
              <small className="card__dow">({dow})</small>
            </span>
            {!compact && era && <span className="card__era">{era}</span>}
          </>
        ) : (
          <div className="card__mystery">
            <span className="card__hidden">????</span>
            <span className="card__hidden-sub">RELEASE DATE</span>
          </div>
        )}
      </div>
      <div className="card__body">
        <p className="card__title">{card.title}</p>
        {showMeta && (
          <div className="card__meta">
            {isHardware && <span className="badge badge--hardware">ゲーム機本体</span>}
            {showSeries && <span className="badge badge--series">{card.series}</span>}
            {tone === "pending" && <span className={`badge badge--fame-${card.fame}`}>{fameLabel(card.fame)}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
