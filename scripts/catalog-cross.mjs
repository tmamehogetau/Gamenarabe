#!/usr/bin/env node
// ゲームカタログ@Wiki の「判定別ゲーム一覧」を3区分に分けて、
// こちらのデッキ（定番S / 標準A / 収録全体）と突き合わせる。
//
//   良作        … 良作（機種別）の各一覧
//   判定あり    … クソゲー（機種別）＋ その他の判定
//   判定なし    … 判定なし の各一覧
//
// サイトは Cloudflare で直接読めないため Wayback 経由。取得したページは
// data/catalog-cache/ に保存して再実行を速くする。

import { writeFile, mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "catalog-groups.json");
const CACHE = path.join(ROOT, "data", "catalog-cache");
const INDEX_URL = "https://web.archive.org/web/20261203094714/https://w.atwiki.jp/gcmatome/pages/2082.html";
const UA = "htster-databuild/0.1 (offline personal project)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ADMIN = /^(登録|ログイン|メニュー|トップ|総合案内|統合|投稿|はじめに|記事作成|記事の構成|判定|記事一覧|テンプレ|略語|FAQ|記事下書き|サンドボックス|新着|過去ログ|\d{4}年|クソゲー|凡作|賛否両論|迷作|佳作|名作|良作|未作成|更新|編集|新規|アットウィキ|atwiki|この|ページ|一覧|画像|掲示板|コメント|リンク|バカゲー)/;

const norm = (s) =>
  s.normalize("NFKC").replace(/\s+/g, "").replace(/[（(][^）)]*[）)]/g, "").toLowerCase();

async function getCached(cacheKey, url, tries = 3) {
  const file = path.join(CACHE, `${cacheKey}.html`);
  if (existsSync(file)) return readFile(file, "utf8");
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60000) });
      if (res.status === 429 || res.status >= 500) {
        await sleep(4000 * (i + 1));
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      await writeFile(file, html);
      return html;
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(2500 * (i + 1));
    }
  }
  throw new Error("取得失敗");
}

function links(html) {
  return [...new Map([...html.matchAll(/<a[^>]+href="([^"]*gcmatome\/pages\/(\d+)\.html)"[^>]*>([\s\S]*?)<\/a>/g)]
    .map((m) => [m[2], { id: m[2], href: m[1], text: m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() }]))
    .values()]
    .filter((l) => l.text);
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  const index = await getCached("index-2082", INDEX_URL);

  const heads = [...index.matchAll(/<(h[2-4])[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => ({
    text: m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
    index: m.index,
  }));

  const sectionOf = (nameRe) => {
    const start = heads.find((h) => nameRe.test(h.text));
    if (!start) return [];
    const end = heads.find((h) => h.index > start.index);
    return links(index.slice(start.index, end ? end.index : index.length));
  };

  const groups = {
    良作: sectionOf(/^良作（機種別）$/),
    判定あり: [...sectionOf(/^クソゲー（機種別）$/), ...sectionOf(/^その他の判定$/)],
    判定なし: sectionOf(/^判定なし$/),
  };

  const src = JSON.parse(await readFile(path.join(ROOT, "data", "source.json"), "utf8"));
  const deck = JSON.parse(await readFile(path.join(ROOT, "public", "deck.json"), "utf8"));
  const tierByTitle = new Map(deck.cards.map((c) => [c[1], c[4]]));
  const deckIndex = new Map();
  for (const t of src.games.map((g) => g.t)) deckIndex.set(norm(t), t);

  const result = {};
  const claimed = new Set(); // 先に処理した区分の作品を、後の区分から除く
  for (const [group, pages] of Object.entries(groups)) {
    const titles = new Set();
    for (const p of pages) {
      const url = p.href.startsWith("//") ? `https:${p.href}` : p.href;
      try {
        const html = await getCached(`page-${p.id}`, url);
        for (const l of links(html)) {
          if (l.text.length > 60 || ADMIN.test(l.text)) continue;
          titles.add(l.text);
        }
      } catch (e) {
        console.log(`  ${group}/${p.text}: 失敗 ${e.message}`);
      }
      await sleep(300);
    }

    let inDeck = 0, s = 0, a = 0, b = 0;
    for (const t of titles) {
      const key = norm(t);
      if (claimed.has(key)) continue;
      claimed.add(key);
      const deckTitle = deckIndex.get(key);
      if (!deckTitle) continue;
      inDeck += 1;
      const tier = tierByTitle.get(deckTitle);
      if (tier === 3) s += 1;
      else if (tier === 2) a += 1;
      else b += 1;
    }
    result[group] = { pages: pages.length, catalogTitles: titles.size, inDeck, s, a, b };
    console.log(`${group}: ページ${pages.length} / カタログ${titles.size} / デッキ収録${inDeck} (S${s} A${a} B${b})`);
  }

  await writeFile(OUT, JSON.stringify({ source: "ゲームカタログ@Wiki", fetchedAt: new Date().toISOString(), result }, null, 1));

  console.log("\n区分          | カタログ | 収録 | 定番S | 標準A | マニアB | 収録率 | S率 | A率");
  for (const [g, r] of Object.entries(result)) {
    const rate = (n) => (r.inDeck ? ((n / r.inDeck) * 100).toFixed(1) + "%" : "-");
    console.log(
      `${g.padEnd(8, "　")} | ${String(r.catalogTitles).padStart(6)} | ${String(r.inDeck).padStart(4)} | ${String(r.s).padStart(5)} | ${String(r.a).padStart(5)} | ${String(r.b).padStart(6)} | ${((r.inDeck / r.catalogTitles) * 100).toFixed(1)}% | ${rate(r.s)} | ${rate(r.a)}`,
    );
  }
  console.log(`\n-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

