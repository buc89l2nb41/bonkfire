// 온라인 대전 중계 서버. 게임은 각자 브라우저가 계산하고, 여기서는 방 하나의 인원과 메시지만 다룬다.
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT || 8081);
const MAX = 4;
// 경기 중 이 시간(ms) 동안 소식이 없으면(창을 내려 둔 경우 등) 경기에서 뺀다.
const STALL = 5000;
const RELAY = new Set(["s", "hit", "blob", "out", "over"]);

const wss = new WebSocketServer({ port: PORT, maxPayload: 4096, perMessageDeflate: false });
let clients = [];
let nextId = 1;
// 빈자리를 봇으로 채울지. 방에 있는 누구나 바꾼다.
let bots = true;

const inMatch = () => clients.filter((c) => c.playing);

function send(to, msg) {
  const data = JSON.stringify(msg);
  for (const c of to) if (c.ws.readyState === 1) c.ws.send(data);
}

function sendRoom() {
  const playing = inMatch();
  const host = (playing[0] || clients[0] || { id: 0 }).id;
  send(clients, { t: "room", ids: clients.map((c) => c.id), names: clients.map((c) => c.name), bots, playing: playing.length > 0, host });
}

function dropFromMatch(c) {
  if (!c.playing) return;
  send(inMatch(), { t: "left", id: c.id });
  c.playing = false;
}

wss.on("connection", (ws) => {
  if (clients.length >= MAX) {
    ws.close(4000, "full");
    return;
  }
  const me = { id: nextId++, name: "", ws, playing: false, seen: Date.now(), alive: true };
  clients.push(me);
  send([me], { t: "hello", id: me.id });
  sendRoom();

  ws.on("pong", () => { me.alive = true; });
  ws.on("error", () => {});
  ws.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg) return;
    me.seen = Date.now();
    if (msg.t === "me") {
      me.name = String(msg.name || "").slice(0, 8);
      sendRoom();
    } else if (msg.t === "bots" && !inMatch().length) {
      bots = !!msg.on;
      sendRoom();
    } else if (msg.t === "start" && clients.length >= 2 && !inMatch().length) {
      for (const c of clients) {
        c.playing = true;
        c.seen = Date.now();
      }
      send(clients, { t: "start", ids: clients.map((c) => c.id) });
      sendRoom();
    } else if (me.playing && RELAY.has(msg.t)) {
      const host = inMatch()[0];
      if (msg.t === "over" && me !== host) return;
      send(inMatch().filter((c) => c !== me), msg);
      if (msg.t === "over") {
        for (const c of clients) c.playing = false;
        sendRoom();
      }
    }
  });
  ws.on("close", () => {
    dropFromMatch(me);
    clients = clients.filter((c) => c !== me);
    sendRoom();
  });
});

setInterval(() => {
  const late = inMatch().filter((c) => Date.now() - c.seen > STALL);
  late.forEach(dropFromMatch);
  if (late.length) sendRoom();
}, 1000);

// 끊긴 연결을 치우고, 터널이 조용한 연결을 끊지 않게 한다.
setInterval(() => {
  for (const c of clients) {
    if (!c.alive) c.ws.terminate();
    c.alive = false;
    c.ws.ping();
  }
}, 20000);

console.log(`Bonkfire server listening on port ${PORT}`);
