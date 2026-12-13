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
const RECENT = path.join(ROOT, "data", "recent-games.json");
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

// 世代を代表する主要ハード本体。ゲーム史の基準点として既定では S(定番) に昇格させる。
const MAJOR_HARDWARE = new Set([
  "ファミリーコンピュータ",
  "ファミリーコンピュータ ディスクシステム",
  "ゲームボーイ",
  "スーパーファミコン",
  "バーチャルボーイ",
  "NINTENDO64",
  "ゲームボーイカラー",
  "ゲームボーイアドバンス",
  "ニンテンドーゲームキューブ",
  "ニンテンドーDS",
  "Wii",
  "ニンテンドー3DS",
  "Wii U",
  "Nintendo Switch",
  "PlayStation",
  "PlayStation 2",
  "PlayStation Portable",
  "PlayStation 3",
  "PlayStation Vita",
  "PlayStation 4",
  "PlayStation 5",
  "メガドライブ",
  "ゲームギア",
  "セガサターン",
  "ドリームキャスト",
  "PCエンジン",
  "ネオジオ（家庭用）",
  "ワンダースワン",
  "Xbox",
  "Xbox 360",
  "Xbox One",
  "Xbox Series X/S",
]);

// 同日発売のバージョン違いを1枚のカードに統合するルール（tier は高い方を引き継ぐ）
const DUAL_VERSION_MERGES = [
  // ポケモン本編
  { date: "1996-02-27", titles: ["ポケットモンスター 赤", "ポケットモンスター 緑"], merged: "ポケットモンスター 赤・緑" },
  { date: "1999-11-21", titles: ["ポケットモンスター 金", "ポケットモンスター 銀"], merged: "ポケットモンスター 金・銀" },
  { date: "2002-11-21", titles: ["ポケットモンスター ルビー", "ポケットモンスター サファイア"], merged: "ポケットモンスター ルビー・サファイア" },
  { date: "2004-01-29", titles: ["ポケットモンスター ファイアレッド", "ポケットモンスター リーフグリーン"], merged: "ポケットモンスター ファイアレッド・リーフグリーン" },
  { date: "2006-09-28", titles: ["ポケットモンスター ダイヤモンド", "ポケットモンスター パール"], merged: "ポケットモンスター ダイヤモンド・パール" },
  { date: "2009-09-12", titles: ["ポケットモンスター ハートゴールド", "ポケットモンスター ソウルシルバー"], merged: "ポケットモンスター ハートゴールド・ソウルシルバー" },
  { date: "2010-09-18", titles: ["ポケットモンスター ブラック", "ポケットモンスター ホワイト"], merged: "ポケットモンスター ブラック・ホワイト" },
  { date: "2012-06-23", titles: ["ポケットモンスター ブラック2", "ポケットモンスター ホワイト2"], merged: "ポケットモンスター ブラック2・ホワイト2" },
  { date: "2013-10-12", titles: ["ポケットモンスター X", "ポケットモンスター Y"], merged: "ポケットモンスター X・Y" },
  { date: "2014-11-21", titles: ["ポケットモンスター オメガルビー", "ポケットモンスター アルファサファイア"], merged: "ポケットモンスター オメガルビー・アルファサファイア" },
  { date: "2016-11-18", titles: ["ポケットモンスター サン", "ポケットモンスター ムーン"], merged: "ポケットモンスター サン・ムーン" },
  { date: "2017-11-17", titles: ["ポケットモンスター ウルトラサン", "ポケットモンスター ウルトラムーン"], merged: "ポケットモンスター ウルトラサン・ウルトラムーン" },
  { date: "2018-11-16", titles: ["ポケットモンスター Let’s Go! ピカチュウ", "ポケットモンスター Let’s Go! イーブイ"], merged: "ポケットモンスター Let’s Go! ピカチュウ・イーブイ" },
  { date: "2019-11-15", titles: ["ポケットモンスター ソード", "ポケットモンスター シールド"], merged: "ポケットモンスター ソード・シールド" },
  { date: "2021-11-19", titles: ["ポケットモンスター ブリリアントダイヤモンド", "ポケットモンスター シャイニングパール"], merged: "ポケットモンスター ブリリアントダイヤモンド・シャイニングパール" },
  { date: "2022-11-18", titles: ["ポケットモンスター スカーレット", "ポケットモンスター バイオレット"], merged: "ポケットモンスター スカーレット・バイオレット" },
  // ポケモン不思議のダンジョン
  { date: "2005-11-17", titles: ["ポケモン不思議のダンジョン 赤の救助隊", "ポケモン不思議のダンジョン 青の救助隊"], merged: "ポケモン不思議のダンジョン 赤の救助隊・青の救助隊" },
  { date: "2007-09-13", titles: ["ポケモン不思議のダンジョン 時の探検隊", "ポケモン不思議のダンジョン 闇の探検隊"], merged: "ポケモン不思議のダンジョン 時の探検隊・闇の探検隊" },
  { date: "2009-08-04", titles: ["ポケモン不思議のダンジョン すすめ!炎の冒険団", "ポケモン不思議のダンジョン いくぞ!嵐の冒険団", "ポケモン不思議のダンジョン めざせ!光の冒険団"], merged: "ポケモン不思議のダンジョン 炎・嵐・光の冒険団" },
  // 妖怪ウォッチ
  { date: "2014-07-10", titles: ["妖怪ウォッチ2 元祖", "妖怪ウォッチ2 本家"], merged: "妖怪ウォッチ2 元祖・本家" },
  { date: "2015-07-11", titles: ["妖怪ウォッチバスターズ 赤猫団", "妖怪ウォッチバスターズ 白犬隊"], merged: "妖怪ウォッチバスターズ 赤猫団・白犬隊" },
  { date: "2016-07-16", titles: ["妖怪ウォッチ3 スシ", "妖怪ウォッチ3 テンプラ"], merged: "妖怪ウォッチ3 スシ・テンプラ" },
  { date: "2017-12-16", titles: ["妖怪ウォッチバスターズ2 秘宝伝説バンバラヤー ソード", "妖怪ウォッチバスターズ2 秘宝伝説バンバラヤー マグナム"], merged: "妖怪ウォッチバスターズ2 秘宝伝説バンバラヤー ソード・マグナム" },
  // イナズマイレブン
  { date: "2009-10-01", titles: ["イナズマイレブン2 脅威の侵略者 ファイア", "イナズマイレブン2 脅威の侵略者 ブリザード"], merged: "イナズマイレブン2 脅威の侵略者 ファイア・ブリザード" },
  { date: "2010-07-01", titles: ["イナズマイレブン3 世界への挑戦!! スパーク", "イナズマイレブン3 世界への挑戦!! ボンバー"], merged: "イナズマイレブン3 世界への挑戦!! スパーク・ボンバー" },
  { date: "2011-12-15", titles: ["イナズマイレブン GO シャイン", "イナズマイレブン GO ダーク"], merged: "イナズマイレブンGO シャイン・ダーク" },
  { date: "2012-12-13", titles: ["イナズマイレブンGO2 クロノ・ストーン ネップウ", "イナズマイレブンGO2 クロノ・ストーン ライメイ"], merged: "イナズマイレブンGO2 クロノ・ストーン ネップウ・ライメイ" },
  { date: "2013-12-05", titles: ["イナズマイレブンGO ギャラクシー ビッグバン", "イナズマイレブンGO ギャラクシー スーパーノヴァ"], merged: "イナズマイレブンGO ギャラクシー ビッグバン・スーパーノヴァ" },
  // その他
  { date: "2001-02-27", titles: ["ゼルダの伝説 ふしぎの木の実 〜大地の章〜", "ゼルダの伝説 ふしぎの木の実 〜時空の章〜"], merged: "ゼルダの伝説 ふしぎの木の実 大地の章・時空の章" },
  { date: "2015-06-25", titles: ["ファイアーエムブレムif 白夜王国", "ファイアーエムブレムif 暗夜王国"], merged: "ファイアーエムブレムif 白夜王国・暗夜王国" },
  { date: "2003-12-12", titles: ["ロックマンエグゼ4 トーナメント レッドサン", "ロックマンエグゼ4 トーナメント ブルームーン"], merged: "ロックマンエグゼ4 トーナメント レッドサン・ブルームーン" },
  { date: "2005-11-23", titles: ["ロックマンエグゼ6 電脳獣グレイガ", "ロックマンエグゼ6 電脳獣ファルザー"], merged: "ロックマンエグゼ6 電脳獣グレイガ・ファルザー" },
  { date: "2006-12-14", titles: ["流星のロックマン ペガサス", "流星のロックマン レオ", "流星のロックマン ドラゴン"], merged: "流星のロックマン ペガサス・レオ・ドラゴン" },
  { date: "2007-11-22", titles: ["流星のロックマン2 ベルセルク×シノビ", "流星のロックマン2 ベルセルク×ダイナソー"], merged: "流星のロックマン2 ベルセルク×シノビ・ダイナソー" },
  { date: "2008-11-13", titles: ["流星のロックマン3 ブラックエース", "流星のロックマン3 レッドジョーカー"], merged: "流星のロックマン3 ブラックエース・レッドジョーカー" },
  { date: "2007-03-29", titles: ["デジモンストーリー サンバースト", "デジモンストーリー ムーンライト"], merged: "デジモンストーリー サンバースト・ムーンライト" },
  { date: "2011-03-03", titles: ["デジモンストーリー 超クロスウォーズ レッド", "デジモンストーリー 超クロスウォーズ ブルー"], merged: "デジモンストーリー 超クロスウォーズ レッド・ブルー" },
];

// 読者ランキング由来で S(3) に入っているややニッチな作品を A(2) に調整する（キーは「タイトル|発売日」）
const DEMOTE_TO_A = new Set([
  "ブリーダー|1986-12-15",
  "ファイティング・ストリート|1988-12-04",
  "がんばれ森川君2号|1997-05-23",
  "ネクストキング 恋の千年王国|1997-06-27",
  "みつめてナイト|1998-03-19",
  "ファーストKiss☆物語|1998-04-27",
  "SIMPLE1500シリーズ Vol.1 THE 麻雀|1998-10-22",
  "アナザー・マインド|1998-11-12",
  "久遠の絆|1998-12-03",
  "久遠の絆 再臨詔|2000-05-18",
  "ボクと魔王|2001-03-15",
  "スカイガンナー|2001-09-27",
  "フリーダムウォーズ|2014-06-26",
]);

// テレビゲーム総選挙・日本ゲーム大賞・TGA GOTY・世界的ヒット作のうち、国内パッケージ売上表から漏れている定番作を S(3) に昇格
const PROMOTE_TO_S = new Set([
  "UNDERTALE|2017-08-16",
  "ファイアーエムブレム 風花雪月|2019-07-26",
  "エーペックスレジェンズ|2019-02-04",
  "ゼノブレイド2|2017-12-01",
  "DARK SOULS III|2016-03-24",
  "ゼノブレイド|2010-06-10",
  "ニーア オートマタ|2017-02-23",
  "どうぶつの森|2001-04-14",
  "Dead by Daylight|2018-04-04",
  "Ghost of Tsushima|2020-07-17",
  "Bloodborne|2015-03-26",
  "ドラゴンクエストビルダーズ2 破壊神シドーとからっぽの島|2018-12-20",
  "ゼルダの伝説 スカイウォードソード|2011-11-23",
  "ペルソナ5 ザ・ロイヤル|2019-10-31",
  "三國志|1988-10-30",
  "ELDEN RING|2022-02-25",
  "SEKIRO: SHADOWS DIE TWICE|2019-03-22",
  "モンスターハンターライズ：サンブレイク|2023-04-28",
  "原神|2020-09-28",
  "フォートナイト|2018-03-08",
  "PLAYERUNKNOWN’S BATTLEGROUNDS|2017-12-12",
  "The Last of Us|2013-06-20",
  "The Last of Us Part II|2020-06-19",
  "オーバーウォッチ オリジンズエディション|2016-05-24",
  "It Takes Two|2021-03-26",
  "バイオハザード7 レジデント イービル|2017-01-26",
  "バイオハザード RE:2|2019-01-25",
  "バイオハザード RE:3|2020-04-03",
  "バイオハザード ヴィレッジ|2021-05-08",
  "バイオハザード RE:4|2023-03-24",
  "ファイナルファンタジーXVI|2023-06-22",
  "ストリートファイター6|2023-06-02",
  "グランツーリスモ7|2022-03-04",
  "ゼノブレイド3|2022-07-29",
  "メトロイド ドレッド|2021-10-08",
  "テイルズ オブ アライズ|2021-09-09",
  "龍が如く7 光と闇の行方|2020-01-16",
  "DEATH STRANDING|2019-11-08",
  "十三機兵防衛圏|2019-11-28",
  "デビルメイクライ5|2019-03-08",
  "モンスターハンターワールド：アイスボーン|2019-09-06",
  "ドラゴンクエストビルダーズ アレフガルドを復活せよ|2016-01-28",
  "ドラゴンクエストヒーローズ 闇竜と世界樹の城|2015-02-26",
  "仁王|2017-02-09",
  "仁王2|2020-03-12",
  "OCTOPATH TRAVELER|2018-07-13",
  "天穂のサクナヒメ|2020-11-12",
  "パラノマサイト FILE23 本所七不思議|2023-03-09",
  "DARK SOULS|2011-09-22",
  "Demon’s Souls|2009-02-05",
  "STEINS;GATE|2009-10-15",
  "イナズマイレブン|2008-08-22",
  "サイバーパンク2077|2020-12-10",
  "ホグワーツ・レガシー|2023-02-10",
  "レッド・デッド・リデンプションII|2018-10-26",
  "デトロイト ビカム ヒューマン|2018-05-25",
  "Marvel’s Spider-Man|2018-09-07",
  "Horizon Zero Dawn|2017-03-02",
  "ゴッド・オブ・ウォー|2005-11-17",
  "ゴッド・オブ・ウォー ラグナロク|2022-11-09",
  "Fallout 4|2015-12-17",
  "The Elder Scrolls V: Skyrim|2011-12-08",
  "グランド・セフト・オート・サンアンドレアス|2007-01-25",
  "DOOM|1994-12-03",
  "Among Us|2020-12-16",
  "Fall Guys|2022-06-21",
  "Hades|2021-06-24",
  "Cuphead|2017-09-29",
  "Hollow Knight|2018-06-13",
  "NEEDY GIRL OVERDOSE|2022-10-27",
  "Stray|2022-07-19",
  "スターデューバレー|2018-01-11",
]);

// 表記違いや原典未収録で自動判定をすり抜けた移植・復刻版の個別補正（キーは「タイトル|発売日」）。
// タイトルだけで原典と区別がつかないものは suffix でハード名を追記する。
const MANUAL_PORT_FIX = new Map([
  ["スーパードンキーコング2|2004-07-01", { tier: 1, suffix: "ゲームボーイアドバンス" }],
  ["スーパードンキーコング3|2005-12-01", { tier: 1, suffix: "ゲームボーイアドバンス" }],
  ["ファイナルファンタジーXIV|2021-05-25", { tier: 1, suffix: "PlayStation 5" }],
  ["信長の野望|2001-09-28", { tier: 1, suffix: "ゲームボーイアドバンス" }],
  ["Minecraft|2018-06-21", { tier: 2, suffix: "Nintendo Switch" }],
  ["機動戦士ガンダム|1995-06-23", { tier: 2, suffix: "PlayStation" }],
  ["Minecraft: PlayStation Vita Edition|2014-10-29", { tier: 1 }],
  ["スーパーマリオアドバンス|2001-03-21", { tier: 1 }],
  ["スーパーマリオアドバンス2|2001-12-14", { tier: 1 }],
  ["スーパーマリオアドバンス3|2002-09-20", { tier: 1 }],
  ["スーパーマリオアドバンス4|2003-07-11", { tier: 1 }],
  ["ファミコンミニ スーパーマリオブラザーズ|2005-09-13", { tier: 1 }],
  ["ゲームボーイ ドラゴンクエストI・II|1999-09-23", { tier: 1 }],
  ["スーパーマリオコレクション スペシャルパック|2010-10-21", { tier: 1 }],
  ["スーパーマリオ 3Dコレクション|2020-09-18", { tier: 1 }],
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

// 純粋な移植・リマスター・廉価版として B(マニア) に落とすタイトルの除外例外（完全新作）
const KEEP_AS_ORIGINAL = new Set([
  "大乱闘スマッシュブラザーズ for Wii U",
  "大乱闘スマッシュブラザーズ for Nintendo 3DS",
]);

// 純粋な移植・リマスター・廉価版を表す語尾（完全版・デラックス・リメイク等は含めない）
const PURE_REISSUE_TAIL =
  /(?:\s*[（(][^）)]*[）)])?\s*(HD\s*(?:リマスター|コレクション|collection|エディション|edition|version|ver\.?|バージョン|[\d.+]+\s*リミックス)|ピクセルリマスター|リマスター(?:ド|版)?|remaster(?:ed)?|GOTY|ゲーム・オブ・ザ・イヤー|the\s*best|ザ・ベスト|ベスト版|廉価版?|お買い得版?|アーカイブス|archives|振動パック対応バージョン|for\s+(?:Nintendo\s*Switch|Switch|PS[1-5]|PlayStation\s*[1-5]?|PSP|PS\s*Vita|Vita|Wii\s*U?|ニンテンドー3DS|3DS|DS|Dreamcast|SEGANET|ワンダースワン|Windows|PC|Xbox(?:\s*\w+)?|GameCube|N64|GBA|GB))(?:\s*(?:特別版|限定版|Vol\.?\s*\d+|\d+))*\s*$/i;

// より古い元タイトルが存在するときに純粋なリマスター・廉価版とみなす接尾辞（正規化後）
const PURE_REISSUE_BASE_SUFFIX =
  /^(?:hd(?:リマスター|コレクション|ver|バージョン)?|ピクセルリマスター|リマスター(?:ド|版)?|remaster(?:ed)?|goty|thebest|ザベスト|ベスト版|廉価版?|アーカイブス|archives|振動パック対応バージョン)$/i;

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
  if (s === "100万本以上売れたゲーム") return "";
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
    // 前方一致は派生作や別タイトルへの知名度誤爆が多いため、完全一致のみを使う
    const best = entries[key] ?? null;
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
  [9999, "2020-26"],
];

function eraOf(date) {
  const y = Number(date.slice(0, 4));
  for (const [limit, label] of ERA_BUCKETS) if (y <= limit) return label;
  return "2020-26";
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
    const normKey = normalizeTitle(g.t);
    const jaKey = enJa.get(normKey) ?? normKey;
    const hit = lookup(g.t) ?? (jaKey !== normKey ? fame.entries?.[jaKey] ?? null : null);
    const sl = hit?.sitelinks ?? 0;
    slByTitle.set(g.t, sl);
    const own = salesExact.get(normKey) ?? (jaKey !== normKey ? salesExact.get(jaKey) : undefined);
    const pf = platformOf(g);
    const base = editionBase(g.t) ?? variantBasePrefix(g.t, slByTitle);
    records.push({ g, sl, own, base, pf, jaKey, isVariant: Boolean(base && own === undefined) });
  }

  // 2) 定番の判定（年代の枠は使わない）
  //    販売本数 S_SALES 万本以上、または読者ランキング APP_S 回以上のものを定番とする。
  const isCanon = new Set();
  const canonCountBySeries = new Map();
  for (const r of records) {
    if (r.isVariant) continue;
    const own = r.own ?? 0;
    const apps = appExact.get(normalizeTitle(r.g.t)) ?? 0;
    if (own >= S_SALES || apps >= APP_S) {
      isCanon.add(r.g.t);
      const ser = cleanSeries(r.g.s);
      if (ser && ser !== "ゲームハード" && ser !== "100万本以上売れたゲーム") {
        canonCountBySeries.set(ser, (canonCountBySeries.get(ser) ?? 0) + 1);
      }
    }
  }
  // 定番(S)を2本以上持つ有名シリーズ（国内向けシリーズ作の B→A 救済に使う）
  const majorSeries = new Set([...canonCountBySeries.entries()].filter(([, n]) => n >= 2).map(([s]) => s));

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
    const inCatalog =
      catalogGood.has(key) ||
      catalogRated.has(key) ||
      (r.jaKey !== key && (catalogGood.has(r.jaKey) || catalogRated.has(r.jaKey)));
    const inMajorSeries = majorSeries.has(cleanSeries(r.g.s));
    // Wikipedia ページビュー単独での昇格は一般名詞・アニメ記事の誤爆が多いため使わない。
    // 代わりに、有名シリーズ所属かつ sitelinks >= 5 の国内向け中堅作を A に救済する。
    let tier = isCanon.has(r.g.t)
      ? 3
      : (r.own ?? 0) >= A_SALES || apps >= 1 || r.sl >= A_MIN || inCatalog || (inMajorSeries && r.sl >= 5)
        ? 2
        : 1;

    if (FORCE_B.has(r.g.t)) tier = 1;

    // 検定・資格・学習・パチスロ等の実用系ソフトは、売れていても「定番のゲーム」としては扱わない
    if (tier === 3 && /検定|漢検|英検|資格|えいご漬け|お料理ナビ|眼力トレーニング|美文字トレーニング|実戦パチスロ/.test(r.g.t)) {
      tier = 2;
    }

    // 主要ハード本体は年表の基準点として S(定番) に昇格させる
    if (MAJOR_HARDWARE.has(r.g.t)) tier = 3;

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

  // ① 同名・異ハード重複（初出以外の2枚目以降）は、末尾にハード名を追加して難易度を1段階落とす（S→A, A→B）。
  //    機種不明な2枚目以降は区別がつかないため初出に統合して除外する。
  const byTitleOnly = new Map();
  for (const card of cards) {
    const key = invisibleKey(canonicalTitle(card[1]));
    if (!byTitleOnly.has(key)) byTitleOnly.set(key, []);
    byTitleOnly.get(key).push(card);
  }
  const resolvedCards = [];
  let labeledMultiPlatform = 0;
  let demotedMultiPlatformS = 0;
  let demotedMultiPlatformA = 0;
  let droppedUnknownDup = 0;
  for (const list of byTitleOnly.values()) {
    if (list.length === 1) {
      resolvedCards.push(list[0]);
      continue;
    }
    list.sort((a, b) => (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0));
    resolvedCards.push(list[0]);
    for (const dup of list.slice(1)) {
      if (dup[2] < 0) {
        droppedUnknownDup += 1;
        continue;
      }
      const pfName = platforms[dup[2]];
      const suffix = `（${pfName}）`;
      if (!dup[1].endsWith(suffix)) {
        dup[1] = `${dup[1]}${suffix}`;
      }
      if (dup[4] === 3) {
        dup[4] = 2;
        demotedMultiPlatformS += 1;
      } else if (dup[4] === 2) {
        dup[4] = 1;
        demotedMultiPlatformA += 1;
      }
      labeledMultiPlatform += 1;
      resolvedCards.push(dup);
    }
  }
  cards.length = 0;
  cards.push(...resolvedCards);
  if (labeledMultiPlatform || droppedUnknownDup) {
    console.log(
      `同名・異ハード対応: ${labeledMultiPlatform} 枚にハード名を追加（S→A: ${demotedMultiPlatformS} 枚 / A→B: ${demotedMultiPlatformA} 枚）/ 機種不明重複を除外: ${droppedUnknownDup} 枚`,
    );
  }

  // ② 純粋な移植・リマスター・廉価版は B(マニア) に落とす（完全版・デラックス・リメイク等は対象外）。
  const earliestByNorm = new Map();
  for (const card of cards) {
    const k = normalizeTitle(card[1]);
    const prev = earliestByNorm.get(k);
    if (!prev || card[3] < prev[3]) earliestByNorm.set(k, card);
  }
  let demotedReissues = 0;
  for (const card of cards) {
    if (card[4] === 1 || KEEP_AS_ORIGINAL.has(card[1])) continue;
    let isPureReissue = PURE_REISSUE_TAIL.test(card[1]);
    if (!isPureReissue) {
      const k = normalizeTitle(card[1]);
      for (let end = k.length - 1; end >= PREFIX_MIN; end--) {
        const orig = earliestByNorm.get(k.slice(0, end));
        if (!orig || orig[3] >= card[3]) continue;
        if (PURE_REISSUE_BASE_SUFFIX.test(k.slice(end))) {
          isPureReissue = true;
          break;
        }
      }
    }
    if (isPureReissue) {
      card[4] = 1;
      demotedReissues += 1;
    }
  }
  if (demotedReissues) console.log(`純粋な移植・リマスター・廉価版をBに格下げ: ${demotedReissues} 枚`);

  // ③ 表記違いや原典未収録ですり抜けた移植・復刻版の個別補正（ハード名追記＋降格）
  let portFixed = 0;
  for (const card of cards) {
    const fix = MANUAL_PORT_FIX.get(`${card[1]}|${card[3]}`);
    if (!fix) continue;
    if (fix.suffix) {
      const tail = `（${fix.suffix}）`;
      if (!card[1].endsWith(tail)) card[1] = `${card[1]}${tail}`;
    }
    card[4] = fix.tier;
    portFixed += 1;
  }
  if (portFixed) console.log(`すり抜け移植の個別補正: ${portFixed} 枚`);

  // ④ アワード・総選挙・世界的ヒット作の S(定番) 昇格
  let promotedToS = 0;
  for (const card of cards) {
    if (card[4] !== 3 && PROMOTE_TO_S.has(`${card[1]}|${card[3]}`)) {
      card[4] = 3;
      promotedToS += 1;
    }
  }
  if (promotedToS) console.log(`定番(S)へ昇格: ${promotedToS} 枚`);

  // ④-b ややニッチな S 作品を A(標準) に調整
  let demotedNiche = 0;
  for (const card of cards) {
    if (card[4] === 3 && DEMOTE_TO_A.has(`${card[1]}|${card[3]}`)) {
      card[4] = 2;
      demotedNiche += 1;
    }
  }
  if (demotedNiche) console.log(`ニッチS作品をAに調整: ${demotedNiche} 枚`);

  // ⑤ 同日発売のバージョン違い（ポケモン赤・緑、メダロット カブト・クワガタ等）を1枚に統合する
  const dualMergeMap = new Map();
  for (const rule of DUAL_VERSION_MERGES) {
    for (const t of rule.titles) {
      dualMergeMap.set(`${t}|${rule.date}`, rule);
    }
  }
  const medarotRe = /^(.*?)[\s　]+(カブト|クワガタ)(?:バージョン|ver\.?)?$/i;
  const mergeBuckets = new Map();
  const afterDualMerge = [];
  let mergedDualGroups = 0;
  let droppedDualCards = 0;
  for (const card of cards) {
    const rule = dualMergeMap.get(`${card[1]}|${card[3]}`);
    if (rule) {
      const bKey = `rule|${rule.date}|${rule.merged}`;
      if (!mergeBuckets.has(bKey)) mergeBuckets.set(bKey, { merged: rule.merged, list: [] });
      mergeBuckets.get(bKey).list.push(card);
      continue;
    }
    const mm = card[1].match(medarotRe);
    if (mm && /メダロット/.test(mm[1])) {
      const base = mm[1].trim();
      const bKey = `medarot|${card[3]}|${base}`;
      if (!mergeBuckets.has(bKey)) mergeBuckets.set(bKey, { merged: `${base} カブト・クワガタ`, list: [] });
      mergeBuckets.get(bKey).list.push(card);
      continue;
    }
    afterDualMerge.push(card);
  }
  for (const bucket of mergeBuckets.values()) {
    if (bucket.list.length === 1) {
      afterDualMerge.push(bucket.list[0]);
      continue;
    }
    const rep = bucket.list[0].slice();
    rep[1] = bucket.merged;
    rep[4] = Math.max(...bucket.list.map((c) => c[4]));
    afterDualMerge.push(rep);
    mergedDualGroups += 1;
    droppedDualCards += bucket.list.length - 1;
  }
  cards.length = 0;
  cards.push(...afterDualMerge);
  if (mergedDualGroups) {
    console.log(`バージョン違い同日発売を統合: ${mergedDualGroups} 組（${droppedDualCards} 枚を統合）`);
  }

  // 統合で枚数が変わったので段階を数え直す
  for (const k of Object.keys(tierCount)) tierCount[k] = 0;
  for (const card of cards) tierCount[card[4]] += 1;

  // 元データに入っていない作品（東方Project原作、2023年後半〜2026年の主要作など）を追加する
  let nextId = Math.max(...src.games.map((g) => g.i)) + 1;
  const existingKeys = new Set(cards.map((c) => `${invisibleKey(canonicalTitle(c[1]))}|${c[3]}`));
  for (const extraPath of [EXTRAS, RECENT]) {
    let added = 0;
    try {
      const extras = JSON.parse(await readFile(extraPath, "utf8"));
      for (const e of extras.games ?? []) {
        const dupKey = `${invisibleKey(canonicalTitle(e.title))}|${e.date}`;
        if (existingKeys.has(dupKey)) continue;
        existingKeys.add(dupKey);
        let pIdx = e.platform ? platforms.indexOf(e.platform) : -1;
        if (e.platform && pIdx < 0) {
          platforms.push(e.platform);
          pIdx = platforms.length - 1;
          platformIndex.set(e.platform, pIdx);
        }
        let sIdx = e.series ? seriesList.indexOf(e.series) : -1;
        if (e.series && sIdx < 0) {
          seriesList.push(e.series);
          sIdx = seriesList.length - 1;
          seriesIndex.set(e.series, sIdx);
        }
        const tier = e.tier ?? 3;
        cards.push([nextId, e.title, pIdx, e.date, tier, sIdx]);
        tierCount[tier] += 1;
        nextId += 1;
        added += 1;
      }
      if (added) console.log(`追加タイトル: ${added} 件（${extras.source ?? path.basename(extraPath)}）`);
    } catch {
      /* 追加分が無ければ何もしない */
    }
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




















