const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const NEXUS_HP = 20, MAX_BOARD = 6, MAX_HAND = 10, START_HAND = 4, MAX_MANA = 10;

// type: unit = ตัวละครวางบนกระดาน (atk/hp) | attack/defense/support = การ์ดเวท
// n = จำนวนใบในเด็ค (ฝ่ายละ 20 ใบ)  ranks = ป้ายระดับตามค่ามานา 0-6
const FACTIONS = {
  us: {
    name: 'H.E.R.O. สหรัฐอเมริกา', ranks: ['E', 'E', 'D', 'C', 'B', 'A', 'S'],
    cards: {
      us_cadet:   { name: 'นักเรียนไพรม์ ปี 1',     type: 'unit', cost: 1, atk: 1, hp: 2, n: 3, icon: '🎓' },
      us_indie:   { name: 'ฮีโร่อิสระ',             type: 'unit', cost: 2, atk: 2, hp: 3, n: 2, icon: '🦸' },
      us_rescuer: { name: 'เจ้าหน้าที่กู้ภัย',      type: 'unit', cost: 2, atk: 1, hp: 4, n: 2, icon: '⛑️' },
      us_b:       { name: 'ฮีโร่ระดับ B',           type: 'unit', cost: 3, atk: 3, hp: 4, n: 3, icon: '🦸' },
      us_cyborg:  { name: 'ไซบอร์กสนับสนุน',        type: 'unit', cost: 4, atk: 4, hp: 4, n: 2, icon: '🤖' },
      us_a:       { name: 'ฮีโร่ระดับ A',           type: 'unit', cost: 5, atk: 5, hp: 5, n: 1, icon: '🌟' },
      us_mecha:   { name: 'เมคาปราบปรามพาวเวอร์',   type: 'unit', cost: 6, atk: 6, hp: 7, n: 1, icon: '🦾' },
      us_beam:    { name: 'ลำแสงฮีโร่',             type: 'attack',  cost: 2, kind: 'dmg',  value: 3, n: 2 },
      us_barrier: { name: 'เกราะไพรม์',             type: 'defense', cost: 1, kind: 'buff', value: 3, n: 2 },
      us_heal:    { name: 'ปฏิบัติการกู้ภัย',       type: 'support', cost: 2, kind: 'heal', value: 4, n: 1 },
      us_team:    { name: 'ประสานงานทีม',           type: 'support', cost: 2, kind: 'draw', value: 2, n: 1 },
    },
  },
  ussr: {
    name: 'S.T.A.R. สหภาพโซเวียต', ranks: ['V', 'V', 'IV', 'III', 'II', 'I', '0'],
    cards: {
      ussr_cadet:   { name: 'นักเรียนนายร้อย CAA ปี 1', type: 'unit', cost: 1, atk: 2, hp: 1, n: 3, icon: '🎖️' },
      ussr_soldier: { name: 'ทหารพาวเวอร์',            type: 'unit', cost: 2, atk: 3, hp: 2, n: 3, icon: '💂' },
      ussr_vet:     { name: 'ผู้รอดสนามสังหาร',        type: 'unit', cost: 3, atk: 4, hp: 3, n: 4, icon: '🪖' },
      ussr_proto:   { name: 'มนุษย์ดัดแปลง',           type: 'unit', cost: 4, atk: 5, hp: 3, n: 2, icon: '🧬' },
      ussr_elite:   { name: 'หน่วยรบพิเศษ',            type: 'unit', cost: 5, atk: 6, hp: 5, n: 1, icon: '⚔️' },
      ussr_mecha:   { name: 'เมคาปราบปรามพาวเวอร์',    type: 'unit', cost: 6, atk: 7, hp: 6, n: 1, icon: '🦾' },
      ussr_strike:  { name: 'การโจมตีเด็ดขาด',         type: 'attack',  cost: 2, kind: 'dmg',  value: 4, n: 2 },
      ussr_finisher:{ name: 'คำสั่งเด็ดขาด',           type: 'attack',  cost: 5, kind: 'dmg',  value: 8, n: 1 },
      ussr_order:   { name: 'ตั้งรับตามคำสั่ง',        type: 'defense', cost: 1, kind: 'buff', value: 2, n: 1 },
      ussr_mobilize:{ name: 'ระดมสรรพกำลัง',           type: 'support', cost: 0, kind: 'mana', value: 2, n: 1 },
      ussr_plan:    { name: 'แผนยุทธศาสตร์',           type: 'support', cost: 2, kind: 'draw', value: 2, n: 1 },
    },
  },
};

const labels = {
  dmg:  c => `ดาเมจ ${c.value} ใส่เป้าหมายศัตรู`,
  buff: c => `ตัวละครเรา +0/+${c.value}`,
  heal: c => `ผู้เล่นฟื้น HP ${c.value}`,
  draw: c => `จั่วการ์ด ${c.value} ใบ`,
  mana: c => `ได้มานา +${c.value} รอบนี้`,
};
const CARDS = {};
for (const f of Object.values(FACTIONS)) {
  for (const [id, c] of Object.entries(f.cards)) {
    CARDS[id] = { ...c, rank: f.ranks[c.cost], text: c.type === 'unit' ? '' : labels[c.kind](c) };
  }
}

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const card = id => ({ id, ...CARDS[id] });
let uidSeq = 1;
const spawn = id => ({ uid: uidSeq++, id, name: CARDS[id].name, icon: CARDS[id].icon, atk: CARDS[id].atk, hp: CARDS[id].hp });

function makePlayer(ws, name, faction) {
  const f = FACTIONS[faction] ? faction : 'us';
  const deck = [];
  for (const [id, c] of Object.entries(FACTIONS[f].cards)) for (let i = 0; i < c.n; i++) deck.push(id);
  return { ws, name: String(name || 'ผู้เล่น').slice(0, 16), faction: f, nexus: NEXUS_HP, mana: 0, maxMana: 0, deck: shuffle(deck), hand: [], discard: [], board: [] };
}

function draw(p, n) {
  while (n-- > 0) {
    if (!p.deck.length) { p.deck = shuffle(p.discard); p.discard = []; }
    if (!p.deck.length) return;
    const id = p.deck.pop();
    if (p.hand.length >= MAX_HAND) p.discard.push(id); else p.hand.push(id);
  }
}

// เริ่มรอบใหม่: สลับสิทธิ์โจมตี มานาเพิ่ม การ์ดที่ใช้แล้วกลับเข้ากองจั่ว แล้วจั่ว 1 ใบ
function startRound(room, first) {
  if (!first) { room.round++; room.token = 1 - room.token; }
  room.players.forEach(p => {
    p.maxMana = Math.min(MAX_MANA, room.round);
    p.mana = p.maxMana;
    p.deck = shuffle(p.deck.concat(p.discard));
    p.discard = [];
    draw(p, first ? START_HAND : 1);
  });
  room.active = room.token; room.passes = 0; room.phase = 'main'; room.attack = null;
}

const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
const broadcast = (room, obj) => room.players.forEach(p => send(p.ws, obj));

function view(room, seat) {
  const me = room.players[seat], op = room.players[1 - seat];
  const pub = p => ({ name: p.name, faction: p.faction, factionName: FACTIONS[p.faction].name, nexus: p.nexus, mana: p.mana, maxMana: p.maxMana, deck: p.deck.length, discard: p.discard.length, board: p.board });
  return {
    type: 'state', code: room.code, you: seat, round: room.round, token: room.token, active: room.active, phase: room.phase,
    attackers: room.attack ? room.attack.uids : [], over: room.over, winner: room.winner, nexusMax: NEXUS_HP, maxBoard: MAX_BOARD,
    me: { ...pub(me), hand: me.hand.map(card) },
    opp: { ...pub(op), hand: op.hand.length },
  };
}
const broadcastState = room => room.players.forEach((p, i) => send(p.ws, view(room, i)));

function sweep(p) {
  p.board = p.board.filter(u => { if (u.hp <= 0) { p.discard.push(u.id); return false; } return true; });
}
function checkWin(room) {
  room.players.forEach((p, i) => { if (p.nexus <= 0 && !room.over) { room.over = true; room.winner = 1 - i; } });
}

function findTarget(room, seat, c, t) {
  const me = room.players[seat], op = room.players[1 - seat];
  if (c.kind === 'dmg') {
    if (t && t.kind === 'nexus') return { nexus: true };
    if (t && t.kind === 'unit') { const u = op.board.find(x => x.uid === t.uid); return u ? { unit: u } : null; }
    return null;
  }
  if (c.kind === 'buff') {
    const u = t && t.kind === 'unit' && me.board.find(x => x.uid === t.uid);
    return u ? { unit: u } : null;
  }
  return {};
}

function play(room, seat, idx, t) {
  if (room.over || room.phase !== 'main' || room.active !== seat) return;
  const me = room.players[seat], op = room.players[1 - seat];
  const id = me.hand[idx];
  if (id === undefined) return;
  const c = CARDS[id];
  if (c.cost > me.mana) return;

  let ev;
  if (c.type === 'unit') {
    if (me.board.length >= MAX_BOARD) return;
    me.mana -= c.cost; me.hand.splice(idx, 1);
    me.board.push(spawn(id));
    ev = { type: 'event', kind: 'unit', by: seat, card: card(id) };
  } else {
    const tg = findTarget(room, seat, c, t);
    if (!tg) return;
    me.mana -= c.cost; me.hand.splice(idx, 1); me.discard.push(id);
    ev = { type: 'event', kind: 'spell', by: seat, card: card(id), target: t || null, amount: c.value };
    if (c.kind === 'dmg') { if (tg.nexus) op.nexus -= c.value; else tg.unit.hp -= c.value; }
    else if (c.kind === 'buff') tg.unit.hp += c.value;
    else if (c.kind === 'heal') me.nexus = Math.min(NEXUS_HP, me.nexus + c.value);
    else if (c.kind === 'draw') draw(me, c.value);
    else if (c.kind === 'mana') me.mana += c.value;
    sweep(op);
  }
  room.passes = 0; room.active = 1 - seat;
  checkWin(room);
  broadcast(room, ev);
  broadcastState(room);
}

function nextRound(room) {
  startRound(room, false);
  broadcastState(room);
  broadcast(room, { type: 'event', kind: 'round', round: room.round, token: room.token });
}

function pass(room, seat) {
  if (room.over || room.phase !== 'main' || room.active !== seat) return;
  room.passes++;
  room.active = 1 - seat;
  if (room.passes >= 2) return nextRound(room);
  broadcastState(room);
}

function resolveCombat(room, pairs) {
  const att = room.players[room.token], def = room.players[1 - room.token];
  const res = [];
  for (const uid of room.attack.uids) {
    const a = att.board.find(u => u.uid === uid);
    const pr = pairs.find(p => p[0] === uid);
    const b = pr && def.board.find(u => u.uid === pr[1]);
    if (b) { res.push({ a: uid, b: b.uid, dmgA: b.atk, dmgB: a.atk }); a.hp -= b.atk; b.hp -= a.atk; }
    else { res.push({ a: uid, b: null, nexus: a.atk }); def.nexus -= a.atk; }
  }
  sweep(att); sweep(def);
  checkWin(room);
  broadcast(room, { type: 'event', kind: 'combat', token: room.token, res });
  if (room.over) return broadcastState(room);
  nextRound(room);
}

function attack(room, seat, uids) {
  if (room.over || room.phase !== 'main' || room.active !== seat || room.token !== seat) return;
  const me = room.players[seat], def = room.players[1 - seat];
  if (!Array.isArray(uids) || !uids.length || new Set(uids).size !== uids.length) return;
  if (!uids.every(u => me.board.some(x => x.uid === u))) return;
  room.attack = { uids }; room.phase = 'block'; room.active = 1 - seat;
  broadcast(room, { type: 'event', kind: 'attack', by: seat, uids });
  if (!def.board.length) return resolveCombat(room, []);
  broadcastState(room);
}

function block(room, seat, pairs) {
  if (room.over || room.phase !== 'block' || room.active !== seat || !Array.isArray(pairs)) return;
  const def = room.players[seat];
  const usedA = new Set(), usedB = new Set();
  for (const p of pairs) {
    if (!Array.isArray(p) || !room.attack.uids.includes(p[0]) || !def.board.some(u => u.uid === p[1])) return;
    if (usedA.has(p[0]) || usedB.has(p[1])) return;
    usedA.add(p[0]); usedB.add(p[1]);
  }
  resolveCombat(room, pairs);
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

const wss = new WebSocketServer({ server, maxPayload: 4096 });
wss.on('connection', ws => {
  ws.room = null;
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const room = ws.room, ready = room && room.players.length === 2;

    if (m.type === 'create' && !room) {
      const r = { code: makeCode(), players: [makePlayer(ws, m.name, m.faction)], round: 1, token: 0, active: 0, passes: 0, phase: 'main', attack: null, over: false, winner: null };
      rooms.set(r.code, r);
      ws.room = r; ws.seat = 0;
      send(ws, { type: 'created', code: r.code });
    } else if (m.type === 'join' && !room) {
      const r = rooms.get(String(m.code || '').toUpperCase());
      if (!r || r.players.length !== 1) return send(ws, { type: 'error', msg: 'ไม่พบห้องนี้ หรือห้องเต็มแล้ว' });
      r.players.push(makePlayer(ws, m.name, m.faction));
      ws.room = r; ws.seat = 1;
      startRound(r, true);
      broadcastState(r);
    } else if (ready && m.type === 'play') play(room, ws.seat, Number(m.index), m.target);
    else if (ready && m.type === 'pass') pass(room, ws.seat);
    else if (ready && m.type === 'attack') attack(room, ws.seat, m.uids);
    else if (ready && m.type === 'block') block(room, ws.seat, m.pairs);
  });
  ws.on('close', () => leave(ws));
});

server.listen(PORT, () => console.log(`เกมรันอยู่ที่ http://localhost:${PORT}`));
