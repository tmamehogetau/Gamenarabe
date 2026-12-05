import type { Card, FameTier } from "../game/types";

export type DeckFile = {
  v: number;
  source: string;
  fameSource?: string;
  builtAt: string;
  platforms: string[];
  series: string[];
  cards: [number, string, number, string, number, number][];
};

export type Deck = {
  source: string;
  builtAt: string;
  cards: Card[];
};

/** public/deck.json の生データをカード配列に変換する（ブラウザとサーバーで共用）。 */
export function parseDeck(raw: DeckFile): Deck {
  const cards: Card[] = raw.cards.map(([id, title, platformIdx, date, fame, seriesIdx]) => ({
    id,
    title,
    platform: platformIdx >= 0 ? raw.platforms[platformIdx] : null,
    date,
    fame: fame as FameTier,
    series: seriesIdx >= 0 ? raw.series[seriesIdx] : "",
  }));
  return { source: raw.source, builtAt: raw.builtAt, cards };
}

export function filterByTiers(cards: Card[], tiers: FameTier[]): Card[] {
  const wanted = new Set(tiers);
  return cards.filter((c) => wanted.has(c.fame));
}
