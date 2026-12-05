#!/usr/bin/env node
// ゲーム発売日･周年データベース (https://game-release-date.com) の WordPress REST API から
// 全ゲームの発売日を抽出し、data/source.json に書き出す。
//
// 出典: ゲーム発売日･周年データベース (game-release-date.com)
// robots.txt は /wp-admin/ 以外を許可。取得は 100件/page × 5ページのみで、
// 生レスポンスを data/raw/ にキャッシュするので再実行時はサイトを叩かない。

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const SITE = "https://game-release-date.com";
const UA = "htster-databuild/0.1 (+personal offline project)";
const ROOT = path.resolve(import.meta.dirname, "..");
const RAW_DIR = path.join(ROOT, "data", "raw");
const OUT = path.join(ROOT, "data", "source.json");
const PER_PAGE = 100;

// タイトル末尾の括弧が「機種」を表すときだけ分離する。
// ここに無い語（年号・版名・人名など）はタイトルの一部として残す。
const PLATFORMS = {
  FC: "ファミコン",
  "ファミコン": "ファミコン",
  FDS: "ディスクシステム",
  "ディスクシステム": "ディスクシステム",
  SFC: "スーパーファミコン",
  "スーパーファミコン": "スーパーファミコン",
  GB: "ゲームボーイ",
  "ゲームボーイ": "ゲームボーイ",
  GBC: "ゲームボーイカラー",
  "ゲームボーイカラー": "ゲームボーイカラー",
  GBA: "ゲームボーイアドバンス",
  "ゲームボーイアドバンス": "ゲームボーイアドバンス",
  N64: "NINTENDO64",
  "NINTENDO64": "NINTENDO64",
  GC: "ゲームキューブ",
  "ゲームキューブ": "ゲームキューブ",
  DS: "ニンテンドーDS",
  "ニンテンドーDS": "ニンテンドーDS",
  "DSi": "ニンテンドーDSi",
  "3DS": "ニンテンドー3DS",
  "ニンテンドー3DS": "ニンテンドー3DS",
  Wii: "Wii",
  WiiU: "Wii U",
  "Wii U": "Wii U",
  Switch: "Nintendo Switch",
  "Nintendo Switch": "Nintendo Switch",
  "スイッチ": "Nintendo Switch",
  PS: "PlayStation",
  PS1: "PlayStation",
  PlayStation: "PlayStation",
  PS2: "PlayStation 2",
  "PlayStation 2": "PlayStation 2",
  PS3: "PlayStation 3",
  PS4: "PlayStation 4",
  PS5: "PlayStation 5",
  PSP: "PSP",
  PSVita: "PS Vita",
  "PS Vita": "PS Vita",
  Vita: "PS Vita",
  SS: "セガサターン",
  "セガサターン": "セガサターン",
  DC: "ドリームキャスト",
  "ドリームキャスト": "ドリームキャスト",
  MD: "メガドライブ",
  "メガドライブ": "メガドライブ",
  GG: "ゲームギア",
  "ゲームギア": "ゲームギア",
  PCE: "PCエンジン",
  "PCエンジン": "PCエンジン",
  WS: "ワンダースワン",
  "ワンダースワン": "ワンダースワン",
  NG: "ネオジオ",
  NEOGEO: "ネオジオ",
  "ネオジオ": "ネオジオ",
  "3DO": "3DO",
  MSX: "MSX",
  AC: "アーケード",
  "アーケード": "アーケード",
  ARCADE: "アーケード",
  PC: "PC",
  "PC-98": "PC-98",
  "X68000": "X68000",
  Xbox: "Xbox",
  "Xbox One": "Xbox One",
  "Xbox Series X": "Xbox Series X|S",
  "Xbox 360": "Xbox 360",
  VB: "バーチャルボーイ",
  "バーチャルボーイ": "バーチャルボーイ",
};

const DATE_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/;

function stripTags(s) {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function splitPlatform(rawTitle) {
  const m = rawTitle.match(/^(.*?)\s*[（(]([^）)]*)[）)]\s*$/);
  if (!m) return { title: rawTitle, platform: null, platformRaw: null };
  const token = m[2].trim();
  const canonical = PLATFORMS[token];
  if (!canonical) return { title: rawTitle, platform: null, platformRaw: null };
  return { title: m[1].trim(), platform: canonical, platformRaw: token };
}

function parseTables(html) {
  const out = [];
  for (const tb of html.split(/<table[^>]*>/).slice(1)) {
    const rows = [...tb.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) =>
      [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => stripTags(c[1])),
    );
    const rec = {};
    for (const cells of rows) {
      if (cells.length >= 2) rec[cells[0]] = cells[1];
    }
    if (rec["タイトル"] && rec["発売日"]) out.push(rec);
  }
  return out;
}

async function fetchPage(page) {
  const file = path.join(RAW_DIR, `posts-${page}.json`);
  if (existsSync(file)) return JSON.parse(await readFile(file, "utf8"));
  const url = `${SITE}/wp-json/wp/v2/posts?per_page=${PER_PAGE}&page=${page}&_fields=id,slug,title,content`;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`posts page ${page}: HTTP ${res.status}`);
  const json = await res.json();
  await writeFile(file, JSON.stringify(json));
  await new Promise((r) => setTimeout(r, 600));
  return json;
}

async function main() {
  await mkdir(RAW_DIR, { recursive: true });

  const posts = [];
  for (let page = 1; page <= 10; page++) {
    const json = await fetchPage(page);
    posts.push(...json);
    if (json.length < PER_PAGE) break;
  }

  const seen = new Set();
  const games = [];
  const skippedDates = [];
  for (const post of posts) {
    const series = stripTags(post.title?.rendered ?? "");
    for (const rec of parseTables(post.content?.rendered ?? "")) {
      const rawTitle = rec["タイトル"];
      const rawDate = rec["発売日"];
      const m = rawDate.match(DATE_RE);
      if (!m) {
        skippedDates.push(`${rawTitle} / ${rawDate}`);
        continue;
      }
      const key = `${rawTitle}|${rawDate}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const { title, platform, platformRaw } = splitPlatform(rawTitle);
      games.push({
        t: title,
        p: platform,
        r: platformRaw,
        d: `${m[1]}-${String(+m[2]).padStart(2, "0")}-${String(+m[3]).padStart(2, "0")}`,
        s: series.replace(/の発売日[･・]周年一覧$/, ""),
        sl: post.slug,
      });
    }
  }

  games.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.t.localeCompare(b.t, "ja")));
  games.forEach((g, i) => {
    g.i = i;
  });

  await writeFile(
    OUT,
    JSON.stringify({
      source: "ゲーム発売日･周年データベース (https://game-release-date.com)",
      fetchedAt: new Date().toISOString(),
      count: games.length,
      games,
    }),
  );

  const withPlatform = games.filter((g) => g.p).length;
  const byYear = {};
  for (const g of games) {
    const y = g.d.slice(0, 4);
    byYear[y] = (byYear[y] || 0) + 1;
  }
  console.log(`posts: ${posts.length}`);
  console.log(`games: ${games.length} (platform parsed: ${withPlatform})`);
  console.log(`years: ${Object.keys(byYear)[0]} - ${Object.keys(byYear).slice(-1)[0]}`);
  console.log(`skipped (unparsable date): ${skippedDates.length}`);
  if (skippedDates.length) console.log(skippedDates.slice(0, 5).join("\n"));
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
