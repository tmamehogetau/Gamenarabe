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
const VIEWS = path.join(ROOT, "data", "pageviews.json");
const SALES = path.join(ROOT, "data", "sales-raw.json");
const SALES_RETRO = path.join(ROOT, "data", "sales-retro.json");
const GAMERSLIST = path.join(ROOT, "data", "gamerslist.json");
const CATALOG = path.join(ROOT, "data", "gcmatome.json");
const EXTRAS = path.join(ROOT, "data", "extra-games.json");
const PLATFORM_OVERRIDES = path.join(ROOT, "data", "platform-overrides.json");
const EN_JA = path.join(ROOT, "data", "en-ja-titles.json");
const OUT_DIR = path.join(ROOT, "public");
const OUT = path.join(OUT_DIR, "deck.json");

const S_MIN = Number(process.env.S_MIN ?? 25);
const S_VIEWS = Number(process.env.S_VIEWS ?? 60000);
const A_VIEWS = Number(process.env.A_VIEWS ?? 8000);
// 日本のミリオンセラー（100万本）以上は無条件で定番とみなす
const S_SALES = Number(process.env.S_SALES ?? 50);
const A_SALES = Number(process.env.A_SALES ?? 10);
// 読者ランキング・アワードへの登場回数（ゲーマーズリスト）。2回以上で定番とみなす
const APP_S = Number(process.env.APP_S ?? 2);
// 定番は年代ごとの枠で選ぶ（1区分あたりの本数）
const S_QUOTA = Number(process.env.S_QUOTA ?? 100);
// 言語版リンク数が多い作品を枠外で定番に昇格させるか（既定 off）
const OVERRIDE_SL = process.env.OVERRIDE_SL === "1";
const A_MIN = Number(process.env.A_MIN ?? 8);
const PREFIX_MIN = 4; // 前方一致に使う最小文字数

// ゲーム単体として遊べない付属データ・周辺機器。売上やランキングに出てきても定番にしない。
const FORCE_B = new Set([
  "ジャイロセット",        // ジャイロマイトの付属ロボット
  "ゴルフJAPANコース",     // ゴルフの追加ディスクコース
  "ゴルフUSコース",
]);

// 手動の段階指定。キーは「タイトル|発売日」。自動判定より優先する。
// 売上・ランキングがタイトル単位でしか取れず、機種違いの移植に原典の数字が乗ってしまう作品の補正に使う。
const MANUAL_TIER = new Map([
  // パックマン: 出荷48万本はファミコン版の数字。原典アーケードの代表作なので定番に上げ、
  // 数字を借りているだけの他機種版はマニアに下げる。
  ["パックマン|1984-11-02", 3],
  ["パックマン|1990-11-16", 1],
  ["パックマン|1991-01-29", 1],
  ["パックマン（NGP）|1999-08-26", 1],
  // ゼルダの伝説1: 1986年のディスク版と同じゲームのファミコンカセット版。
  // 「1」付きの別名義で売上表に載っているため統合も再発売の格下げも効かない。
  ["ゼルダの伝説1|1994-02-19", 1],
]);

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

// 再発売・エディション違いを表す語尾。これが付いたタイトルは「元タイトル＋α」なので、
// 元タイトルが別行にあるなら知名度を継承させない。
const EDITION_TAIL =
  /(?:\s*[（(][^）)]*[）)])?\s*(完全版|コンプリート(?:エディション)?|スペシャルエディション|オルタナティブ\s*エディション|エディション|edition|HD\s*(?:コレクション|ver\.?|バージョン)?|リマスター(?:版)?|remaster(?:ed)?|デラックス(?:エディション)?|deluxe(?:\s*edition)?|GOTY|ゲーム・オブ・ザ・イヤー|特別版|限定版|増補版?|決定版|the\s*best|ザ・ベスト|ベスト版|廉価版?|お買い得版?|アーカイブス|archives|アルティメットエディション|ultimate\s*edition|ファイナル\s*ミックス|final\s*mix|コレクション|collection|セレクション|トリロジー|アンソロジー|ゴージャスパック|パック|デラックス版|リマスタード|リミックス|プラス|plus|\+|＋)\s*(?:Vol\.?\s*\d+|\d+)?\s*$/i;

// 語尾ではなく「元タイトルの後ろに版の名前が続く」形（例: ○○ インターナショナル+…）も拾う。
const VARIANT_HEAD =
  /^(インターナショナル|スペシャル|コンプリート|完全|HD|リマスター|リマスタード|デラックス|増補|決定版|アルティメット|GOTY|ファイナル\s*ミックス|リミックス|エピソード|International|Remaster(?:ed)?|Special|Complete|Definitive|Ultimate|Deluxe|Trilogy)/i;

/** 既存タイトルを接頭辞に持ち、その続きが版の名前になっている場合の元タイトル。 */
function variantBasePrefix(title, tierByTitle) {
  for (let end = title.length - 1; end >= 6; end--) {
    const head = title.slice(0, end).trim();
    if ((tierByTitle.get(head) ?? 0) < 2) continue;
    const rest = title.slice(end).trim();
    if (VARIANT_HEAD.test(rest)) return head;
  }
  return null;
}

/** 「○○ 完全版」から元タイトルを取り出す。エディション語尾が無ければ null。 */
function editionBase(title) {
  const m = title.match(EDITION_TAIL);
  if (!m) return null;
  const base = title.slice(0, title.length - m[0].length).replace(/[\s:：\-–—~〜,、]+$/, "").trim();
  return base.length >= 2 && base !== title ? base : null;
}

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

const ERA_BUCKETS = [
  [1989, "1983-89"],
  [1994, "1990-94"],
  [1999, "1995-99"],
  [2004, "2000-04"],
  [2009, "2005-09"],
  [2014, "2010-14"],
  [2019, "2015-19"],
  [9999, "2020-23"],
];

function eraOf(date) {
  const y = Number(date.slice(0, 4));
  for (const [limit, label] of ERA_BUCKETS) if (y <= limit) return label;
  return "2020-23";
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

  // 販売本数（日本語版Wikipedia「ミリオンセラーのゲームソフト一覧」）
  const salesExact = new Map();
  let salesCount = 0;
  try {
    const raw = JSON.parse(await readFile(SALES, "utf8"));
    for (const e of raw.entries ?? []) {
      for (const part of [e.title, ...e.title.split(/[・/／]/)]) {
        const key = normalizeTitle(part);
        if (!key || key.length < 3) continue;
        const prev = salesExact.get(key);
        if (prev === undefined || e.sales > prev) salesExact.set(key, e.sales);
      }
      salesCount += 1;
    }
    console.log(`販売本数: ${salesCount} 件（ミリオンセラー一覧）`);
  } catch {
    console.warn("sales-raw.json が無いので販売本数は使いません");
  }

  // レトロゲームのしおり（ハード別売上ランキング）。ミリオン未満も入るので精度が上がる
  let retroCount = 0;
  try {
    const retro = JSON.parse(await readFile(SALES_RETRO, "utf8"));
    for (const e of retro.entries ?? []) {
      for (const part of [e.title, ...e.title.split(/[・/／]/)]) {
        const key = normalizeTitle(part);
        if (!key || key.length < 3) continue;
        const prev = salesExact.get(key);
        if (prev === undefined || e.sales > prev) salesExact.set(key, e.sales);
      }
      retroCount += 1;
    }
    console.log(`販売本数（レトロゲームのしおり）: ${retroCount} 件`);
  } catch {
    console.warn("sales-retro.json が無いのでレトロ側の売上は使いません");
  }

  // ゲーマーズリスト: 国内出荷本数（FC/GB/SFC）と、読者ランキングへの登場回数
  const appExact = new Map();
  try {
    const gl = JSON.parse(await readFile(GAMERSLIST, "utf8"));
    for (const s of gl.shipments ?? []) {
      const key = normalizeTitle(s.title);
      if (!key || key.length < 2) continue;
      const prev = salesExact.get(key);
      if (prev === undefined || s.sales > prev) salesExact.set(key, s.sales);
    }
    for (const a of gl.appearances ?? []) {
      const key = normalizeTitle(a.title);
      if (!key || key.length < 2) continue;
      appExact.set(key, Math.max(appExact.get(key) ?? 0, a.count));
    }
    console.log(`ゲーマーズリスト: 出荷 ${(gl.shipments ?? []).length} 件 / ランキング ${appExact.size} 作品`);
  } catch {
    console.warn("gamerslist.json が無いので読者ランキングは使いません");
  }

  // 日本語版Wikipedia のページビュー（直近12ヶ月）。記事への注目度を標準の底上げに使う
  let pageviews = new Map();
  try {
    const pv = JSON.parse(await readFile(VIEWS, "utf8"));
    for (const [key, article] of Object.entries(pv.labels ?? {})) {
      const v = pv.articles?.[article];
      if (typeof v === "number") pageviews.set(key, v);
    }
    console.log(`ページビュー: ${pageviews.size} タイトル（${pv.window?.start}-${pv.window?.end}）`);
  } catch {
    console.warn("pageviews.json が無いのでページビューは使いません");
  }

  // ゲームカタログ@Wiki で「良作」と判定されている作品（標準の底上げに使う）
  let catalogGood = new Set();
  let catalogRated = new Set();
  try {
    const cat = JSON.parse(await readFile(CATALOG, "utf8"));
    catalogGood = new Set((cat.goodTitles ?? []).map((t) => normalizeTitle(t)));
    // クソゲー・バカゲー等も「名前が知られている」ので標準に入れる
    catalogRated = new Set((cat.ratedTitles ?? []).map((t) => normalizeTitle(t)));
    console.log(`ゲームカタログ: 良作 ${catalogGood.size} 件 / 判定あり ${catalogRated.size} 件`);
  } catch {
    console.warn("gcmatome.json が無いのでカタログ判定は使いません");
  }

  // Web検索で確認した機種（platform-overrides.json）と、レトロゲームのしおりのハード別売上
  let overrides = {};
  try {
    overrides = JSON.parse(await readFile(PLATFORM_OVERRIDES, "utf8")).platforms ?? {};
  } catch {
    /* 無くても動く */
  }
  const retroPlatform = new Map();
  try {
    const retro = JSON.parse(await readFile(SALES_RETRO, "utf8"));
    for (const e of retro.entries ?? []) {
      const k = `${normalizeTitle(e.title)}|${e.date ?? ""}`;
      if (!retroPlatform.has(k)) retroPlatform.set(k, e.hardware);
    }
  } catch {
    /* 無くても動く */
  }
  // 英語記事名 → 日本語記事名（Wikidataのサイトリンク）。同じゲームの英日重複を畳むのに使う
  let enJa = new Map();
  try {
    const pairs = JSON.parse(await readFile(EN_JA, "utf8")).pairs ?? {};
    for (const [en, ja] of Object.entries(pairs)) {
      enJa.set(normalizeTitle(en), normalizeTitle(ja));
    }
    console.log(`英日タイトル対応: ${enJa.size} 件`);
  } catch {
    console.warn("en-ja-titles.json が無いので英日の重複統合はしません");
  }
  const canonicalTitle = (t) => {
    const k = normalizeTitle(t);
    const ja = enJa.get(k);
    return ja ?? k;
  };

  const platformOf = (g) => overrides[`${g.t}|${g.d}`] ?? g.p ?? retroPlatform.get(`${normalizeTitle(g.t)}|${g.d}`) ?? null;

  const extraPlatforms = Object.values(overrides);
  const platforms = [...new Set([...src.games.map((g) => platformOf(g)).filter(Boolean), ...extraPlatforms])].sort();
  const platformIndex = new Map(platforms.map((p, i) => [p, i]));
  const seriesList = [...new Set(src.games.map((g) => cleanSeries(g.s)).filter(Boolean))].sort();
  const seriesIndex = new Map(seriesList.map((s, i) => [s, i]));

  // 1) 各タイトルの材料を集める
  const slByTitle = new Map();
  const records = [];
  let skippedHardware = 0;
  let skippedYearTitles = 0;
  for (const g of src.games) {
    if (DROP_HARDWARE && HARDWARE.has(g.t)) {
      skippedHardware += 1;
      continue;
    }
    // 「バイオハザード（2002）」のような、原題と区別するための年号付きタイトルは出題しない
    if (/[（(]\d{4}[）)]\s*$/.test(g.t)) {
      skippedYearTitles += 1;
      continue;
    }
    const hit = lookup(g.t);
    const sl = hit?.sitelinks ?? 0;
    slByTitle.set(g.t, sl);
    const own = salesExact.get(normalizeTitle(g.t));
    const pf = platformOf(g);
    const base = editionBase(g.t) ?? variantBasePrefix(g.t, slByTitle);
    records.push({ g, sl, own, base, pf, isVariant: Boolean(base && own === undefined) });
  }

  // 2) 定番の判定（年代の枠は使わない）
  //    販売本数 S_SALES 万本以上、または言語版リンク数 S_MIN 以上のものを定番とする。
  const isCanon = new Set();
  for (const r of records) {
    if (r.isVariant) continue;
    const own = r.own ?? 0;
    const apps = appExact.get(normalizeTitle(r.g.t)) ?? 0;
    if (own >= S_SALES || apps >= APP_S) isCanon.add(r.g.t);
  }

  // 3) 段階を決める
  const cards = [];
  const tierCount = { 1: 0, 2: 0, 3: 0 };
  const samples = { 1: [], 2: [], 3: [] };
  let demotedVariants = 0;
  const manualApplied = [];
  const eraCount = {};

  for (const r of records) {
    const apps = appExact.get(normalizeTitle(r.g.t)) ?? 0;
    const key = normalizeTitle(r.g.t);
    const inCatalog = catalogGood.has(key) || catalogRated.has(key);
    const views = pageviews.get(key) ?? 0;
    let tier = isCanon.has(r.g.t) ? 3 : (r.own ?? 0) >= A_SALES || apps >= 1 || r.sl >= A_MIN || inCatalog || views >= A_VIEWS ? 2 : 1;

    if (FORCE_B.has(r.g.t)) tier = 1;

    // 検定・資格系の実用ソフトは、売れていても「定番のゲーム」としては扱わない
    if (tier === 3 && /検定|漢検|英検|資格/.test(r.g.t)) tier = 2;

    if (r.isVariant) {
      tier = Math.min(tier, 2);
      if ((slByTitle.get(r.base) ?? 0) >= A_MIN) tier = 1;
      demotedVariants += 1;
    }

    const manualTier = MANUAL_TIER.get(`${r.g.t}|${r.g.d}`);
    if (manualTier !== undefined) {
      tier = manualTier;
      manualApplied.push(`${r.g.t}|${r.g.d} → ${manualTier}`);
    }

    tierCount[tier] += 1;
    const era = eraOf(r.g.d);
    if (tier === 3) eraCount[era] = (eraCount[era] ?? 0) + 1;
    if (samples[tier].length < 12) samples[tier].push(r.g.t + " (" + r.g.d + ")");
    cards.push([
      r.g.i,
      r.g.t,
      r.pf ? platformIndex.get(r.pf) : -1,
      r.g.d,
      tier,
      cleanSeries(r.g.s) ? seriesIndex.get(cleanSeries(r.g.s)) : -1,
    ]);
  }

  // 見た目で区別がつかないタイトル（空白・中黒・ダッシュだけの違い）は、
  // プレイヤーから同じカードに見えて正解年が割れるので、古いほうだけ残す。
  const invisibleKey = (t) => {
    // 「イースI・II」と「イースIII」のように、中黒を消すとローマ数字が繋がって
    // 別作品が同じ文字列になる場合は統合しない（キーに印を付けて分ける）
    const romanMerge = /[0-9IVX][・･][0-9IVX]/;
    const base = t.normalize("NFKC").replace(/[\s・･\-‐–—~〜]/g, "").toLowerCase();
    return romanMerge.test(t) ? `${base}#${t}` : base;
  };
  const hasJa = (t) => /[\u3040-\u30ff\u3400-\u9fff]/.test(t);
  const grouped = new Map();
  for (const card of cards) {
    // 機種が分かっていて違うなら別カードとして残す
    const key = invisibleKey(canonicalTitle(card[1])) + "|" + (card[2] >= 0 ? platforms[card[2]] : "");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(card);
  }
  const dedupedCards = [];
  let droppedLookalikes = 0;
  for (const list of grouped.values()) {
    if (list.length === 1) {
      dedupedCards.push(list[0]);
      continue;
    }
    droppedLookalikes += list.length - 1;
    // 日付は最も古いもの、タイトルは日本語表記を優先
    const oldest = list.reduce((a, b) => (b[3] < a[3] ? b : a));
    const out = oldest.slice();
    const jaCard = list.find((c) => hasJa(c[1]));
    if (jaCard) out[1] = jaCard[1];
    dedupedCards.push(out);
  }
  cards.length = 0;
  cards.push(...dedupedCards);
  if (droppedLookalikes) console.log(`重複を統合: ${droppedLookalikes} 枚を除外`);

  // 統合で枚数が変わったので段階を数え直す
  for (const k of Object.keys(tierCount)) tierCount[k] = 0;
  for (const card of cards) tierCount[card[4]] += 1;

  // 元データに入っていない作品（東方Project原作など）を追加する
  let extraCount = 0;
  try {
    const extras = JSON.parse(await readFile(EXTRAS, "utf8"));
    let nextId = Math.max(...src.games.map((g) => g.i)) + 1;
    for (const e of extras.games ?? []) {
      let pIdx = platforms.indexOf(e.platform);
      if (pIdx < 0) { platforms.push(e.platform); pIdx = platforms.length - 1; platformIndex.set(e.platform, pIdx); }
      let sIdx = seriesList.indexOf(e.series);
      if (sIdx < 0 && e.series) { seriesList.push(e.series); sIdx = seriesList.length - 1; seriesIndex.set(e.series, sIdx); }
      cards.push([nextId, e.title, pIdx, e.date, 3, sIdx]);
      tierCount[3] += 1;
      nextId += 1;
      extraCount += 1;
    }
    if (extraCount) console.log(`追加タイトル: ${extraCount} 件（${extras.source ?? ""}）`);
  } catch {
    /* 追加分が無ければ何もしない */
  }

  const out = {
    v: 1,
    source: "ゲーム発売日･周年データベース (https://game-release-date.com)",
    fameSource: "販売本数（Wikipedia ミリオンセラー一覧）＋ Wikidata sitelinks",
    builtAt: new Date().toISOString(),
    thresholds: { S: S_MIN, A: A_MIN, quota: S_QUOTA, sales: S_SALES },
    platforms,
    series: seriesList,
    cards,
  };

  await mkdir(OUT_DIR, { recursive: true });
  const json = JSON.stringify(out);
  await writeFile(OUT, json);

  console.log(`cards: ${cards.length} (hardware skipped: ${skippedHardware}, 再発売を格下げ: ${demotedVariants})`);
  if (manualApplied.length) console.log(`手動の段階指定: ${manualApplied.join(" / ")}`);
  console.log(`  S(定番)  : ${tierCount[3]}`);
  console.log(`  A(標準)  : ${tierCount[2]}`);
  console.log(`  B(マニア): ${tierCount[1]}`);
  const eraCountS = {};
  for (const card of cards) {
    if (card[4] === 3) {
      const e = eraOf(card[3]);
      eraCountS[e] = (eraCountS[e] ?? 0) + 1;
    }
  }
  console.log("\n年代別の定番: " + Object.entries(eraCountS).sort().map(([e, n]) => `${e}:${n}`).join("  "));
  for (const tier of [3, 2, 1]) {
    console.log(`\n  [${tier}] 例: ${samples[tier].join(" / ")}`);
  }
  console.log(`\nplatforms: ${platforms.length}  series: ${seriesList.length}`);
  console.log(`size: ${(json.length / 1024 / 1024).toFixed(2)} MB -> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});




















