# 発売日ならべ（htster）

カードゲーム HITSTER のルールをそのままに、題材を**ゲームの発売日**に置き換えたブラウザゲーム。
タイトルと機種を見て、自分の山（タイムライン）の正しい位置に差し込んでいく。

入口は**オンライン対戦のみ**。部屋を作るか、コードで参加するところから始まる。
画面はPCのブラウザ前提で、左に伏せカードと操作、中央に手番の山、右にほかのプレイヤーの山を並べる3カラム。

## ルール

- 各プレイヤーは起点カードを1枚だけ持ってスタート。表には発売日が書かれている。
- 手番の人は、伏せられたカード（タイトルと機種だけ見える）を、自分の山の「前・間・後」のどこかに置く。
- めくって正しい位置なら獲得。間違っていれば捨て札。
- **判定は日付単位**。同じ年でも月日で前後が決まる。同じ日付どうしはどちらに置いても正解。
- 目標枚数（既定10枚）に一番早く届いた人の勝ち。
- トークン（既定ON）: 1枚でスキップ、3枚で山札のカードを正しい位置に獲得。正解すると1枚もらえる（最大5枚）。

## 起動

```bash
npm install
npm run data:source   # 元データ取得（data/source.json）※初回のみ
npm run data:fame     # 知名度スコア（data/fame.json）※初回のみ
npm run data:deck     # デッキ生成（public/deck.json）
npm run build         # 画面（dist）とサーバー（server/dist）をビルド
npm start             # http://localhost:8150
```

画面とサーバーは別プロセスでも動かせる。開発中は Vite を使う:

```bash
npm run dev:server    # 8150 でサーバー
npm run dev           # 5180 で画面（/ws と /api は 8150 へプロキシ）
```

## オンライン対戦

- 部屋を作ると4文字のコードが出る。参加者はコードか招待リンク（`?room=ABCD`）で入る。
- 開始・設定変更ができるのは部屋主だけ。操作できるのは手番の人だけ。
- 切断してもトークンで同じ席に戻る（リロードで復帰）。席は残るので、待っている間に他の人が代わりに操作することはできない。
- 1人で動作確認したいときは、別ターミナルでお邪魔プレイヤーを参加させる:

```bash
node scripts/spare-player.mjs --code ABCD --name ばん
```

### サーバーの持ち方

- `server/index.ts` が Node 1プロセスで、`dist/` の静的配信・`/api/health`・`/api/keepalive`・`/ws` を兼ねる
- 部屋はメモリ上。デプロイ／再起動で進行中の対戦は消える
- インスタンスは1台固定（増やすと WebSocket が散って部屋が見えなくなる）
- **伏せカードの発売日と山札の中身はサーバーから送らない**。めくった後だけ結果として配る
- 30秒ごとに ping を打って、無音切断を避ける

### Render への公開

[render.yaml](render.yaml) を Blueprint として使う。ダッシュボードで手動設定する場合は以下。

| 項目 | 値 |
| --- | --- |
| Service Type / Runtime | Web Service / Node |
| Root Directory | 空（リポジトリ直下） |
| Build Command | `npm ci && npm run build` |
| Start Command | `node server/dist/index.js` |
| Health Check Path | `/api/health` |
| Instance | 1 台固定（`numInstances: 1`） |
| 環境変数 | `NODE_VERSION=24` のみ |

- `PORT` は触らない。サーバーは Render が注入する値（既定 10000）を読む
- WebSocket は `${location.protocol}//${location.host}/ws` を組み立てているので、HTTPS 化しても設定変更は不要
- `NODE_ENV=production` は設定しない。ビルドに `typescript`（devDependencies）を使うため
- 初回だけ `public/deck.json` が必要。リポジトリに含めてあるので、ビルドでのデータ生成は不要

### リセット防止（Free プランのスリープ対策）

Free インスタンスは無アクセスが続くと停止し、そのときメモリ上の部屋が消えて対戦がリセットされる。対策を2つ入れてある。

1. **クライアント keepalive**（[src/net/keepalive.ts](src/net/keepalive.ts)）— 画面を開いている間 5 分おきに `/api/keepalive` を叩く。タブが裏にある間は送らず、表に戻った瞬間に 1 回送る
2. **WebSocket ハートビート**（[server/index.ts](server/index.ts)）— サーバーから 30 秒おきに `ping` を打ち、死んだ接続を切る

`/api/keepalive` の累計は `/api/health` の `keepalives` で確認できる。

ただし**デプロイ・再起動ではメモリが飛ぶ**ので、その瞬間に遊んでいると対戦は消える（Free プランの仕様）。避けたい場合は、遊ぶ時間帯に `autoDeploy` を切るか、有料プラン＋外部ストアでの永続化が必要。


## データ

- 出典: [ゲーム発売日･周年データベース](https://game-release-date.com)（日本国内で発売されたゲームの発売日）
- 取得: WordPress REST API `/wp-json/wp/v2/posts` を 100件×5ページだけ叩き、生レスポンスを `data/raw/` にキャッシュ
- 収録: 31,204本（1983〜2023年）。ハード本体（ファミリーコンピュータ等）の行も含む
  - ハード行を除きたい場合は `DROP_HARDWARE=1 npm run data:deck`
- 発売日は**日本発売日**。同じタイトルでも機種がタイトルに入っているものは別ゲームとして扱う
- 知名度: Wikidata Query Service から「ビデオゲームの日本語ラベル＋言語版リンク数」を取得し、
  リンク数 25以上を **S（定番）**、8以上を **A（標準）**、それ以外を **B（マニア）** とした
  - タイトルの照合は完全一致を優先し、無ければ最長の前方一致
  - 単なる記事の有無ではなく「ビデオゲーム項目か」で判定しているので、同名の映画や小説は拾わない

現状の内訳は S 799 / A 3,696 / B 26,709。知名度の索引はビデオゲームのみなので、
ハード本体の行は B（マニア）に入る。

## テスト

```bash
npm test          # 画面のロジック + サーバー（部屋・配信データ・手番）
node scripts/ws-smoke.mjs   # サーバーを起動した状態で2クライアントの疎通確認
```

サンドボックスの制約で `child_process` の fork が EPERM になるため `--pool=threads` を指定している。

## 既知の制約

- 元データが2023年6月までなので、それ以降のタイトル（エルデンリング等）は入っていない
- 知名度は Wikidata の日本語ラベルとの照合なので、ラベルが食い違う作品は B に落ちる（照合率は約31%）
- 移植・リメイクは元データの行をそのまま別カードとして保持している（同日・同タイトルの重複のみ統合）
- オンラインの部屋はメモリ内なので、サーバー再起動で消える
- 1台で回すローカル対戦の画面（`src/ui/Setup.tsx` / `GameBoard.tsx` / `GameOver.tsx`）は残置。入口からは外してあるので、戻すときは `App.tsx` で繋ぎ直す
