#!/usr/bin/env node
// 「ゲームカタログ@Wiki ～名作からクソゲーまで～」(w.atwiki.jp/gcmatome) の
// 判定別ゲーム一覧から「良作」に分類された作品タイトルを集める。
//
// サイトは Cloudflare で直接アクセスできない（403）ため、Wayback Machine の
// スナップショット経由で取得する。ページ数は十数枚なので現実的な範囲に収まる。
//
// 出来上がるのは「カタログで良作と判定されているタイトル」の集合。
// 定番(S)ではなく、標準(A)の底上げに使う。

import { writeFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "gcmatome.json");
const SOURCE_PAGE = "https://web.archive.org/web/20261203094714/https://w.atwiki.jp/gcmatome/pages/2082.html";
const UA = "htster-databuild/0.1 (offline personal project)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 一覧ページのリンク文字列から、ゲーム記事ではない管理ページを除く
const ADMIN = /^(登録|ログイン|メニュー|トップ|総合案内|統合|投稿|はじめに|記事作成|記事の構成|判定の定義|記事一覧|テンプレ|略語|FAQ|記事下書き|サンドボックス|新着|過去ログ|\d{4}年|クソゲー|凡作|賛否両論|迷作|佳作|名作・良作|良作（|良作一覧|未作成|更新|編集|新規|アットウィキ|atwiki|この|ページ|一覧|画像|掲示板|コメント)/;

function allLinks(html) {
  return [...html.matchAll(/<a[^>]+href="([^"]*gcmatome\/pages\/(\d+)\.html)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((m) => ({ id: m[2], href: m[1], text: m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text);
}

function articleLinks(html) {
  return [...html.matchAll(/<a[^>]+href="([^"]*gcmatome\/pages\/(\d+)\.html)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((m) => ({ id: m[2], href: m[1], text: m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text && l.text.length <= 60 && !ADMIN.test(l.text));
}

async function fromCache(id, url, tries = 3) {
  const file = path.join(ROOT, "data", "catalog-cache", `page-${id}.html`);
  try {
    return await readFile(file, "utf8");
  } catch {
    return fetchArchived(url, tries);
  }
}

async function fetchArchived(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60000) });
      if (res.status === 429 || res.status >= 500) {
        await sleep(5000 * (i + 1));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(3000 * (i + 1));
    }
  }
  throw new Error("取得失敗");
}

async function main() {
  await mkdir(path.dirname(OUT), { recursive: true });
  const src = JSON.parse(await readFile(path.join(ROOT, "data", "source.json"), "utf8"));
  const deckTitles = new Set(src.games.map((g) => g.t));

  // 1) 判定別一覧の「良作（機種別）」セクションから、機種ごとの一覧ページを集める
  const indexHtml = await fetchArchived(SOURCE_PAGE);
  const heads = [...indexHtml.matchAll(/<(h[2-4])[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => ({
    text: m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
    index: m.index,
  }));
  const sectionOf = (re) => {
    const start = heads.find((h) => re.test(h.text));
    if (!start) return [];
    const end = heads.find((h) => h.index > start.index);
    return [...new Map(allLinks(indexHtml.slice(start.index, end ? end.index : indexHtml.length)).map((l) => [l.id, l])).values()];
  };
  const goodPages = sectionOf(/^良作（機種別）$/);
  // 悪い評価でも名前が知られている作品（クソゲー・バカゲー・劣化など）は標準の対象にする
  const ratedPages = [...sectionOf(/^クソゲー（機種別）$/), ...sectionOf(/^その他の判定$/)];
  const listPages = [...new Map([...goodPages, ...ratedPages].map((p) => [p.id, p])).values()];
  console.log(`一覧ページ: ${listPages.length}（良作 ${goodPages.length} / 判定あり ${ratedPages.length}）`);

  const titles = new Set();
  const ratedTitles = new Set();
  for (const p of listPages) {
    const url = p.href.startsWith("//") ? `https:${p.href}` : p.href;
    try {
      const html = await fromCache(p.id, url);
      const links = articleLinks(html);
      const bucket = goodPages.some((g) => g.id === p.id) ? titles : ratedTitles;
      for (const l of links) bucket.add(l.text);
      console.log(`  ${p.text}: ${links.length} 件（累計 ${titles.size}）`);
    } catch (e) {
      console.log(`  ${p.text}: 失敗 ${e.message}`);
    }
    await sleep(1200);
  }

  // 2) デッキに存在するタイトルだけ残す（表記ゆれは括弧を落として照合）
  // 照合は2段構え。まず記号を保った正規化で一致を見て、
  // 外れたら記号を全部落とした形でもう一度引く（中黒・波ダッシュ・引用符の揺れ対策）
  const normKey = (s) => s.normalize("NFKC").replace(/\s+/g, "").replace(/[（(][^）)]*[）)]/g, "").toLowerCase();
  const looseKey = (s) => normKey(s).replace(/[^\p{L}\p{N}]/gu, "");

  const normalized = new Map();
  const looseMap = new Map();
  for (const t of deckTitles) {
    normalized.set(normKey(t), t);
    const lk = looseKey(t);
    if (!looseMap.has(lk)) looseMap.set(lk, t);
  }
  const matched = [];
  let looseRecovered = 0;
  const mapToDeck = (set, out) => {
    for (const t of set) {
      const deckTitle = normalized.get(normKey(t)) ?? looseMap.get(looseKey(t));
      if (!deckTitle) continue;
      if (!normalized.has(normKey(t))) looseRecovered += 1;
      out.push(deckTitle);
    }
  };
  const goodMatched = [];
  const ratedMatched = [];
  mapToDeck(titles, goodMatched);
  mapToDeck(ratedTitles, ratedMatched);
  console.log(`  （表記ゆれ救済: ${looseRecovered} 件）`);

  // 表の見出しに使われている機種名などがタイトルとして混ざるので落とす
  const NOT_TITLE = /^(FC|SFC|GB|GBA|GBASP|DS|3DS|N64|GC|Wii|WiiU|SWITCH|Switch|PS|PS2|PS3|PS4|PS5|PSP|PSVITA|SS|DC|MD|MCD|GG|PCE|AC|PC|MSX|X68000|NG|NEOGEO|3DO|XBOX|ONE|XSX|XB1|NSW|VC|DL|全機種|その他|携帯|据置|PCFX)$/i;
  const clean = (arr) => [...new Set(arr)].filter((t) => !NOT_TITLE.test(t.trim()) && t.trim().length >= 2);
  const goodUnique = clean(goodMatched);
  const goodSet = new Set(goodUnique);
  // 良作に入っている作品は判定ありから除く
  const ratedUnique = clean(ratedMatched).filter((t) => !goodSet.has(t));

  await writeFile(
    OUT,
    JSON.stringify(
      {
        source: "ゲームカタログ@Wiki (Wayback Machine 経由)",
        fetchedAt: new Date().toISOString(),
        listPages: listPages.map((p) => p.text),
        catalogTitles: titles.size,
        ratedCatalogTitles: ratedTitles.size,
        goodTitles: goodUnique,
        ratedTitles: ratedUnique,
      },
      null,
      1,
    ),
  );

  console.log(`\n良作: カタログ ${titles.size} / 一致 ${goodUnique.length}`);
  console.log(`判定あり: カタログ ${ratedTitles.size} / 一致 ${ratedUnique.length}`);
  console.log("良作の例:", goodUnique.slice(0, 6).join(" / "));
  console.log("判定ありの例:", ratedUnique.slice(0, 6).join(" / "));
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});





