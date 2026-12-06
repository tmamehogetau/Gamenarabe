#!/usr/bin/env node
// 「レトロゲームのしおり」(https://retrogamebm.com) のハード別売上ランキングから、
// 国内販売本数つきのゲーム一覧を作る。
//
// このサイトの強み:
//   - 日本国内の販売本数が数字で入っている（ミリオン未満も含む）
//   - ハードごとに上位50本ずつなので、年代がそこそこ散る
//   - 発売日も併記されているので照合に使える
//
// 出力: data/sales-retro.json { source, fetchedAt, entries: [{title, hardware, sales, date}] }

import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "data", "sales-retro.json");
const UA = "htster-databuild/0.1 (offline personal project)";
const BASE = "https://retrogamebm.com";

// 売上ランキングが存在するハード（/ranking/<slug>/）
const PLATFORMS = [
  ["cassette-vision", "カセットビジョン"],
  ["sg1000", "SG-1000"],
  ["nes", "ファミコン"],
  ["pv1000", "PV-1000"],
  ["super-cassette-vision", "スーパーカセットビジョン"],
  ["segamark3", "セガ・マーク3"],
  ["nes-disk", "ディスクシステム"],
  ["pce", "PCエンジン"],
  ["md", "メガドライブ"],
  ["gb", "ゲームボーイ"],
  ["ng", "ネオジオ"],
  ["gg", "ゲームギア"],
  ["snes", "スーパーファミコン"],
  ["mdcd", "メガCD"],
  ["3do", "3DO"],
  ["ngcd", "ネオジオCD"],
  ["saturn", "セガサターン"],
  ["ps1", "PlayStation"],
  ["super32x", "スーパー32X"],
  ["pcfx", "PC-FX"],
  ["vb", "バーチャルボーイ"],
  ["loopy", "カシオルーピー"],
  ["n64", "NINTENDO64"],
  ["ngp", "ネオジオポケット"],
  ["dc", "ドリームキャスト"],
  ["wonderswan", "ワンダースワン"],
  ["ngpc", "ネオジオポケットカラー"],
  ["ps2", "PlayStation 2"],
  ["gba", "ゲームボーイアドバンス"],
  ["ngc", "ニンテンドーゲームキューブ"],
  ["xbox", "Xbox"],
  ["ds", "ニンテンドーDS"],
  ["psp", "PlayStation Portable"],
  ["xbox360", "Xbox 360"],
  ["ps3", "PlayStation 3"],
  ["wii", "Wii"],
  ["3ds", "ニンテンドー3DS"],
  ["psvita", "PlayStation Vita"],
  ["wiiu", "Wii U"],
  ["ps4", "PlayStation 4"],
  ["xboxone", "Xbox One"],
  ["switch", "Nintendo Switch"],
  ["xbox-xs", "Xbox Series X|S"],
  ["ps5", "PlayStation 5"],
  ["switch2", "Nintendo Switch 2"],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 表の1行から「タイトル・売上・発売日」を取り出す */
function parseRows(html) {
  const rows = [];
  const re =
    /<td><a href="[^"]*">([^<]+)<\/a><\/td><td><div class="ranking-sales">約([\d,]+)本<\/div><\/td><td>([^<]*)<\/td>/g;
  for (const m of html.matchAll(re)) {
    const title = m[1].trim();
    const sales = Number(m[2].replaceAll(",", "")) / 10000; // 万本に揃える
    const dateText = m[3].trim();
    const dm = dateText.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
    const date = dm
      ? `${dm[1]}-${String(+dm[2]).padStart(2, "0")}-${String(+dm[3]).padStart(2, "0")}`
      : null;
    rows.push({ title, sales, date });
  }
  return rows;
}

async function main() {
  await mkdir(path.dirname(OUT), { recursive: true });
  const entries = [];
  const seen = new Set();
  let failed = [];

  for (const [slug, label] of PLATFORMS) {
    const url = `${BASE}/ranking/${slug}/`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(25000) });
      if (!res.ok) {
        failed.push(`${slug}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      const rows = parseRows(html);
      for (const r of rows) {
        const key = `${r.title}|${r.date ?? ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({ ...r, hardware: label });
      }
      console.log(`  ${label}: ${rows.length} 件`);
    } catch (e) {
      failed.push(`${slug}: ${e.message}`);
    }
    await sleep(600);
  }

  entries.sort((a, b) => b.sales - a.sales);
  await writeFile(
    OUT,
    JSON.stringify(
      {
        source: "レトロゲームのしおり(https://retrogamebm.com/ranking/)",
        fetchedAt: new Date().toISOString(),
        count: entries.length,
        entries,
      },
      null,
      1,
    ),
  );

  const salesValues = entries.map((e) => e.sales).sort((a, b) => a - b);
  const q = (p) => salesValues[Math.floor((salesValues.length - 1) * p)] ?? 0;
  console.log(`\n合計: ${entries.length} 件（失敗 ${failed.length}）`);
  if (failed.length) console.log("失敗:", failed.join(" / "));
  console.log(`売上分布(万本) p25=${q(0.25)} p50=${q(0.5)} p75=${q(0.75)} p90=${q(0.9)}`);
  console.log("上位5件:", entries.slice(0, 5).map((e) => `${e.title}(${e.sales}万)`).join(" / "));
  console.log(`-> ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
