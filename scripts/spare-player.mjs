#!/usr/bin/env node
// 1人でオンライン動作を確かめるための「お邪魔プレイヤー」。
// 部屋に参加して、自分の手番が来たら適当な位置に置くだけのクライアント。
//
// 使い方:
//   node scripts/spare-player.mjs --code ABCD --name ばん
//   node scripts/spare-player.mjs --code ABCD --url ws://localhost:8150/ws

import WebSocket from "ws";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i].replace(/^--/, ""), process.argv[i + 1]);
}

const code = (args.get("code") ?? "").toUpperCase();
const name = args.get("name") ?? "お邪魔";
const url = args.get("url") ?? `ws://127.0.0.1:${process.env.PORT ?? 8150}/ws`;

if (code.length !== 4) {
  console.error("使い方: node scripts/spare-player.mjs --code ABCD [--name ばん] [--url ws://host/ws]");
  process.exit(1);
}

const ws = new WebSocket(url);
let myId = null;
let timer = null;

const send = (m) => ws.send(JSON.stringify(m));

ws.on("open", () => {
  console.log(`参加します: ${code} (${url})`);
  send({ t: "hello", name, code });
});

ws.on("message", (raw) => {
  const msg = JSON.parse(String(raw));

  if (msg.t === "welcome") {
    myId = msg.playerId;
    console.log(`参加しました（席 ${msg.seat + 1}）`);
    return;
  }

  if (msg.t === "error") {
    console.log(`サーバー: ${msg.message}`);
    if (msg.code === "room_not_found") process.exit(1);
    return;
  }

  if (msg.t !== "state") return;

  const view = msg.view;
  const myTurn = view.players[view.turn]?.id === myId;
  const pendingMine = myTurn ? view.pending : null;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!myTurn) return;

  if (view.phase === "revealed") {
    timer = setTimeout(() => send({ t: "next" }), 1200);
    return;
  }
  if (view.phase !== "placing" || !pendingMine) return;

  const slots = (view.players[view.turn]?.timeline.length ?? 0) + 1;
  const slot = Math.floor(Math.random() * slots);
  console.log(`自分の手番: 「${pendingMine.title}」を ${slot + 1} 番目に置く`);
  timer = setTimeout(() => send({ t: "place", slot }), 1600);
});

ws.on("close", () => {
  console.log("切断しました");
  process.exit(0);
});
