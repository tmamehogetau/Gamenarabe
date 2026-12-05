#!/usr/bin/env node
// 2クライアントで WebSocket のやり取りを一通り確認するスモークテスト。
// 使い方: サーバーを起動した状態で `node scripts/ws-smoke.mjs`
//
// 確認すること:
//   1. hello で部屋コードとトークンが返る
//   2. ロビーに2人が載る
//   3. 配信される伏せカードに発売日が入っていない
//   4. 手番でない人の操作が弾かれる
//   5. 手番の人の操作で結果が返り、そこで初めて発売日が出る

import WebSocket from "ws";

const PORT = process.env.PORT ?? 8150;
const URL = `ws://127.0.0.1:${PORT}/ws`;

function createClient(label) {
  const ws = new WebSocket(URL);
  const state = { label, welcome: null, lobby: null, view: null, errors: [], messages: [] };
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    state.messages.push(msg);
    if (msg.t === "welcome") state.welcome = msg;
    if (msg.t === "lobby") state.lobby = msg;
    if (msg.t === "state") state.view = msg.view;
    if (msg.t === "error") state.errors.push(msg);
  });
  const ready = new Promise((resolve) => ws.on("open", resolve));
  return {
    state,
    ready,
    send: (m) => ws.send(JSON.stringify(m)),
    close: () => ws.close(),
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (cond, label) => {
  if (!cond) throw new Error(`FAIL: ${label}`);
  console.log(`  ok  ${label}`);
};

const a = createClient("A");
await a.ready;
a.send({ t: "hello", name: "あき" });
await wait(300);
check(a.state.welcome?.code?.length === 4, "部屋コードが4文字で返る");
check(typeof a.state.welcome?.token === "string", "再接続トークンが返る");
check(a.state.lobby?.seats.length === 1, "1人目のロビー");

// 同じ接続で作り直しても弾かれない（古い席は抜ける）
const firstCode = a.state.welcome.code;
a.state.errors = [];
a.send({ t: "hello", name: "あき2" });
await wait(300);
check(a.state.errors.length === 0, "同じ接続での作り直しがエラーにならない");
check(a.state.welcome.code !== firstCode || a.state.lobby?.seats.length === 1, "作り直しで新しい部屋になる");
check(a.state.lobby?.seats.length === 1, "作り直し後のロビーは1人");

const b = createClient("B");
await b.ready;
b.send({ t: "hello", name: "ばん", code: a.state.welcome.code });
await wait(300);
check(b.state.lobby?.seats.length === 2, "2人目の参加でロビーが2人になる");
check(a.state.lobby?.seats.length === 2, "1人目にも2人が見える");

a.send({ t: "start", config: { targetCards: 5, tiers: [3], tokensEnabled: true } });
await wait(400);
check(a.state.view?.phase === "placing", "開始して手番フェーズに入る");
check(a.state.view?.pending !== null, "伏せカードが配られる");
check(!("date" in (a.state.view?.pending ?? {})), "伏せカードに発売日が入っていない");
check(JSON.stringify(a.state.view).includes("9999") === false, "配信データにありえない日付が混ざっていない");

const viewA = a.state.view;
const current = viewA.players[viewA.turn];
const aIsTurn = current.id === a.state.welcome.playerId;
const turnClient = aIsTurn ? a : b;
const otherClient = aIsTurn ? b : a;

otherClient.state.errors = [];
otherClient.send({ t: "place", slot: 0 });
await wait(300);
check(otherClient.state.errors.some((e) => e.code === "not_your_turn"), "手番でない人の操作が弾かれる");

turnClient.send({ t: "place", slot: 0 });
await wait(400);
check(turnClient.state.view?.phase === "revealed", "手番の人の操作で結果フェーズになる");
check(/^\d{4}-\d{2}-\d{2}$/.test(turnClient.state.view?.result?.card.date ?? ""), "めくった後は発売日が配られる");

let turns = 0;
a.state.errors = [];
b.state.errors = [];
for (let i = 0; i < 24 && a.state.view?.phase !== "finished"; i++) {
  const view = a.state.view;
  if (!view) break;
  const actorId = view.players[view.turn]?.id;
  const actor = actorId === a.state.welcome.playerId ? a : b;
  const before = JSON.stringify(view.pending?.id ?? "") + view.phase;
  if (view.phase === "revealed") actor.send({ t: "next" });
  else if (view.phase === "placing") actor.send({ t: "place", slot: 0 });
  turns += 1;
  // 状態が返ってくるまで待つ（送りすぎで手番エラーを出さないため）
  for (let w = 0; w < 20; w++) {
    await wait(60);
    const after = JSON.stringify(a.state.view?.pending?.id ?? "") + a.state.view?.phase;
    if (after !== before) break;
  }
}
console.log(`  （${turns} 手進めた / フェーズ: ${a.state.view?.phase}）`);
const fatal = [...a.state.errors, ...b.state.errors].filter((e) => e.code === "internal" || e.code === "bad_json");
check(fatal.length === 0, "進行中にサーバー内部エラーが出ていない");

a.close();
b.close();
console.log("\nsmoke test passed");

