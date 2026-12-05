import { parseDeck, type Deck, type DeckFile } from "./deck";

/** ブラウザ用: public/deck.json を取得してカード配列にする。 */
export async function loadDeck(url = "/deck.json"): Promise<Deck> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`デッキを読み込めませんでした (HTTP ${res.status})`);
  return parseDeck((await res.json()) as DeckFile);
}

export { filterByTiers, parseDeck } from "./deck";
export type { Deck } from "./deck";
