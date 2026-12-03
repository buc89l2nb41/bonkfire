// 온라인 대전: 서버 연결과, 다른 사람이 계산한 장작을 받아 부드럽게 보여 주는 부분
const SERVER = import.meta.env.PROD ? "wss://bonkfire.testadd.party" : "ws://localhost:8081";
const SEND_EVERY = 50;
// 상대는 이만큼(ms) 늦게 보여 준다. 그래야 소식 사이를 이어서 그릴 수 있다.
const DELAY = 100;
const STATES = ["normal", "charging", "bonking", "recovery"];

const EMPTY = { id: 0, host: 0, ids: [], names: [], bots: true, playing: false, match: false };
// 경기 밖에서도 보내는 소식
const LOBBY = ["start", "me", "bots"];

export const net = { ...EMPTY };
let ws = null;
let lastSend = 0;

export function leave() {
  const old = ws;
  ws = null;
  Object.assign(net, EMPTY);
  if (old) old.close();
}

export function connect(onMessage, onClose) {
  leave();
  const sock = new WebSocket(SERVER);
  ws = sock;
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    const msg = JSON.parse(e.data);
    if (msg.t === "hello") net.id = msg.id;
    if (msg.t === "room") {
      // 이름은 화면에 HTML로 들어가므로 태그가 될 글자를 뺀다.
      const names = (msg.names || []).map((n) => String(n).replace(/[<>&"']/g, "").trim());
      Object.assign(net, { ids: msg.ids, names, bots: msg.bots !== false, playing: msg.playing, host: msg.host });
    }
    onMessage(msg);
  };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    leave();
    onClose(e.code === 4000);
  };
}

export function send(msg) {
  if (ws && ws.readyState === 1 && (net.match || LOBBY.includes(msg.t))) ws.send(JSON.stringify(msg));
}

export const isHost = () => !net.match || net.host === net.id;
// 봇은 주인이 없어서 방장이 계산한다.
export const mine = (p) => !net.match || (p.owner || net.host) === net.id;

const r2 = (v) => Math.round(v * 100) / 100;

export function sendState(players, elapsed, time) {
  const now = performance.now();
  if (!net.match || now - lastSend < SEND_EVERY) return;
  lastSend = now;
  const list = players.filter((p) => mine(p) && !p.eliminated).map((p) => [
    p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.vx), r2(p.vz), r2(p.burn), r2(p.holding ? p.holdTime : p.power),
    STATES.indexOf(p.bonkState),
    (p.airborne ? 1 : 0) | (p.holding ? 2 : 0) | (p.wasHit ? 4 : 0) | (time <= p.armedUntil ? 8 : 0),
  ]);
  send({ t: "s", e: isHost() ? r2(elapsed) : -1, p: list });
}

export function receiveState(players, list) {
  const at = performance.now();
  for (const a of list) {
    const p = players[a[0]];
    if (!p || mine(p)) continue;
    p.snaps.push({ at, a });
    if (p.snaps.length > 12) p.snaps.shift();
  }
}

// 받은 소식 두 개 사이를 이어 지금 모습을 정한다.
export function sampleState(p, time) {
  const t = performance.now() - DELAY;
  while (p.snaps.length > 1 && p.snaps[1].at <= t) p.snaps.shift();
  const [from, to] = p.snaps;
  if (!from) return;
  const k = to ? Math.max(0, Math.min(1, (t - from.at) / (to.at - from.at || 1))) : 0;
  const a = from.a;
  const b = to ? to.a : a;
  const mix = (i) => a[i] + (b[i] - a[i]) * k;
  p.x = mix(1);
  p.y = mix(2);
  p.z = mix(3);
  p.yaw = a[4] + Math.atan2(Math.sin(b[4] - a[4]), Math.cos(b[4] - a[4])) * k;
  p.fwdX = Math.cos(p.yaw);
  p.fwdZ = Math.sin(p.yaw);
  p.vx = a[5];
  p.vz = a[6];
  p.burn = mix(7);
  p.bonkState = STATES[a[9]];
  p.airborne = !!(a[10] & 1);
  p.holding = !!(a[10] & 2);
  p.wasHit = !!(a[10] & 4);
  p.holdTime = p.holding ? a[8] : 0;
  p.power = p.holding ? 0 : a[8];
  p.armedUntil = a[10] & 8 ? time + 0.1 : -999;
  if (!p.airborne) p.fallFrom = p.y;
}
