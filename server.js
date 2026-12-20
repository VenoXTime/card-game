const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX_HP = 30, HAND_SIZE = 5, ENERGY = 3;

// การ์ดทั้งหมดในเกม แก้ค่าตรงนี้เพื่อปรับสมดุล
const CARDS = {
  slash:    { name: 'ฟัน',       type: 'attack',  cost: 1, value: 5,  text: 'ทำดาเมจ 5' },
  heavy:    { name: 'ฟันหนัก',   type: 'attack',  cost: 2, value: 9,  text: 'ทำดาเมจ 9' },
  fireball: { name: 'ลูกไฟ',     type: 'attack',  cost: 3, value: 14, text: 'ทำดาเมจ 14' },
  guard:    { name: 'ยกโล่',     type: 'defense', cost: 1, value: 4,  text: 'ได้เกราะ 4' },
  wall:     { name: 'กำแพงโล่',  type: 'defense', cost: 2, value: 9,  text: 'ได้เกราะ 9' },
  heal:     { name: 'รักษา',     type: 'support', cost: 2, value: 6,  kind: 'heal',   text: 'ฟื้น HP 6' },
  insight:  { name: 'ตั้งสมาธิ', type: 'support', cost: 1, value: 2,  kind: 'draw',   text: 'จั่วการ์ด 2 ใบ' },
  surge:    { name: 'พลังเสริม', type: 'support', cost: 0, value: 2,  kind: 'energy', text: 'ได้พลังงาน +2' },
};
const DECK = { slash: 5, heavy: 2, fireball: 1, guard: 5, wall: 2, heal: 2, insight: 2, surge: 1 };

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const card = id => ({ id, ...CARDS[id] });

function makePlayer(ws, name) {
  const deck = [];
  for (const [id, n] of Object.entries(DECK)) for (let i = 0; i < n; i++) deck.push(id);
  return { ws, name: String(name || 'ผู้เล่น').slice(0, 16), hp: MAX_HP, block: 0, energy: 0, deck: shuffle(deck), hand: [], discard: [] };
}

function draw(p, n) {
  while (n-- > 0) {
    if (!p.deck.length) { p.deck = shuffle(p.discard); p.discard = []; }
    if (!p.deck.length) return;
    p.hand.push(p.deck.pop());
  }
}

// เริ่มตาใหม่: การ์ดที่ใช้แล้วกลับเข้ากองจั่ว แล้วจั่วจนมือครบ
function startTurn(room) {
  const p = room.players[room.turn];
  p.block = 0;
  p.energy = ENERGY;
  p.deck = shuffle(p.deck.concat(p.discard));
  p.discard = [];
  draw(p, HAND_SIZE - p.hand.length);
}

const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };

function view(room, seat) {
  const me = room.players[seat], op = room.players[1 - seat];
  const pub = p => ({ name: p.name, hp: p.hp, block: p.block, energy: p.energy, deck: p.deck.length, discard: p.discard.length });
  return {
    type: 'state', code: room.code, you: seat, turn: room.turn, over: room.over, winner: room.winner, maxHp: MAX_HP,
    me: { ...pub(me), hand: me.hand.map(card) },
    opp: { ...pub(op), hand: op.hand.length },
  };
}
const broadcastState = room => room.players.forEach((p, i) => send(p.ws, view(room, i)));
const broadcast = (room, obj) => room.players.forEach(p => send(p.ws, obj));

function play(room, seat, idx) {
  if (room.over || room.turn !== seat) return;
  const me = room.players[seat], op = room.players[1 - seat];
  const id = me.hand[idx];
  if (id === undefined) return;
  const c = CARDS[id];
  if (c.cost > me.energy) return;

  me.energy -= c.cost;
  me.hand.splice(idx, 1);
  me.discard.push(id);

  const ev = { type: 'event', by: seat, card: card(id), hit: 0, absorbed: 0, value: c.value };
  if (c.type === 'attack') {
    ev.absorbed = Math.min(op.block, c.value);
    op.block -= ev.absorbed;
    ev.hit = c.value - ev.absorbed;
    op.hp = Math.max(0, op.hp - ev.hit);
  } else if (c.type === 'defense') {
    me.block += c.value;
  } else if (c.kind === 'heal') {
    const before = me.hp;
    me.hp = Math.min(MAX_HP, me.hp + c.value);
    ev.value = me.hp - before;
  } else if (c.kind === 'draw') {
    draw(me, c.value);
  } else if (c.kind === 'energy') {
    me.energy += c.value;
  }

  if (op.hp <= 0) { room.over = true; room.winner = seat; }
  broadcast(room, ev);
  broadcastState(room);
}

function endTurn(room, seat) {
  if (room.over || room.turn !== seat) return;
  room.turn = 1 - room.turn;
  startTurn(room);
  broadcastState(room);
}

const rooms = new Map();
function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do { code = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join(''); } while (rooms.has(code));
  return code;
}

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  rooms.delete(room.code);
  const other = room.players.find(p => p.ws !== ws);
  if (other) { send(other.ws, { type: 'left' }); other.ws.room = null; }
}

// เสิร์ฟหน้าเว็บจากโฟลเดอร์ public
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = path.join(PUBLIC, path.normalize(p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 2048 });
wss.on('connection', ws => {
  ws.room = null;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'create' && !ws.room) {
      const room = { code: makeCode(), players: [makePlayer(ws, m.name)], turn: 0, over: false, winner: null };
      rooms.set(room.code, room);
      ws.room = room; ws.seat = 0;
      send(ws, { type: 'created', code: room.code });
    } else if (m.type === 'join' && !ws.room) {
      const room = rooms.get(String(m.code || '').toUpperCase());
      if (!room || room.players.length !== 1) return send(ws, { type: 'error', msg: 'ไม่พบห้องนี้ หรือห้องเต็มแล้ว' });
      room.players.push(makePlayer(ws, m.name));
      ws.room = room; ws.seat = 1;
      startTurn(room);
      broadcastState(room);
    } else if (m.type === 'play' && ws.room && ws.room.players.length === 2) {
      play(ws.room, ws.seat, Number(m.index));
    } else if (m.type === 'end' && ws.room && ws.room.players.length === 2) {
      endTurn(ws.room, ws.seat);
    }
  });
  ws.on('close', () => leave(ws));
});

server.listen(PORT, () => console.log(`เกมรันอยู่ที่ http://localhost:${PORT}`));
