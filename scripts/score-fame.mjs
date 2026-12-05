#!/usr/bin/env node
// 知名度スコアを Wikidata から一括取得する。
//
// 以前は「タイトルごとに ja.wikipedia へ1件ずつ照会」する方式だったが、
// Wikipedia API のレート制限（HTTP 429）で現実的でなかったため、
// Wikidata Query Service に「ビデオゲームの一覧＋日本語ラベル＋言語版リンク数」を
// まとめて問い合わせ、ローカルで突き合わせる方式に変更した。
//
// 出力: data/fame.json  { version: 2, method, entries: { <正規化ラベル>: {qid, sitelinks, ja, hit} } }

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "data", "source.json");
const OUT = path.join(ROOT, "data", "fame.json");
const UA = "htster-databuild/0.1 (personal offline project)";
const ENDPOINT = "https://query.wikidata.org/sparql";
const PAGE = 10000;

// sitelinks の範囲で分割して、1クエリが重くなりすぎないようにする
const BUCKETS = [
  [200, Infinity],
  [100, 200],
  [60, 100],
  [40, 60],
  [25, 40],
  [15, 25],
  [10, 15],
  [5, 10],
  [2, 5],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function normalizeTitle(s) {
  return s
    .normalize("NFKC")
    .replace(/[\s\u3000]/g, "")
    .replace(/[・･:：\-‐–—~〜!！?？'"“”‘’、,.]/g, "")
    .toLowerCase();
}

function buildQuery(lo, hi, offset) {
  const hiFilter = hi === Infinity ? "" : `FILTER(?sl < ${hi})`;
  return `
SELECT DISTINCT ?item ?label ?sl ?jaArticle WHERE {
  ?item wdt:P31 ?t .
  ?t wdt:P279* wd:Q7889 .
  ?item wikibase:sitelinks ?sl .
  FILTER(?sl >= ${lo})
  ${hiFilter}
  ?item rdfs:label ?label .
  FILTER(LANG(?label) = "ja")
  OPTIONAL {
    ?jaArticle schema:about ?item ;
                schema:isPartOf <https://ja.wikipedia.org/> .
  }
}
LIMIT ${PAGE}
OFFSET ${offset}
`;
}

async function sparql(query, tries = 4) {
  const url = `${ENDPOINT}?format=json&query=${encodeURIComponent(query)}`;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/sparql-results+json" },
      });
      if (res.status === 429 || res.status >= 500) {
        const wait = 5000 * (attempt + 1);
        console.log(`  HTTP ${res.status} -> ${wait / 1000}s 待機`);
        await sleep(wait);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (e) {
      if (attempt === tries - 1) throw e;
      await sleep(4000 * (attempt + 1));
    }
  }
  throw new Error("SPARQL: 応答なし");
}

async function main() {
  await mkdir(path.dirname(OUT), { recursive: true });
  const src = JSON.parse(await readFile(SRC, "utf8"));
  const wanted = new Set(src.games.map((g) => normalizeTitle(g.t)));
  console.log(`対象タイトル: ${wanted.size}`);

  const entries = {};
  let raw = 0;

  for (const [lo, hi] of BUCKETS) {
    let offset = 0;
    for (;;) {
      const data = await sparql(buildQuery(lo, hi, offset));
      const rows = data.results?.bindings ?? [];
      for (const row of rows) {
        raw += 1;
        const label = row.label?.value ?? "";
        const key = normalizeTitle(label);
        if (!key) continue;
        const sl = Number(row.sl?.value ?? 0);
        const prev = entries[key];
        if (!prev || prev.sitelinks < sl) {
          entries[key] = {
            qid: row.item.value.split("/").pop(),
            label,
            sitelinks: sl,
            ja: Boolean(row.jaArticle?.value),
            hit: true,
          };
        }
      }
      console.log(`  sitelinks ${lo}-${hi === Infinity ? "∞" : hi}: ${rows.length} 行 (offset ${offset})`);
      if (rows.length < PAGE) break;
      offset += PAGE;
      await sleep(1200);
    }
    await sleep(800);
  }

  const matched = [...wanted].filter((k) => k in entries).length;
  const out = {
    version: 2,
    method: "wikidata-sparql",
    builtAt: new Date().toISOString(),
    counts: { raw, uniqueLabels: Object.keys(entries).length, wanted: wanted.size, matched },
    entries,
  };
  await writeFile(OUT, JSON.stringify(out));
  console.log(`\n取得ラベル: ${out.counts.uniqueLabels}  一致: ${matched}/${wanted.size}`);
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
