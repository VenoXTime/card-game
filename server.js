const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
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

// บทบาทและฝ่ายของการ์ดตามเอกสาร HXRO: side = สีกรอบ (hero ฟ้า / villain แดง / other เหลือง)
// การ์ดเวทใช้สีตามฝ่ายของเด็ค แก้ที่ตารางนี้ได้เลยถ้าอยากเปลี่ยนสีกรอบของการ์ดใบไหน
const META = {
  us_cadet: ['HERO', 'hero'], us_indie: ['NOMAD', 'other'], us_rescuer: ['HERO', 'hero'], us_b: ['HERO', 'hero'],
  us_cyborg: ['AI', 'other'], us_a: ['HERO', 'hero'], us_mecha: ['MECHA', 'other'],
  ussr_cadet: ['VILLAIN', 'villain'], ussr_soldier: ['VILLAIN', 'villain'], ussr_vet: ['VILLAIN', 'villain'],
  ussr_proto: ['PROTOTYPE', 'other'], ussr_elite: ['VILLAIN', 'villain'], ussr_mecha: ['MECHA', 'other'],
};
const SPELL_ROLE = { attack: 'ATTACK', defense: 'DEFENSE', support: 'SUPPORT' };
const FACTION_SIDE = { us: 'hero', ussr: 'villain' };
const RANK_LABEL = { us: 'RANK', ussr: 'CLASS' };

const labels = {
  dmg:  c => `ดาเมจ ${c.value} ใส่เป้าหมายศัตรู`,
  buff: c => `ตัวละครเรา +0/+${c.value}`,
  heal: c => `ผู้เล่นฟื้น HP ${c.value}`,
  draw: c => `จั่วการ์ด ${c.value} ใบ`,
  mana: c => `ได้มานา +${c.value} รอบนี้`,
};
const CARDS = {};
for (const [fk, f] of Object.entries(FACTIONS)) {
  for (const [id, c] of Object.entries(f.cards)) {
    const [role, side] = META[id] || [SPELL_ROLE[c.type], FACTION_SIDE[fk]];
    CARDS[id] = { ...c, faction: fk, role, side, rank: f.ranks[c.cost], rankLabel: RANK_LABEL[fk], text: c.type === 'unit' ? '' : labels[c.kind](c) };
  }
}

const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const card = id => ({ id, ...CARDS[id] });
let uidSeq = 1;
const spawn = id => ({ uid: uidSeq++, id, name: CARDS[id].name, icon: CARDS[id].icon, atk: CARDS[id].atk, hp: CARDS[id].hp });


// ---------- บัญชีผู้เล่นและระบบเงิน ----------
// ถ้าตั้ง DATABASE_URL จะเก็บข้อมูลใน Postgres (เช่น Supabase) ตาราง accounts
// ถ้าไม่ตั้ง จะเก็บเป็นไฟล์ JSON ที่ DATA_DIR (ใช้ทดลองในเครื่อง)
const START_MONEY = 20, PACK_PRICE = 20, WIN_MIN = 15, WIN_MAX = 40, PACK_SIZE = 5, DECK_SIZE = 20;

function fileStore() {
  const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
  const file = path.join(dir, 'accounts.json');
  let all = {};
  const flush = () => {
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(all)); fs.renameSync(file + '.tmp', file); }
    catch (e) { console.error('บันทึกไฟล์ไม่สำเร็จ', e.message); }
  };
  let t = null;
  return {
    label: `ไฟล์ ${file}`,
    async init() { try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {} },
    async get(key) { return all[key] ? JSON.parse(JSON.stringify(all[key])) : null; },
    async insert(key, a) { if (all[key]) return false; all[key] = JSON.parse(JSON.stringify(a)); flush(); return true; },
    async save(key, a) { all[key] = a; clearTimeout(t); t = setTimeout(flush, 100); },
    async close() { clearTimeout(t); flush(); },
  };
}

function pgStore(url) {
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 30000, ssl: local ? false : { rejectUnauthorized: false } });
  pool.on('error', e => console.error('ฐานข้อมูลขัดข้อง', e.message));
  return {
    label: 'ฐานข้อมูล Postgres',
    async init() {
      await pool.query('CREATE TABLE IF NOT EXISTS accounts (key text PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
      // เปิด RLS ไม่มี policy: กัน Data API ของ Supabase เข้าถึงตารางนี้ (การเชื่อมต่อตรงของเซิร์ฟเวอร์ไม่ติดข้อจำกัด)
      try { await pool.query('ALTER TABLE accounts ENABLE ROW LEVEL SECURITY'); } catch (e) { console.warn('เปิด RLS ไม่สำเร็จ:', e.message); }
    },
    async get(key) { const r = await pool.query('SELECT data FROM accounts WHERE key = $1', [key]); return r.rows[0] ? r.rows[0].data : null; },
    async insert(key, a) { const r = await pool.query('INSERT INTO accounts (key, data) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, a]); return r.rowCount === 1; },
    async save(key, a) { await pool.query('UPDATE accounts SET data = $2, updated_at = now() WHERE key = $1', [key, a]); },
    async close() { await pool.end(); },
  };
}
const store = process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : fileStore();

// แคชบัญชีในหน่วยความจำ: เซิร์ฟเวอร์ตัวเดียวถือเป็นต้นทางข้อมูลระหว่างที่ผู้เล่นออนไลน์อยู่
const cache = new Map(), liveCount = new Map(), writeQ = new Map();
const keyOf = a => a.username.toLowerCase();
async function loadAccount(key) {
  if (cache.has(key) && (liveCount.get(key) || 0) > 0) return cache.get(key);
  const a = await store.get(key);
  if (a) cache.set(key, a); else cache.delete(key);
  return a;
}
function persist(a) {
  if (!a) return;
  const key = keyOf(a), snap = JSON.parse(JSON.stringify(a));
  const next = (writeQ.get(key) || Promise.resolve()).then(() => store.save(key, snap)).catch(e => console.error('บันทึกบัญชีไม่สำเร็จ', key, e.message));
  writeQ.set(key, next);
}
function bind(ws, a) { unbind(ws); ws.account = a; const k = keyOf(a); liveCount.set(k, (liveCount.get(k) || 0) + 1); }
function unbind(ws) {
  if (!ws.account) return;
  const k = keyOf(ws.account); liveCount.set(k, Math.max(0, (liveCount.get(k) || 1) - 1));
  ws.account = null;
}
async function shutdown() {
  try { await Promise.all([...writeQ.values()]); await store.close(); } catch {}
  process.exit(0);
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, shutdown);

const starterDeck = f => { const d = []; for (const [id, c] of Object.entries(FACTIONS[f].cards)) for (let i = 0; i < c.n; i++) d.push(id); return d; };
const starterCollection = () => { const col = {}; for (const f of Object.values(FACTIONS)) for (const [id, c] of Object.entries(f.cards)) col[id] = c.n; return col; };
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const profileOf = a => ({ username: a.username, money: a.money, collection: a.collection, decks: a.decks || {}, avatarV: a.avatar ? a.avatar.v : null });
const avatarV = p => (p.account && p.account.avatar ? p.account.avatar.v : null);

// รูปโปรไฟล์: รับเป็น data URL (jpeg/png/webp) ขนาดไม่เกิน 60 KB ตรวจสัญลักษณ์ไฟล์จริงก่อนเก็บ
const AVATAR_MAX = 60 * 1024;
function parseAvatar(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 100 || buf.length > AVATAR_MAX) return null;
  const ok = (m[1] === 'image/jpeg' && buf[0] === 0xFF && buf[1] === 0xD8)
    || (m[1] === 'image/png' && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47])))
    || (m[1] === 'image/webp' && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP');
  return ok ? { type: m[1], data: m[2], v: Date.now() } : null;
}
const deckFor = (a, f) => (a && a.decks && a.decks[f]) || starterDeck(f);
function newSession(a) {
  const token = crypto.randomBytes(24).toString('hex');
  a.sessions = (a.sessions || []).slice(-4).concat(sha(token));
  return token;
}

// แพ็กสุ่ม 5 ใบ: ธรรมดา(มานา 0-2) 60% / หายาก(3-4) 30% / หายากมาก(5-6) 10% และการันตีอย่างน้อย 1 ใบหายากขึ้นไป
function drawPack(f) {
  const cards = Object.entries(FACTIONS[f].cards).map(([id, c]) => ({ id, cost: c.cost }));
  const bucket = (lo, hi) => cards.filter(c => c.cost >= lo && c.cost <= hi);
  const common = bucket(0, 2), rare = bucket(3, 4), epic = bucket(5, 6);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)].id;
  const roll = () => { const r = Math.random() * 100; return r < 60 ? pick(common) : r < 90 ? pick(rare) : pick(epic); };
  const out = Array.from({ length: PACK_SIZE }, roll);
  if (!out.some(id => CARDS[id].cost >= 3)) out[PACK_SIZE - 1] = Math.random() < 0.75 ? pick(rare) : pick(epic);
  return out;
}

function validDeck(a, f, deck) {
  if (!FACTIONS[f] || !Array.isArray(deck) || deck.length !== DECK_SIZE) return false;
  const cnt = {};
  for (const id of deck) {
    if (typeof id !== 'string' || !FACTIONS[f].cards[id]) return false;
    cnt[id] = (cnt[id] || 0) + 1;
    if (cnt[id] > (a.collection[id] || 0)) return false;
  }
  return true;
}

// รางวัลผู้ชนะ: สุ่ม 15-40 ดอลลาร์ (ต้องเป็นบัญชีที่ล็อกอิน)
function award(room) {
  if (room.rewarded || room.winner == null) return;
  room.rewarded = true;
  const w = room.players[room.winner];
  if (!w.account) return;
  const amount = WIN_MIN + Math.floor(Math.random() * (WIN_MAX - WIN_MIN + 1));
  w.account.money += amount;
  persist(w.account);
  send(w.ws, { type: 'reward', amount });
  send(w.ws, { type: 'profile', profile: profileOf(w.account) });
}

function makePlayer(ws, name, faction) {
  const f = FACTIONS[faction] ? faction : 'us';
  const a = ws.account;
  return { ws, account: a, name: a.username, faction: f, ready: false, nexus: NEXUS_HP, mana: 0, maxMana: 0, deck: shuffle(deckFor(a, f).slice()), hand: [], discard: [], board: [] };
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
  const pub = p => ({ name: p.name, avatarV: avatarV(p), faction: p.faction, factionName: FACTIONS[p.faction].name, nexus: p.nexus, mana: p.mana, maxMana: p.maxMana, deck: p.deck.length, discard: p.discard.length, board: p.board });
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
  room.players.forEach((p, i) => { if (p.nexus <= 0 && !room.over) { room.over = true; room.winner = 1 - i; award(room); } });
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
function roomView(room) {
  return { type: 'room', code: room.code, players: room.players.map(p => ({ name: p.name, avatarV: avatarV(p), faction: p.faction, factionName: FACTIONS[p.faction].name, ready: p.ready })) };
}
const broadcastRoom = room => room.players.forEach((p, i) => send(p.ws, { ...roomView(room), you: i }));

function leave(ws) {
  const room = ws.room;
  if (!room) return;
  ws.room = null;
  if (!room.started) {
    if (room.players[0].ws === ws) {            // เจ้าของห้องออก: ปิดห้อง
      rooms.delete(room.code);
      room.players.slice(1).forEach(p => { p.ws.room = null; send(p.ws, { type: 'closed' }); });
    } else {                                     // ผู้เข้าร่วมออก: ห้องยังอยู่
      room.players = room.players.filter(p => p.ws !== ws);
      room.players.forEach(p => { p.ready = false; });
      broadcastRoom(room);
    }
    return;
  }
  rooms.delete(room.code);
  const other = room.players.find(p => p.ws !== ws);
  if (other) { send(other.ws, { type: 'left' }); other.ws.room = null; }
}

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p.startsWith('/avatar/')) {
    let key = '';
    try { key = decodeURIComponent(p.slice(8)).toLowerCase(); } catch {}
    if (!/^[a-z0-9_]{3,16}$/.test(key)) { res.writeHead(404); return res.end(); }
    (cache.get(key) ? Promise.resolve(cache.get(key)) : loadAccount(key)).then(a => {
      if (!a || !a.avatar) { res.writeHead(404); return res.end(); }
      const buf = Buffer.from(a.avatar.data, 'base64');
      res.writeHead(200, { 'Content-Type': a.avatar.type, 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400' });
      res.end(buf);
    }).catch(() => { res.writeHead(500); res.end(); });
    return;
  }
  if (p === '/api/cards') {
    const out = {};
    for (const [k, f] of Object.entries(FACTIONS)) out[k] = { name: f.name, cards: Object.keys(f.cards).map(card) };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(out));
  }
  if (p === '/') p = '/index.html';
  const file = path.join(PUBLIC, path.normalize(p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 90000 });
const sendAuth = (ws, token) => send(ws, { type: 'auth', token, profile: profileOf(ws.account) });
const authErr = (ws, msg, extra) => send(ws, { type: 'authError', msg, ...extra });

async function handleAuth(ws, m) {
  const now = Date.now();
  if (ws.blockedUntil && now < ws.blockedUntil) return authErr(ws, 'ลองผิดหลายครั้ง กรุณารอสักครู่');
  const fail = msg => { ws.fails = (ws.fails || 0) + 1; if (ws.fails >= 8) { ws.blockedUntil = now + 60000; ws.fails = 0; } authErr(ws, msg); };
  const user = String(m.username || '').trim(), key = user.toLowerCase();

  if (m.type === 'register') {
    if (!/^[A-Za-z0-9_]{3,16}$/.test(user)) return authErr(ws, 'ชื่อผู้ใช้ต้องเป็นอักษรอังกฤษ ตัวเลข หรือ _ ยาว 3-16 ตัว');
    const pw = String(m.password || '');
    if (pw.length < 6 || pw.length > 64) return authErr(ws, 'รหัสผ่านต้องยาว 6-64 ตัวอักษร');
    const salt = crypto.randomBytes(16).toString('hex');
    const a = { username: user, salt, hash: hashPw(pw, salt), money: START_MONEY, collection: starterCollection(), decks: {}, sessions: [], created: now };
    const token = newSession(a);
    if (!(await store.insert(key, a))) return authErr(ws, 'ชื่อนี้ถูกใช้แล้ว');
    cache.set(key, a); bind(ws, a);
    return sendAuth(ws, token);
  }
  const a = await loadAccount(key);
  if (m.type === 'login') {
    if (!a) return fail('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    const h = Buffer.from(hashPw(String(m.password || ''), a.salt), 'hex'), t = Buffer.from(a.hash, 'hex');
    if (h.length !== t.length || !crypto.timingSafeEqual(h, t)) return fail('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    bind(ws, a);
    const token = newSession(a); persist(a);
    return sendAuth(ws, token);
  }
  if (m.type === 'resume') {
    if (!a || !(a.sessions || []).includes(sha(String(m.token || '')))) return authErr(ws, 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่', { resume: true });
    bind(ws, a);
    return sendAuth(ws, m.token);
  }
}

wss.on('connection', ws => {
  ws.room = null; ws.account = null;
  ws.on('error', e => console.error('ws error:', e.message));   // กันเซิร์ฟเวอร์ล่มเมื่อมีคนส่งข้อมูลใหญ่เกินกำหนด
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const room = ws.room, live = room && room.started;

    if (m.type === 'register' || m.type === 'login' || m.type === 'resume') {
      handleAuth(ws, m).catch(e => { console.error('auth error', e.message); authErr(ws, 'ระบบฐานข้อมูลขัดข้อง ลองใหม่อีกครั้ง'); });
      return;
    }
    if (m.type === 'logout') {
      if (ws.account && m.token) ws.account.sessions = (ws.account.sessions || []).filter(x => x !== sha(String(m.token)));
      persist(ws.account); leave(ws); unbind(ws); return;
    }
    if (!ws.account) return send(ws, { type: 'error', msg: 'ต้องเข้าสู่ระบบก่อน' });
    const acc = ws.account;

    if (m.type === 'avatar') {
      const now = Date.now();
      if (ws.lastAvatar && now - ws.lastAvatar < 2000) return send(ws, { type: 'error', msg: 'เปลี่ยนรูปถี่เกินไป รอสักครู่' });
      ws.lastAvatar = now;
      const av = parseAvatar(m.data);
      if (!av) return send(ws, { type: 'error', msg: 'ไฟล์รูปไม่ถูกต้อง หรือใหญ่เกิน 60 KB' });
      acc.avatar = av; persist(acc);
      return send(ws, { type: 'profile', profile: profileOf(acc) });
    }
    if (m.type === 'avatarClear') {
      delete acc.avatar; persist(acc);
      return send(ws, { type: 'profile', profile: profileOf(acc) });
    }
    if (m.type === 'buy') {
      if (!FACTIONS[m.faction]) return;
      if (acc.money < PACK_PRICE) return send(ws, { type: 'error', msg: 'เงินไม่พอ' });
      acc.money -= PACK_PRICE;
      const cards = drawPack(m.faction);
      cards.forEach(id => { acc.collection[id] = (acc.collection[id] || 0) + 1; });
      persist(acc);
      send(ws, { type: 'pack', faction: m.faction, cards });
      return send(ws, { type: 'profile', profile: profileOf(acc) });
    }
    if (m.type === 'saveDeck') {
      if (!validDeck(acc, m.faction, m.deck)) return send(ws, { type: 'error', msg: 'เด็คไม่ถูกต้อง ต้องมี 20 ใบพอดีและไม่เกินจำนวนที่มี' });
      acc.decks = acc.decks || {}; acc.decks[m.faction] = m.deck.slice();
      persist(acc);
      send(ws, { type: 'deckSaved' });
      return send(ws, { type: 'profile', profile: profileOf(acc) });
    }
    if (m.type === 'resetDeck') {
      if (FACTIONS[m.faction] && acc.decks) delete acc.decks[m.faction];
      persist(acc);
      send(ws, { type: 'deckReset' });
      return send(ws, { type: 'profile', profile: profileOf(acc) });
    }

    if (m.type === 'create' && !room) {
      const r = { code: makeCode(), players: [makePlayer(ws, null, m.faction)], started: false, round: 1, token: 0, active: 0, passes: 0, phase: 'main', attack: null, over: false, winner: null };
      rooms.set(r.code, r);
      ws.room = r; ws.seat = 0;
      broadcastRoom(r);
    } else if (m.type === 'join' && !room) {
      const r = rooms.get(String(m.code || '').toUpperCase());
      if (!r || r.started || r.players.length !== 1) return send(ws, { type: 'error', msg: 'ไม่พบห้องนี้ หรือห้องเต็มแล้ว' });
      if (r.players[0].account === acc) return send(ws, { type: 'error', msg: 'เข้าห้องของตัวเองไม่ได้' });
      r.players.forEach(p => { p.ready = false; });
      r.players.push(makePlayer(ws, null, m.faction));
      ws.room = r; ws.seat = 1;
      broadcastRoom(r);
    } else if (m.type === 'ready' && room && !room.started && room.players.length === 2) {
      room.players[ws.seat].ready = !!m.ready;
      broadcastRoom(room);
      if (room.players.every(p => p.ready)) { room.started = true; startRound(room, true); broadcastState(room); }
    } else if (m.type === 'leave' && room && !room.started) leave(ws);
    else if (live && m.type === 'play') play(room, ws.seat, Number(m.index), m.target);
    else if (live && m.type === 'pass') pass(room, ws.seat);
    else if (live && m.type === 'attack') attack(room, ws.seat, m.uids);
    else if (live && m.type === 'block') block(room, ws.seat, m.pairs);
  });
  ws.on('close', () => { leave(ws); unbind(ws); });
});

store.init().then(() => {
  server.listen(PORT, () => console.log(`เกมรันอยู่ที่ http://localhost:${PORT} (เก็บข้อมูลบัญชีใน ${store.label})`));
}).catch(e => {
  console.error('เชื่อมต่อที่เก็บข้อมูลไม่สำเร็จ:', e.message);
  const raw = process.env.DATABASE_URL || '';
  let d = null;
  try { const u = new URL(raw); d = { host: u.hostname, port: u.port || '5432', user: decodeURIComponent(u.username) }; } catch {}
  if (!d) console.error('คำใบ้: อ่าน DATABASE_URL ไม่ได้ ตรวจว่าขึ้นต้นด้วย postgresql:// และรหัสผ่านไม่มีอักขระพิเศษ เช่น @ # / ? ที่ไม่ได้แปลงเป็นรหัส URL');
  else {
    console.error(`คำใบ้: ตอนนี้ใช้ host=${d.host} port=${d.port} user=${d.user} (ไม่แสดงรหัสผ่าน)`);
    if (/[\[\]]/.test(raw)) console.error('คำใบ้: มีวงเล็บ [ ] ติดอยู่ในสตริง ต้องลบวงเล็บออก ให้เหลือแต่รหัสผ่านล้วน');
    if (/\.pooler\.supabase\.com$/.test(d.host) && !d.user.includes('.')) console.error('คำใบ้: host เป็น pooler แต่ user ไม่มีส่วน .รหัสโปรเจกต์ ชื่อผู้ใช้ต้องหน้าตาแบบ postgres.xxxxxxxx');
    if (/^db\..+\.supabase\.co$/.test(d.host)) console.error('คำใบ้: นี่คือ Direct connection (IPv6) แนะนำให้ใช้สตริงแบบ Session pooler แทน');
    if (/password authentication failed/.test(e.message)) console.error('คำใบ้: รหัสผ่านไม่ตรง ลองกด Reset database password ใน Supabase แล้วตั้งรหัสผ่านใหม่ที่เป็นตัวอักษรกับตัวเลขล้วน');
  }
  process.exit(1);
});
