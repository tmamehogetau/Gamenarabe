#!/usr/bin/env node
// 「ゲーマーズリスト」(http://maximum.minimum.me/dium/) から、
//   - ソフト出荷本数（LIST-S: ファミコン/ゲームボーイ/スーパーファミコン）
//   - 読者ランキング・アワード（LIST-A: ファミ通の読者投票など）
// を取り出して data/gamerslist.json に保存する。
//
// このサイトは PukiWiki で、ページは ?cmd=read&page=<名前> で読める。
// 表は <td> で並ぶので、セルの並びから「タイトル・数値」を推定する。

import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "gamerslist.json");
const UA = "htster-databuild/0.1 (offline personal project)";
const BASE = "http://maximum.minimum.me/dium/index.php";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchPage(page) {
  const url = `${BASE}?cmd=read&page=${encodeURIComponent(page)}`;
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** HTML の表を行ごとのセル配列にする */
function tableRows(html) {
  const rows = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) =>
      m[1]
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&dagger;|&uarr;|&darr;/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (cells.length) rows.push(cells);
  }
  return rows;
}

const SALES_RE = /^([\d.]+)\s*万本$/;
const DATE_RE = /^\d{4}年\d{1,2}月\d{1,2}日$/;
const PLATFORM_RE = /^(FC|GB|SFC|GBA|PS|PS2|PS3|PS4|SS|DC|N64|GC|Wii|WiiU|NSW|Switch|MD|PCE|AC|DS|3DS|PSP|Xbox|X360|XONE|PC|MSX|SMS|GG|VB|NGP|WS|3DO|MCD|SCD|FDS)$/i;

/** 出荷本数の表から {title, sales(万本)} を取り出す */
function parseShipments(html) {
  const out = [];
  for (const cells of tableRows(html)) {
    const salesIdx = cells.findIndex((c) => SALES_RE.test(c));
    if (salesIdx < 0) continue;
    const sales = Number(cells[salesIdx].match(SALES_RE)[1]);
    const title = cells[0];
    if (!title || /^(タイトル|作品|ゲーム|順位|機種)$/.test(title)) continue;
    if (SALES_RE.test(title) || DATE_RE.test(title)) continue;
    out.push({ title, sales });
  }
  return out;
}

/** ランキング表から作品名を取り出す */
function parseRanking(html) {
  const out = [];
  for (const cells of tableRows(html)) {
    // 「順位, 作品, ...」または「1, タイトル」
    if (cells.length < 2) continue;
    const first = cells[0].replace(/[位．.]/g, "");
    const isRank = /^\d+$/.test(first);
    const title = isRank ? cells[1] : cells[0];
    if (!title) continue;
    if (/^(順位|作品|タイトル|ゲーム|機種|会社|ポイント)$/.test(title)) continue;
    if (SALES_RE.test(title) || PLATFORM_RE.test(title) || DATE_RE.test(title)) continue;
    out.push({ rank: isRank ? Number(first) : null, title });
  }
  return out;
}

async function main() {
  await mkdir(path.dirname(OUT), { recursive: true });

  // 1) FrontPage から対象ページを集める
  const front = await fetchPage("FrontPage");
  const pages = [...new Set(
    [...front.matchAll(/page=(LIST-[AS]%2F[^"&]+)/g)].map((m) => decodeURIComponent(m[1])),
  )];
  const shipPages = pages.filter((p) => p.startsWith("LIST-S/"));
  const rankPages = pages.filter((p) => p.startsWith("LIST-A/"));
  console.log(`ページ: 出荷 ${shipPages.length} / ランキング ${rankPages.length}`);

  const shipments = [];
  for (const p of shipPages) {
    try {
      const rows = parseShipments(await fetchPage(p));
      console.log(`  ${p}: ${rows.length} 件`);
      shipments.push(...rows);
    } catch (e) {
      console.log(`  ${p}: 失敗 ${e.message}`);
    }
    await sleep(400);
  }

  const rankings = [];
  const rankingSources = [];
  for (const p of rankPages) {
    try {
      const rows = parseRanking(await fetchPage(p)).filter((r) => r.rank === null || r.rank <= 200);
      if (rows.length) {
        rankingSources.push({ page: p, count: rows.length });
        rankings.push(...rows.map((r) => ({ ...r, source: p })));
      }
    } catch {
      /* 個別の失敗は無視 */
    }
    await sleep(400);
  }
  console.log(`ランキング: ${rankingSources.length} ページ / ${rankings.length} 件`);

  // 作品ごとの登場回数（同じページ内の重複は1回と数える）
  const byTitle = new Map();
  for (const r of rankings) {
    if (!byTitle.has(r.title)) byTitle.set(r.title, new Set());
    byTitle.get(r.title).add(r.source);
  }
  const appearances = [...byTitle].map(([title, set]) => ({ title, count: set.size }));

  await writeFile(
    OUT,
    JSON.stringify(
      {
        source: "ゲーマーズリスト(http://maximum.minimum.me/dium/)",
        fetchedAt: new Date().toISOString(),
        shipments,
        rankings,
        appearances,
        rankingSources,
      },
      null,
      1,
    ),
  );

  const salesTop = shipments.slice().sort((a, b) => b.sales - a.sales).slice(0, 5);
  const rankTop = appearances.sort((a, b) => b.count - a.count).slice(0, 5);
  console.log(`\n出荷本数: ${shipments.length} 件  上位: ${salesTop.map((s) => `${s.title}(${s.sales}万)`).join(" / ")}`);
  console.log(`ランキング登場: ${appearances.length} 作品  上位: ${rankTop.map((a) => `${a.title}(${a.count}回)`).join(" / ")}`);
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
