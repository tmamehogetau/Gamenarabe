#!/usr/bin/env node
// 日本語版Wikipedia の記事別ページビューを取得して、知名度の主指標にする。
//
// なぜ pageviews か:
//   Wikidata の sitelinks（何言語版に記事があるか）は「世界での知名度」で、
//   日本国内でだけ人気の作品（ドラクエ、桃鉄、パワプロ等）を過小評価する。
//   ページビューは「日本人がそのタイトルをどれだけ調べたか」に近い。
//
// 手順:
//   1. data/source.json のタイトルを 50件ずつ ja.wikipedia に照会し、記事名を解決
//      （リダイレクトも辿る。ここで「ポケットモンスター 赤」→「ポケットモンスター 赤・緑」が繋がる）
//   2. 記事ごとに直近12ヶ月の月次ページビューを合計
//   3. data/pageviews.json に逐次保存（中断しても続きから再開できる）
//
// 出力: { version, window, labels: { <正規化タイトル>: 記事名 }, articles: { <記事名>: PV合計 } }

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "data", "source.json");
const OUT = path.join(ROOT, "data", "pageviews.json");
const UA = "htster-databuild/0.1 (offline personal project)";
const WIKI = "https://ja.wikipedia.org/w/api.php";
const PV = "https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article";
const BATCH = 50;
const CONCURRENCY = 6;
const GAP_MS = 60;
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

async function postForm(params, tries = 5) {
  const body = new URLSearchParams({ format: "json", ...params });
  for (let attempt = 0; attempt < tries; attempt++) {
    const res = await fetch(WIKI, {
      method: "POST",
      headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429 || res.status >= 500) {
      await sleep(3000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`wiki ${res.status}`);
    return res.json();
  }
  throw new Error("wiki: 応答なし");
}

async function fetchViews(article, win, tries = 3) {
  const url = `${PV}/ja.wikipedia/all-access/user/${encodeURIComponent(article.replaceAll(" ", "_"))}/monthly/${win.start}/${win.end}`;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status === 404) return 0;
      if (res.status === 429) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`pv ${res.status}`);
      const data = await res.json();
      return (data.items ?? []).reduce((sum, i) => sum + (i.views ?? 0), 0);
    } catch (e) {
      if (attempt === tries - 1) throw e;
      await sleep(1000 * (attempt + 1));
    }
  }
  return 0;
}

async function main() {
  const win = window();
  const src = JSON.parse(await readFile(SRC, "utf8"));
  const titles = [...new Set(src.games.map((g) => g.t))];
  console.log(`期間: ${win.start}-${win.end} / タイトル: ${titles.length}`);

  let store = { version: 2, window: win, labels: {}, articles: {} };
  try {
    const prev = JSON.parse(await readFile(OUT, "utf8"));
    if (prev.window?.start === win.start && prev.version === 2) store = prev;
  } catch {
    /* 初回 */
  }
  const { labels, articles } = store;

  // 1) タイトル → 記事名（リダイレクト解決つき）
  const unresolved = titles.filter((t) => !(normalizeTitle(t) in labels));
  console.log(`記事解決: 未処理 ${unresolved.length}`);

  for (let i = 0; i < unresolved.length; i += BATCH) {
    const chunk = unresolved.slice(i, i + BATCH);
    try {
      const data = await postForm({
        action: "query",
        prop: "info",
        redirects: "1",
        titles: chunk.map((t) => t.replace(/[|#<>[\]{}]/g, " ")).join("|"),
      });
      const q = data.query ?? {};
      const steps = [...(q.normalized ?? []), ...(q.redirects ?? [])];
      const chain = (from) => {
        let cur = from;
        for (const s of steps) if (s.from === cur) cur = s.to;
        return cur;
      };
      const pages = new Map(Object.values(q.pages ?? {}).map((p) => [p.title, p]));
      for (const t of chunk) {
        const final = chain(t.replace(/[|#<>[\]{}]/g, " "));
        const page = pages.get(final);
        labels[normalizeTitle(t)] = page && !("missing" in page) ? page.title : null;
      }
    } catch (e) {
      console.error(`  batch ${i}: ${e.message}`);
      await sleep(3000);
      continue;
    }
    if ((i / BATCH) % 40 === 0) {
      await writeFile(OUT, JSON.stringify(store));
      console.log(`  ${Math.min(i + BATCH, unresolved.length)}/${unresolved.length}`);
    }
    await sleep(400);
  }
  await writeFile(OUT, JSON.stringify(store));

  // 2) 記事のページビュー
  const wanted = [...new Set(Object.values(labels).filter(Boolean))];
  const pending = wanted.filter((a) => !(a in articles));
  console.log(`記事: ${wanted.length}（未取得 ${pending.length}）`);

  let done = 0;
  let index = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        const i = index++;
        if (i >= pending.length) return;
        const article = pending[i];
        try {
          articles[article] = await fetchViews(article, win);
        } catch (e) {
          console.error(`  ${article}: ${e.message}`);
        }
        done += 1;
        if (done % 500 === 0) {
          await writeFile(OUT, JSON.stringify(store));
          console.log(`  ${done}/${pending.length}`);
        }
        await sleep(GAP_MS);
      }
    }),
  );

  await writeFile(OUT, JSON.stringify(store));

  const values = Object.entries(labels)
    .map(([, a]) => (a ? articles[a] : undefined))
    .filter((v) => typeof v === "number")
    .sort((a, b) => a - b);
  const q = (p) => values[Math.floor((values.length - 1) * p)] ?? 0;
  console.log(`\n記事あり: ${wanted.length} / タイトル: ${Object.keys(labels).length}`);
  console.log(`PV分布 p10=${q(0.1)} p25=${q(0.25)} p50=${q(0.5)} p75=${q(0.75)} p90=${q(0.9)} p99=${q(0.99)}`);
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
