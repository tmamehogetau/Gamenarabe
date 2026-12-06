#!/usr/bin/env node
// 日本語版Wikipedia の記事別ページビューを取得して、知名度の材料にする。
//
// 注意: MediaWiki の Action API（/w/api.php）はこの環境では 429 で塞がれるが、
//       記事ページとページビュー REST API は通る。よって api.php での記事名解決は行わず、
//       Wikidata の日本語ラベル（data/fame.json の label）を記事名とみなして直接問い合わせる。
//       見つからない記事は 404 が返るので 0 として扱う。
//
// 対象は fame.json で Wikidata に一致したタイトルのみ（それ以外は元から B 扱い）。
// 中断しても data/pageviews.json から続きを再開する。

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "data", "source.json");
const FAME = path.join(ROOT, "data", "fame.json");
const OUT = path.join(ROOT, "data", "pageviews.json");
const UA = "htster-databuild/0.1 (offline personal project)";
const PV = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article";
// Wikimedia は同時接続に厳しい。1件/秒程度なら通る（実測）
const CONCURRENCY = 1;
const GAP_MS = 450;
const TIMEOUT_MS = 20000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeTitle(s) {
  return s
    .normalize("NFKC")
    .replace(/[\s\u3000]/g, "")
    .replace(/[・･:：\-‐–—~〜!！?？'"“”‘’、,.]/g, "")
    .toLowerCase();
}

function window() {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)); // 先月の末日
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
  const f = (d) =>
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  return { start: f(start), end: f(end) };
}

async function fetchViews(article, win, tries = 3) {
  const url = `${PV}/ja.wikipedia/all-access/user/${encodeURIComponent(article.replaceAll(" ", "_"))}/monthly/${win.start}/${win.end}`;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === 404) return 0;
      if (res.status === 429) {
        await sleep(3000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`pv ${res.status}`);
      const data = await res.json();
      return (data.items ?? []).reduce((sum, i) => sum + (i.views ?? 0), 0);
    } catch (e) {
      if (attempt === tries - 1) throw e;
      await sleep(1500 * (attempt + 1));
    }
  }
  return 0;
}

async function main() {
  const win = window();
  const src = JSON.parse(await readFile(SRC, "utf8"));
  const fame = JSON.parse(await readFile(FAME, "utf8")).entries ?? {};

  // 対象: Wikidata に一致したタイトル（ラベルを記事名として使う）
  const targets = new Map(); // 正規化タイトル -> 記事名
  for (const g of src.games) {
    const key = normalizeTitle(g.t);
    if (!key || targets.has(key)) continue;
    const f = fame[key];
    if (!f) continue;
    targets.set(key, f.label || g.t);
  }
  console.log(`期間: ${win.start}-${win.end} / 対象: ${targets.size}`);

  let store = { version: 2, window: win, labels: {}, articles: {} };
  try {
    const prev = JSON.parse(await readFile(OUT, "utf8"));
    if (prev.window?.start === win.start && prev.version === 2) store = prev;
  } catch {
    /* 初回 */
  }
  const { labels, articles } = store;

  const pending = [...targets].filter(([, article]) => articles[article] === undefined);
  console.log(`未取得: ${pending.length}（取得済み記事: ${Object.keys(articles).length}）`);

  let done = 0;
  let index = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        const i = index++;
        if (i >= pending.length) return;
        const [key, article] = pending[i];
        try {
          articles[article] = await fetchViews(article, win);
          labels[key] = article;
        } catch (e) {
          console.error(`  ${article}: ${e.message}`);
        }
        done += 1;
        if (done % 200 === 0) {
          await writeFile(OUT, JSON.stringify(store));
          console.log(`  ${done}/${pending.length}`);
        }
        await sleep(GAP_MS);
      }
    }),
  );

  await writeFile(OUT, JSON.stringify(store));

  const values = Object.values(labels)
    .map((a) => articles[a])
    .filter((v) => typeof v === "number")
    .sort((a, b) => a - b);
  const q = (p) => values[Math.floor((values.length - 1) * p)] ?? 0;
  console.log(`\n記事: ${Object.keys(articles).length} / タイトル: ${Object.keys(labels).length}`);
  console.log(`PV分布 p25=${q(0.25)} p50=${q(0.5)} p75=${q(0.75)} p90=${q(0.9)} p99=${q(0.99)}`);
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});


