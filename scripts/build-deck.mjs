#!/usr/bin/env node
// data/source.json + data/fame.json を突き合わせて、ゲームで使うデッキ public/deck.json を作る。
//
// 知名度 (fame):
//   3 = 定番  : Wikidata の sitelinks が S_MIN 以上
//   2 = 標準  : A_MIN 以上
//   1 = マニア: それ以外（Wikidata に日本語ラベルが無い・マイナー）
//
// タイトルの照合は「完全一致」と「前方一致」のうち知名度が高いほうを採る。
// 例: 「ポケットモンスター 赤」は単体項目(9)より「ポケットモンスター」(37)のほうが知名度が高い。
//
// タイトルに機種が入っていたものは別ゲームとしてそのまま残す（source.json で分離済み）。

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "data", "source.json");
const FAME = path.join(ROOT, "data", "fame.json");
const OUT_DIR = path.join(ROOT, "public");
const OUT = path.join(OUT_DIR, "deck.json");

const S_MIN = Number(process.env.S_MIN ?? 25);
const A_MIN = Number(process.env.A_MIN ?? 8);
const PREFIX_MIN = 4; // 前方一致に使う最小文字数

// ハード本体の行（元データに混ざっている）。既定では収録する。
// 除外したいときは DROP_HARDWARE=1 で実行する。
const DROP_HARDWARE = process.env.DROP_HARDWARE === "1";
const HARDWARE = new Set([
  "SG-1000",
  "ファミリーコンピュータ",
  "ファミリーコンピュータ ディスクシステム",
  "ファミリーベーシック",
  "ファミリーベーシックV3",
  "スーパーカセットビジョン",
  "ネオジオ（家庭用）",
  "ネオジオCD",
  "セガサターン",
  "ドリームキャスト",
  "PlayStation",
  "PlayStation 2",
  "PlayStation 3",
  "PlayStation 4",
  "PlayStation 5",
  "PlayStation Portable",
  "PlayStation Vita",
  "メガドライブ",
  "ゲームギア",
  "PCエンジン",
  "ワンダースワン",
  "バーチャルボーイ",
  "NINTENDO64",
  "ゲームキューブ",
  "Wii",
  "Wii U",
  "ニンテンドーDS",
  "ニンテンドー3DS",
  "Nintendo Switch",
]);

/** 「12月22日に発売されたゲーム」のような記事タイトルはシリーズ名ではないので捨てる。 */
function cleanSeries(s) {
  if (!s) return "";
  if (/発売されたゲーム/.test(s)) return "";
  if (/^\d{4}年$/.test(s)) return "";
  return s;
}

function normalizeTitle(s) {
  return s
    .normalize("NFKC")
    .replace(/[\s\u3000]/g, "")
    .replace(/[・･:：\-‐–—~〜!！?？'"“”‘’、,.]/g, "")
    .toLowerCase();
}

function makeLookup(entries) {
  const cache = new Map();
  return (title) => {
    const key = normalizeTitle(title);
    if (!key) return null;
    if (cache.has(key)) return cache.get(key);
    // 完全一致を優先し、無ければ最長の前方一致で拾う。
    // 例: 「ファイナルファンタジーVII インターナショナル」→「ファイナルファンタジーVII」
    let best = entries[key] ?? null;
    if (!best) {
      for (let end = key.length - 1; end > PREFIX_MIN; end--) {
        const hit = entries[key.slice(0, end)];
        if (hit) {
          best = hit;
          break;
        }
      }
    }
    cache.set(key, best);
    return best;
  };
}

function tierOf(hit) {
  if (!hit) return 1;
  const sl = hit.sitelinks ?? 0;
  if (sl >= S_MIN) return 3;
  if (sl >= A_MIN) return 2;
  return 1;
}

async function main() {
  const src = JSON.parse(await readFile(SRC, "utf8"));
  let fame = { entries: {} };
  try {
    fame = JSON.parse(await readFile(FAME, "utf8"));
  } catch {
    console.warn("fame.json が無いので全件をマニア扱いで出力します");
  }
  const lookup = makeLookup(fame.entries ?? {});

  const platforms = [...new Set(src.games.map((g) => g.p).filter(Boolean))].sort();
  const platformIndex = new Map(platforms.map((p, i) => [p, i]));
  const seriesList = [...new Set(src.games.map((g) => cleanSeries(g.s)).filter(Boolean))].sort();
  const seriesIndex = new Map(seriesList.map((s, i) => [s, i]));

  const cards = [];
  const tierCount = { 1: 0, 2: 0, 3: 0 };
  const samples = { 1: [], 2: [], 3: [] };
  const matched = new Set();
  let skippedHardware = 0;

  for (const g of src.games) {
    if (DROP_HARDWARE && HARDWARE.has(g.t)) {
      skippedHardware += 1;
      continue;
    }
    const hit = lookup(g.t);
    if (hit) matched.add(g.t);
    const tier = tierOf(hit);
    tierCount[tier] += 1;
    if (samples[tier].length < 12) samples[tier].push(g.t + " (" + g.d + ")");
    cards.push([
      g.i,
      g.t,
      g.p ? platformIndex.get(g.p) : -1,
      g.d,
      tier,
      cleanSeries(g.s) ? seriesIndex.get(cleanSeries(g.s)) : -1,
    ]);
  }

  const out = {
    v: 1,
    source: "ゲーム発売日･周年データベース (https://game-release-date.com)",
    fameSource: "Wikidata Query Service (日本語ラベル・言語版リンク数)",
    builtAt: new Date().toISOString(),
    thresholds: { S: S_MIN, A: A_MIN },
    platforms,
    series: seriesList,
    cards,
  };

  await mkdir(OUT_DIR, { recursive: true });
  const json = JSON.stringify(out);
  await writeFile(OUT, json);

  console.log("cards: " + cards.length + " (fame match: " + matched.size + ", hardware skipped: " + skippedHardware + ")");
  console.log("  S(定番)  : " + tierCount[3]);
  console.log("  A(標準)  : " + tierCount[2]);
  console.log("  B(マニア): " + tierCount[1]);
  for (const tier of [3, 2, 1]) {
    console.log("\n  [" + tier + "] 例: " + samples[tier].join(" / "));
  }
  console.log("\nplatforms: " + platforms.length + "  series: " + seriesList.length);
  console.log("size: " + (json.length / 1024 / 1024).toFixed(2) + " MB -> " + OUT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

