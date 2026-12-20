// Chạy: node test.js  (tự bật server thử ở cổng 3999, dữ liệu tạm)
process.env.PORT = 3999; process.env.DATA_DIR = require('os').tmpdir() + '/vdts-test-' + Date.now();
require('./server.js');
const WebSocket = require('ws'), B = 'http://localhost:3999';
const post = async (u, b) => { const r = await fetch(B + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { s: r.status, j: await r.json() }; };
let ok = 0, bad = 0; const t = (n, c) => { c ? ok++ : (bad++, console.log('FAIL', n)); };
const cli = tok => new Promise(res => { const ws = new WebSocket('ws://localhost:3999/ws?t=' + tok), p = {}, sn = {}; let id = 0, code = 0;
  ws.on('close', c => code = c); ws.on('message', d => { const m = JSON.parse(d); if (m.sid) sn[m.sid] = m.docs; else if (p[m.id]) p[m.id](m); });
  const o = { ws, sn, code: () => code, call: x => new Promise(r => { const i = ++id; p[i] = r; ws.send(JSON.stringify({ id: i, ...x })); }), sub: (sid, q) => ws.send(JSON.stringify({ op: 'sub', sid, ...q })) };
  ws.on('open', () => res(o)); ws.on('error', () => res(o)); });
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let r = await post('/api/register', { n: 'Alice', p: 'secret1' }); t('đăng ký', r.s == 200 && r.j.token);
  const ta = r.j.token; r = await post('/api/register', { n: 'alice', p: 'other11' }); t('trùng tên (khác hoa thường)', r.s == 409);
  const race = await Promise.all([post('/api/register', { n: 'Bob', p: 'secret2' }), post('/api/register', { n: 'bob', p: 'secret3' })]);
  t('đăng ký đồng thời chỉ 1 người thắng', race.filter(x => x.s == 200).length == 1);
  r = await post('/api/login', { n: 'alice', p: 'sai-mat-khau' }); t('sai mật khẩu', r.s == 401);
  r = await post('/api/register', { n: 'a', p: '123456' }); t('tên quá ngắn', r.s == 400);
  const bobTok = race.find(x => x.s == 200).j.token, bobKey = race.find(x => x.s == 200).j.k;
  const A = await cli(ta), Bo = await cli(bobTok);
  // lưu & cô lập tiến trình
  t('ghi save của mình', (await A.call({ op: 'set', p: 'saves/alice', d: { j: '{}', ts: 1 } })).r == 1);
  t('đọc save của mình', (await A.call({ op: 'get', p: 'saves/alice' })).r.ts == 1);
  t('KHÔNG đọc được save người khác', !!(await Bo.call({ op: 'get', p: 'saves/alice' })).err);
  t('KHÔNG ghi đè save người khác', !!(await Bo.call({ op: 'set', p: 'saves/alice', d: { j: 'x', ts: 2 } })).err);
  t('KHÔNG đọc được mật khẩu', !!(await A.call({ op: 'q', c: 'users' })).err && !!(await A.call({ op: 'get', p: 'accounts/alice' })).err);
  t('KHÔNG ghi bảng xếp hạng hộ người khác', !!(await Bo.call({ op: 'set', p: 'lb/alice', d: { L: 999 } })).err);
  // chat
  A.sub('w', { c: 'chat/world/m', f: [], o: ['t', 'asc'], l: 200 }); Bo.sub('w', { c: 'chat/world/m', f: [], o: ['t', 'asc'], l: 200 });
  t('chat thế giới', (await A.call({ op: 'set', p: 'chat/world/m/x1', d: { m: 'xin chào', u: 'bob', n: 'GIẢ MẠO', t: 1 } })).r == 1);
  await wait(400); const msg = Bo.sn.w.find(x => x.i == 'x1');
  t('Bob nhận tin realtime', !!msg); t('máy chủ chống giả mạo người gửi', msg && msg.d.u == 'alice' && msg.d.n == 'Alice' && msg.d.t > 1e12);
  // DM riêng tư
  const dm = 'dm_' + ['alice', bobKey].sort().join('_');
  t('Alice mở DM với Bob', (await A.call({ op: 'q', c: dm.replace(/^/, 'chat/') + '/m' })).r !== undefined);
  r = await Bo.call({ op: 'q', c: 'chat/dm_alice_carol/m' }); t('Bob KHÔNG đọc được DM của người khác', !!r.err);
  // gia tộc
  t('lập gia tộc', (await A.call({ op: 'set', p: 'clans/gt1', d: { n: 'Thanh Vân', o: 'alice', t: 1 } })).r == 1);
  t('Bob không chiếm tên gia tộc', !!(await Bo.call({ op: 'set', p: 'clans/gt1', d: { n: 'x', o: bobKey, t: 1 } })).err);
  t('Bob không đọc kênh gia tộc khi chưa vào', !!(await Bo.call({ op: 'q', c: 'chat/clan_gt1/m' })).err);
  await Bo.call({ op: 'set', p: 'clans/gt1/m/' + bobKey, d: { c: 0, L: 0 } });
  t('Bob đọc được kênh gia tộc sau khi vào', !(await Bo.call({ op: 'q', c: 'chat/clan_gt1/m' })).err);
  // boss thế giới
  const w = Math.floor(Date.now() / 18e5);
  t('đánh boss', (await A.call({ op: 'set', p: `wb/${w}/p/alice`, d: { d: 500, L: 1 } })).r == 1);
  t('boss sai chu kỳ bị từ chối', !!(await A.call({ op: 'set', p: `wb/${w - 5}/p/alice`, d: { d: 1 } })).err);
  // một tài khoản một phiên
  const A2 = await post('/api/login', { n: 'ALICE', p: 'secret1' }); t('đăng nhập lại ok', A2.s == 200);
  await wait(300); t('phiên cũ bị ngắt (4002)', A.code() == 4002);
  const stale = await cli(ta); await wait(200); t('token cũ không dùng được', stale.code() == 4001);
  const A3 = await cli(A2.j.token); t('phiên mới đọc được tiến trình', (await A3.call({ op: 'get', p: 'saves/alice' })).r.ts == 1);
  console.log(`Kết quả: ${ok} đạt, ${bad} lỗi`); process.exit(bad ? 1 : 0);
})();
