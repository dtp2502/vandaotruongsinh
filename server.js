'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data'), FILE = path.join(DATA, 'db.json');
const PUB = path.join(__dirname, 'public');
const CHAT_TTL = 30 * 60e3, SESS_TTL = 30 * 864e5;
fs.mkdirSync(DATA, { recursive: true });

/* ---------- kho dữ liệu: users, sessions, cols (collection -> id -> doc) ---------- */
let db = { users: {}, sess: {}, cols: {} };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) {}
let dirty = false;
const save = () => { if (!dirty) return; dirty = false; const t = FILE + '.tmp'; fs.writeFile(t, JSON.stringify(db), e => { if (!e) fs.rename(t, FILE, () => {}); else dirty = true; }); };
setInterval(save, 8000);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { try { fs.writeFileSync(FILE, JSON.stringify(db)); } catch (e) {} process.exit(0); });

const keyOf = n => encodeURIComponent(n.trim().toLowerCase()).replace(/%/g, '_').slice(0, 80); // phải khớp key() ở client
const NAME_RE = /^[\p{L}\p{N}_-]{3,14}$/u;
const split = p => { const i = p.lastIndexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; };
const getDoc = p => { const [c, id] = split(p); return (db.cols[c] || {})[id]; };
const putDoc = (p, d) => { const [c, id] = split(p); (db.cols[c] = db.cols[c] || {})[id] = d; dirty = true; touch(c); };
const delDoc = p => { const [c, id] = split(p); if (db.cols[c] && id in db.cols[c]) { delete db.cols[c][id]; dirty = true; touch(c); } };

/* ---------- tài khoản ---------- */
const hashPw = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => e ? no(e) : ok(k.toString('hex'))));
const tries = new Map(); // giới hạn thử mật khẩu theo IP
function limited(ip) { const n = Date.now(), a = (tries.get(ip) || []).filter(t => n - t < 6e4); tries.set(ip, a); return a.length >= 12; }
const hit = ip => { const a = tries.get(ip) || []; a.push(Date.now()); tries.set(ip, a); };
const clients = new Map(); // key -> Set<ws>
function newSession(k) { // mỗi tài khoản chỉ 1 phiên: đăng nhập mới sẽ đá phiên cũ
  const old = db.users[k].tok; if (old) delete db.sess[old];
  const tok = crypto.randomBytes(32).toString('hex'); db.users[k].tok = tok; db.sess[tok] = { k, t: Date.now() }; dirty = true;
  for (const w of clients.get(k) || []) w.close(4002, 'kicked');
  return tok;
}
const authTok = tok => { const s = db.sess[tok]; if (!s || Date.now() - s.t > SESS_TTL || !db.users[s.k]) return null; return s.k; };

/* ---------- quyền truy cập ---------- */
const chatOK = (ch, u) => {
  if (ch === 'world') return true;
  if (ch.startsWith('clan_')) return !!getDoc('clans/' + ch.slice(5) + '/m/' + u);
  if (ch.startsWith('dm_')) { const s = ch.slice(3); for (let i = s.indexOf('_'); i >= 0; i = s.indexOf('_', i + 1)) { const a = s.slice(0, i), b = s.slice(i + 1); if ((a === u || b === u) && db.users[a] && db.users[b] && [a, b].sort().join('_') === s) return true; } }
  return false;
};
function canRead(p, u, isColl) {
  const s = p.split('/'), r = s[0];
  if (r === 'lb' || r === 'presence') return s.length === (isColl ? 1 : 2);
  if (r === 'wb') return s.length === (isColl ? 3 : 4) && s[2] === 'p';
  if (r === 'clans') return isColl ? (s.length === 3 && s[2] === 'm') : (s.length === 2 || (s.length === 4 && s[2] === 'm'));
  if (r === 'saves') return !isColl && s.length === 2 && s[1] === u;
  if (r === 'chat') return isColl && s.length === 3 && s[2] === 'm' && chatOK(s[1], u);
  return false;
}
function write(p, d, u, del) { // trả về chuỗi lỗi hoặc null
  const s = p.split('/'), r = s[0], id = s[s.length - 1], size = d ? JSON.stringify(d).length : 0;
  if (!del && (!d || typeof d !== 'object' || Array.isArray(d))) return 'Dữ liệu sai';
  if (r === 'saves' && s.length === 2 && id === u) { if (del) return 'Không được xóa'; return size > 900e3 ? 'Bản lưu quá lớn' : null; }
  if (size > 4000) return 'Dữ liệu quá lớn';
  if ((r === 'lb' || r === 'presence') && s.length === 2 && id === u) return null;
  if (r === 'wb' && s.length === 4 && s[2] === 'p' && id === u) { const w = +s[1], nw = Math.floor(Date.now() / 18e5); return !del && Math.abs(w - nw) <= 1 ? null : 'Boss không hợp lệ'; }
  if (r === 'clans' && s.length === 2) { const o = getDoc(p); return !del && (!o || o.o === u) && d.o === u ? null : 'Gia tộc đã tồn tại'; }
  if (r === 'clans' && s.length === 4 && s[2] === 'm' && id === u) return del || getDoc('clans/' + s[1]) ? null : 'Gia tộc không tồn tại';
  if (r === 'chat' && s.length === 4 && s[2] === 'm' && chatOK(s[1], u)) { if (del) { const o = getDoc(p); return o && o.u === u ? null : 'Không được xóa'; } return getDoc(p) ? 'Trùng id' : null; }
  return 'Không có quyền';
}
const clean = v => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

/* ---------- truy vấn & đăng ký theo dõi (onSnapshot) ---------- */
function runQuery(c, f, o, l) {
  let a = Object.entries(db.cols[c] || {}).map(([i, d]) => ({ i, d }));
  const ops = { '==': (x, y) => x === y, '>': (x, y) => x > y, '<': (x, y) => x < y, '>=': (x, y) => x >= y, '<=': (x, y) => x <= y };
  for (const [fl, op, v] of f || []) if (ops[op]) a = a.filter(x => ops[op](x.d[fl], v));
  if (o) { const dir = o[1] === 'desc' ? -1 : 1; a.sort((x, y) => (x.d[o[0]] > y.d[o[0]] ? 1 : x.d[o[0]] < y.d[o[0]] ? -1 : 0) * dir); }
  return a.slice(0, Math.min(+l || 500, 500));
}
const subsBy = new Map(); // coll -> Set<sub>
function push(sub) { sub.timer = null; if (sub.ws.readyState === 1) sub.ws.send(JSON.stringify({ sid: sub.sid, docs: runQuery(sub.c, sub.f, sub.o, sub.l) })); }
function touch(c) { for (const sub of subsBy.get(c) || []) if (!sub.timer) sub.timer = setTimeout(() => push(sub), c.startsWith('chat/') ? 120 : 900); }

/* ---------- HTTP ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const readBody = req => new Promise(ok => { let b = ''; req.on('data', c => { b += c; if (b.length > 2e3) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b)); } catch (e) { ok({}); } }); });
const send = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const server = http.createServer(async (req, res) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (req.method === 'POST' && (req.url === '/api/register' || req.url === '/api/login')) {
    if (limited(ip)) return send(res, 429, { err: 'Thử quá nhiều lần, hãy đợi 1 phút.' });
    hit(ip); const b = await readBody(req), n = clean(b.n), p = String(b.p || '');
    if (!NAME_RE.test(n)) return send(res, 400, { err: 'Tên tài khoản 3 đến 14 ký tự: chữ, số, gạch dưới hoặc gạch ngang.' });
    if (p.length < 6 || p.length > 100) return send(res, 400, { err: 'Mật khẩu từ 6 đến 100 ký tự.' });
    const k = keyOf(n);
    if (req.url === '/api/register') {
      if (db.users[k]) return send(res, 409, { err: 'Tên tài khoản đã tồn tại.' });
      const salt = crypto.randomBytes(16).toString('hex'), h = await hashPw(p, salt);
      if (db.users[k]) return send(res, 409, { err: 'Tên tài khoản đã tồn tại.' }); // kiểm tra + ghi liền nhau, không bị đua
      db.users[k] = { n, salt, h, t: Date.now() };
    } else {
      const u = db.users[k]; let ok = false;
      if (u) ok = crypto.timingSafeEqual(Buffer.from(await hashPw(p, u.salt)), Buffer.from(u.h));
      if (!ok) return send(res, 401, { err: 'Sai tên hoặc mật khẩu.' });
    }
    return send(res, 200, { token: newSession(k), n: db.users[k].n, k });
  }
  if (req.method === 'GET' && req.url === '/api/me') { const k = authTok((req.headers.authorization || '').slice(7)); return k ? send(res, 200, { n: db.users[k].n, k }) : send(res, 401, { err: 'Phiên hết hạn.' }); }
  if (req.method === 'POST' && req.url === '/api/logout') { const t = (req.headers.authorization || '').slice(7), k = authTok(t); if (k) { delete db.sess[t]; delete db.users[k].tok; dirty = true; for (const w of clients.get(k) || []) w.close(4001, 'logout'); } return send(res, 200, {}); }
  if (req.method !== 'GET') return send(res, 404, {});
  let f = decodeURIComponent(req.url.split('?')[0]); if (f === '/') f = '/index.html';
  const fp = path.join(PUB, path.normalize(f));
  if (!fp.startsWith(PUB)) return send(res, 403, {});
  fs.readFile(fp, (e, d) => { if (e) return send(res, 404, { err: 'Không tìm thấy' }); res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); });
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1e6 });
wss.on('connection', (ws, req) => {
  const tok = new URL(req.url, 'http://x').searchParams.get('t'), u = authTok(tok || '');
  if (!u) return ws.close(4001, 'auth');
  (clients.get(u) || clients.set(u, new Set()).get(u)).add(ws);
  const mySubs = new Map(); let cnt = 0; const rl = setInterval(() => cnt = 0, 1000);
  const rep = (id, o) => ws.readyState === 1 && ws.send(JSON.stringify(Object.assign({ id }, o)));
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (++cnt > 40) return rep(m.id, { err: 'Gửi quá nhanh' });
    if (authTok(tok) !== u) return ws.close(4002, 'kicked');
    try {
      if (m.op === 'get') return canRead(m.p, u, false) ? rep(m.id, { r: getDoc(m.p) || null }) : rep(m.id, { err: 'Không có quyền đọc' });
      if (m.op === 'q') return canRead(m.c, u, true) ? rep(m.id, { r: runQuery(m.c, m.f, m.o, m.l) }) : rep(m.id, { err: 'Không có quyền đọc' });
      if (m.op === 'sub') {
        if (!canRead(m.c, u, true)) return rep(m.id, { err: 'Không có quyền đọc' });
        const sub = { ws, sid: m.sid, c: m.c, f: m.f, o: m.o, l: m.l, timer: null }; mySubs.set(m.sid, sub);
        (subsBy.get(m.c) || subsBy.set(m.c, new Set()).get(m.c)).add(sub); return push(sub);
      }
      if (m.op === 'unsub') { const s = mySubs.get(m.sid); if (s) { clearTimeout(s.timer); subsBy.get(s.c).delete(s); mySubs.delete(m.sid); } return; }
      if (m.op === 'set' || m.op === 'del') {
        const del = m.op === 'del', err = write(m.p, m.d, u, del); if (err) return rep(m.id, { err });
        if (del) delDoc(m.p);
        else if (m.p.startsWith('chat/')) { // máy chủ tự gán người gửi, tên, giờ: không thể giả mạo
          if (Date.now() - (ws.lastChat || 0) < 900) return rep(m.id, { err: 'Gửi quá nhanh' }); ws.lastChat = Date.now();
          const text = clean(m.d.m).slice(0, 200); if (!text) return rep(m.id, { err: 'Tin trống' });
          putDoc(m.p, { u, n: db.users[u].n, m: text, t: Date.now() });
        } else {
          const d = m.d; if (m.p.startsWith('presence/') || m.p.startsWith('lb/') || m.p.startsWith('wb/') || m.p.startsWith('clans/')) { d.n = m.p.startsWith('clans/') && m.p.split('/').length === 2 ? clean(d.n).slice(0, 16) : db.users[u].n; }
          if (m.p.startsWith('presence/') || m.p.startsWith('lb/')) d.t = Date.now();
          putDoc(m.p, d);
        }
        return rep(m.id, { r: 1 });
      }
    } catch (e) { rep(m.id, { err: 'Lỗi máy chủ' }); }
  });
  ws.on('close', () => { clearInterval(rl); const c = clients.get(u); if (c) { c.delete(ws); if (!c.size) { clients.delete(u); delDoc('presence/' + u); } } for (const s of mySubs.values()) { clearTimeout(s.timer); subsBy.get(s.c).delete(s); } });
});

/* ---------- dọn dẹp định kỳ ---------- */
setInterval(() => {
  const n = Date.now(), nw = Math.floor(n / 18e5);
  for (const c of Object.keys(db.cols)) {
    if (c.startsWith('chat/')) for (const [id, d] of Object.entries(db.cols[c])) { if (n - d.t > CHAT_TTL + 3e5) delDoc(c + '/' + id); }
    else if (c === 'presence') for (const [id, d] of Object.entries(db.cols[c])) { if (n - d.t > 3e5) delDoc('presence/' + id); }
    else if (c.startsWith('wb/') && nw - +c.split('/')[1] > 12) { delete db.cols[c]; dirty = true; }
  }
  for (const [t, s] of Object.entries(db.sess)) if (n - s.t > SESS_TTL) delete db.sess[t];
}, 6e4);

server.listen(PORT, () => console.log('Vấn Đạo Trường Sinh đang chạy tại cổng ' + PORT));
