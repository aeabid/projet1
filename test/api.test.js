import test from 'node:test';
import assert from 'node:assert';
import pg from 'pg';
import { NetlifyDB } from '@netlify/database-dev';
import { createHandler } from '../lib/app.js';

let db, pool, handle;

test.before(async () => {
  db = new NetlifyDB();
  const connectionString = await db.start();
  await db.applyMigrations(new URL('../netlify/database/migrations', import.meta.url).pathname);
  pool = new pg.Pool({ connectionString });
  handle = createHandler(pool, { adminPassword: 'admin123' });
  // الاختبارات القديمة: دون معلوم تسجيل تلقائي (له اختبار خاص)
  await handle(new Request('http://localhost/api/meta'));
  await pool.query(`INSERT INTO settings (key, value) VALUES ('registration_default', '0') ON CONFLICT (key) DO UPDATE SET value = '0'`);
});
test.after(async () => {
  await pool.end();
  await db.stop();
});

async function call(method, url, body, cookie) {
  const res = await handle(
    new Request('http://localhost' + url, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  );
  return { status: res.status, body: (res.headers.get('content-type') || '').startsWith('image/') ? null : await res.json(), headers: res.headers };
}

async function login(username, password) {
  const res = await call('POST', '/api/login', { username, password });
  assert.strictEqual(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return (method, url, body) => call(method, url, body, cookie);
}

test('full flow: admin, teacher, parent permissions', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const id = (name) => meta.subjects.find((s) => s.name === name).id;
  const [math, fr, svt] = [id('الرياضيات'), id('الفرنسية'), id('علوم الحياة والأرض')];
  assert.deepStrictEqual(meta.subjects.find((s) => s.id === svt).levels, ['9']);

  const t = await admin('POST', '/api/users', { role: 'teacher', username: 't1', full_name: 'T', password: 'secret1', subject_ids: [math, svt] });
  assert.strictEqual(t.status, 201);
  assert.strictEqual(t.body.user.subjects.length, 2);
  const p1 = (await admin('POST', '/api/users', { role: 'parent', username: 'p1', full_name: 'P1', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'parent', username: 'p2', full_name: 'P2', password: 'secret1' });
  assert.strictEqual((await admin('POST', '/api/users', { role: 'parent', username: 'P1', full_name: 'X', password: 'secret1' })).status, 409);

  const s1 = (await admin('POST', '/api/students', { full_name: 'S1', level: '6-distance', parent_id: p1.id })).body.student;
  const s2 = (await admin('POST', '/api/students', { full_name: 'S2', level: '9' })).body.student;
  assert.strictEqual((await admin('POST', '/api/students', { full_name: 'X', level: '4' })).status, 400);

  const teacher = await login('t1', 'secret1');
  assert.strictEqual((await teacher('POST', `/api/students/${s1.id}/notes`, { subject_id: math, category: 'level', rating: 'good', content: 'bien' })).status, 201);
  assert.strictEqual((await teacher('POST', `/api/students/${s1.id}/notes`, { subject_id: fr, category: 'level', content: 'x' })).status, 403);
  // علوم الحياة والأرض للتاسعة فقط
  assert.strictEqual((await teacher('POST', `/api/students/${s1.id}/notes`, { subject_id: svt, category: 'level', content: 'x' })).status, 400);
  assert.strictEqual((await teacher('POST', `/api/students/${s2.id}/notes`, { subject_id: svt, category: 'level', content: 'ok' })).status, 201);
  assert.strictEqual((await teacher('POST', `/api/students/${s1.id}/absences`, { subject_id: math, date: '2026-10-01' })).status, 201);
  assert.strictEqual((await teacher('POST', '/api/students', { full_name: 'Y', level: '5' })).status, 403);
  assert.strictEqual((await teacher('GET', '/api/users')).status, 403);

  await admin('POST', `/api/students/${s1.id}/notes`, { category: 'general', content: 'admin note' });

  const parent = await login('p1', 'secret1');
  const list = await parent('GET', '/api/students');
  assert.deepStrictEqual(list.body.students.map((s) => s.id), [s1.id]);
  const detail = await parent('GET', `/api/students/${s1.id}`);
  assert.strictEqual(detail.body.notes.length, 2);
  assert.strictEqual(detail.body.absences.length, 1);
  assert.strictEqual(detail.body.absences[0].date, '2026-10-01');
  assert.strictEqual((await parent('GET', `/api/students/${s2.id}`)).status, 404);
  assert.strictEqual((await parent('POST', `/api/students/${s1.id}/notes`, { category: 'general', content: 'x' })).status, 403);

  const other = await login('p2', 'secret1');
  assert.strictEqual((await other('GET', `/api/students/${s1.id}`)).status, 404);
  assert.strictEqual((await other('GET', '/api/students')).body.students.length, 0);

  const stats = await admin('GET', '/api/stats');
  assert.strictEqual(stats.body.students, 2);
});

test('rejects bad credentials and anonymous access', async () => {
  assert.strictEqual((await call('POST', '/api/login', { username: 'admin', password: 'nope' })).status, 401);
  assert.strictEqual((await call('GET', '/api/students')).status, 401);
  assert.strictEqual((await call('GET', '/api/students/99999999999')).status, 404);
});

test('imports a student list and groups siblings under one parent account', async () => {
  const admin = await login('admin', 'admin123');
  const rows = [
    { full_name: 'Imp A', level: '5', parent_name: 'Parent X', phone: '99 111 222/94000000', city: 'Ariana', remarks: 'SAUF FR' },
    { full_name: 'Imp B', level: '6-distance', parent_name: 'parent  x', phone: '' }, // نفس الولي بالاسم
    { full_name: 'Imp C', level: '9', parent_name: 'Other', phone: '+21699111222' }, // نفس الولي بالهاتف
    { full_name: 'Imp D', level: '7', parent_name: 'Validé', phone: '' }, // دون ولي
    { full_name: 'Imp E', level: '8', parent_name: '', phone: '55 000 111' }, // هاتف فقط
  ];
  const res = await admin('POST', '/api/import/students', { rows });
  assert.strictEqual(res.status, 201);
  assert.strictEqual(res.body.created_students, 5);
  assert.strictEqual(res.body.parents.length, 2);
  const [px, pe] = res.body.parents;
  assert.strictEqual(px.username, '99111222');
  assert.deepStrictEqual(px.children, ['Imp A', 'Imp B', 'Imp C']);
  assert.strictEqual(pe.full_name, 'ولي Imp E');

  const parent = await login(px.username, px.password);
  const { body } = await parent('GET', '/api/students');
  assert.deepStrictEqual(body.students.map((s) => s.full_name).sort(), ['Imp A', 'Imp B', 'Imp C']);
  assert.strictEqual(body.students.find((s) => s.full_name === 'Imp A').remarks, 'SAUF FR');

  // إعادة الاستيراد: لا تكرار للتلاميذ ولا للأولياء
  const again = await admin('POST', '/api/import/students', { rows });
  assert.strictEqual(again.body.created_students, 0);
  assert.strictEqual(again.body.skipped.length, 5);
  assert.strictEqual(again.body.parents.length, 0);

  assert.strictEqual((await admin('POST', '/api/import/students', { rows: [{ full_name: 'X', level: '4' }] })).status, 400);
  assert.strictEqual((await parent('POST', '/api/import/students', { rows })).status, 403);
});

test('enrollment, photo and monthly payments', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const id = (name) => meta.subjects.find((s) => s.name === name).id;
  const [math, fr, ar] = [id('الرياضيات'), id('الفرنسية'), id('العربية')];

  const parent = (await admin('POST', '/api/users', { role: 'parent', username: 'pf', full_name: 'PF', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'teacher', username: 'tf', full_name: 'TF', password: 'secret1', subject_ids: [math, fr] });
  const month = new Date().toISOString().slice(0, 7);
  const st = (
    await admin('POST', '/api/students', {
      full_name: 'Fin S', level: '8', parent_id: parent.id, school: 'Collège X', address: '12 rue Y',
      subject_ids: [math, ar], monthly_fee: '120,5', billing_start: month,
    })
  ).body.student;
  assert.strictEqual(st.monthly_fee, 120.5);

  // التسجيل في المواد: المعلم لا يكتب في مادة غير مسجّل فيها التلميذ
  const teacher = await login('tf', 'secret1');
  assert.strictEqual((await teacher('POST', `/api/students/${st.id}/notes`, { subject_id: fr, category: 'level', content: 'x' })).status, 400);
  assert.strictEqual((await teacher('POST', `/api/students/${st.id}/notes`, { subject_id: math, category: 'level', content: 'ok' })).status, 201);

  // pack = كل مواد المستوى
  await admin('PUT', `/api/students/${st.id}`, { ...st, pack: true, subject_ids: [] });
  let detail = (await admin('GET', `/api/students/${st.id}`)).body;
  assert.ok(detail.student.subjects.some((s) => s.id === fr));
  assert.ok(!detail.student.subjects.some((s) => s.name === 'علوم الحياة والأرض')); // التاسعة فقط

  // الخلاص
  assert.strictEqual(detail.finance.balance, 120.5);
  assert.strictEqual((await admin('POST', `/api/students/${st.id}/payments`, { month, amount: 100, method: 'cash' })).status, 201);
  assert.strictEqual((await admin('POST', `/api/students/${st.id}/payments`, { month, amount: 0 })).status, 400);
  const p = await login('pf', 'secret1');
  detail = (await p('GET', `/api/students/${st.id}`)).body;
  assert.strictEqual(detail.finance.total_paid, 100);
  assert.strictEqual(detail.finance.balance, 20.5);
  assert.strictEqual(detail.finance.months[0].payments[0].method, 'cash');
  assert.strictEqual((await p('POST', `/api/students/${st.id}/payments`, { month, amount: 5 })).status, 403);
  assert.strictEqual((await p('GET', '/api/students')).body.students[0].balance, 20.5);

  // المعلم لا يرى المعطيات المالية
  const tdetail = (await teacher('GET', `/api/students/${st.id}`)).body;
  assert.strictEqual(tdetail.finance, null);
  assert.strictEqual(tdetail.student.monthly_fee, undefined);
  assert.strictEqual((await teacher('GET', '/api/students')).body.students.find((s) => s.id === st.id).balance, undefined);

  // الصورة
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.strictEqual((await admin('PUT', `/api/students/${st.id}/photo`, { photo: 'javascript:alert(1)' })).status, 400);
  assert.strictEqual((await admin('PUT', `/api/students/${st.id}/photo`, { photo: png })).status, 200);
  const cookie = (await call('POST', '/api/login', { username: 'pf', password: 'secret1' })).headers.get('set-cookie').split(';')[0];
  const img = await handle(new Request(`http://localhost/api/students/${st.id}/photo`, { headers: { cookie } }));
  assert.strictEqual(img.status, 200);
  assert.strictEqual(img.headers.get('content-type'), 'image/png');
  const stats = (await admin('GET', '/api/stats')).body;
  assert.ok(stats.finance.unpaid.some((u) => u.id === st.id && u.balance === 20.5));
});

test('prorata, free students and status', async () => {
  const admin = await login('admin', 'admin123');
  // الشهر الماضي: كل أيامه مرّت مهما كان تاريخ اليوم (الاختبار لا يفشل يوم 1 من الشهر)
  const now = new Date();
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const ym = prev.toISOString().slice(0, 7);
  const dim = new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 0)).getUTCDate();
  const create = async (extra) =>
    (await admin('POST', '/api/students', { full_name: 'Pr ' + Math.random(), level: '7', monthly_fee: 100, ...extra })).body.student;
  const fin = async (st) => (await admin('GET', `/api/students/${st.id}`)).body.finance;

  // دخل يوم 11 من الشهر: الشهر الأول بالـ prorata
  const p = await create({ start_date: `${ym}-11` });
  const f = (await fin(p)).months.find((m) => m.month === ym);
  assert.strictEqual(f.due, Math.round((100 * (dim - 10)) / dim));
  assert.strictEqual(f.prorata, `${dim - 10}/${dim}`);

  // مجاني: لا مستحقات
  assert.strictEqual((await fin(await create({ start_date: `${ym}-01`, free: true }))).balance, 0);
  // في الانتظار: لا مستحقات
  assert.strictEqual((await fin(await create({ start_date: `${ym}-01`, status: 'waiting' }))).balance, 0);
  // توقف يوم 10: prorata لآخر شهر
  const st = await create({ start_date: `${ym}-01`, status: 'stopped', end_date: `${ym}-10` });
  assert.strictEqual((await fin(st)).months[0].due, Math.round((100 * 10) / dim));
  assert.strictEqual((await admin('POST', '/api/students', { full_name: 'x', level: '7', status: 'bad' })).status, 400);
  const waiting = (await admin('GET', '/api/students?status=waiting')).body.students;
  assert.ok(waiting.every((s) => s.status === 'waiting') && waiting.length >= 1);
});

test('parent self-registration with ID card, then login by CIN', async () => {
  const meta = await call('GET', '/api/public/meta');
  assert.strictEqual(meta.status, 200);
  const math = meta.body.subjects.find((s) => s.name === 'الرياضيات').id;
  const reg = {
    parent: { full_name: 'Reg Parent', cin: '09876543', phone: '+216 22 333 444', password: 'secret1', address: 'Ariana' },
    children: [
      { full_name: 'Reg Kid 1', level: '9', pack: true, school: 'Collège Z' },
      { full_name: 'Reg Kid 2', level: '5', subject_ids: [math] },
    ],
  };
  const res = await call('POST', '/api/register', reg);
  assert.strictEqual(res.status, 201);
  assert.ok(res.headers.get('set-cookie').startsWith('sid='));
  assert.strictEqual(res.body.user.username, '22333444');
  assert.strictEqual(res.body.user.children.length, 2);
  // مرة ثانية بنفس الهاتف أو بطاقة التعريف: مرفوض
  assert.strictEqual((await call('POST', '/api/register', reg)).status, 409);
  assert.strictEqual((await call('POST', '/api/register', { ...reg, website: 'spam' })).status, 400);

  const parent = await login('09876543', 'secret1'); // الدخول برقم بطاقة التعريف
  const kids = (await parent('GET', '/api/students')).body.students;
  assert.deepStrictEqual(kids.map((k) => k.status), ['waiting', 'waiting']);
  const kid2 = kids.find((k) => k.full_name === 'Reg Kid 2');
  assert.deepStrictEqual((await parent('GET', `/api/students/${kid2.id}`)).body.student.subjects.map((s) => s.id), [math]);
});

test('teacher class list, bulk attendance and class tasks', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((s) => s.name === 'الرياضيات').id;
  const fr = meta.subjects.find((s) => s.name === 'الفرنسية').id;
  await admin('POST', '/api/users', { role: 'teacher', username: 'tatt', full_name: 'Tatt', password: 'secret1', subject_ids: [math] });
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'patt', full_name: 'Patt', password: 'secret1' })).body.user;
  const mk = async (name, extra) =>
    (await admin('POST', '/api/students', { full_name: name, level: '8', parent_id: pa.id, ...extra })).body.student;
  const a = await mk('Att A', { subject_ids: [math] });
  const b = await mk('Att B', { pack: true });
  const c = await mk('Att C', { subject_ids: [fr] }); // ليس في الرياضيات
  const d = await mk('Att D', { subject_ids: [math], status: 'left' }); // خرج

  const teacher = await login('tatt', 'secret1');
  const list = (await teacher('GET', '/api/students?level=8')).body.students.map((s) => s.full_name);
  assert.ok(list.includes('Att A') && list.includes('Att B'));
  assert.ok(!list.includes('Att C') && !list.includes('Att D'));

  const day = '2026-10-15';
  const att = (await teacher('GET', `/api/attendance?level=8&subject_id=${math}&date=${day}`)).body;
  assert.deepStrictEqual(att.students.map((s) => s.full_name).filter((n) => n.startsWith('Att')), ['Att A', 'Att B']);
  assert.strictEqual((await teacher('POST', '/api/attendance', { level: '8', subject_id: math, date: day, absent_ids: [a.id] })).status, 200);
  assert.strictEqual((await teacher('GET', `/api/attendance?level=8&subject_id=${math}&date=${day}`)).body.students.find((s) => s.id === a.id).absent, true);
  // تعديل: A حاضر، B غائب
  await teacher('POST', '/api/attendance', { level: '8', subject_id: math, date: day, absent_ids: [b.id] });
  const after = (await teacher('GET', `/api/attendance?level=8&subject_id=${math}&date=${day}`)).body.students;
  assert.deepStrictEqual(after.filter((s) => s.absent).map((s) => s.id), [b.id]);
  assert.strictEqual((await teacher('GET', `/api/attendance?level=8&subject_id=${fr}&date=${day}`)).status, 403);

  // مهمة لكل القسم
  assert.strictEqual((await teacher('POST', '/api/tasks', { level: '8', subject_id: math, title: 'Série 3', due_date: '2026-10-20' })).status, 201);
  assert.strictEqual((await teacher('POST', '/api/tasks', { level: '8', subject_id: fr, title: 'x' })).status, 403);
  const parent = await login('patt', 'secret1');
  assert.deepStrictEqual((await parent('GET', `/api/students/${a.id}`)).body.tasks.map((t) => t.title), ['Série 3']);
  assert.deepStrictEqual((await parent('GET', `/api/students/${c.id}`)).body.tasks, []); // C غير مسجّل في الرياضيات
  assert.strictEqual((await parent('GET', '/api/tasks')).status, 403);
  void d;
});

test('timetables: admin builds per level, teacher and parents see theirs', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((s) => s.name === 'الرياضيات').id;
  const fr = meta.subjects.find((s) => s.name === 'الفرنسية').id;
  const svt = meta.subjects.find((s) => s.name === 'علوم الحياة والأرض').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'ttt', full_name: 'TT', password: 'secret1', subject_ids: [math] })).body.user;
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'ptt', full_name: 'PT', password: 'secret1' })).body.user;
  const kid = (await admin('POST', '/api/students', { full_name: 'TT Kid', level: '7', group_name: 'A', parent_id: pa.id, subject_ids: [math] })).body.student;

  const slot = (extra) => admin('POST', '/api/timetable', { level: '7', day: 3, start_time: '14:00', end_time: '15:30', subject_id: math, teacher_id: t.id, ...extra });
  assert.strictEqual((await slot({})).status, 201);
  // نفس المعلم في نفس الوقت (حتى في مستوى آخر): مرفوض
  assert.strictEqual((await slot({ level: '8', start_time: '15:00', end_time: '16:00' })).status, 409);
  assert.strictEqual((await slot({ start_time: '16:00', end_time: '15:00' })).status, 400);
  assert.strictEqual((await slot({ subject_id: svt, teacher_id: null })).status, 400); // علوم للتاسعة فقط
  await slot({ day: 5, start_time: '09:00', end_time: '10:00', subject_id: fr, teacher_id: null }); // مادة غير مسجّل فيها
  await slot({ day: 6, start_time: '09:00', end_time: '10:00', group_name: 'B' }); // فوج آخر

  const teacher = await login('ttt', 'secret1');
  const mine = (await teacher('GET', '/api/timetable')).body.slots;
  assert.deepStrictEqual(mine.map((s) => [s.day, s.start_time]), [[3, '14:00'], [6, '09:00']]);
  assert.strictEqual((await teacher('POST', '/api/timetable', { level: '7', day: 1, start_time: '08:00', end_time: '09:00', subject_id: math })).status, 403);

  const parent = await login('ptt', 'secret1');
  const { children } = (await parent('GET', '/api/timetable/children')).body;
  assert.deepStrictEqual(children[0].slots.map((s) => s.day), [3]); // لا الفرنسية ولا الفوج B
  assert.deepStrictEqual((await parent('GET', `/api/students/${kid.id}`)).body.timetable.map((s) => s.subject_name), ['الرياضيات']);
  assert.strictEqual((await parent('GET', '/api/timetable')).status, 403);
});

test('whatsapp groups: admin manages links, parent sees their child group', async () => {
  const admin = await login('admin', 'admin123');
  const link = 'https://chat.whatsapp.com/AbCdEf1234567890';
  assert.strictEqual((await admin('POST', '/api/whatsapp-groups', { name: 'x', level: '9', invite_link: 'https://evil.example/x' })).status, 400);
  assert.strictEqual((await admin('POST', '/api/whatsapp-groups', { name: 'التاسعة أ', level: '9', group_name: 'A', invite_link: link })).status, 201);
  await admin('POST', '/api/whatsapp-groups', { name: 'التاسعة ب', level: '9', group_name: 'B', invite_link: link + 'B' });
  await admin('POST', '/api/whatsapp-groups', { name: 'كل الأولياء', invite_link: link + 'ALL' }); // دون مستوى
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'pwa', full_name: 'PWA', password: 'secret1', phone: '22 123 456' })).body.user;
  const kid = (await admin('POST', '/api/students', { full_name: 'WA Kid', level: '9', group_name: 'a', parent_id: pa.id })).body.student;
  const parent = await login('pwa', 'secret1');
  assert.deepStrictEqual((await parent('GET', `/api/students/${kid.id}`)).body.whatsapp_groups.map((g) => g.name), ['التاسعة أ']);
  assert.strictEqual((await parent('GET', '/api/whatsapp-groups')).status, 403);
  assert.strictEqual((await admin('GET', '/api/whatsapp-groups')).body.groups.length, 3);
});

test('teacher payroll: hours from timetable, adjustments, payments, history kept', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((s) => s.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'tpay', full_name: 'T Pay', password: 'secret1', subject_ids: [math], hourly_rate: '20' })).body.user;
  assert.strictEqual(t.hourly_rate, 20);
  await admin('POST', '/api/users', { role: 'teacher', username: 'tother', full_name: 'Other', password: 'secret1' });

  // الأربعاء 14:00–15:30 منذ 1 سبتمبر 2025: أيام الأربعاء في سبتمبر 2025 = 3، 10، 17، 24
  const slot = (await admin('POST', '/api/timetable', { level: '5', day: 3, start_time: '14:00', end_time: '15:30', subject_id: math, teacher_id: t.id, valid_from: '2025-09-01' })).body.slot;
  // حصة قديمة (قائمة منذ سبتمبر 2025): الجديدة تُحتسب من أول الشهر الحالي
  await pool.query(`UPDATE timetable SET valid_from = '2025-09-01' WHERE id = $1`, [slot.id]);
  let m = (await admin('GET', `/api/payroll/${t.id}?month=2025-09`)).body;
  assert.deepStrictEqual(m.sessions.map((x) => x.date), ['2025-09-03', '2025-09-10', '2025-09-17', '2025-09-24']);
  assert.strictEqual(m.hours_done, 6);
  assert.strictEqual(m.due, 120);

  // غياب يوم 10، حصة إضافية ساعتان يوم 13
  await admin('POST', `/api/payroll/${t.id}/adjustments`, { date: '2025-09-10', timetable_id: slot.id, hours: 0, note: 'غياب' });
  await admin('POST', `/api/payroll/${t.id}/adjustments`, { date: '2025-09-13', hours: 2, note: 'حصة تدارك' });
  m = (await admin('GET', `/api/payroll/${t.id}?month=2025-09`)).body;
  assert.strictEqual(m.hours_done, 6.5);
  assert.strictEqual(m.due, 130);
  assert.strictEqual(m.sessions.find((x) => x.date === '2025-09-10').status, 'absent');

  // تسبقة ثم الباقي
  await admin('POST', `/api/payroll/${t.id}/payments`, { month: '2025-09', amount: 100, kind: 'advance' });
  m = (await admin('GET', `/api/payroll/${t.id}?month=2025-09`)).body;
  assert.strictEqual(m.remaining, 30);

  // تعديل ثم حذف الحصة اليوم لا يغيّر الأشهر الماضية
  assert.strictEqual((await admin('PUT', `/api/timetable/${slot.id}`, { level: '5', day: 4, start_time: '10:00', end_time: '11:00', subject_id: math, teacher_id: t.id })).status, 200);
  const current = (await admin('GET', '/api/timetable?level=5')).body.slots.filter((x) => x.teacher_id === t.id);
  assert.strictEqual(current.length, 1);
  assert.strictEqual(current[0].day, 4);
  await admin('DELETE', `/api/timetable/${current[0].id}`);
  assert.strictEqual((await admin('GET', `/api/payroll/${t.id}?month=2025-09`)).body.due, 130);

  // المعلم يرى حسابه طيلة السنة، ولا يرى حساب غيره
  const teacher = await login('tpay', 'secret1');
  assert.strictEqual((await teacher('GET', `/api/payroll/${t.id}?month=2025-09`)).body.paid, 100);
  const year = (await teacher('GET', `/api/payroll/${t.id}/year`)).body;
  assert.ok(year.months.length >= 1 && year.months[0].month.endsWith('-09'));
  const other = await login('tother', 'secret1');
  assert.strictEqual((await other('GET', `/api/payroll/${t.id}?month=2025-09`)).status, 403);
  assert.strictEqual((await teacher('POST', `/api/payroll/${t.id}/payments`, { month: '2025-09', amount: 5 })).status, 403);
  const list = (await admin('GET', '/api/payroll?month=2025-09')).body;
  assert.strictEqual(list.teachers.find((x) => x.id === t.id).remaining, 30);
});

test('educational program, courses, staff, ledger and monthly finance summary', async () => {
  const admin = await login('admin', 'admin123');
  const month = new Date().toISOString().slice(0, 7);
  const day = new Date().toISOString().slice(0, 10);
  const before = (await admin('GET', `/api/finance/summary?month=${month}`)).body;
  const act = (sum, key) => sum.activities.find((a) => a.key === key);

  // البرنامج التربوي
  const cls = (await admin('POST', '/api/program/classes', { name: 'قسم 4-5 سنوات', age_range: '4-5' })).body.class;
  const child = (await admin('POST', '/api/program/children', { full_name: 'Prog Kid', class_id: cls.id, monthly_fee: 150, start_date: `${month}-01`, guardian_phone: '22000111' })).body.child;
  assert.strictEqual((await admin('POST', `/api/program/children/${child.id}/payments`, { month, amount: 150 })).status, 201);
  const prog = (await admin('GET', '/api/program')).body;
  assert.strictEqual(prog.classes.find((k) => k.id === cls.id).children, 1);
  assert.strictEqual(prog.children.find((c) => c.id === child.id).balance, 0);
  // جوان-أوت لا تُحتسب
  const summer = (await admin('POST', '/api/program/children', { full_name: 'Summer Kid', monthly_fee: 100, start_date: '2025-06-01', status: 'left', end_date: '2025-08-31' })).body.child;
  assert.strictEqual((await admin('GET', `/api/program/children/${summer.id}`)).body.finance.total_due, 0);

  // دورة
  const course = (await admin('POST', '/api/courses', { name: 'دورة عطلة الشتاء', kind: 'holiday', price: 80, start_date: day, end_date: day })).body.course;
  await admin('POST', `/api/courses/${course.id}/participants`, { full_name: 'P1', paid_now: 80 });
  const p2 = (await admin('POST', `/api/courses/${course.id}/participants`, { full_name: 'P2', fee: 60 })).body.participant;
  await admin('POST', `/api/courses/participants/${p2.id}/payments`, { amount: 30 });
  await admin('POST', '/api/ledger', { direction: 'expense', activity: 'courses', category: 'supplies', amount: 40, course_id: course.id, description: 'أدوات' });
  const cd = (await admin('GET', `/api/courses/${course.id}`)).body;
  assert.strictEqual(cd.course.expected, 140);
  assert.strictEqual(cd.course.received, 110);
  assert.strictEqual(cd.course.net, 70);
  assert.strictEqual(cd.participants.find((p) => p.full_name === 'P2').remaining, 30);

  // الإطار: أجور الشهر مرة واحدة فقط
  await admin('POST', '/api/staff', { full_name: 'مربية', activity: 'program', monthly_salary: 600 });
  await admin('POST', '/api/staff', { full_name: 'قديم', activity: 'program', monthly_salary: 500, active: false });
  assert.strictEqual((await admin('POST', '/api/staff/salaries', { month, date: day })).body.created, 1);
  assert.strictEqual((await admin('POST', '/api/staff/salaries', { month, date: day })).body.created, 0);
  await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'rent', amount: 1000, date: day });
  assert.strictEqual((await admin('POST', '/api/ledger', { direction: 'expense', activity: 'x', category: 'rent', amount: 1 })).status, 400);

  const after = (await admin('GET', `/api/finance/summary?month=${month}`)).body;
  const delta = (key, k) => Math.round((act(after, key)[k] - act(before, key)[k]) * 1000) / 1000;
  assert.strictEqual(delta('program', 'income'), 150);
  assert.strictEqual(delta('program', 'expense'), 600);
  assert.strictEqual(delta('courses', 'income'), 110);
  assert.strictEqual(delta('courses', 'expense'), 40);
  assert.strictEqual(delta('general', 'expense'), 1000);
  assert.ok(after.accrual.program.billed >= 150);
  const year = (await admin('GET', '/api/finance/year')).body;
  assert.ok(year.months.some((m) => m.month === month));

  const teacher = await login('tpay', 'secret1');
  assert.strictEqual((await teacher('GET', `/api/finance/summary?month=${month}`)).status, 403);
  // المعلم يرى فقط أقسام البرنامج التي ينشّطها، دون معطيات مالية
  const tp = await teacher('GET', '/api/program');
  assert.strictEqual(tp.status, 200);
  assert.deepStrictEqual(tp.body.classes, []);
});

test('center management: discounts, receipts, debts, people, tasks, meetings, alerts, kpis', async () => {
  const admin = await login('admin', 'admin123');
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'pcm', full_name: 'Famille CM', password: 'secret1', phone: '20 999 888' })).body.user;
  // تخفيض: 150 - 30 = 120 في الشهر، دين منذ 3 أشهر
  const start = '2026-03-01'; // جويلية وأوت لا يُحتسبان: تاريخ ثابت خارج الصيف
  const st = (await admin('POST', '/api/students', { full_name: 'CM Kid', level: '6', parent_id: pa.id, monthly_fee: 150, discount: 30, discount_reason: 'إخوة', start_date: start })).body.student;
  let f = (await admin('GET', `/api/students/${st.id}`)).body.finance;
  assert.strictEqual(f.net_fee, 120);
  assert.strictEqual(f.months.length >= 2, true);
  assert.strictEqual(f.months[0].due, 120);

  // نفس العائلة في البرنامج التربوي (نفس الهاتف) ودورة
  const child = (await admin('POST', '/api/program/children', { full_name: 'CM Small', guardian_name: 'Famille CM', guardian_phone: '+216 20999888', monthly_fee: 100, start_date: start })).body.child;
  const course = (await admin('POST', '/api/courses', { name: 'رحلة إلى عين دراهم', kind: 'trip', price: 50, place: 'عين دراهم', capacity: 30 })).body.course;
  await admin('POST', `/api/courses/${course.id}/participants`, { full_name: 'CM Kid', student_id: st.id, discount: 10 });

  const debts = (await admin('GET', '/api/debts')).body;
  const fam = debts.families.find((x) => x.key === '20999888');
  assert.ok(fam, 'family grouped by phone');
  assert.deepStrictEqual(fam.items.map((i) => i.type).sort(), ['course', 'program', 'support']);
  assert.ok(fam.months_late >= 2 && fam.severity === 'high');
  assert.strictEqual(fam.items.find((i) => i.type === 'course').amount, 40);

  // وصل
  const pay = (await admin('POST', `/api/students/${st.id}/payments`, { month: start.slice(0, 7), amount: 120 })).body.payment;
  assert.ok(pay.receipt_no > 0);
  const r = (await admin('GET', `/api/receipts/support/${pay.id}`)).body.receipt;
  assert.strictEqual(r.receipt_no, pay.receipt_no);
  assert.strictEqual(r.beneficiary, 'CM Kid');
  assert.strictEqual(r.payer, 'Famille CM');
  const parent = await login('pcm', 'secret1');
  assert.strictEqual((await parent('GET', `/api/receipts/support/${pay.id}`)).status, 200);
  // وصل طفل ليس من أبنائه
  assert.strictEqual((await parent('GET', `/api/receipts/program/1`)).status, 404);
  const p2 = (await admin('POST', `/api/program/children/${child.id}/payments`, { amount: 100 })).body.payment;
  assert.strictEqual(p2.receipt_no, pay.receipt_no + 1);
  const list = (await admin('GET', '/api/receipts')).body.receipts;
  assert.ok(list.some((x) => x.receipt_no === p2.receipt_no && x.kind === 'program'));

  // كل تلاميذ المركز: نفس الطفل في الدعم والرحلة
  const people = (await admin('GET', '/api/center/people')).body.people;
  const kid = people.find((x) => x.full_name === 'CM Kid');
  assert.deepStrictEqual(kid.programs.map((p) => p.type).sort(), ['support', 'trip']);

  // مهام ومشاكل
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'tcm', full_name: 'T CM', password: 'secret1' })).body.user;
  await admin('POST', '/api/todo', { title: 'إصلاح المكيّف', kind: 'problem', priority: 'urgent' });
  const late = (await admin('POST', '/api/todo', { title: 'تحضير امتحان', assignee_user_id: t.id, due_date: '2026-01-01' })).body.task;
  const teacher = await login('tcm', 'secret1');
  // المهام للإدارة فقط
  assert.strictEqual((await teacher('GET', '/api/todo')).status, 403);
  let alerts = (await admin('GET', '/api/alerts')).body;
  assert.ok(alerts.alerts.some((a) => a.link === '#/todo' && a.level === 'urgent'));
  assert.ok(alerts.alerts.some((a) => a.link === '#/debts'));
  assert.strictEqual((await teacher('PATCH', `/api/todo/${late.id}`, { status: 'done' })).status, 403);
  assert.strictEqual((await admin('PATCH', `/api/todo/${late.id}`, { status: 'done' })).status, 200);

  // اجتماع وقرار ← مهمة
  const m = (await admin('POST', '/api/meetings', { title: 'اجتماع الإطار', date: '2026-10-01', minutes: 'نقاش حول الرحلات' })).body.meeting;
  const d = (await admin('POST', `/api/meetings/${m.id}/decisions`, { text: 'تنظيم رحلة في العطلة', owner: 'المدير', due_date: '2026-11-01' })).body.decision;
  const task = (await admin('POST', `/api/decisions/${d.id}/task`)).body.task;
  await admin('PATCH', `/api/todo/${task.id}`, { status: 'done' });
  const meetings = (await admin('GET', '/api/meetings')).body.meetings;
  assert.strictEqual(meetings.find((x) => x.id === m.id).decisions[0].status, 'done');

  // التعريفات والمؤشرات
  await admin('PUT', '/api/settings/fees', { support: { 9: 160, 5: '120' } });
  assert.deepStrictEqual((await admin('GET', '/api/settings/fees')).body.support, { 5: 120, 9: 160 });
  const k = (await admin('GET', '/api/kpis')).body;
  assert.ok(k.support_active >= 1 && k.debtors >= 1 && k.tasks_open >= 1);
  assert.strictEqual((await teacher('GET', '/api/kpis')).status, 403);
});

test('program parents, one child in both programs, sibling discounts, yearly registration, shared expenses split', async () => {
  const admin = await login('admin', 'admin123');
  const year = (await admin('GET', '/api/settings/fees')).body.school_year;
  assert.strictEqual((await admin('PUT', '/api/settings/fees', { support: {}, family: { two: 10, three: 20 } })).status, 200);
  const fees = (await admin('GET', '/api/settings/fees')).body;
  assert.deepStrictEqual(fees.family, { two: 10, three: 20 });
  assert.strictEqual((await admin('PUT', '/api/settings/fees', { family: { two: 120 } })).status, 400);

  const parent = (await admin('POST', '/api/users', { role: 'parent', username: 'pfam', full_name: 'Famille', phone: '22 555 111', password: 'secret1' })).body.user;
  const anim = (await admin('POST', '/api/users', { role: 'teacher', username: 'anim', full_name: 'Animatrice', password: 'secret1' })).body.user;
  const A = (await admin('POST', '/api/students', { full_name: 'Fam A', level: '7', parent_id: parent.id, monthly_fee: 100, start_date: '2026-09-01' })).body.student;
  const k = (await admin('POST', '/api/program/classes', { name: 'Fam class', teacher_id: anim.id })).body.class;
  const B = (await admin('POST', '/api/program/children', { full_name: 'Fam B', class_id: k.id, parent_id: parent.id, monthly_fee: 80, start_date: '2026-09-01' })).body.child;
  // نفس التلميذ A في البرنامج التربوي: الاسم والولي من ملف الدعم
  const A2 = (await admin('POST', '/api/program/children', { student_id: A.id, class_id: k.id, monthly_fee: 50, start_date: '2026-10-01' })).body.child;
  assert.strictEqual((await admin('POST', '/api/program/children', { student_id: A.id })).status, 409);

  // شهر سبتمبر وأكتوبر: طفلان (A و B) => تخفيض 10%، و A في البرنامجين يُحسب مرة واحدة
  let a = (await admin('GET', `/api/students/${A.id}`)).body;
  assert.strictEqual(a.finance.months.find((m) => m.month === '2026-09').due, 90);
  assert.strictEqual(a.finance.months.find((m) => m.month === '2026-10').due, 90);
  assert.deepStrictEqual(a.finance.registration, []);
  assert.strictEqual(a.program.child.id, A2.id);
  assert.strictEqual(a.program.finance.months.find((m) => m.month === '2026-10').due, 45);
  assert.deepStrictEqual(a.program.finance.registration, []);
  let b = (await admin('GET', `/api/program/children/${B.id}`)).body;
  assert.strictEqual(b.finance.months.find((m) => m.month === '2026-09').due, 72);

  // ثالث ابن من أكتوبر: 20% في أكتوبر فقط
  await admin('POST', '/api/students', { full_name: 'Fam C', level: '5', parent_id: parent.id, monthly_fee: 100, start_date: '2026-10-01' });
  a = (await admin('GET', `/api/students/${A.id}`)).body;
  assert.strictEqual(a.finance.months.find((m) => m.month === '2026-09').due, 90);
  assert.strictEqual(a.finance.months.find((m) => m.month === '2026-10').due, 80);
  b = (await admin('GET', `/api/program/children/${B.id}`)).body;
  assert.strictEqual(b.finance.months.find((m) => m.month === '2026-10').due, 64);

  // معلوم التسجيل لم يعد منفصلًا: يُضاف إلى أول شهر، ويجتمع مع أي تعديل على نفس الشهر
  assert.strictEqual((await admin('POST', '/api/registration-payments', { child_id: A2.id, amount: 30, school_year: year })).status, 410);
  await admin('PUT', '/api/fee-adjustments', { child_id: B.id, month: '2026-09', kind: 'amount', value: 20 });
  const ex = (await admin('POST', '/api/fee-extras', { child_id: B.id, month: '2026-09', amount: 40, reason: 'معلوم التسجيل' })).body;
  b = (await admin('GET', `/api/program/children/${B.id}`)).body;
  let sep = b.finance.months.find((m) => m.month === '2026-09');
  // معلوم التسجيل مستحق كاملًا مع أول شهر (إلى أن يُدفع أو تعدّله الإدارة)
  assert.deepStrictEqual([sep.due, sep.remaining, sep.extras.find((x) => x.reason === 'معلوم التسجيل').amount], [60, 60, 40]);
  // دفع 50: معلوم الشهر 20 + 30 من التسجيل، يبقى 10
  const pB = (await admin('POST', '/api/pay-months', { kind: 'program', id: B.id, lines: [{ month: '2026-09', amount: 50 }] })).body.payment;
  b = (await admin('GET', `/api/program/children/${B.id}`)).body;
  sep = b.finance.months.find((m) => m.month === '2026-09');
  assert.deepStrictEqual([sep.due, sep.paid, sep.remaining, sep.extras.find((x) => x.reason === 'معلوم التسجيل').paid], [60, 50, 10, 30]);
  await admin('DELETE', `/api/program/payments/${pB.id}`);
  assert.strictEqual((await admin('DELETE', `/api/fee-extras/${ex.id}`)).status, 200);

  // المنشط: حضور قسمه وملاحظات، دون معطيات مالية
  const t = await login('anim', 'secret1');
  assert.strictEqual((await t('POST', '/api/program/attendance', { class_id: k.id, date: '2026-10-20', absent_ids: [B.id] })).status, 200);
  const att = (await t('GET', `/api/program/attendance?class_id=${k.id}&date=2026-10-20`)).body;
  assert.deepStrictEqual(att.children.filter((c) => c.absent).map((c) => c.id), [B.id]);
  assert.strictEqual((await t('POST', `/api/program/children/${B.id}/notes`, { category: 'content', rating: 'good', content: 'يتابع المحتوى جيدًا' })).status, 201);
  const tb = (await t('GET', `/api/program/children/${B.id}`)).body;
  assert.strictEqual(tb.finance, undefined);
  assert.strictEqual(tb.child.monthly_fee, undefined);
  assert.strictEqual(tb.absences.length, 1);
  const tlist = (await t('GET', '/api/program')).body;
  assert.deepStrictEqual(tlist.classes.map((x) => x.id), [k.id]);

  // الولي: كل أبنائه مرة واحدة، ويرى ملف طفل التربوي ووصولاته
  const p = await login('pfam', 'secret1');
  const fam = (await p('GET', '/api/family')).body.kids;
  assert.deepStrictEqual(fam.map((x) => x.full_name).sort(), ['Fam A', 'Fam B', 'Fam C']);
  assert.strictEqual(fam.find((x) => x.full_name === 'Fam A').program.id, A2.id);
  const pb = (await p('GET', `/api/program/children/${B.id}`)).body;
  assert.strictEqual(pb.notes[0].category, 'content');
  assert.ok(pb.finance.balance > 0);
  const other = (await admin('POST', '/api/program/children', { full_name: 'Other kid' })).body.child;
  assert.strictEqual((await p('GET', `/api/program/children/${other.id}`)).status, 404);
  assert.strictEqual((await p('POST', `/api/program/children/${B.id}/notes`, { category: 'level', content: 'x' })).status, 403);

  // المصاريف المشتركة: وحدها، وتُوزَّع بالنسب التي تحدّدها الإدارة
  const month = new Date().toISOString().slice(0, 7);
  await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'rent', amount: 1000, date: `${month}-02` });
  assert.strictEqual((await admin('PUT', '/api/settings/shared-split', { support: 70, program: 40 })).status, 400);
  assert.strictEqual((await admin('PUT', '/api/settings/shared-split', { support: 60, program: 40 })).status, 200);
  const sum = (await admin('GET', `/api/finance/summary?month=${month}`)).body;
  const support = sum.activities.find((x) => x.key === 'support');
  const general = sum.activities.find((x) => x.key === 'general');
  assert.strictEqual(general.label, 'المصاريف العامة للمركز');
  await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'cleaning', amount: 50, date: `${month}-03` });
  const gen = (await admin('GET', `/api/finance/general?month=${month}`)).body;
  assert.ok(gen.categories.some((c) => c.label === 'نظافة' && c.total === 50));
  assert.ok(gen.expense >= 1050);
  assert.ok(sum.shared.cost >= 1000);
  assert.strictEqual(support.shared, Math.round(sum.shared.cost * 0.6 * 1000) / 1000);
  assert.strictEqual(support.net_after, Math.round((support.net - support.shared) * 1000) / 1000);
  assert.strictEqual(sum.shared.allocated, 100);
});

test('legacy app import (students, teachers, notes), teacher levels and the monthly evaluation card', async () => {
  const admin = await login('admin', 'admin123');
  // تلميذ موجود مسبقًا بنفس الاسم (مع ملاحظة بين قوسين)
  const old = (await admin('POST', '/api/students', { full_name: 'Ali Legacy (SAUF ENG)', level: '5' })).body.student;
  const payload = {
    teachers: [
      { _id: 't-safa', label: 'Safa Leg', subjects: ['fr'], grades: ['5', '6', '6o'] },
      { _id: 't-sami', label: 'Sami Leg', subjects: ['en'], grades: [] },
    ],
    students: {
      l01: { name: 'Ali Legacy', grade: 5, mode: '', subjects: ['ar', 'fr', 'sci'], parentPhone: '55 111 222', createdAt: '2026-09-15T10:00:00Z' },
      l02: { name: 'Mariem Distance', grade: 6, mode: 'عن بعد', subjects: ['fr', 'en'], parentPhone: '55 111 222', parentName: 'Leg Parent' },
      l03: { name: 'Omar Nine', grade: 9, mode: '', subjects: ['math', 'svt'], parentPhone: '' },
    },
    notes: [
      { _id: 'l01-ar', sid: 'l01', subject: 'ar', level: 'جيد', behavior: 'حسن', text: 'قراءة جيدة', at: '2026-10-31T10:00:00Z', share: true, byLabel: 'بطاقة تقييم أكتوبر' },
      { _id: 'l01-sci', sid: 'l01', subject: 'sci', level: 'ممتاز', behavior: '', text: '', at: '2026-10-31T10:00:00Z', share: true },
      { _id: 'l01-hidden', sid: 'l01', subject: 'fr', level: 'ضعيف', behavior: 'يحتاج متابعة', text: 'داخلي', at: '2026-10-20T10:00:00Z', share: false },
      { _id: 'bad', sid: 'zz', subject: 'ar', level: 'جيد', at: '2026-10-31T10:00:00Z' },
    ],
  };
  const r = (await admin('POST', '/api/import/legacy', payload)).body;
  assert.strictEqual(r.students_matched, 1);
  assert.strictEqual(r.students_created, 2);
  assert.strictEqual(r.notes_added, 3);
  assert.strictEqual(r.notes_skipped, 1);
  assert.strictEqual(r.photo_targets.l01, old.id);
  assert.strictEqual(r.parents.length, 1); // الأختان تحت نفس الولي
  const safa = r.teachers.find((t) => t.full_name === 'Safa Leg');
  assert.ok(safa.username && safa.password);
  // إعادة الاستيراد: لا تكرار
  const again = (await admin('POST', '/api/import/legacy', payload)).body;
  assert.deepStrictEqual([again.students_matched, again.students_created, again.notes_added], [3, 0, 0]);
  assert.ok(again.teachers.every((t) => t.existing));

  const { body: meta } = await admin('GET', '/api/meta');
  assert.ok(meta.subjects.some((x) => x.name === 'العلوم'));
  const mariem = (await admin('GET', '/api/students?q=Mariem')).body.students[0];
  assert.strictEqual(mariem.level, '6-distance');

  // المعلمة: الفرنسية في 5 و6 و6 عن بعد فقط
  const t = await login(safa.username, safa.password);
  const mine = (await t('GET', '/api/students')).body.students.map((x) => x.full_name);
  assert.ok(mine.includes('Mariem Distance') && mine.includes('Ali Legacy (SAUF ENG)') && !mine.includes('Omar Nine'));
  const fr = meta.subjects.find((x) => x.name === 'الفرنسية').id;
  const omar = (await admin('GET', '/api/students?q=Omar')).body.students[0];
  assert.strictEqual((await t('POST', `/api/students/${omar.id}/notes`, { subject_id: fr, category: 'level', content: 'x' })).status, 403);
  // ملاحظة بالمستوى والسلوك معًا، دون نص
  assert.strictEqual((await t('POST', `/api/students/${old.id}/notes`, { subject_id: fr, category: 'level', rating: 'good', behavior: 'excellent', date: '2026-10-25' })).status, 201);

  // بطاقة أكتوبر: الترتيب كالبطاقة الورقية، والملاحظة الداخلية لا تظهر
  const card = (await admin('GET', `/api/students/${old.id}/report?month=2026-10`)).body;
  assert.deepStrictEqual(card.subjects.map((x) => x.subject), ['العلوم', 'العربية', 'الفرنسية']);
  const ar = card.subjects.find((x) => x.subject === 'العربية');
  assert.deepStrictEqual([ar.level, ar.behavior, ar.notes], ['good', 'good', ['قراءة جيدة']]);
  const frRow = card.subjects.find((x) => x.subject === 'الفرنسية');
  assert.deepStrictEqual([frRow.level, frRow.behavior], ['good', 'excellent']);
  assert.ok(card.months.includes('2026-10'));
  assert.strictEqual((await admin('GET', `/api/students/${old.id}/report?month=2026-09`)).body.subjects.every((x) => !x.level), true);
  // الولي يرى البطاقة، دون الملاحظة الداخلية في ملف ابنه
  const parentUser = (await admin('GET', `/api/students/${mariem.id}`)).body.student;
  assert.ok(parentUser.parent_name);
  const cls = (await admin('GET', '/api/reports/class?level=5&month=2026-10')).body;
  assert.ok(cls.reports.some((x) => x.student.id === old.id));
  assert.strictEqual((await t('GET', '/api/reports/class?level=5')).status, 403);
});

test('parent messages, bulk monthly cards, class overview, teacher self-signup', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((x) => x.name === 'الرياضيات').id;
  const ar = meta.subjects.find((x) => x.name === 'العربية').id;

  // ----- تسجيل المعلم بنفسه: لا دخول قبل الموافقة -----
  const reg = await call('POST', '/api/register', { role: 'teacher', teacher: { full_name: 'Prof Signup', phone: '50 600 700', password: 'secret1', subject_ids: [math] } });
  assert.strictEqual(reg.status, 201);
  assert.strictEqual((await call('POST', '/api/login', { username: '50600700', password: 'secret1' })).status, 403);
  const alerts = (await admin('GET', '/api/alerts')).body.alerts;
  assert.ok(alerts.some((a) => a.link === '#/teachers'));
  const pending = (await admin('GET', '/api/users?role=teacher')).body.users.find((u) => u.full_name === 'Prof Signup');
  assert.strictEqual(pending.approved, false);
  await admin('PUT', `/api/users/${pending.id}`, { ...pending, subject_ids: [math], subject_levels: { [math]: ['8'] } });
  await admin('POST', `/api/users/${pending.id}/approve`);
  const prof = await login('50600700', 'secret1');

  // ----- تلميذ في الثامنة مع ولي -----
  const parentUser = (await admin('POST', '/api/users', { role: 'parent', username: 'pmsg', full_name: 'Parent Msg', password: 'secret1' })).body.user;
  const st = (await admin('POST', '/api/students', { full_name: 'Msg Kid', level: '8', parent_id: parentUser.id, pack: true })).body.student;
  const other = (await admin('POST', '/api/students', { full_name: 'Other Kid', level: '8' })).body.student;
  const parent = await login('pmsg', 'secret1');

  // ----- المراسلة -----
  const t1 = (await parent('POST', '/api/threads', { student_id: st.id, target: 'subject', subject_id: math, body: 'سؤال عن الرياضيات' })).body.thread;
  const t2 = (await parent('POST', '/api/threads', { student_id: st.id, target: 'admin', body: 'سؤال للإدارة' })).body.thread;
  assert.strictEqual((await parent('POST', '/api/threads', { student_id: other.id, target: 'admin', body: 'x' })).status, 404);
  // المعلم يرى محادثة مادته فقط، والإدارة ترى الكل
  assert.deepStrictEqual((await prof('GET', '/api/threads')).body.threads.map((t) => t.id), [t1.id]);
  assert.strictEqual((await prof('GET', '/api/threads/unread')).body.count, 1);
  assert.strictEqual((await prof('GET', `/api/threads/${t2.id}`)).status, 404);
  const seen = (await prof('GET', `/api/threads/${t1.id}`)).body;
  assert.strictEqual(seen.messages[0].from, 'Parent Msg');
  assert.strictEqual((await prof('GET', '/api/threads/unread')).body.count, 0);
  await prof('POST', `/api/threads/${t1.id}/messages`, { body: 'مرحبا، يحتاج تمارين إضافية' });
  await prof('PATCH', `/api/threads/${t1.id}`, { status: 'closed' });
  const pv = (await parent('GET', `/api/threads/${t1.id}`)).body;
  assert.strictEqual(pv.messages[1].from, 'أستاذ(ة) الرياضيات'); // دون اسم المدرّس
  assert.strictEqual(pv.thread.status, 'closed');
  await parent('POST', `/api/threads/${t1.id}/messages`, { body: 'شكرًا' });
  assert.strictEqual((await parent('GET', `/api/threads/${t1.id}`)).body.thread.status, 'open');
  const adminList = (await admin('GET', '/api/threads')).body;
  assert.strictEqual(adminList.threads.length >= 2, true);
  assert.strictEqual((await parent('GET', `/api/threads/${t2.id}`)).body.messages.length, 1);

  // ----- إدخال بطاقات القسم: المعلم في مادته ومستواه فقط -----
  assert.strictEqual((await prof('GET', `/api/evaluations?level=9&subject_id=${math}&month=2026-10`)).status, 403);
  assert.strictEqual((await prof('GET', `/api/evaluations?level=8&subject_id=${ar}&month=2026-10`)).status, 403);
  const ev = (await prof('GET', `/api/evaluations?level=8&subject_id=${math}&month=2026-10`)).body;
  assert.ok(ev.students.some((x) => x.id === st.id));
  await prof('POST', '/api/evaluations', { level: '8', subject_id: math, month: '2026-10', entries: [
    { student_id: st.id, rating: 'average', behavior: 'good', content: 'يحتاج تركيزًا' },
    { student_id: other.id, rating: 'excellent' },
  ] });
  // إعادة الحفظ تعدّل نفس الملاحظة
  await prof('POST', '/api/evaluations', { level: '8', subject_id: math, month: '2026-10', entries: [{ student_id: st.id, rating: 'good', behavior: 'good', content: 'تحسّن' }] });
  const again = (await prof('GET', `/api/evaluations?level=8&subject_id=${math}&month=2026-10`)).body.students.find((x) => x.id === st.id);
  assert.deepStrictEqual([again.card.rating, again.card.content], ['good', 'تحسّن']);
  const card = (await parent('GET', `/api/students/${st.id}/report?month=2026-10`)).body;
  const row = card.subjects.find((x) => x.subject === 'الرياضيات');
  assert.deepStrictEqual([row.level, row.behavior, row.notes], ['good', 'good', ['تحسّن']]);
  assert.strictEqual((await admin('GET', `/api/students/${st.id}`)).body.notes.filter((n) => n.subject_id === math).length, 1);

  // ----- نظرة حسب القسم -----
  const ov = (await admin('GET', '/api/overview?level=8')).body;
  const mi = ov.subjects.findIndex((x) => x.id === math);
  assert.strictEqual(ov.students.find((x) => x.id === st.id).cells[mi].level, 'good');
  assert.ok(ov.counts.good >= 1 && ov.counts.excellent >= 1);
  const tov = (await prof('GET', '/api/overview?level=8')).body;
  assert.deepStrictEqual(tov.subjects.map((x) => x.id), [math]);
  assert.strictEqual((await parent('GET', '/api/overview?level=8')).status, 403);
});

test('home pages: teacher sees students, notes, absences and pay; parent sees notes, payments, absences', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((x) => x.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'thome', full_name: 'T Home', password: 'secret1', hourly_rate: 10, subject_ids: [math] })).body.user;
  const p = (await admin('POST', '/api/users', { role: 'parent', username: 'phome', full_name: 'P Home', password: 'secret1' })).body.user;
  const st = (await admin('POST', '/api/students', { full_name: 'Home Kid', level: '7', parent_id: p.id, monthly_fee: 100, start_date: '2026-09-01' })).body.student;
  await admin('POST', `/api/students/${st.id}/payments`, { month: '2026-09', amount: 100, paid_on: '2026-09-03' });
  const teacher = await login('thome', 'secret1');
  await teacher('POST', `/api/students/${st.id}/notes`, { subject_id: math, category: 'level', rating: 'good', content: 'يتقدّم' });
  await teacher('POST', `/api/students/${st.id}/notes`, { subject_id: math, category: 'behavior', rating: 'weak', content: 'داخلية', visible_to_parent: false });
  await teacher('POST', `/api/students/${st.id}/absences`, { subject_id: math, date: new Date().toISOString().slice(0, 10) });

  const th = (await teacher('GET', '/api/home/teacher')).body;
  assert.ok(th.students >= 1);
  assert.strictEqual(th.notes_month, 2);
  assert.strictEqual(th.absences_month, 1);
  assert.strictEqual(th.notes[0].student_name, 'Home Kid');
  assert.ok('remaining' in th.pay && th.pay.hourly_rate === 10);

  const parent = await login('phome', 'secret1');
  const ph = (await parent('GET', '/api/home/parent')).body;
  assert.deepStrictEqual(ph.kids.map((k) => k.full_name), ['Home Kid']);
  assert.deepStrictEqual(ph.notes.map((n) => n.content), ['يتقدّم']); // الملاحظة الداخلية لا تظهر
  assert.strictEqual(ph.notes[0].from, 'أستاذ(ة) الرياضيات');
  assert.deepStrictEqual(ph.payments.map((x) => [x.kind, x.amount, x.paid_on]), [['support', 100, '2026-09-03']]);
  assert.strictEqual(ph.absences.length, 1);
  assert.strictEqual((await parent('GET', '/api/home/teacher')).status, 403);
  assert.strictEqual((await teacher('GET', '/api/home/parent')).status, 403);
});

test('google login only for linked accounts: link from my account, then direct login; quick status and subjects list', async () => {
  const gHandle = createHandler(pool, {
    adminPassword: 'admin123',
    googleClientId: 'cid',
    verifyGoogle: async (cred) => {
      if (!cred.startsWith('ok-')) throw Object.assign(new Error('bad'), { status: 401 });
      return { sub: cred.slice(3), email: `${cred.slice(3)}@gmail.com`, name: 'Mama ' + cred.slice(3) };
    },
  });
  const gcall = async (method, url, body, cookie) => {
    const res = await gHandle(new Request('http://localhost' + url, {
      method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }));
    return { status: res.status, body: (res.headers.get('content-type') || '').startsWith('image/') ? null : await res.json(), headers: res.headers };
  };
  const admin = await login('admin', 'admin123');
  assert.strictEqual((await gcall('GET', '/api/auth/config')).body.google_client_id, 'cid');
  assert.strictEqual((await call('GET', '/api/auth/config')).body.google_client_id, null);

  const kid = (await admin('POST', '/api/students', { full_name: 'Googlekid Zarrouk', level: '7', subject_ids: [1, 4] })).body.student;
  // حساب Google غير مربوط: لا دخول ولا اختيار للأبناء
  const first = await gcall('POST', '/api/auth/google', { credential: 'ok-u1' });
  assert.strictEqual(first.status, 403);
  // الولي يدخل بالحساب الذي أرسلته الإدارة، ثم يربط Google من «حسابي»
  const mama = (await admin('POST', '/api/users', { role: 'parent', username: 'mama-z', full_name: 'Mama Zarrouk', password: 'secret1' })).body.user;
  await admin('PUT', `/api/students/${kid.id}`, { full_name: kid.full_name, level: '7', parent_id: mama.id, subject_ids: [1, 4] });
  const pl = await gcall('POST', '/api/login', { username: 'mama-z', password: 'secret1' });
  const pcookie = pl.headers.get('set-cookie').split(';')[0];
  const linked = await gcall('POST', '/api/me/google', { credential: 'ok-u1' }, pcookie);
  assert.deepStrictEqual([linked.status, linked.body.google_email], [200, 'u1@gmail.com']);
  assert.strictEqual((await gcall('GET', '/api/me', null, pcookie)).body.user.google_email, 'u1@gmail.com');
  const logged = await gcall('POST', '/api/auth/google', { credential: 'ok-u1' });
  assert.deepStrictEqual([logged.body.user.role, logged.body.user.id], ['parent', mama.id]);
  const cookie = logged.headers.get('set-cookie').split(';')[0];
  const mine = (await gcall('GET', '/api/students', null, cookie)).body.students.map((s) => s.full_name);
  assert.deepStrictEqual(mine, ['Googlekid Zarrouk']);
  assert.strictEqual((await gcall('POST', '/api/auth/google', { credential: 'bad' })).status, 401);
  // نفس حساب Google لا يُربط بحسابين
  const other = (await admin('POST', '/api/users', { role: 'parent', username: 'other-z', full_name: 'Other', password: 'secret1' })).body.user;
  assert.ok(other);
  const ocookie = (await gcall('POST', '/api/login', { username: 'other-z', password: 'secret1' })).headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await gcall('POST', '/api/me/google', { credential: 'ok-u1' }, ocookie)).status, 409);
  // فكّ الربط
  assert.strictEqual((await gcall('DELETE', '/api/me/google', null, pcookie)).status, 200);
  assert.strictEqual((await gcall('POST', '/api/auth/google', { credential: 'ok-u1' })).status, 403);

  // الإدارة: نفس البريد في حساب الإدارة = دخول مباشر كإدارة
  const adminUser = (await admin('GET', '/api/me')).body.user;
  await pool.query(`UPDATE users SET email = 'Boss@gmail.com' WHERE id = $1`, [adminUser.id]);
  const boss = await gcall('POST', '/api/auth/google', { credential: 'ok-boss' });
  assert.strictEqual(boss.body.user.role, 'admin');
  assert.strictEqual((await gcall('POST', '/api/auth/google', { credential: 'ok-boss' })).body.user.id, adminUser.id);

  // الحالة السريعة وقائمة المواد
  assert.strictEqual((await admin('PATCH', `/api/students/${kid.id}/status`, { status: 'nope' })).status, 400);
  const left = (await admin('PATCH', `/api/students/${kid.id}/status`, { status: 'left', end_date: '2026-10-31' })).body.student;
  assert.deepStrictEqual([left.status, left.end_date], ['left', '2026-10-31']);
  const back = (await admin('PATCH', `/api/students/${kid.id}/status`, { status: 'waiting' })).body.student;
  assert.deepStrictEqual([back.status, back.end_date], ['waiting', null]);
  const row = (await admin('GET', '/api/students?q=Googlekid')).body.students[0];
  assert.deepStrictEqual(row.subject_names, ['العربية', 'الرياضيات']);
});

test('fee adjustments: whole month absent, some days absent, custom amount', async () => {
  const admin = await login('admin', 'admin123');
  const st = (await admin('POST', '/api/students', { full_name: 'Adj Kid', level: '7', monthly_fee: 100, start_date: '2026-09-01' })).body.student;
  const fin = async () => (await admin('GET', `/api/students/${st.id}`)).body.finance;
  const due = async (m) => (await fin()).months.find((x) => x.month === m).due;
  assert.strictEqual(await due('2026-10'), 100);
  assert.strictEqual((await admin('PUT', '/api/fee-adjustments', { student_id: st.id, month: '2026-10', kind: 'bad' })).status, 400);
  assert.strictEqual((await admin('PUT', '/api/fee-adjustments', { student_id: st.id, month: '2026-10', kind: 'absent_days' })).status, 400);
  await admin('PUT', '/api/fee-adjustments', { student_id: st.id, month: '2026-10', kind: 'exempt', reason: 'مرض' });
  assert.strictEqual(await due('2026-10'), 0);
  await admin('PUT', '/api/fee-adjustments', { student_id: st.id, month: '2026-10', kind: 'absent_days', value: 10 });
  assert.strictEqual(await due('2026-10'), Math.round((100 * 21) / 31));
  await admin('PUT', '/api/fee-adjustments', { student_id: st.id, month: '2026-09', kind: 'amount', value: 30 });
  const f = await fin();
  const sep = f.months.find((x) => x.month === '2026-09');
  assert.deepStrictEqual([sep.due, sep.adjustment.kind, sep.adjustment.original], [30, 'amount', 100]);
  assert.strictEqual((await admin('DELETE', `/api/fee-adjustments/${sep.adjustment.id}`)).status, 200);
  assert.strictEqual(await due('2026-09'), 100);
});

test('program timetable and notes list', async () => {
  const admin = await login('admin', 'admin123');
  const k = (await admin('POST', '/api/program/classes', { name: 'TT class' })).body;
  const classId = k.class?.id ?? k.id;
  assert.ok(classId);
  assert.strictEqual((await admin('POST', '/api/program/slots', { class_id: classId, day: 3, start_time: '10:00', end_time: '09:00' })).status, 400);
  const s = await admin('POST', '/api/program/slots', { class_id: classId, day: 3, start_time: '09:00', end_time: '10:30', title: 'Coran' });
  assert.strictEqual(s.status, 201);
  const { slots } = (await admin('GET', '/api/program/slots')).body;
  assert.ok(slots.some((x) => x.id === s.body.id && x.class_name === 'TT class' && x.title === 'Coran'));
  assert.strictEqual((await admin('DELETE', `/api/program/slots/${s.body.id}`)).status, 200);
  assert.strictEqual((await admin('GET', '/api/program/notes')).status, 200);
});

test('group message to a whole class and program class posts', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((s) => s.name === 'الرياضيات').id;
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'gm-p', full_name: 'GM P', password: 'secret1' })).body.user;
  await admin('POST', '/api/students', { full_name: 'GM A', level: '8', parent_id: par.id, pack: true, status: 'studying' });
  await admin('POST', '/api/students', { full_name: 'GM B', level: '8', parent_id: par.id, subject_ids: [1], status: 'studying' });
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'gm-t', full_name: 'GM T', password: 'secret1', subject_ids: [math] })).body.user;
  const teacher = await login('gm-t', 'secret1');
  assert.strictEqual((await teacher('POST', '/api/threads/group', { level: '8', subject_id: 1, body: 'x' })).status, 403);
  const sent = await teacher('POST', '/api/threads/group', { level: '8', subject_id: math, title: 'Exam', body: 'Révisez' });
  assert.strictEqual(sent.status, 201);
  const parent = await login('gm-p', 'secret1');
  const threads = (await parent('GET', '/api/threads')).body.threads.filter((x) => x.title === 'Exam');
  assert.strictEqual(threads.length, 1); // GM B لا يدرس الرياضيات

  const k = (await admin('POST', '/api/program/classes', { name: 'Posts class', teacher_id: t.id })).body.class;
  const child = (await admin('POST', '/api/program/children', { full_name: 'Post kid', class_id: k.id, parent_id: par.id })).body.child;
  const other = (await admin('POST', '/api/program/classes', { name: 'Other class' })).body.class;
  assert.strictEqual((await teacher('POST', '/api/program/posts', { class_id: other.id, title: 'x' })).status, 403);
  const post = await teacher('POST', '/api/program/posts', { class_id: k.id, kind: 'activity', title: 'Hifdh', body: 'Sourate' });
  assert.strictEqual(post.status, 201);
  assert.strictEqual(post.body.parents, 1);
  const file = (await parent('GET', `/api/program/children/${child.id}`)).body;
  assert.ok(file.posts.some((p) => p.title === 'Hifdh'));
  assert.strictEqual((await teacher('GET', '/api/program/posts')).body.posts.length, 1);
});

test('program facilitators paid monthly, class formulas, partners share (super admin only)', async () => {
  const admin = await login('admin', 'admin123');
  const f = (await admin('POST', '/api/users', { role: 'teacher', username: 'fac1', full_name: 'Fac One', password: 'secret1', program_staff: true, monthly_salary: 600, subject_ids: [1] })).body.user;
  assert.deepStrictEqual([f.program_staff, f.monthly_salary, f.subjects.length], [true, 600, 0]);
  const k = (await admin('POST', '/api/program/classes', { name: 'Athar T', teacher_id: f.id, formulas: [{ name: 'A', fee: 80 }, { name: 'A+L', fee: 120 }] })).body.class;
  const child = (await admin('POST', '/api/program/children', { full_name: 'Form kid', class_id: k.id, formula: 'A+L', start_date: '2026-09-01' })).body.child;
  const file = (await admin('GET', `/api/program/children/${child.id}`)).body;
  assert.deepStrictEqual([file.child.formula, file.child.monthly_fee], ['A+L', 120]);
  const month = new Date().toISOString().slice(0, 7);
  // تسبقتان ثمّ الخلاص النهائي (الباقي)
  assert.strictEqual((await admin('POST', `/api/program/staff/${f.id}/pay`, { month, kind: 'advance', amount: 100 })).status, 201);
  assert.strictEqual((await admin('POST', `/api/program/staff/${f.id}/pay`, { month, kind: 'advance', amount: 50 })).status, 201);
  assert.strictEqual((await admin('POST', `/api/program/staff/${f.id}/pay`, { month, kind: 'advance' })).status, 400);
  let me = (await admin('GET', `/api/program/staff-pay?month=${month}`)).body.staff.find((s) => s.id === f.id);
  assert.deepStrictEqual([me.advances.length, me.paid, me.remaining, me.payment], [2, 150, 450, null]);
  const pay = await admin('POST', `/api/program/staff/${f.id}/pay`, { month, amount: 450 });
  assert.strictEqual(pay.status, 201);
  assert.strictEqual((await admin('POST', `/api/program/staff/${f.id}/pay`, { month })).status, 409);
  const sp = (await admin('GET', `/api/program/staff-pay?month=${month}`)).body;
  me = sp.staff.find((s) => s.id === f.id);
  assert.deepStrictEqual([me.payment.amount, me.paid, me.remaining], [450, 600, 0]);
  const fac = await login('fac1', 'secret1');
  assert.strictEqual((await fac('GET', '/api/program/staff-pay')).body.staff.length, 1);
  // 📅 تاريخ الدخول: لا أجرة قبله، وشهر الدخول بالأيّام؛ المتطوّع معفى من الخلاص
  const f2 = (await admin('POST', '/api/users', { role: 'teacher', username: 'fac2', full_name: 'Fac Two', password: 'secret1', program_staff: true, monthly_salary: 300, program_start: '2026-09-21' })).body.user;
  const sep = (await admin('GET', '/api/program/staff-pay?month=2026-09')).body.staff.find((s) => s.id === f2.id);
  assert.deepStrictEqual([sep.expected, sep.prorata], [100, 0.333]);
  const aug = (await admin('GET', '/api/program/staff-pay?month=2026-08')).body.staff.find((s) => s.id === f2.id);
  assert.deepStrictEqual([aug.expected, aug.not_started], [0, true]);
  assert.strictEqual((await admin('GET', '/api/program/staff-pay?month=2026-10')).body.staff.find((s) => s.id === f2.id).expected, 300);
  assert.strictEqual((await admin('POST', '/api/users', { role: 'teacher', username: 'fac3', full_name: 'Fac Bad', password: 'secret1', program_staff: true, program_start: '21/09' })).status, 400);
  await admin('PUT', `/api/users/${f2.id}`, { full_name: 'Fac Two', username: 'fac2', program_staff: true, volunteer: true, program_start: '2026-09-21' });
  const vol = (await admin('GET', '/api/program/staff-pay?month=2026-10')).body.staff.find((s) => s.id === f2.id);
  assert.deepStrictEqual([vol.volunteer, vol.expected, vol.remaining], [true, 0, 0]);
  assert.strictEqual((await admin('POST', `/api/program/staff/${f2.id}/pay`, { month: '2026-10', amount: 50 })).status, 400);
  assert.ok(!(await admin('GET', '/api/salaries?month=2026-10')).body.groups.find((g) => g.key === 'program').people.some((p) => p.id === f2.id));

  // الشركاء: للمشرف العام فقط
  await pool.query(`UPDATE users SET super_admin = false WHERE username = 'admin'`);
  assert.strictEqual((await admin('GET', '/api/partners')).status, 403);
  await pool.query(`UPDATE users SET super_admin = true WHERE username = 'admin'`);
  const p = (await admin('GET', '/api/partners')).body;
  const m = p.months.find((x) => x.month === month);
  assert.strictEqual(m.shares.Aymen, Math.round(m.net * 0.25 * 1000) / 1000);
  assert.strictEqual((await admin('POST', '/api/partners/payments', { partner: 'Aymen', amount: 100, paid_on: '2026-06-10', note: 'avant' })).status, 201);
  const s = (await admin('GET', '/api/partners')).body.summary.find((x) => x.name === 'Aymen');
  assert.strictEqual(s.paid_before, 100);
  await pool.query(`UPDATE users SET super_admin = true WHERE username = 'admin'`);
});

test('center debts: a simple record, payments reduce the remaining and never touch income or expenses', async () => {
  const admin = await login('admin', 'admin123');
  const d = (await admin('POST', '/api/center-debts', { creditor: 'facebook', description: 'Sponsorisation', amount: 4000 })).body;
  assert.strictEqual((await admin('POST', `/api/center-debts/${d.id}/payments`, { amount: 5000 })).status, 400);
  const p = (await admin('POST', `/api/center-debts/${d.id}/payments`, { amount: 1000, paid_on: '2026-10-05' })).body;
  let list = (await admin('GET', '/api/center-debts')).body;
  assert.strictEqual(list.debts.find((x) => x.id === d.id).remaining, 3000);
  const ledger = (await admin('GET', '/api/ledger?month=2026-10&activity=general')).body.entries;
  assert.strictEqual(ledger.filter((e) => e.description?.includes('facebook')).length, 0);
  await admin('DELETE', `/api/center-debts/payments/${p.id}`);
  list = (await admin('GET', '/api/center-debts')).body;
  assert.strictEqual(list.debts.find((x) => x.id === d.id).remaining, 4000);
  assert.strictEqual((await admin('DELETE', `/api/center-debts/${d.id}`)).status, 200);
});

test('facilitator paid per child: 40 for each paying child in her classes', async () => {
  const admin = await login('admin', 'admin123');
  const amel = (await admin('POST', '/api/users', { role: 'teacher', username: 'amel-pc', full_name: 'Amel PC', password: 'secret1', program_staff: true, pay_per_child: 40 })).body.user;
  assert.strictEqual(amel.pay_per_child, 40);
  const k = (await admin('POST', '/api/program/classes', { name: 'Athar PC', teacher_id: amel.id })).body.class;
  await admin('POST', '/api/program/children', { full_name: 'PC1', class_id: k.id, monthly_fee: 80, start_date: '2026-09-01' });
  await admin('POST', '/api/program/children', { full_name: 'PC2', class_id: k.id, monthly_fee: 120, start_date: '2026-09-01' });
  await admin('POST', '/api/program/children', { full_name: 'PC free', class_id: k.id, free: true, start_date: '2026-09-01' });
  const sp = (await admin('GET', '/api/program/staff-pay?month=2026-10')).body;
  const me = sp.staff.find((s) => s.id === amel.id);
  assert.deepStrictEqual([me.children_count, me.expected], [2, 80]);
});

test('salaries overview: support teachers, program staff, admin and cleaning staff', async () => {
  const admin = await login('admin', 'admin123');
  const cleaner = (await admin('POST', '/api/staff', { full_name: 'Samira M', activity: 'general', role: 'عاملة نظافة', monthly_salary: 300 })).body.staff;
  const month = '2026-10';
  let r = (await admin('GET', `/api/salaries?month=${month}`)).body;
  const adminGroup = r.groups.find((g) => g.key === 'admin');
  assert.ok(adminGroup.people.some((p) => p.id === cleaner.id && p.due === 300 && p.paid === 0));
  assert.strictEqual((await admin('POST', `/api/staff/${cleaner.id}/pay`, { month })).status, 201);
  assert.strictEqual((await admin('POST', `/api/staff/${cleaner.id}/pay`, { month })).status, 409);
  r = (await admin('GET', `/api/salaries?month=${month}`)).body;
  assert.strictEqual(r.groups.find((g) => g.key === 'admin').people.find((p) => p.id === cleaner.id).paid, 300);
  assert.deepStrictEqual(r.groups.map((g) => g.key), ['support', 'program', 'admin']);
  const users = (await admin('GET', '/api/users?role=teacher')).body.users;
  assert.ok(users.every((u) => Array.isArray(u.subjects) && typeof u.program_classes === 'number'));
});

test('each amount counts in the month it belongs to: a January fee paid in March updates January and the partner share', async () => {
  const admin = await login('admin', 'admin123');
  await pool.query(`UPDATE users SET super_admin = false WHERE username = 'admin'`);
  assert.strictEqual((await admin('GET', '/api/dashboard/year')).status, 403);
  await pool.query(`UPDATE users SET super_admin = true WHERE username = 'admin'`);
  try {
    const st = (await admin('POST', '/api/students', { full_name: 'Late Kid', level: '7', monthly_fee: 100, start_date: '2026-01-01' })).body.student;
    const before = (await admin('GET', '/api/dashboard/year?mode=calendar&year=2026')).body.months.find((m) => m.month === '2026-01');
    await admin('POST', `/api/students/${st.id}/payments`, { month: '2026-01', amount: 100, paid_on: '2026-03-12' });
    const y = (await admin('GET', '/api/dashboard/year?mode=calendar&year=2026')).body;
    const jan = y.months.find((m) => m.month === '2026-01');
    assert.strictEqual(jan.income.support, round(before.income.support + 100));
    assert.strictEqual(jan.late_collected, round(before.late_collected + 100));
    assert.strictEqual(y.months.length, 12);
    // نصيب الشريك يتحدّث، والتسبقة تنقص من الباقي
    const p0 = (await admin('GET', '/api/partners')).body.summary[0];
    assert.strictEqual((await admin('POST', '/api/partners/payments', { partner: p0.name, amount: 50, paid_on: new Date().toISOString().slice(0, 10) })).status, 201);
    const p1 = (await admin('GET', '/api/partners')).body.summary[0];
    assert.strictEqual(p1.balance, round(p0.balance - 50));
    // لا تسكير: يمكن دائمًا تسجيل دفعة عن شهر قديم
    assert.strictEqual((await admin('POST', `/api/students/${st.id}/payments`, { month: '2026-02', amount: 50, paid_on: '2026-03-20' })).status, 201);
  } finally {
    await pool.query(`UPDATE users SET super_admin = true WHERE username = 'admin'`);
  }
});
const round = (n) => Math.round(n * 1000) / 1000;
function currentMonthForTest() {
  return new Date().toISOString().slice(0, 7);
}

test('multi-month payment: one receipt number for all months, visible to the parent', async () => {
  const admin = await login('admin', 'admin123');
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'mm-parent', full_name: 'ولي', password: 'secret1' })).body.user;
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ أشهر', level: '7', parent_id: par.id, monthly_fee: 100, start_date: '2026-09-01' })).body.student;
  const r = await admin('POST', '/api/pay-months', { kind: 'support', id: st.id, lines: [{ month: '2026-09', amount: 100 }, { month: '2026-10', amount: 100 }], method: 'cash' });
  assert.strictEqual(r.status, 201);
  assert.strictEqual(r.body.payment.total, 200);
  const rc = await admin('GET', `/api/receipts/support/${r.body.payment.id}`);
  assert.strictEqual(rc.body.receipt.lines.length, 2);
  assert.strictEqual(rc.body.receipt.total, 200);
  assert.ok(rc.body.receipt.lines.every((l) => l.amount === 100));
  const bad = await admin('POST', '/api/pay-months', { kind: 'support', id: st.id, lines: [] });
  assert.strictEqual(bad.status, 400);
  const parent = await login('mm-parent', 'secret1');
  const mine = await parent('GET', '/api/my-receipts');
  assert.strictEqual(mine.body.receipts.length, 1);
  assert.deepStrictEqual(mine.body.receipts[0].months, ['2026-09', '2026-10']);
  assert.strictEqual(mine.body.receipts[0].total, 200);
  assert.strictEqual((await parent('GET', `/api/receipts/support/${r.body.payment.id}`)).status, 200);
});

test('a payment can be edited after its receipt: same receipt number, new amount and month', async () => {
  const admin = await login('admin', 'admin123');
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ تعديل', level: '8', monthly_fee: 100, start_date: '2026-09-01' })).body.student;
  const pay = (await admin('POST', '/api/pay-months', { kind: 'support', id: st.id, lines: [{ month: '2026-09', amount: 80 }] })).body.payment;
  const r = await admin('PUT', `/api/payments/${pay.id}`, { month: '2026-10', amount: 100, paid_on: '2026-10-02', method: 'cash' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.payment.receipt_no, pay.receipt_no);
  const rc = (await admin('GET', `/api/receipts/support/${pay.id}`)).body.receipt;
  assert.deepStrictEqual([rc.amount, rc.month, rc.receipt_no, !!rc.edited_at], [100, '2026-10', pay.receipt_no, true]);
  assert.strictEqual((await admin('PUT', `/api/payments/${pay.id}`, { month: 'x', amount: 1 })).status, 400);
});

test('changing the monthly fee from a month keeps earlier months at the old fee', async () => {
  const admin = await login('admin', 'admin123');
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ باقة', level: '7', monthly_fee: 140, start_date: '2026-09-01' })).body.student;
  const put = (fee, from) => admin('PUT', `/api/students/${st.id}`, { full_name: 'تلميذ باقة', level: '7', monthly_fee: fee, start_date: '2026-09-01', status: 'studying', fee_from: from });
  const dues = async () => Object.fromEntries((await admin('GET', `/api/students/${st.id}`)).body.finance.months.map((m) => [m.month, m.due]));
  // باقة من أكتوبر: سبتمبر يبقى 140
  assert.strictEqual((await put(240, '2026-10')).status, 200);
  let d = await dues();
  assert.deepStrictEqual([d['2026-09'], d['2026-10']], [140, 240]);
  // تغيير ثانٍ من نوفمبر: سبتمبر 140، أكتوبر 240، نوفمبر 200
  await put(200, '2026-11');
  d = await dues();
  assert.deepStrictEqual([d['2026-09'], d['2026-10'], d['2026-11']], [140, 240, 200]);
  // تصحيح خطأ: المعلوم على كل الأشهر
  await put(180, 'all');
  d = await dues();
  assert.deepStrictEqual([d['2026-09'], d['2026-10'], d['2026-11']], [180, 180, 180]);
});

test('admin permissions: restricted admin, account guards, accounting and documents', async () => {
  const sup = await login('admin', 'admin123');
  const a = (await sup('POST', '/api/users', { role: 'admin', username: 'acc1', full_name: 'المحاسبة', password: 'secret1' })).body.user;
  assert.deepStrictEqual(a.perms.stats, false);
  const acc = await login('acc1', 'secret1');
  // افتراضيًا: لا إحصائيات، لا تعديل دفعات، لا محاسبة
  assert.strictEqual((await acc('GET', '/api/dashboard/year')).status, 403);
  assert.strictEqual((await acc('GET', '/api/accounting?month=2026-11')).status, 403);
  assert.strictEqual((await acc('PUT', '/api/payments/1', { month: '2026-11', amount: 1 })).status, 403);
  // لا يستطيع تعديل حساب المشرف العام ولا إنشاء إداري
  assert.strictEqual((await acc('PUT', '/api/users/1', { full_name: 'x', username: 'admin', password: 'hacked1' })).status, 403);
  assert.strictEqual((await acc('POST', '/api/users', { role: 'admin', username: 'x2', full_name: 'x', password: 'secret1' })).status, 403);
  assert.strictEqual((await acc('PUT', `/api/users/${a.id}/permissions`, { perms: { stats: true } })).status, 403);
  // المشرف العام يمنحه المحاسبة والإحصائيات
  assert.strictEqual((await sup('PUT', `/api/users/${a.id}/permissions`, { perms: { accounting: true, stats: true } })).status, 200);
  const me = (await acc('GET', '/api/me')).body.user;
  assert.deepStrictEqual([me.perms.accounting, me.perms.stats, me.perms.school], [true, true, false]);
  const board = await acc('GET', '/api/dashboard/year');
  assert.strictEqual(board.status, 200);
  assert.deepStrictEqual(board.body.totals.shares, {});
  // دفعة عبر بنك الشركة تظهر في المحاسبة، والنقدية لا
  const st = (await sup('POST', '/api/students', { full_name: 'بنك', level: '7', monthly_fee: 100, start_date: '2026-11-01' })).body.student;
  await sup('POST', '/api/pay-months', { kind: 'support', id: st.id, lines: [{ month: '2026-11', amount: 100 }], method: 'bank', paid_on: '2026-11-05' });
  await sup('POST', '/api/pay-months', { kind: 'support', id: st.id, lines: [{ month: '2026-12', amount: 50 }], method: 'cash', paid_on: '2026-11-06' });
  const book = (await acc('GET', '/api/accounting?month=2026-11')).body;
  assert.strictEqual(book.bank_total, 100);
  assert.strictEqual(book.bank.length, 1);
  assert.strictEqual(book.by_method.cash >= 50, true);
  const exp = await acc('POST', '/api/accounting/expenses', { category: 'tax_office', amount: 120, date: '2026-11-10' });
  assert.strictEqual(exp.status, 201);
  assert.strictEqual((await acc('POST', '/api/accounting/expenses', { category: 'acc_other', amount: 5 })).status, 400);
  const doc = await acc('POST', '/api/documents', { folder: 'month', month: '2026-11', ledger_id: exp.body.id, filename: 'وصل.pdf', data: 'data:application/pdf;base64,JVBERi0xLjQ=' });
  assert.strictEqual(doc.status, 201);
  const book2 = (await acc('GET', '/api/accounting?month=2026-11')).body;
  assert.strictEqual(book2.expenses.find((x) => x.id === exp.body.id).files, 1);
  const f = await handle(new Request(`http://localhost/api/documents/${doc.body.id}/file`, { headers: { cookie: (await call('POST', '/api/login', { username: 'acc1', password: 'secret1' })).headers.get('set-cookie').split(';')[0] } }));
  assert.strictEqual(f.headers.get('content-type'), 'application/pdf');
  // المعفى هذا الشهر
  assert.ok([200, 201].includes((await sup('PUT', '/api/fee-adjustments', { student_id: st.id, month: '2026-11', kind: 'exempt', reason: 'معفى' })).status));
});

test('cash box: daily in/out, owner withdrawal is not an expense, expense paid from the withdrawal', async () => {
  const admin = await login('admin', 'admin123');
  await admin('PUT', '/api/cash/opening', { date: '2026-11-01', amount: 100 });
  const expNov = async () => (await admin('GET', '/api/dashboard/year?mode=school&year=2026')).body.months.find((m) => m.month === '2026-11').expense_total;
  const before = await expNov();
  const st = (await admin('POST', '/api/students', { full_name: 'صندوق', level: '7', monthly_fee: 200, start_date: '2026-11-01' })).body.student;
  await admin('POST', '/api/pay-months', { kind: 'support', id: st.id, lines: [{ month: '2026-11', amount: 200 }], method: 'cash', paid_on: '2026-11-03' });
  await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'supplies', amount: 30, date: '2026-11-03', paid_from: 'cash' });
  await admin('POST', '/api/cash/moves', { kind: 'withdraw', amount: 150, date: '2026-11-03' });
  // مصروف دفعه صاحب المشروع من المبلغ الذي سحبه: مصروف للمركز، لا يمسّ الصندوق
  await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'supplies', amount: 50, date: '2026-11-04', paid_from: 'owner' });
  const c = (await admin('GET', '/api/cash?month=2026-11')).body;
  const i3 = c.days.findIndex((d) => d.date === '2026-11-03');
  const d3 = c.days[i3];
  const prev = i3 > 0 ? c.days[i3 - 1].balance : 100;
  assert.strictEqual(d3.withdraw, 150);
  assert.strictEqual(Math.round((d3.balance - prev) * 1000) / 1000, Math.round((d3.cash_in - d3.cash_out - d3.withdraw + d3.deposit) * 1000) / 1000);
  assert.ok(d3.cash_in >= 200 && d3.cash_out >= 30);
  assert.ok(!c.days.some((d) => d.date === '2026-11-04' && d.cash_out >= 50));
  assert.deepStrictEqual([c.draws.withdrawn, c.draws.spent, c.draws.net], [150, 50, 100]);
  // عدّ الصندوق
  assert.strictEqual((await admin('POST', '/api/cash/moves', { kind: 'count', amount: 0, date: '2026-11-04' })).status, 201);
  const c2 = (await admin('GET', '/api/cash?month=2026-11')).body;
  assert.strictEqual(c2.last_count.amount, 0);
  assert.ok(typeof c2.last_count.diff === 'number');
  // السحب لا يدخل في المصاريف الشهرية
  // السحب (150) لا يدخل في المصاريف، والمصروفان (30 + 50) يدخلان
  assert.strictEqual(Math.round(((await expNov()) - before) * 1000) / 1000, 80);
  // معاملات اليوم: القائمة والمجاميع متطابقة
  const day = (await admin('GET', '/api/cash/day?date=2026-11-03')).body;
  assert.ok(day.items.some((x) => x.src === 'support' && x.who === 'صندوق' && x.amount === 200 && x.method === 'cash'));
  assert.ok(day.items.some((x) => x.src === 'ledger' && x.dir === 'out' && x.amount === 30));
  assert.ok(day.totals.in_cash >= 200 && day.totals.out_cash >= 30 && day.totals.withdraw >= 150);
  const inCash = day.items.filter((x) => x.src !== 'move' && x.dir === 'in' && x.method === 'cash').reduce((t, x) => t + x.amount, 0);
  assert.strictEqual(Math.round(inCash * 1000) / 1000, day.totals.in_cash);
  assert.strictEqual(day.totals.in_cash, d3.cash_in);
});

test('teacher hours: counted day by day from the timetable, except absences and paused periods', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((s) => s.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'pz-t', full_name: 'مدرّس إيقاف', password: 'secret1', subject_ids: [math], hourly_rate: 10 })).body.user;
  // حصة كل اثنين ساعتين منذ سبتمبر
  const slot = await admin('POST', '/api/timetable', { level: '7', day: 1, start_time: '08:00', end_time: '10:00', subject_id: math, teacher_id: t.id, valid_from: '2026-09-01' });
  assert.strictEqual(slot.status, 201);
  assert.strictEqual((await pool.query('SELECT valid_from::text AS v FROM timetable WHERE id = $1', [slot.body.slot.id])).rows[0].v, `${new Date().toISOString().slice(0, 7)}-01`);
  await pool.query(`UPDATE timetable SET valid_from = '2026-09-01' WHERE id = $1`, [slot.body.slot.id]);
  const before = (await admin('GET', `/api/payroll/${t.id}?month=2026-10`)).body;
  const mondays = before.sessions.filter((x) => x.status === 'done').length;
  assert.ok(mondays >= 4);
  assert.strictEqual(before.hours_done, mondays * 2);
  // عطلة لكل المدرّسين من 19 إلى 25 أكتوبر (اثنين واحد)
  const pz = await admin('POST', '/api/payroll/pauses', { date_from: '2026-10-19', date_to: '2026-10-25', reason: 'عطلة' });
  assert.strictEqual(pz.status, 201);
  const after = (await admin('GET', `/api/payroll/${t.id}?month=2026-10`)).body;
  assert.strictEqual(after.hours_done, (mondays - 1) * 2);
  assert.strictEqual(after.sessions.filter((x) => x.status === 'paused').length, 1);
  const list = (await admin('GET', '/api/payroll?month=2026-10')).body;
  assert.strictEqual(list.teachers.find((x) => x.id === t.id).paused, 1);
  // المتوقّع آخر الشهر = المستحق + الساعات المبرمجة × معلوم الساعة
  const row = list.teachers.find((x) => x.id === t.id);
  assert.strictEqual(row.expected, Math.round((row.due + row.hours_planned * 10) * 1000) / 1000);
  assert.ok(list.totals.expected >= list.totals.due);
  assert.strictEqual(list.pauses.length >= 1, true);
  await admin('DELETE', `/api/payroll/pauses/${pz.body.id}`);
  assert.strictEqual((await admin('GET', `/api/payroll/${t.id}?month=2026-10`)).body.hours_done, mondays * 2);
});

test('teacher absences page: everyone present by default, admin marks an absence', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((x) => x.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'ta-t', full_name: 'مدرّس حضور', password: 'secret1', subject_ids: [math], hourly_rate: 10 })).body.user;
  const day = new Date().toISOString().slice(0, 10);
  const wd = new Date(day + 'T00:00:00Z').getUTCDay() || 7;
  const slot = (await admin('POST', '/api/timetable', { level: '8', day: wd, start_time: '06:00', end_time: '07:00', subject_id: math, teacher_id: t.id })).body.slot;
  let r = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body;
  assert.strictEqual(r.sessions.find((x) => x.id === slot.id).absent, false);
  await admin('POST', '/api/teacher-attendance', { date: day, timetable_id: slot.id, absent: true });
  r = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body;
  assert.strictEqual(r.sessions.find((x) => x.id === slot.id).absent, true);
  const pay = (await admin('GET', `/api/payroll/${t.id}?month=${day.slice(0, 7)}`)).body;
  assert.strictEqual(pay.sessions.find((x) => x.date === day && x.timetable_id === slot.id).status, 'absent');
  await admin('POST', '/api/teacher-attendance', { date: day, timetable_id: slot.id, absent: false });
  r = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body;
  assert.strictEqual(r.sessions.find((x) => x.id === slot.id).absent, false);
});

test('new student or child: registration 40 due on the first month by default, admin can change it', async () => {
  const admin = await login('admin', 'admin123');
  await pool.query(`UPDATE settings SET value = '40' WHERE key = 'registration_default'`);
  try {
    const st = (await admin('POST', '/api/students', { full_name: 'تسجيل', level: '7', monthly_fee: 100, start_date: '2026-10-01' })).body.student;
    let f = (await admin('GET', `/api/students/${st.id}`)).body.finance;
    let oct = f.months.find((m) => m.month === '2026-10');
    assert.deepStrictEqual([oct.due, oct.extras[0].amount, oct.extras[0].reason], [140, 40, 'معلوم التسجيل']);
    // الإدارة تخفّضه إلى 10: تحذف وتضيف
    await admin('DELETE', `/api/fee-extras/${oct.extras[0].id}`);
    await admin('POST', '/api/fee-extras', { student_id: st.id, month: '2026-10', amount: 10, reason: 'معلوم التسجيل' });
    f = (await admin('GET', `/api/students/${st.id}`)).body.finance;
    assert.strictEqual(f.months.find((m) => m.month === '2026-10').due, 110);
    // مجاني: لا معلوم تسجيل
    const fr = (await admin('POST', '/api/students', { full_name: 'مجاني', level: '7', free: true, start_date: '2026-10-01' })).body.student;
    assert.strictEqual((await pool.query('SELECT COUNT(*)::int AS n FROM fee_extras WHERE student_id = $1', [fr.id])).rows[0].n, 0);
    // طفل التربوي غير مرتبط بالدعم: 40 مع أول شهر
    const ch = (await admin('POST', '/api/program/children', { full_name: 'طفل تسجيل', monthly_fee: 100, start_date: '2026-10-01' })).body.child;
    const cf = (await admin('GET', `/api/program/children/${ch.id}`)).body.finance;
    assert.strictEqual(cf.months.find((m) => m.month === '2026-10').due, 140);
  } finally {
    await pool.query(`UPDATE settings SET value = '0' WHERE key = 'registration_default'`);
  }
});

test('task board: drag to another column, order, checklist; teacher ticks own checklist', async () => {
  const admin = await login('admin', 'admin123');
  const a = (await admin('POST', '/api/todo', { title: 'بطاقة أ', priority: 'high', checklist: [{ text: 'خطوة 1' }, { text: 'خطوة 2', done: true }, { text: '' }] })).body.task;
  const b = (await admin('POST', '/api/todo', { title: 'بطاقة ب' })).body.task;
  let t = (await admin('GET', '/api/todo')).body.tasks.find((x) => x.id === a.id);
  assert.deepStrictEqual(t.checklist, [{ text: 'خطوة 1', done: false }, { text: 'خطوة 2', done: true }]);
  // السحب إلى «بصدد الإنجاز» ثم ترتيب العمود
  assert.strictEqual((await admin('POST', '/api/todo/reorder', { id: a.id, status: 'doing', ids: [b.id, a.id] })).status, 200);
  await admin('POST', '/api/todo/reorder', { id: b.id, status: 'doing', ids: [b.id, a.id] });
  const doing = (await admin('GET', '/api/todo')).body.tasks.filter((x) => x.status === 'doing').map((x) => x.id);
  assert.ok(doing.indexOf(b.id) < doing.indexOf(a.id));
  // إلى «أُنجزت»: تظهر في عمود المنجزة (آخر 14 يومًا)
  await admin('POST', '/api/todo/reorder', { id: a.id, status: 'done', ids: [a.id] });
  t = (await admin('GET', '/api/todo')).body.tasks.find((x) => x.id === a.id);
  assert.strictEqual(t.status, 'done');
  // المهام للإدارة فقط: المعلم لا يصل إليها
  const tch = (await admin('POST', '/api/users', { role: 'teacher', username: 'kb-t', full_name: 'مدرّس لوحة', password: 'secret1' })).body.user;
  const c = (await admin('POST', '/api/todo', { title: 'مهمة المدرّس', assignee_user_id: tch.id, checklist: [{ text: 'x' }] })).body.task;
  const teacher = await login('kb-t', 'secret1');
  assert.strictEqual((await teacher('PATCH', `/api/todo/${c.id}/checklist`, { checklist: [{ text: 'x', done: true }] })).status, 403);
  assert.strictEqual((await teacher('POST', '/api/todo/reorder', { id: b.id, status: 'done', ids: [] })).status, 403);
  assert.strictEqual((await admin('PATCH', `/api/todo/${c.id}/checklist`, { checklist: [{ text: 'x', done: true }] })).status, 200);
});

test('a 1:45 session counts 2 hours when the admin turns it on for a teacher', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((x) => x.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'rh-t', full_name: 'مدرّس 1:45', password: 'secret1', subject_ids: [math], hourly_rate: 10 })).body.user;
  const slot = await admin('POST', '/api/timetable', { level: '8', day: 2, start_time: '14:00', end_time: '15:45', subject_id: math, teacher_id: t.id });
  await pool.query(`UPDATE timetable SET valid_from = '2026-09-01' WHERE id = $1`, [slot.body.slot.id]);
  const before = (await admin('GET', `/api/payroll/${t.id}?month=2026-10`)).body;
  const n = before.sessions.filter((x) => x.status === 'done').length;
  assert.strictEqual(before.hours_done, n * 1.75);
  assert.strictEqual(before.teacher.round_hours, false);
  assert.strictEqual((await admin('PUT', `/api/payroll/${t.id}/round-hours`, { on: true })).status, 200);
  const after = (await admin('GET', `/api/payroll/${t.id}?month=2026-10`)).body;
  assert.strictEqual(after.hours_done, n * 2);
  assert.strictEqual(after.teacher.round_hours, true);
  await admin('PUT', `/api/payroll/${t.id}/round-hours`, { on: false });
  assert.strictEqual((await admin('GET', `/api/payroll/${t.id}?month=2026-10`)).body.hours_done, n * 1.75);
});

test('program child registered in support; parent sign-up gets a price and waits for activation', async () => {
  const admin = await login('admin', 'admin123');
  await pool.query(`UPDATE settings SET value = '40' WHERE key = 'registration_default'`);
  try {
    const ch = (await admin('POST', '/api/program/children', { full_name: 'طفل للدعم', monthly_fee: 100, start_date: '2026-10-01' })).body.child;
    const st = (await admin('POST', '/api/students', { full_name: 'طفل للدعم', level: '6', monthly_fee: 120, start_date: '2026-11-01', from_child_id: ch.id })).body.student;
    assert.strictEqual((await pool.query('SELECT student_id FROM program_children WHERE id = $1', [ch.id])).rows[0].student_id, st.id);
    assert.strictEqual((await pool.query('SELECT COUNT(*)::int AS n FROM fee_extras WHERE student_id = $1', [st.id])).rows[0].n, 0);

    await admin('PUT', '/api/settings/fees', { pricing: { steps: { 1: 60, 2: 110, 3: 150, 4: 190 }, units: {} } });
    const meta = (await call('GET', '/api/public/meta')).body;
    assert.ok(meta.pricing);
    const math = meta.subjects.find((s) => s.name === 'الرياضيات').id;
    const res = await call('POST', '/api/register', {
      parent: { full_name: 'ولي انتظار', cin: '11223344', phone: '55667788', password: 'secret1' },
      children: [{ full_name: 'ابن انتظار', level: '7', subject_ids: [math] }],
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.user.waiting, true);
    const kid = (await pool.query(`SELECT id, monthly_fee::float8 AS fee, status FROM students WHERE full_name = 'ابن انتظار'`)).rows[0];
    assert.deepStrictEqual([kid.fee, kid.status], [60, 'waiting']);
    // التفعيل: يُطلب معلوم التسجيل، والولي يرى المنصة
    await admin('PATCH', `/api/students/${kid.id}/status`, { status: 'studying' });
    assert.strictEqual((await pool.query('SELECT COUNT(*)::int AS n FROM fee_extras WHERE student_id = $1', [kid.id])).rows[0].n, 1);
    const parent = await login('55667788', 'secret1');
    assert.strictEqual((await parent('GET', '/api/me')).body.user.waiting, false);
  } finally {
    await pool.query(`UPDATE settings SET value = '0' WHERE key = 'registration_default'`);
  }
});

test('alerts: the bell number clears once the alerts page is opened', async () => {
  const admin = await login('admin', 'admin123');
  await admin('POST', '/api/todo', { title: 'تنبيه عاجل', kind: 'problem', priority: 'urgent' });
  const a = (await admin('GET', '/api/alerts')).body;
  assert.ok(a.count > 0);
  await admin('POST', '/api/alerts/seen');
  assert.strictEqual((await admin('GET', '/api/alerts')).body.count, 0);
});

test('accounting space: yearly table by type, bank statements and PV folders', async () => {
  const admin = await login('admin', 'admin123');
  assert.strictEqual((await admin('POST', '/api/accounting/expenses', { category: 'tax_quarterly', amount: 420, date: '2026-10-15' })).status, 201);
  assert.strictEqual((await admin('POST', '/api/accounting/expenses', { category: 'accountant_fee', amount: 200, date: '2026-10-30' })).status, 201);
  assert.strictEqual((await admin('POST', '/api/accounting/expenses', { category: 'bilan_annual', amount: 600, date: '2027-03-02' })).status, 201);
  assert.strictEqual((await admin('POST', '/api/accounting/expenses', { category: 'salary', amount: 5, date: '2026-10-02' })).status, 400);
  const y = (await admin('GET', '/api/accounting/year?month=2026-11')).body;
  assert.strictEqual(y.year, '2026-2027');
  assert.strictEqual(y.months.length, 12);
  const row = (c) => y.groups.flatMap((g) => g.rows).find((r) => r.category === c);
  assert.ok(row('tax_quarterly').months[1] >= 420);
  assert.ok(row('accountant_fee').months[1] >= 200);
  assert.ok(row('bilan_annual').months[6] >= 600);
  assert.ok(y.groups.find((g) => g.key === 'recette').rows.some((r) => r.category === 'tax_monthly'));
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 test').toString('base64');
  assert.strictEqual((await admin('POST', '/api/documents', { folder: 'bank', month: '2026-10', filename: 'extrait.pdf', data: pdf })).status, 201);
  assert.strictEqual((await admin('POST', '/api/documents', { folder: 'pv', doc_date: '2026-11-03', filename: 'pv.pdf', data: pdf })).status, 201);
  assert.ok((await admin('GET', '/api/documents?folder=bank')).body.documents.some((d) => d.month === '2026-10'));
  assert.ok((await admin('GET', '/api/documents?folder=pv')).body.documents.some((d) => d.doc_date === '2026-11-03'));
  assert.ok(Array.isArray((await admin('GET', '/api/accounting/pv')).body.meetings));
});

test('new initial password for a teacher or parent, and salaries over the whole school year', async () => {
  const admin = await login('admin', 'admin123');
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'pw-t', full_name: 'مدرّس كلمة سر', password: 'secret1', phone: '22111333' })).body.user;
  const r = await admin('POST', `/api/users/${t.id}/new-password`);
  assert.strictEqual(r.status, 200);
  assert.match(r.body.password, /^feed[a-z]{2}\d{4}$/);
  assert.strictEqual(r.body.username, 'pw-t');
  await login('pw-t', r.body.password); // تدخل بكلمة السر الجديدة
  const old = await call('POST', '/api/login', { username: 'pw-t', password: 'secret1' });
  assert.strictEqual(old.status, 401);
  const y = (await admin('GET', '/api/salaries/year?month=2026-10')).body;
  assert.strictEqual(y.year, '2026-2027');
  assert.ok(y.months[0] === '2026-09');
  assert.ok(Array.isArray(y.groups));
  for (const g of y.groups) for (const p of g.people) assert.strictEqual(p.months.length, y.months.length);
});

test('parent login: admin sees the password, send-login keeps it, editing changes what is sent', async () => {
  const admin = await login('admin', 'admin123');
  const p = (await admin('POST', '/api/users', { role: 'parent', username: 'pl-par', full_name: 'وليّ دخول', password: 'first123', phone: '22999111' })).body.user;
  let l = (await admin('GET', `/api/users/${p.id}/login`)).body;
  assert.deepStrictEqual([l.username, l.password], ['pl-par', 'first123']);
  const s1 = (await admin('POST', `/api/users/${p.id}/send-login`)).body;
  const s2 = (await admin('POST', `/api/users/${p.id}/send-login`)).body;
  assert.strictEqual(s1.password, 'first123');
  assert.strictEqual(s2.password, 'first123');
  const parent = await login('pl-par', 'first123'); // ما تبدّلتش
  assert.strictEqual((await parent('GET', '/api/me')).status, 200);
  assert.strictEqual((await admin('PUT', `/api/users/${p.id}`, { full_name: 'وليّ دخول', username: 'pl-par', password: 'second456' })).status, 200);
  assert.strictEqual((await admin('POST', `/api/users/${p.id}/send-login`)).body.password, 'second456');
  await login('pl-par', 'second456');
  assert.strictEqual((await admin('PUT', `/api/users/${p.id}/login`, { username: 'pl-par2', password: 'third789' })).status, 200);
  l = (await admin('GET', `/api/users/${p.id}/login`)).body;
  assert.deepStrictEqual([l.username, l.password], ['pl-par2', 'third789']);
  await login('pl-par2', 'third789');
  // الوليّ يبدّل كلمة سرّه بنفسه: الإدارة ترى الجديدة
  const me = await login('pl-par2', 'third789');
  assert.strictEqual((await me('POST', '/api/me/password', { current: 'third789', next: 'mine0001' })).status, 200);
  assert.strictEqual((await admin('GET', `/api/users/${p.id}/login`)).body.password, 'mine0001');
  // حساب أستاذ: لا نسخة مقروءة
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'pl-t', full_name: 'أستاذ', password: 'secret1' })).body.user;
  assert.strictEqual((await admin('GET', `/api/users/${t.id}/login`)).status, 400);
});

test('staff advances (admin, cleaning…) and salary arrears reminders', async () => {
  const admin = await login('admin', 'admin123');
  const st = (await admin('POST', '/api/staff', { full_name: 'Adv Nadia', activity: 'general', role: 'محاسبة', monthly_salary: 300 })).body.staff;
  await pool.query(`UPDATE staff SET created_at = '2026-10-01' WHERE id = $1`, [st.id]);
  const month = '2026-10';
  assert.strictEqual((await admin('POST', `/api/staff/${st.id}/pay`, { month, kind: 'advance', amount: 100 })).status, 201);
  assert.strictEqual((await admin('POST', `/api/staff/${st.id}/pay`, { month, kind: 'advance', amount: 50 })).status, 201);
  let row = (await admin('GET', `/api/salaries?month=${month}`)).body.groups.find((g) => g.key === 'admin').people.find((p) => p.id === st.id);
  assert.strictEqual(row.advances.length, 2);
  assert.strictEqual(row.paid, 150);
  assert.strictEqual(row.payment_id, null);
  // الخلاص دون مبلغ = الأجرة − التسبقات
  const full = await admin('POST', `/api/staff/${st.id}/pay`, { month });
  assert.strictEqual(full.status, 201);
  assert.strictEqual((await pool.query('SELECT amount::float8 AS a FROM ledger_entries WHERE id = $1', [full.body.id])).rows[0].a, 150);
  assert.strictEqual((await admin('POST', `/api/staff/${st.id}/pay`, { month })).status, 409);
  row = (await admin('GET', `/api/salaries?month=${month}`)).body.groups.find((g) => g.key === 'admin').people.find((p) => p.id === st.id);
  assert.strictEqual(row.paid, 300);
  // تسجيل أجور الشهر جملة: يدفع الباقي بعد التسبقة فقط
  assert.strictEqual((await admin('POST', `/api/staff/${st.id}/pay`, { month: '2026-09', kind: 'advance', amount: 120 })).status, 201);
  await admin('POST', '/api/staff/salaries', { month: '2026-09' });
  const sep = (await pool.query(`SELECT amount::float8 AS a FROM ledger_entries WHERE staff_id = $1 AND salary_month = '2026-09' AND salary_kind IS NULL`, [st.id])).rows[0];
  assert.strictEqual(sep.a, 180);
  // تذكير المتخلّد بالذمّة: شهر سابق غير خالص
  const ar = (await admin('GET', '/api/salary-arrears')).body;
  assert.ok(Array.isArray(ar.staff) && Array.isArray(ar.program) && Array.isArray(ar.teachers));
  const cur = new Date().toISOString().slice(0, 7);
  if (cur > '2026-11') {
    await admin('POST', `/api/staff/${st.id}/pay`, { month: '2026-11', kind: 'advance', amount: 50 });
    const mine = (await admin('GET', '/api/salary-arrears')).body.staff.find((x) => x.id === st.id && x.month === '2026-11');
    assert.strictEqual(mine.remaining, 250);
    const alerts = (await admin('GET', '/api/alerts')).body.alerts;
    assert.ok(alerts.some((a) => a.text.includes('الإدارة والعاملين') && a.items.some((i) => i.includes('Adv Nadia'))));
  }
});

test('partner account: statistics and partner share, no students or pedagogical data', async () => {
  const admin = await login('admin', 'admin123');
  const u = (await admin('POST', '/api/users', { role: 'admin', username: 'partner-x', full_name: 'شريك', password: 'secret1' })).body.user;
  const perms = { school: false, stats: true, edit_payments: false, expenses: false, salaries: true, fees: false, delete: false, accounts: false, accounting: true, cash: true, partners: true };
  assert.strictEqual((await admin('PUT', `/api/users/${u.id}/permissions`, { perms })).status, 200);
  const p = await login('partner-x', 'secret1');
  assert.strictEqual((await p('GET', '/api/partners')).status, 200);
  assert.strictEqual((await p('PUT', '/api/partners/settings', { partners: [] })).status, 403);
  const y = (await p('GET', '/api/dashboard/year?mode=school')).body;
  assert.ok(y.totals.shares);
  assert.strictEqual((await p('GET', '/api/kpis')).status, 200);
  assert.strictEqual((await p('GET', '/api/cash')).status, 200);
  for (const path of ['/api/students', '/api/program', '/api/attendance?level=7', '/api/center/people', '/api/courses', '/api/board/notices', '/api/receipts', '/api/debts', '/api/alerts', '/api/todo']) {
    assert.strictEqual((await p('GET', path)).status, 403, path);
  }
  assert.strictEqual((await p('GET', '/api/program/staff-pay')).status, 200);
});

test('read-only admin account: can read, cannot change anything', async () => {
  const admin = await login('admin', 'admin123');
  const u = (await admin('POST', '/api/users', { role: 'admin', username: 'ro-x', full_name: 'اطلاع', password: 'secret1' })).body.user;
  await admin('PUT', `/api/users/${u.id}/permissions`, { perms: { school: false, stats: true, accounting: true, cash: true, partners: true, read_only: true } });
  const r = await login('ro-x', 'secret1');
  assert.strictEqual((await r('GET', '/api/accounting?month=2026-11')).status, 200);
  assert.strictEqual((await r('GET', '/api/partners')).status, 200);
  assert.strictEqual((await r('POST', '/api/accounting/expenses', { category: 'tax_monthly', amount: 10 })).status, 403);
  assert.strictEqual((await r('POST', '/api/todo', { title: 'x' })).status, 403);
  assert.strictEqual((await r('GET', '/api/me')).body.user.perms.read_only, true);
});

test('roles: add / edit / delete, assign to an account; director label; trial mode is view-only', async () => {
  const admin = await login('admin', 'admin123');
  assert.strictEqual((await admin('GET', '/api/me')).body.user.role_label, 'المدير');
  const { body: perm } = await admin('GET', '/api/permissions');
  assert.ok(perm.roles.some((r) => r.key === 'partner'));
  const roles = [...perm.roles, { name: 'سكرتارية', perms: { school: true, cash: true } }];
  const saved = (await admin('PUT', '/api/roles', { roles })).body.roles;
  const sec = saved.find((r) => r.name === 'سكرتارية');
  assert.ok(sec.key);
  const u = (await admin('POST', '/api/users', { role: 'admin', username: 'sec-x', full_name: 'سكرتيرة', password: 'secret1' })).body.user;
  assert.strictEqual((await admin('PUT', `/api/users/${u.id}/permissions`, { role: sec.key })).status, 200);
  const s1 = await login('sec-x', 'secret1');
  let me = (await s1('GET', '/api/me')).body.user;
  assert.strictEqual(me.role_label, 'سكرتارية');
  assert.strictEqual(me.perms.school, true);
  assert.strictEqual(me.perms.stats, false);
  // تعديل الدور يُطبَّق على حساباته
  sec.perms.stats = true;
  await admin('PUT', '/api/roles', { roles: saved });
  assert.strictEqual((await s1('GET', '/api/me')).body.user.perms.stats, true);
  // حذف الدور: الحساب يبقى بصلاحياته (مخصّصة)
  await admin('PUT', '/api/roles', { roles: saved.filter((r) => r.key !== sec.key) });
  me = (await s1('GET', '/api/me')).body.user;
  assert.strictEqual(me.role_label, 'الإدارة');
  assert.strictEqual(me.perms.stats, true);

  // تجربة الواجهة: المدير يفتح حساب معلم، للاطّلاع فقط، ثم يرجع
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'try-t', full_name: 'معلم تجربة', password: 'secret1' })).body.user;
  const list = (await admin('GET', '/api/impersonate/accounts')).body;
  assert.ok(list.accounts.some((a) => a.id === t.id && a.type === 'teacher'));
  const res = await admin('POST', '/api/impersonate', { user_id: t.id });
  assert.strictEqual(res.status, 200);
  const sid = res.headers.get('set-cookie').match(/sid=([^;]+)/)[1];
  const as = (method, path, body) => call(method, path, body, `sid=${sid}`);
  const m2 = (await as('GET', '/api/me')).body.user;
  assert.deepStrictEqual([m2.id, m2.role_label, !!m2.impersonated_by], [t.id, 'معلم', true]);
  assert.strictEqual((await as('POST', '/api/todo/reorder', { id: 1, status: 'done', ids: [] })).status, 403);
  const back = await as('POST', '/api/impersonate/stop');
  assert.strictEqual(back.status, 200);
  const sid2 = back.headers.get('set-cookie').match(/sid=([^;]+)/)[1];
  assert.strictEqual((await call('GET', '/api/me', undefined, `sid=${sid2}`)).body.user.role_label, 'المدير');
  // غير المدير لا يجرّب
  assert.strictEqual((await s1('POST', '/api/impersonate', { user_id: t.id })).status, 403);
});

test('levels: add, rename and order; a level with students cannot be deleted', async () => {
  const admin = await login('admin', 'admin123');
  const { levels } = (await admin('GET', '/api/levels')).body;
  assert.ok(levels.some((l) => l.code === '7'));
  const next = [...levels.map(({ code, label }) => ({ code, label })), { code: '1s', label: 'الأولى ثانوي' }];
  assert.strictEqual((await admin('PUT', '/api/levels', { levels: next })).status, 200);
  assert.ok((await admin('GET', '/api/meta')).body.levels.some((l) => l.code === '1s'));
  const st = await admin('POST', '/api/students', { full_name: 'تلميذ ثانوي', level: '1s', monthly_fee: 100, start_date: '2026-11-01' });
  assert.strictEqual(st.status, 201);
  // حذف قسم فيه تلميذ: مرفوض
  assert.strictEqual((await admin('PUT', '/api/levels', { levels: next.filter((l) => l.code !== '1s') })).status, 409);
  // رمز غير صالح
  assert.strictEqual((await admin('PUT', '/api/levels', { levels: [...next, { code: 'ب ب', label: 'x' }] })).status, 400);
  // نرجع القائمة الأصلية (بعد إخراج التلميذ)
  await admin('DELETE', `/api/students/${st.body.student.id}`);
  assert.strictEqual((await admin('PUT', '/api/levels', { levels: levels.map(({ code, label }) => ({ code, label })) })).status, 200);
});

test('a support teacher can also be a facilitator (keeps hourly rate), and a facilitator can be a volunteer', async () => {
  const admin = await login('admin', 'admin123');
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'both-t', full_name: 'معلم ومؤطّر', password: 'secret1', hourly_rate: 15 })).body.user;
  assert.strictEqual((await admin('POST', '/api/program/staff/link', { teacher_id: t.id, monthly_salary: 300 })).status, 200);
  const users = (await admin('GET', '/api/users?role=teacher')).body.users;
  const u = users.find((x) => x.id === t.id);
  assert.deepStrictEqual([u.also_program, u.hourly_rate, u.monthly_salary, u.program_staff], [true, 15, 300, false]);
  const staff = (await admin('GET', '/api/program/staff-pay?month=2026-11')).body.staff;
  assert.ok(staff.some((s) => s.id === t.id && s.expected === 300));
  const tl = await login('both-t', 'secret1');
  assert.strictEqual((await tl('GET', '/api/me')).body.user.role_label, 'معلم · مؤطّر');
  // متطوّع: بلا أجرة
  await admin('POST', '/api/program/staff/link', { teacher_id: t.id, volunteer: true, monthly_salary: 300 });
  const s2 = (await admin('GET', '/api/program/staff-pay?month=2026-11')).body.staff.find((s) => s.id === t.id);
  assert.deepStrictEqual([s2.volunteer, s2.expected], [true, 0]);
  // إلغاء التأطير: يبقى معلّمًا بنفس المعلوم
  assert.strictEqual((await admin('DELETE', `/api/program/staff/${t.id}/link`)).status, 200);
  const u2 = (await admin('GET', '/api/users?role=teacher')).body.users.find((x) => x.id === t.id);
  assert.deepStrictEqual([u2.also_program, u2.hourly_rate], [false, 15]);
  // مؤطّر جديد متطوّع
  const v = (await admin('POST', '/api/users', { role: 'teacher', username: 'vol-x', full_name: 'متطوّعة', password: 'secret1', program_staff: true, volunteer: true, monthly_salary: 200 })).body.user;
  const s3 = (await admin('GET', '/api/program/staff-pay?month=2026-11')).body.staff.find((s) => s.id === v.id);
  assert.deepStrictEqual([s3.volunteer, s3.monthly_salary, s3.expected], [true, null, 0]);
});

test('login works when the password or username is pasted with spaces or invisible direction marks', async () => {
  const admin = await login('admin', 'admin123');
  await admin('POST', '/api/users', { role: 'teacher', username: 'paste-t', full_name: 'لصق', password: 'feedab2345' });
  const ok = await call('POST', '/api/login', { username: ' paste-t‏ ', password: '‏eedab2345'.replace('‏eedab', '‏feedab') + ' ' });
  assert.strictEqual(ok.status, 200);
  const rtl = await call('POST', '/api/login', { username: '‫paste-t‬', password: '⁧feedab2345⁩' });
  assert.strictEqual(rtl.status, 200);
  assert.strictEqual((await call('POST', '/api/login', { username: 'paste-t', password: 'feedab9999' })).status, 401);
});

test('class task with a video link and attached files, visible to the parents of that level', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((x) => x.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/tasks', { level: '7', subject_id: math, title: 'درس الكسور', video_url: 'https://youtu.be/dQw4w9WgXcQ' })).body.task;
  assert.strictEqual((await admin('POST', '/api/tasks', { level: '7', subject_id: math, title: 'x', video_url: 'javascript:alert(1)' })).status, 400);
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4 cours').toString('base64');
  const f = await admin('POST', `/api/tasks/${t.id}/files`, { filename: 'cours.pdf', data: pdf });
  assert.strictEqual(f.status, 201);
  const list = (await admin('GET', '/api/tasks')).body.tasks.find((x) => x.id === t.id);
  assert.strictEqual(list.video_url, 'https://youtu.be/dQw4w9WgXcQ');
  assert.deepStrictEqual(list.files.map((x) => x.filename), ['cours.pdf']);
  // ولي تلميذ في السابعة يحمّل الملف، وولي في مستوى آخر لا
  const p7 = (await admin('POST', '/api/users', { role: 'parent', username: 'tf-p7', full_name: 'ولي سابعة', password: 'secret1' })).body.user;
  await admin('POST', '/api/students', { full_name: 'تلميذ سابعة', level: '7', parent_id: p7.id, start_date: '2026-11-01' });
  const p5 = (await admin('POST', '/api/users', { role: 'parent', username: 'tf-p5', full_name: 'ولي خامسة', password: 'secret1' })).body.user;
  await admin('POST', '/api/students', { full_name: 'تلميذ خامسة', level: '5', parent_id: p5.id, start_date: '2026-11-01' });
  const res7 = await handle(new Request(`http://localhost/api/task-files/${f.body.id}`, { headers: { cookie: (await call('POST', '/api/login', { username: 'tf-p7', password: 'secret1' })).headers.get('set-cookie').split(';')[0] } }));
  assert.strictEqual(res7.status, 200);
  const res5 = await handle(new Request(`http://localhost/api/task-files/${f.body.id}`, { headers: { cookie: (await call('POST', '/api/login', { username: 'tf-p5', password: 'secret1' })).headers.get('set-cookie').split(';')[0] } }));
  assert.strictEqual(res5.status, 403);
});

test('last login, partner forecast, message badge, facilitator post with files and group assignment', async () => {
  const admin = await login('admin', 'admin123');
  const u = (await admin('POST', '/api/users', { role: 'parent', username: 'seen-p', full_name: 'ولي', password: 'secret1' })).body.user;
  let row = (await admin('GET', '/api/users?role=parent')).body.users.find((x) => x.id === u.id);
  assert.strictEqual(row.last_seen, null);
  await login('seen-p', 'secret1');
  row = (await admin('GET', '/api/users?role=parent')).body.users.find((x) => x.id === u.id);
  assert.ok(row.last_seen);
  // توقّع الشريك
  const pt = (await admin('GET', '/api/partners')).body;
  assert.ok(pt.forecast && typeof pt.forecast.net_expected === 'number');
  // مستحقات المدرّسين المتخلّدة من الأشهر السابقة (منذ نوفمبر 2026) تُطرح أيضًا
  const arrears = (await admin('GET', '/api/teacher-arrears')).body.total;
  assert.strictEqual(Math.round((pt.forecast.net_now - pt.forecast.salaries_left - pt.forecast.fixed_left - arrears) * 1000) / 1000, pt.forecast.net_expected);
  // عدد الرسائل يختفي بعد الضغط
  assert.strictEqual((await admin('POST', '/api/threads/badge-seen')).status, 200);
  assert.strictEqual((await admin('GET', '/api/threads/unread')).body.count, 0);
  // مجموعة لمؤطّر + منشور بفيديو وملف
  const f = (await admin('POST', '/api/users', { role: 'teacher', username: 'fac-g', full_name: 'مؤطّرة', password: 'secret1', program_staff: true, monthly_salary: 100 })).body.user;
  const k = (await admin('POST', '/api/program/classes', { name: 'مجموعة اختبار', teacher_id: f.id })).body.class;
  const k2 = (await admin('POST', '/api/program/classes', { name: 'مجموعة ثانية' })).body.class;
  assert.strictEqual((await admin('PATCH', `/api/program/classes/${k2.id}/teacher`, { teacher_id: f.id })).status, 200);
  const fl = await login('fac-g', 'secret1');
  assert.strictEqual((await fl('GET', '/api/program')).body.classes.length, 2);
  const post = (await fl('POST', '/api/program/posts', { class_id: k.id, title: 'نشاط', video_url: 'https://youtu.be/dQw4w9WgXcQ' })).body;
  const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF').toString('base64');
  assert.strictEqual((await fl('POST', `/api/program/posts/${post.id}/files`, { filename: 'a.pdf', data: pdf })).status, 201);
  const p = (await fl('GET', '/api/program/posts')).body.posts.find((x) => x.id === post.id);
  assert.deepStrictEqual([p.video_url, p.files.length], ['https://youtu.be/dQw4w9WgXcQ', 1]);
});

test('fixed expenses, real expected net, today summary, class teacher from parents, partner offset, role features', async () => {
  const admin = await login('admin', 'admin123');
  const month = new Date().toISOString().slice(0, 7);
  // مصروف قارّ: يظهر غير مدفوع ويُطرح من الربح المتوقّع، ثم يُدفع
  const fx = (await admin('POST', '/api/fixed-expenses', { name: 'كراء', category: 'rent', amount: 900, due_day: 1 })).body;
  let list = (await admin('GET', `/api/fixed-expenses?month=${month}`)).body;
  const item = list.items.find((x) => x.id === fx.id);
  assert.deepStrictEqual([item.left, item.status], [900, new Date().getUTCDate() === 1 ? 'today' : 'late']);
  let f = (await admin('GET', '/api/board/forecast')).body;
  assert.ok(f.fixed_left >= 900);
  assert.strictEqual(Math.round((f.net_now - f.salaries_left - f.fixed_left - (f.arrears_left || 0)) * 1000) / 1000, f.net_expected);
  assert.ok((await admin('GET', '/api/alerts')).body.alerts.some((a) => a.link === '#/fixed'));
  assert.strictEqual((await admin('POST', `/api/fixed-expenses/${fx.id}/pay`, { month })).status, 201);
  list = (await admin('GET', `/api/fixed-expenses?month=${month}`)).body;
  assert.strictEqual(list.items.find((x) => x.id === fx.id).status, 'paid');
  const led = (await admin('GET', `/api/ledger?month=${month}`)).body.entries.find((e) => e.fixed_id === fx.id);
  assert.deepStrictEqual([led.amount, led.category], [900, 'rent']);
  // ملخّص اليوم
  const day = (await admin('GET', '/api/board/today')).body;
  assert.ok(day.finance.expense.some((e) => e.fixed_id === fx.id));
  assert.ok(Array.isArray(day.notes) && Array.isArray(day.absences));
  // مدرّس قسم من الأولياء: يُفتح له حساب مؤطّر مرتبط، ومعلم دعم يولّي مؤطّرًا
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'pc-par', full_name: 'وليّة مدرّسة', password: 'secret1', phone: '22000111' })).body.user;
  const k = (await admin('POST', '/api/program/classes', { name: 'قسم الولية', teacher_id: par.id })).body.class;
  const cls = (await admin('GET', '/api/program')).body.classes.find((x) => x.id === k.id);
  const fac = (await admin('GET', '/api/users?role=teacher')).body.users.find((u) => u.id === cls.teacher_id);
  assert.deepStrictEqual([fac.linked_parent_id, fac.program_staff, fac.full_name], [par.id, true, 'وليّة مدرّسة']);
  await admin('PUT', `/api/program/classes/${k.id}`, { name: 'قسم الولية', teacher_id: par.id });
  assert.strictEqual((await admin('GET', '/api/program')).body.classes.find((x) => x.id === k.id).teacher_id, fac.id);
  const sup = (await admin('POST', '/api/users', { role: 'teacher', username: 'pc-sup', full_name: 'معلم دعم', password: 'secret1', hourly_rate: 10 })).body.user;
  await admin('PATCH', `/api/program/classes/${k.id}/teacher`, { teacher_id: sup.id });
  assert.strictEqual((await admin('GET', '/api/users?role=teacher')).body.users.find((u) => u.id === sup.id).also_program, true);
  // الشريك وليّ: معلوم ابنه «خصم من نصيب الشريك» يُطرح من نصيبه ولا يدخل الصندوق
  const pp = (await admin('POST', '/api/users', { role: 'parent', username: 'pt-par', full_name: 'شريك ولي', password: 'secret1' })).body.user;
  const st = (await admin('POST', '/api/students', { full_name: 'ابن الشريك', level: '6', parent_id: pp.id, start_date: `${month}-01`, monthly_fee: 60 })).body.student;
  await admin('PUT', '/api/partners/settings', { owner: 'Alaa', partners: [{ name: 'Aymen', share: 25, from: '2026-09', opening: 0, parent_id: pp.id }] });
  const before = (await admin('GET', '/api/partners')).body.summary[0].paid;
  const cashBefore = (await admin('GET', '/api/cash')).body;
  assert.strictEqual((await admin('POST', `/api/students/${st.id}/payments`, { month, amount: 60, method: 'partner' })).status, 201);
  const pt = (await admin('GET', '/api/partners')).body;
  assert.strictEqual(Math.round((pt.summary[0].paid - before) * 1000) / 1000, 60);
  assert.ok(pt.payments.some((x) => x.offset && x.amount === 60));
  assert.deepStrictEqual((await admin('GET', '/api/cash')).body.days, cashBefore.days);
  // صلاحيات الأولياء: إيقاف الخلاص والرسائل
  const parent = await login('pt-par', 'secret1');
  assert.ok((await parent('GET', `/api/students/${st.id}`)).body.finance);
  await admin('PUT', '/api/role-features', { values: { parent: { pay: false, messages: false } } });
  const file = (await parent('GET', `/api/students/${st.id}`)).body;
  assert.deepStrictEqual([file.finance, file.hidden.pay], [null, true]);
  assert.strictEqual((await parent('GET', '/api/threads')).status, 403);
  assert.strictEqual((await parent('GET', '/api/me')).body.user.features['parent.messages'], false);
  await admin('PUT', '/api/role-features', { values: {} });
  assert.strictEqual((await parent('GET', '/api/threads')).status, 200);
  // للمدير فقط
  const adm2 = (await admin('POST', '/api/users', { role: 'admin', username: 'rf-adm', full_name: 'إداري', password: 'secret1' })).body.user;
  assert.ok(adm2);
  assert.strictEqual((await (await login('rf-adm', 'secret1'))('GET', '/api/role-features')).status, 403);
  await admin('PUT', '/api/partners/settings', { owner: 'Alaa', partners: [{ name: 'Aymen', share: 25, from: '2026-09', opening: 0 }] });
});

test('one receipt for several children of the same parent, and family dues', async () => {
  const admin = await login('admin', 'admin123');
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'fam-p', full_name: 'ولي عائلة', password: 'secret1' })).body.user;
  const a = (await admin('POST', '/api/students', { full_name: 'الأخ الأكبر', level: '7', parent_id: par.id, start_date: '2026-10-01', monthly_fee: 80 })).body.student;
  const b = (await admin('POST', '/api/students', { full_name: 'الأخت', level: '5', parent_id: par.id, start_date: '2026-10-01', monthly_fee: 70 })).body.student;
  const c = (await admin('POST', '/api/program/children', { full_name: 'الصغير', parent_id: par.id, monthly_fee: 60, start_date: '2026-10-01' })).body.child;
  const dues = (await admin('GET', `/api/family-dues?kind=support&id=${a.id}`)).body;
  assert.strictEqual(dues.parent.id, par.id);
  assert.deepStrictEqual(dues.items.map((x) => x.full_name).sort(), ['الأخت', 'الصغير'].sort());
  const pay = await admin('POST', '/api/pay-months', {
    items: [
      { kind: 'support', id: a.id, lines: [{ month: '2026-10', amount: 80 }] },
      { kind: 'support', id: b.id, lines: [{ month: '2026-10', amount: 70 }] },
      { kind: 'program', id: c.id, lines: [{ month: '2026-10', amount: 60 }] },
    ],
    method: 'cash',
  });
  assert.strictEqual(pay.status, 201);
  assert.deepStrictEqual([pay.body.payment.total, pay.body.payment.children], [210, 3]);
  const r = (await admin('GET', `/api/receipts/${pay.body.payment.kind}/${pay.body.payment.id}`)).body.receipt;
  assert.strictEqual(r.lines.length, 3);
  assert.strictEqual(r.total, 210);
  assert.ok(r.family && r.beneficiary.includes('الأخت') && r.beneficiary.includes('الصغير'));
  // الولي يرى وصلًا واحدًا
  const parent = await login('fam-p', 'secret1');
  const mine = (await parent('GET', '/api/my-receipts')).body.receipts.filter((x) => x.receipt_no === pay.body.payment.receipt_no);
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(mine[0].children.length, 3);
  // ملف الولي: الأبناء الثلاثة
  assert.strictEqual((await admin('GET', `/api/parents/${par.id}`)).body.kids.length, 3);
});

test('program WhatsApp groups reach the parent, custom fixed categories, expected salaries list', async () => {
  const admin = await login('admin', 'admin123');
  const k = (await admin('POST', '/api/program/classes', { name: 'قسم واتساب' })).body.class;
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'wa-par', full_name: 'ولي واتساب', password: 'secret1' })).body.user;
  const c = (await admin('POST', '/api/program/children', { full_name: 'طفل واتساب', parent_id: par.id, class_id: k.id, start_date: '2026-10-01' })).body.child;
  const link = 'https://chat.whatsapp.com/AbCdEfGhIjKlMnOp';
  assert.strictEqual((await admin('POST', '/api/whatsapp-groups', { name: 'أولياء القسم', program: true, class_id: k.id, invite_link: link })).status, 201);
  await admin('POST', '/api/whatsapp-groups', { name: 'كل التربوي', program: true, invite_link: link });
  const parent = await login('wa-par', 'secret1');
  const file = (await parent('GET', `/api/program/children/${c.id}`)).body;
  assert.deepStrictEqual(file.whatsapp_groups.map((g) => g.name), ['كل التربوي', 'أولياء القسم']);
  const all = (await admin('GET', '/api/whatsapp-groups')).body.groups.filter((g) => g.program);
  assert.ok(all.some((g) => g.class_name === 'قسم واتساب'));
  // صنف جديد للمصاريف القارّة
  const fx = (await admin('POST', '/api/fixed-expenses', { name: 'تأمين المحلّ', category: '__new', new_category: 'التأمين', amount: 50, due_day: 3 })).body;
  let list = (await admin('GET', '/api/fixed-expenses')).body;
  const item = list.items.find((x) => x.id === fx.id);
  assert.strictEqual(item.category_label, 'التأمين');
    assert.ok(list.category_list.some((x) => x.label === 'التأمين'));
  // تعديل الأصناف: تسمية الكراء، حذف «التأمين»، إضافة صنف جديد
  const cats = list.category_list.filter((c) => c.key !== item.category).map((c) => (c.key === 'rent' ? { ...c, label: 'كراء المقرّ' } : c));
  const saved = (await admin('PUT', '/api/fixed-expenses/categories', { categories: [...cats, { label: 'النقل' }] })).body.categories;
  assert.ok(saved.some((c) => c.key === 'rent' && c.label === 'كراء المقرّ'));
  assert.ok(saved.some((c) => c.label === 'النقل'));
  list = (await admin('GET', '/api/fixed-expenses')).body;
  assert.strictEqual(list.items.find((x) => x.id === fx.id).category, 'other');
  assert.strictEqual(list.categories.rent, 'كراء المقرّ');
  assert.strictEqual((await admin('PUT', '/api/fixed-expenses/categories', { categories: [{ label: 'أ' }, { label: 'أ' }] })).status, 400);
  // الأجور المتوقّعة
  const sal = (await admin('GET', '/api/fixed-expenses/salaries')).body;
  assert.ok(Array.isArray(sal.groups) && typeof sal.expected === 'number');
  assert.ok(!sal.groups.some((g) => g.key === 'admin'));
});

test('periods and monthly hours, program registration requests, HR accounting category and account, forecast breakdown', async () => {
  const admin = await login('admin', 'admin123');
  // الفترات الخاصة
  const t = new Date().toISOString().slice(0, 10);
  const saved = await admin('PUT', '/api/periods', {
    rest_days: [7],
    periods: [{ kind: 'exams', title: 'امتحانات', from: t, to: t, sessions: [{ date: t, start: '09:00', end: '11:00', level: '7', label: 'رياضيات' }] }],
  });
  assert.strictEqual(saved.status, 200);
  const per = (await admin('GET', '/api/periods')).body;
  assert.deepStrictEqual([per.rest_days, per.periods[0].sessions.length], [[7], 1]);
  assert.strictEqual((await admin('PUT', '/api/periods', { periods: [{ kind: 'holiday', from: t, to: '2000-01-01' }] })).status, 400);
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ ساعات', level: '7', start_date: '2026-09-01' })).body.student;
  const file = (await admin('GET', `/api/students/${st.id}`)).body;
  assert.ok(file.hours_month >= 2, 'جلسة الامتحان تُحتسب في ساعات اليوم');
  await admin('PUT', '/api/periods', { periods: [], rest_days: [] });
  // طلب تسجيل في التربوي من الرابط العمومي، ثم تأكيده
  const k = (await admin('POST', '/api/program/classes', { name: 'قسم الطلبات', default_fee: 90 })).body.class;
  assert.strictEqual((await call('POST', '/api/register-program', { parent_name: 'وليّة جديدة', phone: '21 555 777', children: [{ full_name: 'نور' }, { full_name: 'آدم' }] })).status, 201);
  assert.strictEqual((await call('POST', '/api/register-program', { parent_name: 'x', phone: '12', children: [{ full_name: 'a' }] })).status, 400);
  const reqs = (await admin('GET', '/api/program/requests')).body.requests;
  const r = reqs.find((x) => x.parent_name === 'وليّة جديدة');
  assert.ok((await admin('GET', '/api/alerts')).body.alerts.some((a) => a.link === '#/program/requests'));
  const acc = (await admin('POST', `/api/program/requests/${r.id}/accept`, { children: [{ index: 0, class_id: k.id }, { index: 1, skip: true }] })).body;
  assert.deepStrictEqual([acc.created, acc.children, acc.parent.role], [true, 1, 'parent']);
  const kid = (await admin('GET', '/api/program')).body.children.find((c) => c.full_name === 'نور');
  assert.deepStrictEqual([kid.class_id, kid.monthly_fee, kid.family_parent_id], [k.id, 90, acc.parent.id]);
  assert.ok(!(await admin('GET', '/api/program/requests')).body.requests.some((x) => x.id === r.id));
  // الموارد البشرية: أجرة المحاسبة في فضاء المحاسبة + حساب دخول
  const sf = (await admin('POST', '/api/staff', { full_name: 'محاسبة الاختبار', activity: 'general', role: 'محاسبة', monthly_salary: 200, phone: '29111222', accounting_category: 'accountant_fee' })).body.staff;
  const month = t.slice(0, 7);
  assert.strictEqual((await admin('POST', `/api/staff/${sf.id}/pay`, { month })).status, 201);
  const accData = (await admin('GET', `/api/accounting?month=${month}`)).body;
  assert.ok(accData.expenses.some((x) => x.category === 'accountant_fee' && x.amount === 200));
  const a1 = (await admin('POST', `/api/staff/${sf.id}/account`, { role: 'accounting' })).body;
  assert.deepStrictEqual([a1.created, a1.user.role, a1.user.username], [true, 'admin', '29111222']);
  const staffList = (await admin('GET', '/api/staff')).body.staff;
  assert.strictEqual(staffList.find((x) => x.id === sf.id).user_role, 'accounting');
  // تفصيل المداخيل والمصاريف في التوقّع
  const f = (await admin('GET', '/api/board/forecast')).body;
  const sum = (o) => Math.round(Object.values(o).reduce((a, b) => a + b, 0) * 1000) / 1000;
  assert.strictEqual(sum(f.breakdown.income), f.income);
  assert.strictEqual(sum(f.breakdown.expense), f.expense);
});

test('pack-only level: pack forced, subjects ignored, pack fee from levels page', async () => {
  const admin = await login('admin', 'admin123');
  const { body: lv } = await admin('GET', '/api/levels');
  const levels = lv.levels.map((l) => ({ code: l.code, label: l.label, pack_only: l.code === '6-distance', pack_fee: l.code === '6-distance' ? 150 : undefined }));
  assert.strictEqual((await admin('PUT', '/api/levels', { levels })).status, 200);
  const after = (await admin('GET', '/api/levels')).body.levels.find((l) => l.code === '6-distance');
  assert.deepStrictEqual([after.pack_only, after.pack_fee], [true, 150]);
  assert.ok((await call('GET', '/api/public/meta')).body.levels.find((l) => l.code === '6-distance').pack_only);
  const st = (await admin('POST', '/api/students', { full_name: 'عن بعد', level: '6-distance', subject_ids: [1], start_date: '2026-10-01' })).body.student;
  const full = (await admin('GET', `/api/students/${st.id}`)).body.student;
  assert.strictEqual(full.pack, true);
  // إرجاع الأقسام كما كانت
  await admin('PUT', '/api/levels', { levels: lv.levels.map((l) => ({ code: l.code, label: l.label })) });
});

test('special periods: copy timetable into exams period, teacher hours follow it; rest period stops the counter', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects.find((x) => x.name === 'الرياضيات').id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'per-t', full_name: 'مدرّس الفترات', password: 'secret1', hourly_rate: 10, subject_ids: [math] })).body.user;
  const day = new Date().toISOString().slice(0, 10);
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
  assert.strictEqual((await admin('POST', '/api/timetable', { level: '8', day: dow, start_time: '10:00', end_time: '12:00', subject_id: math, teacher_id: t.id })).status, 201);
  const month = day.slice(0, 7);
  const hoursToday = async () => (await admin('GET', `/api/payroll/${t.id}?month=${month}`)).body.sessions.filter((x) => x.date === day);
  assert.strictEqual((await hoursToday()).reduce((a, x) => a + x.hours, 0), 2);
  // راحة: المركز مغلق، العدّاد متوقّف
  await admin('PUT', '/api/periods', { rest_days: [], periods: [{ id: 'closed1', kind: 'closed', title: 'راحة', from: day, to: day }] });
  const closed = await hoursToday();
  assert.deepStrictEqual([closed[0].status, closed[0].hours], ['paused', 0]);
  // امتحانات تخصّ مستويات أخرى فقط: حصّة الثامنة تبقى على الجدول الرئيسي
  await admin('PUT', '/api/periods', { rest_days: [], periods: [{ id: 'exP', kind: 'exams', title: 'امتحانات الابتدائي', from: day, to: day, levels: ['5', '6'] }] });
  assert.deepStrictEqual((await admin('GET', '/api/periods')).body.periods[0].levels, ['5', '6']);
  let normal = await hoursToday();
  assert.strictEqual(normal.reduce((a, x) => a + x.hours, 0), 2);
  assert.ok(normal.every((x) => x.timetable_id));
  assert.strictEqual((await admin('POST', '/api/periods/copy', { id: 'exP' })).body.period.sessions.filter((x) => x.kind === 'support' && x.level === '8').length, 0);
  assert.strictEqual((await admin('PUT', '/api/periods', { rest_days: [], periods: [{ id: 'exP', kind: 'exams', from: day, to: day, levels: ['5'], sessions: [{ date: day, start: '09:00', end: '10:00', level: '8', label: 'x' }] }] })).status, 400);
  // امتحانات الإعدادي (7-8-9): حصّة الثامنة تتبع الجدول الخاص (فارغ ← 0)
  await admin('PUT', '/api/periods', { rest_days: [], periods: [{ id: 'exC', kind: 'exams', title: 'امتحانات الإعدادي', from: day, to: day, levels: ['7', '8', '9'] }] });
  assert.strictEqual((await hoursToday()).reduce((a, x) => a + x.hours, 0), 0);
  // امتحانات: نسخ الجدول ثم تحريك الحصة (ساعة واحدة)
  await admin('PUT', '/api/periods', { rest_days: [], periods: [{ id: 'ex1', kind: 'exams', title: 'امتحانات', from: day, to: day }] });
  // دون جدول خاص: تنبيه، والأجرة لا تُحتسب من الجدول الرئيسي في أيّام الامتحانات
  assert.ok((await admin('GET', '/api/alerts')).body.alerts.some((a) => a.text.includes('دون جدول خاص')));
  assert.strictEqual((await hoursToday()).reduce((a, x) => a + x.hours, 0), 0);
  const cp = (await admin('POST', '/api/periods/copy', { id: 'ex1' })).body.period;
  const pm = (await admin('GET', `/api/payroll/${t.id}?month=${month}`)).body;
  assert.deepStrictEqual(pm.specials.map((x) => [x.id, x.kind, x.my_sessions]), [['ex1', 'exams', 1]]);
  assert.ok(!(await admin('GET', '/api/alerts')).body.alerts.some((a) => a.text.includes('دون جدول خاص')));
  const mine = cp.sessions.filter((x) => x.teacher_id === t.id);
  assert.strictEqual(mine.length, 1);
  assert.strictEqual((await hoursToday()).reduce((a, x) => a + x.hours, 0), 2);
  mine[0].start = '11:00';
  cp.sessions.push({ id: 'sk1', date: day, start: '09:00', end: '10:00', level: '8', kind: 'skills', label: 'مهارات', teacher_id: t.id });
  await admin('PUT', '/api/periods', { rest_days: [], periods: [cp] });
  const after = await hoursToday();
  assert.strictEqual(after.reduce((a, x) => a + x.hours, 0), 2); // ساعة دعم + ساعة مهارات
  assert.ok(after.every((x) => x.timetable_id === null));
  // غيابات المدرّسين: في الفترة تظهر حصص الجدول الخاص فقط (لا الجدول العادي)، والغياب يُسجَّل فيها
  let ta = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body;
  const tMine = ta.sessions.filter((x) => x.teacher_id === t.id);
  assert.ok(tMine.length === 2 && tMine.every((x) => x.period_id === 'ex1'));
  const sup = tMine.find((x) => x.start_time === '11:00');
  assert.strictEqual((await admin('POST', '/api/teacher-attendance', { date: day, period_id: 'ex1', session_id: sup.session_id, absent: true })).status, 200);
  ta = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body;
  assert.ok(ta.sessions.find((x) => x.id === sup.id).absent);
  const abs = await hoursToday();
  assert.strictEqual(abs.reduce((a, x) => a + x.hours, 0), 1);
  assert.ok(abs.some((x) => x.status === 'absent'));
  // الحفظ من محرّر الجدول الخاص يحافظ على الغياب
  const kept = (await admin('PUT', '/api/periods', { rest_days: [], periods: (await admin('GET', '/api/periods')).body.periods })).body.periods[0];
  assert.ok(kept.sessions.find((x) => x.id === sup.session_id).absent);
  await admin('POST', '/api/teacher-attendance', { date: day, period_id: 'ex1', session_id: sup.session_id, absent: false });
  assert.strictEqual((await hoursToday()).reduce((a, x) => a + x.hours, 0), 2);
  assert.strictEqual((await admin('POST', '/api/periods/copy', { id: 'nope' })).status, 404);
  // ⚡ دروس مكثّفة: حصص البرنامج التربوي (قسم) في نفس الجدول الخاص، دون أن تُحسب في ساعات الدعم
  assert.strictEqual((await admin('GET', '/api/periods')).body.kinds.holiday, 'دروس مكثّفة');
  const pk = (await admin('POST', '/api/program/classes', { name: 'قسم المكثّف' })).body.class;
  const hol = { id: 'h1', kind: 'holiday', from: day, to: day, sessions: [{ date: day, start: '09:00', end: '10:00', kind: 'program', class_id: 999999 }] };
  assert.strictEqual((await admin('PUT', '/api/periods', { rest_days: [], periods: [hol] })).status, 400);
  hol.sessions = [
    { date: day, start: '09:00', end: '10:00', kind: 'program', class_id: pk.id, label: 'ورشة' },
    { date: day, start: '09:30', end: '10:30', kind: 'program', class_id: pk.id },
  ];
  assert.strictEqual((await admin('PUT', '/api/periods', { rest_days: [], periods: [hol] })).status, 409);
  hol.sessions.pop();
  const hs = (await admin('PUT', '/api/periods', { rest_days: [], periods: [hol] })).body.periods[0];
  assert.deepStrictEqual([hs.title, hs.sessions[0].class_name, hs.sessions[0].level], ['دروس مكثّفة', 'قسم المكثّف', '']);
  assert.strictEqual((await hoursToday()).reduce((a, x) => a + x.hours, 0), 0);
  await admin('PUT', '/api/periods', { rest_days: [], periods: [] });
});

test('parents list: login sent date is recorded, children carry level and program class for filtering', async () => {
  const admin = await login('admin', 'admin123');
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'sent-p', full_name: 'ولي الإرسال', password: 'secret1', phone: '20111999' })).body.user;
  const k = (await admin('POST', '/api/program/classes', { name: 'قسم الفلترة' })).body.class;
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ فلترة', level: '8', parent_id: par.id, start_date: '2026-10-01' })).body.student;
  await admin('POST', '/api/program/children', { full_name: 'تلميذ فلترة', student_id: st.id, class_id: k.id, start_date: '2026-10-01' });
  let row = (await admin('GET', '/api/users?role=parent')).body.users.find((u) => u.id === par.id);
  assert.strictEqual(row.login_sent_at, null);
  assert.deepStrictEqual([row.children[0].level, row.children[0].program_class_id], ['8', k.id]);
  assert.strictEqual((await admin('POST', `/api/users/${par.id}/new-password`)).status, 200);
  row = (await admin('GET', '/api/users?role=parent')).body.users.find((u) => u.id === par.id);
  assert.ok(row.login_sent_at);
});

test('disable / enable an account: a disabled parent cannot log in and loses open sessions', async () => {
  const admin = await login('admin', 'admin123');
  const par = (await admin('POST', '/api/users', { role: 'parent', username: 'off-p', full_name: 'ولي موقوف', password: 'secret1' })).body.user;
  const parent = await login('off-p', 'secret1');
  assert.strictEqual((await parent('GET', '/api/me')).status, 200);
  assert.strictEqual((await admin('PATCH', `/api/users/${par.id}/active`, { active: false })).status, 200);
  assert.strictEqual((await parent('GET', '/api/me')).status, 401);
  const denied = await call('POST', '/api/login', { username: 'off-p', password: 'secret1' });
  assert.strictEqual(denied.status, 403);
  assert.strictEqual((await admin('GET', '/api/users?role=parent')).body.users.find((u) => u.id === par.id).disabled, true);
  await admin('PATCH', `/api/users/${par.id}/active`, { active: true });
  assert.strictEqual((await call('POST', '/api/login', { username: 'off-p', password: 'secret1' })).status, 200);
  const me = (await admin('GET', '/api/me')).body.user;
  assert.strictEqual((await admin('PATCH', `/api/users/${me.id}/active`, { active: false })).status, 400);
});

test('substitute a session: hours move to the substitute, who can take attendance for that class that day', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const fr = meta.subjects.find((x) => x.name === 'الفرنسية').id;
  const ar = meta.subjects.find((x) => x.name === 'العربية').id;
  const a = (await admin('POST', '/api/users', { role: 'teacher', username: 'sub-a', full_name: 'صفاء الأصلية', password: 'secret1', hourly_rate: 10, subject_ids: [fr] })).body.user;
  const b = (await admin('POST', '/api/users', { role: 'teacher', username: 'sub-b', full_name: 'وصفي المعوّض', password: 'secret1', hourly_rate: 12, subject_ids: [ar] })).body.user;
  const day = new Date().toISOString().slice(0, 10);
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
  const slot = (await admin('POST', '/api/timetable', { level: '9', day: dow, start_time: '04:00', end_time: '06:00', subject_id: fr, teacher_id: a.id })).body.slot;
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ تعويض', level: '9', subject_ids: [fr], start_date: '2026-09-01' })).body.student;
  const tb = await login('sub-b', 'secret1');
  const q = `/api/attendance?subject_id=${fr}&level=9&date=${day}`;
  assert.strictEqual((await tb('GET', q)).status, 403);
  // التعويض
  assert.strictEqual((await admin('POST', '/api/substitutions', { timetable_id: slot.id, date: dow === 6 ? '2000-01-02' : '2000-01-01', substitute_id: b.id })).status, 400);
  const sub = (await admin('POST', '/api/substitutions', { timetable_id: slot.id, date: day, substitute_id: b.id, note: 'غياب' })).body.substitution;
  assert.strictEqual(sub.substitute_name, 'وصفي المعوّض');
  const month = day.slice(0, 7);
  const pa = (await admin('GET', `/api/payroll/${a.id}?month=${month}`)).body.sessions.find((x) => x.date === day && x.timetable_id === slot.id);
  assert.deepStrictEqual([pa.status, pa.hours], ['replaced', 0]);
  const pb = (await admin('GET', `/api/payroll/${b.id}?month=${month}`)).body.sessions.find((x) => x.date === day && x.substitution_id === sub.id);
  assert.deepStrictEqual([pb.status, pb.hours], ['substitute', 2]);
  // المعوّض يرى الحصة ويسجّل الغيابات
  assert.strictEqual((await tb('GET', '/api/my-substitutions')).body.substitutions.length, 1);
  const list = (await tb('GET', q)).body.students;
  assert.ok(list.some((x) => x.id === st.id));
  assert.strictEqual((await tb('POST', '/api/attendance', { subject_id: fr, level: '9', date: day, absent_ids: [st.id] })).status, 200);
  // إلغاء التعويض
  assert.strictEqual((await admin('DELETE', `/api/substitutions/${sub.id}`)).status, 200);
  assert.strictEqual((await tb('GET', q)).status, 403);
});

test('product sale to an outside buyer with phone and a custom price', async () => {
  const admin = await login('admin', 'admin123');
  const pr = (await admin('POST', '/api/products', { name: 'كتاب اختبار', price: 30 })).body;
  const id = pr.product?.id || pr.id;
  assert.strictEqual((await admin('POST', '/api/product-sales', { product_id: id, buyer_name: 'زائر', buyer_phone: '29 000 111', unit_price: 25, qty: 2 })).status, 201);
  const sale = (await admin('GET', '/api/products')).body.sales.find((x) => x.buyer === 'زائر');
  assert.deepStrictEqual([sale.unit_price, sale.amount, sale.buyer_phone], [25, 50, '29 000 111']);
});

test('dictated note: AI fills the empty fields with allowed values only; disabled without a key', async () => {
  const admin = await login('admin', 'admin123');
  const cookie = await (async () => {
    const res = await call('POST', '/api/login', { username: 'admin', password: 'admin123' });
    return res.headers.get('set-cookie').split(';')[0];
  })();
  // دون مفتاح: الخاصية معطّلة
  assert.strictEqual((await admin('GET', '/api/meta')).body.ai_notes, false);
  assert.strictEqual((await admin('POST', '/api/ai/note-fill', { text: 'ممتاز' })).status, 503);
  let seen = null;
  const aiHandle = createHandler(pool, {
    adminPassword: 'admin123',
    fillNote: async (input) => {
      seen = input;
      return { content: 'تلميذ مجتهد لكنه كثير الكلام في القسم.', category: 'behavior', rating: 'good', behavior: 'hacked' };
    },
  });
  const ai = async (method, url, body) => {
    const res = await aiHandle(new Request('http://localhost' + url, {
      method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    }));
    return { status: res.status, body: await res.json() };
  };
  assert.strictEqual((await ai('GET', '/api/meta')).body.ai_notes, true);
  const opts = (vals) => vals.map((v) => ({ value: v, label: v }));
  const r = await ai('POST', '/api/ai/note-fill', {
    text: 'يخدم مليح أما يحكي برشا في القسم',
    fields: { category: opts(['level', 'behavior', 'general']), rating: [...opts(['excellent', 'good']), { value: 'evil', label: 'x' }], behavior: opts(['good', 'weak']), extra: opts(['a']) },
  });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body, { content: 'تلميذ مجتهد لكنه كثير الكلام في القسم.', category: 'behavior', rating: 'good' });
  // القيم غير المسموح بها لا تصل إلى النموذج
  assert.deepStrictEqual(Object.keys(seen.fields), ['category', 'rating', 'behavior']);
  assert.deepStrictEqual(seen.fields.rating.map((o) => o.value), ['excellent', 'good']);
  assert.strictEqual((await ai('POST', '/api/ai/note-fill', { text: '' })).status, 400);
  // الولي لا يستعمل الخاصية
  assert.strictEqual((await call('POST', '/api/ai/note-fill', { text: 'x' })).status, 401);
  // المدير يعطّل الخاصية للمعلمين ثم يفتحها
  await admin('POST', '/api/users', { role: 'teacher', username: 'voice-t', full_name: 'معلم المايك', password: 'secret1', subject_ids: [1] });
  const tc = (await call('POST', '/api/login', { username: 'voice-t', password: 'secret1' })).headers.get('set-cookie').split(';')[0];
  const tAi = async () => (await aiHandle(new Request('http://localhost/api/ai/note-fill', { method: 'POST', headers: { cookie: tc, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'ممتاز' }) }))).status;
  assert.strictEqual(await tAi(), 200);
  assert.strictEqual((await admin('PUT', '/api/role-features', { values: { teacher: { voice_notes: false } } })).status, 200);
  assert.strictEqual(await tAi(), 403);
  const me = (await call('GET', '/api/me', null, tc)).body.user;
  assert.strictEqual(me.features['teacher.voice_notes'], false);
  await admin('PUT', '/api/role-features', { values: {} });
  assert.strictEqual(await tAi(), 200);
});

test('voice messages: admin records a clip, sends it to a parent and to a whole level; only those parents can listen', async () => {
  const admin = await login('admin', 'admin123');
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'vp-a', full_name: 'ولي صوت', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'parent', username: 'vp-b', full_name: 'ولي آخر', password: 'secret1' });
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ الصوت', level: '8', parent_id: pa.id, subject_ids: [1] })).body.student;
  const audio = 'data:audio/webm;codecs=opus;base64,' + Buffer.from('fake-opus-bytes').toString('base64');
  assert.strictEqual((await admin('POST', '/api/voice-clips', { data: 'data:text/plain;base64,aGk=' })).status, 400);
  const clip = (await admin('POST', '/api/voice-clips', { data: audio, seconds: 12 })).body;
  // رسالة صوتية دون نص
  assert.strictEqual((await admin('POST', '/api/threads', { student_id: st.id, target: 'admin' })).status, 400);
  const th = (await admin('POST', '/api/threads', { student_id: st.id, target: 'admin', audio_id: clip.id })).status;
  assert.strictEqual(th, 201);
  const parentA = await login('vp-a', 'secret1');
  const parentB = await login('vp-b', 'secret1');
  const t = (await parentA('GET', '/api/threads')).body.threads.find((x) => x.student_id === st.id);
  const msgs = (await parentA('GET', `/api/threads/${t.id}`)).body.messages;
  assert.deepStrictEqual([msgs[0].audio_id, msgs[0].audio_seconds, msgs[0].body], [clip.id, 12, '🎤 رسالة صوتية']);
  // الاستماع
  const res = await handle(new Request(`http://localhost/api/voice-clips/${clip.id}`, { headers: { cookie: (await call('POST', '/api/login', { username: 'vp-a', password: 'secret1' })).headers.get('set-cookie').split(';')[0] } }));
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers.get('content-type'), 'audio/webm');
  assert.strictEqual(Buffer.from(await res.arrayBuffer()).toString(), 'fake-opus-bytes');
  assert.strictEqual((await parentB('GET', `/api/voice-clips/${clip.id}`)).status, 403);
  // تسجيل شخص آخر لا يُرسل
  const other = (await parentB('POST', '/api/voice-clips', { data: audio })).body;
  assert.strictEqual((await admin('POST', `/api/threads/${t.id}/messages`, { audio_id: other.id })).status, 400);
  // رسالة صوتية لكامل القسم
  const clip2 = (await admin('POST', '/api/voice-clips', { data: audio, seconds: 5 })).body;
  const g = await admin('POST', '/api/threads/group', { level: '8', title: 'تذكير', audio_id: clip2.id });
  assert.strictEqual(g.status, 201);
  const gt = (await parentA('GET', '/api/threads')).body.threads.find((x) => x.title === 'تذكير');
  assert.strictEqual((await parentA('GET', `/api/threads/${gt.id}`)).body.messages[0].audio_id, clip2.id);
});

test('game corner: admin-only question bank, server-side scoring, streaks, stars, badges and level leaderboard', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const math = meta.subjects[0].id;
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'game-p', full_name: 'ولي اللعب', password: 'secret1' })).body.user;
  const pb = (await admin('POST', '/api/users', { role: 'parent', username: 'game-q', full_name: 'ولي ثان', password: 'secret1' })).body.user;
  const s1 = (await admin('POST', '/api/students', { full_name: 'Yassine Gamer', level: '6', parent_id: pa.id, subject_ids: [math] })).body.student;
  const s2 = (await admin('POST', '/api/students', { full_name: 'Amira Rival', level: '6', parent_id: pb.id, subject_ids: [math] })).body.student;
  await admin('POST', '/api/users', { role: 'teacher', username: 'game-t', full_name: 'معلم', password: 'secret1', subject_ids: [math] });
  const teacher = await login('game-t', 'secret1');
  const parent = await login('game-p', 'secret1');
  const rival = await login('game-q', 'secret1');

  const mk = (b) => admin('POST', '/api/game/questions', { level: '6', subject_id: math, ...b });
  // الولي لا يدخل الأسئلة؛ المعلّم في موادّه فقط (له اختبار خاص)
  assert.strictEqual((await parent('POST', '/api/game/questions', { level: '6', kind: 'truefalse', prompt: 'x', data: { answer: true } })).status, 403);
  assert.strictEqual((await parent('GET', '/api/game/questions')).status, 403);
  assert.strictEqual((await mk({ kind: 'mcq', prompt: '2+2', data: { options: ['3', '4'], answer: 5 } })).status, 400);
  // كل سنة لوحدها: القسم إجباري
  assert.strictEqual((await admin('POST', '/api/game/questions', { kind: 'truefalse', prompt: 'x', data: { answer: true } })).status, 400);
  assert.strictEqual((await mk({ kind: 'order', prompt: 'رتّب', data: { items: ['أ', 'أ', 'ب'] } })).status, 400);
  const ids = [];
  ids.push((await mk({ kind: 'mcq', prompt: '2+2=?', data: { options: ['3', '4', '5'], answer: 1 }, points: 10, explanation: 'اثنان واثنان أربعة' })).body.question.id);
  ids.push((await mk({ kind: 'truefalse', prompt: 'الأرض كروية', data: { answer: true } })).body.question.id);
  ids.push((await mk({ kind: 'order', prompt: 'رتّب تصاعديًا', data: { items: ['1', '2', '3', '4'] } })).body.question.id);
  ids.push((await mk({ kind: 'match', prompt: 'اربط', data: { pairs: [['تونس', 'إفريقيا'], ['فرنسا', 'أوروبا'], ['اليابان', 'آسيا']] } })).body.question.id);
  assert.strictEqual((await admin('GET', '/api/game/questions?level=6')).body.questions.length >= 4, true);

  // الولي يلعب لابنه فقط
  assert.strictEqual((await parent('POST', '/api/game/sessions', { student_id: s2.id })).status, 404);
  // المعلّم يجرّب جولة في قسمه (لا تُحتسب في الترتيب)
  assert.strictEqual((await teacher('POST', '/api/game/sessions', { level: '6' })).body.preview, true);
  const hub0 = (await parent('GET', '/api/game/hub')).body;
  assert.strictEqual(hub0.student.id, s1.id);
  assert.strictEqual(hub0.total_questions, 4);
  const sess = (await parent('POST', '/api/game/sessions', { student_id: s1.id, subject_id: math })).body;
  assert.strictEqual(sess.total, 4);
  assert.strictEqual((await rival('GET', `/api/game/sessions/${sess.id}/next`)).status, 404);
  const right = (q) =>
    q.kind === 'mcq' ? (q.prompt === '3+3=?' ? 0 : 1) : q.kind === 'truefalse' ? true : q.kind === 'order' ? [0, 1, 2, 3] : [0, 1, 2];
  let last;
  for (let i = 0; i < 4; i++) {
    const n = (await parent('GET', `/api/game/sessions/${sess.id}/next`)).body;
    assert.strictEqual(n.index, i);
    // الإجابة لا تُرسل مع السؤال
    assert.ok(!('answer' in n.question) && !('data' in n.question));
    if (n.question.kind === 'mcq') assert.deepStrictEqual(n.question.options.map((o) => o.text).sort(), ['3', '4', '5']);
    // نفس السؤال عند إعادة الطلب
    assert.strictEqual((await parent('GET', `/api/game/sessions/${sess.id}/next`)).body.question.id, n.question.id);
    last = (await parent('POST', `/api/game/sessions/${sess.id}/answer`, { answer: right(n.question) })).body;
    assert.strictEqual(last.correct, true);
    assert.ok(last.points >= 10);
    assert.strictEqual(last.streak, i + 1);
    if (i === 2) assert.ok(last.bonus.streak > 0);
    // إجابة ثانية لنفس السؤال مرفوضة
    if (i < 3) assert.strictEqual((await parent('POST', `/api/game/sessions/${sess.id}/answer`, { answer: 1 })).status, 409);
  }
  assert.strictEqual(last.done, true);
  assert.deepStrictEqual([last.summary.correct, last.summary.total, last.summary.stars, last.summary.rank_week], [4, 4, 3, 1]);
  assert.deepStrictEqual(last.summary.new_badges.map((b) => b.key).sort(), ['champion', 'first_round', 'perfect'].sort());

  // السؤال المُجاب عنه صحيحًا لا يعود: لا أسئلة متبقّية في المادّة
  assert.strictEqual((await parent('POST', '/api/game/sessions', { student_id: s1.id, subject_id: math })).status, 400);
  // كل مادّة لوحدها: المادّة إجباريّة ومن موادّ التلميذ
  assert.strictEqual((await parent('POST', '/api/game/sessions', { student_id: s1.id })).status, 400);
  assert.notStrictEqual((await parent('POST', '/api/game/sessions', { student_id: s1.id, subject_id: meta.subjects[1].id })).status, 201);

  // أسئلة جديدة: الخطأ يعيد السؤال في جولة لاحقة بنصف النقاط، ثم دون نقاط
  ids.push((await mk({ kind: 'mcq', prompt: '3+3=?', data: { options: ['6', '7'], answer: 0 }, points: 10 })).body.question.id);
  ids.push((await mk({ kind: 'order', prompt: 'رتّب الحروف', data: { items: ['أ', 'ب', 'ج', 'د'] }, points: 10 })).body.question.id);
  const play = async (answerOf) => {
    const ss = (await parent('POST', '/api/game/sessions', { student_id: s1.id, subject_id: math })).body;
    const out = [];
    for (let i = 0; i < ss.total; i++) {
      const n = (await parent('GET', `/api/game/sessions/${ss.id}/next`)).body;
      const r = (await parent('POST', `/api/game/sessions/${ss.id}/answer`, { answer: answerOf(n.question) })).body;
      out.push({ kind: n.question.kind, ...r });
    }
    return out;
  };
  const wrongAns = (q) => (q.kind === 'order' ? [0, 1, 3, 2] : 1);
  const r2 = await play(wrongAns);
  assert.strictEqual(r2.length, 2);
  for (const r of r2) {
    assert.strictEqual(r.correct, false);
    assert.strictEqual(r.points, 0);
    assert.strictEqual(r.bonus.retry, null);
    if (r.kind === 'order') assert.strictEqual(r.partial, 0.5);
    if (r.kind === 'mcq') assert.strictEqual(r.reveal.answer, 0);
  }
  // محاولة ثانية: الصحيح = نصف النقاط دون مكافأة، الخطأ = يعود مرّة أخرى
  const r3 = await play((q) => (q.kind === 'mcq' ? 0 : [1, 0, 2, 3]));
  assert.strictEqual(r3.length, 2);
  const m3 = r3.find((r) => r.kind === 'mcq');
  assert.deepStrictEqual([m3.correct, m3.points, m3.bonus.retry, m3.bonus.speed], [true, 5, 'half', 0]);
  const o3 = r3.find((r) => r.kind === 'order');
  assert.deepStrictEqual([o3.correct, o3.points, o3.bonus.retry], [false, 0, 'half']);
  // محاولة ثالثة: صحيح لكن دون نقاط
  const r4 = await play(() => [0, 1, 2, 3]);
  assert.deepStrictEqual(r4.map((r) => [r.kind, r.correct, r.points, r.bonus.retry]), [['order', true, 0, 'none']]);

  // الترتيب في القسم + جولة تجريبية للإدارة لا تُحتسب
  const sr = (await rival('POST', '/api/game/sessions', { student_id: s2.id, subject_id: math })).body;
  const n1 = (await rival('GET', `/api/game/sessions/${sr.id}/next`)).body;
  await rival('POST', `/api/game/sessions/${sr.id}/answer`, { answer: right(n1.question) });
  const hub = (await parent('GET', '/api/game/hub')).body;
  assert.deepStrictEqual(hub.leaderboard.week.map((r) => [r.name, r.me]), [['Yassine G.', true], ['Amira R.', false]]);
  // ترتيب لكل مادّة + ترتيب عامّ
  assert.deepStrictEqual(hub.leaderboard.by_subject[math].all.map((r) => r.name), ['Yassine G.', 'Amira R.']);
  assert.deepStrictEqual(hub.subjects.map((x) => [x.id, x.total, x.done, x.remaining]), [[math, 6, 6, 0]]);
  assert.strictEqual(hub.stats.rounds, 4);
  // إحصائيات: الإدارة كاملة، المعلّم في موادّه وأقسامه
  const st = (await admin('GET', '/api/game/stats?level=6')).body;
  const ys = st.students.find((x) => x.id === s1.id);
  assert.deepStrictEqual([st.total, ys.done, ys.pending_wrong, ys.rounds], [6, 6, 0, 4]);
  assert.strictEqual(st.students.find((x) => x.id === s2.id).done, 1);
  assert.strictEqual((await teacher('GET', `/api/game/stats?level=6&subject_id=${math}`)).status, 200);
  assert.strictEqual((await teacher('GET', `/api/game/stats?level=6&subject_id=${meta.subjects[1].id}`)).status, 403);
  assert.strictEqual((await parent('GET', '/api/game/stats?level=6')).status, 403);
  assert.ok(hub.badges.find((b) => b.key === 'perfect').earned);
  const prev = (await admin('POST', '/api/game/sessions', { level: '6' })).body;
  assert.strictEqual(prev.preview, true);
  const pn = (await admin('GET', `/api/game/sessions/${prev.id}/next`)).body;
  await admin('POST', `/api/game/sessions/${prev.id}/answer`, { answer: right(pn.question) });
  const ah = (await admin('GET', '/api/game/hub?level=6')).body;
  assert.strictEqual(ah.leaderboard.all.length, 2);
  // سؤال مستعمل يُؤرشف ولا يُحذف
  assert.deepStrictEqual((await admin('DELETE', `/api/game/questions/${ids[0]}`)).body, { archived: true });
  // المدير يوقف الخاصية للأولياء
  await admin('PUT', '/api/role-features', { values: { parent: { game: false } } });
  assert.strictEqual((await parent('GET', '/api/game/hub')).status, 403);
  await admin('PUT', '/api/role-features', { values: {} });
});

test('a session saved twice (old + new version overlapping) is counted once in teacher pay', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const sid = meta.subjects[0].id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'dup-t', full_name: 'معلم مكرّر', password: 'secret1', hourly_rate: 10, subject_ids: [sid] })).body.user;
  const month = new Date().toISOString().slice(0, 7);
  // نسختان من نفس الحصة كل أربعاء: واحدة من أول الشهر (حالية) وأخرى قديمة مغلقة بعد أسبوع
  await pool.query(
    `INSERT INTO timetable (level, day, start_time, end_time, subject_id, teacher_id, valid_from, valid_to) VALUES
     ('9', 3, '05:00', '07:00', $1, $2, $3, NULL), ('9', 3, '05:00', '07:00', $1, $2, $3, ($3::date + 27))`,
    [sid, t.id, `${month}-01`]
  );
  const pay = (await admin('GET', `/api/payroll/${t.id}?month=${month}`)).body;
  const days = pay.sessions.filter((x) => x.start_time === '05:00').map((x) => x.date);
  assert.strictEqual(new Set(days).size, days.length);
  assert.ok(days.length >= 4);
});

test('no clashes: a teacher never has two sessions at once, a level never has two subjects at once (also in special periods and substitutions)', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const fit = (lv) => meta.subjects.filter((x) => !x.levels || x.levels.includes(lv));
  const [s1, s2] = fit('8');
  const ta = (await admin('POST', '/api/users', { role: 'teacher', username: 'clash-a', full_name: 'مدرّس أ', password: 'secret1', subject_ids: [s1.id] })).body.user;
  const tb = (await admin('POST', '/api/users', { role: 'teacher', username: 'clash-b', full_name: 'مدرّس ب', password: 'secret1', subject_ids: [s2.id] })).body.user;
  const slot = (b) => admin('POST', '/api/timetable', { day: 6, ...b });
  const first = await slot({ level: '8', start_time: '01:00', end_time: '02:00', subject_id: s1.id, teacher_id: ta.id });
  assert.strictEqual(first.status, 201);
  // نفس القسم، مادة أخرى في وقت متداخل: مرفوض
  const lv = await slot({ level: '8', start_time: '01:30', end_time: '02:30', subject_id: s2.id, teacher_id: tb.id });
  assert.strictEqual(lv.status, 409);
  assert.match(lv.body.error, /الثامنة/);
  // نفس المدرّس في قسم آخر في نفس الوقت: مرفوض
  assert.strictEqual((await slot({ level: '9', start_time: '01:00', end_time: '02:00', subject_id: fit('9')[0].id, teacher_id: ta.id })).status, 409);
  // بعد انتهاء الحصة مباشرة: مقبول
  assert.strictEqual((await slot({ level: '8', start_time: '02:00', end_time: '03:00', subject_id: s2.id, teacher_id: tb.id })).status, 201);
  // فوجان مختلفان من نفس القسم: مقبول
  const g1 = await slot({ level: '7', group_name: 'أ', start_time: '01:00', end_time: '02:00', subject_id: fit('7')[0].id });
  const g2 = await slot({ level: '7', group_name: 'ب', start_time: '01:00', end_time: '02:00', subject_id: fit('7')[1].id });
  assert.deepStrictEqual([g1.status, g2.status], [201, 201]);
  assert.strictEqual((await slot({ level: '7', start_time: '01:30', end_time: '02:30', subject_id: fit('7')[2].id })).status, 409);
  // التعويض: المعوّض مشغول في نفس التوقيت
  const tc = (await admin('POST', '/api/users', { role: 'teacher', username: 'clash-c', full_name: 'مدرّس ج', password: 'secret1', subject_ids: [fit('9')[0].id] })).body.user;
  await slot({ level: '9', start_time: '01:00', end_time: '02:00', subject_id: fit('9')[0].id, teacher_id: tc.id });
  const sat = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((6 - (d.getUTCDay() || 7) + 7) % 7)); return d.toISOString().slice(0, 10); })();
  const r = await admin('POST', '/api/substitutions', { timetable_id: first.body.slot.id, date: sat, substitute_id: tc.id });
  assert.strictEqual(r.status, 409);
  assert.strictEqual((await admin('POST', '/api/substitutions', { timetable_id: first.body.slot.id, date: sat, substitute_id: tb.id })).status, 201);
  // الفترات الخاصة
  const base = (await admin('GET', '/api/periods')).body;
  const per = (sessions) => admin('PUT', '/api/periods', { rest_days: base.rest_days, periods: [...base.periods, { kind: 'exams', title: 'تجربة', from: '2027-01-04', to: '2027-01-05', sessions }] });
  const s = (b) => ({ date: '2027-01-04', start: '09:00', end: '10:00', level: '8', subject_id: s1.id, subject_name: 'م', ...b });
  assert.strictEqual((await per([s({ teacher_id: ta.id }), s({ level: '9', teacher_id: ta.id, start: '09:30', end: '10:30' })])).status, 409);
  assert.strictEqual((await per([s({}), s({ start: '09:30', end: '10:30', subject_id: s2.id })])).status, 409);
  assert.strictEqual((await per([s({ teacher_id: ta.id }), s({ level: '9', teacher_id: tb.id })])).status, 200);
  await admin('PUT', '/api/periods', base);
});

test('voice evaluation on a note, and one person with two accounts (admin ↔ teacher) switching roles', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const sid = meta.subjects.find((x) => !x.levels || x.levels.includes('7')).id;
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'vn-p', full_name: 'ولي التقييم', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'parent', username: 'vn-q', full_name: 'ولي آخر', password: 'secret1' });
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ التقييم الصوتي', level: '7', parent_id: pa.id, subject_ids: [sid] })).body.student;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'vn-t', full_name: 'علاء المعلّم', password: 'secret1', subject_ids: [sid] })).body.user;
  // المشرف العام يربط حسابه بحسابه كمعلّم
  const teacherSelf = await login('vn-t', 'secret1');
  assert.strictEqual((await teacherSelf('PUT', '/api/me/switch-link', { user_id: 1 })).status, 403);
  assert.strictEqual((await admin('PUT', '/api/me/switch-link', { user_id: pa.id })).status, 400);
  assert.strictEqual((await admin('PUT', '/api/me/switch-link', { user_id: t.id })).body.switch_to.id, t.id);
  assert.strictEqual((await admin('GET', '/api/me')).body.user.switch_to.role, 'teacher');
  assert.strictEqual((await teacherSelf('GET', '/api/me')).body.user.switch_to.role, 'admin');
  // التبديل: نفس الجلسة تصبح جلسة المعلّم
  const res = await call('POST', '/api/login', { username: 'admin', password: 'admin123' });
  let cookie = res.headers.get('set-cookie').split(';')[0];
  const sw = await handle(new Request('http://localhost/api/me/switch', { method: 'POST', headers: { cookie } }));
  assert.strictEqual(sw.status, 200);
  const old = cookie;
  cookie = sw.headers.get('set-cookie').split(';')[0];
  assert.notStrictEqual(cookie, old);
  assert.strictEqual((await call('GET', '/api/me', null, old)).status, 401);
  const asTeacher = (m, u, b) => call(m, u, b, cookie);
  assert.strictEqual((await asTeacher('GET', '/api/me')).body.user.id, t.id);
  // تقييم صوتي من المعلّم (دون نص)
  const audio = 'data:audio/webm;base64,' + Buffer.from('voice-eval').toString('base64');
  const clip = (await asTeacher('POST', '/api/voice-clips', { data: audio, seconds: 8 })).body;
  assert.strictEqual((await asTeacher('POST', `/api/students/${st.id}/notes`, { subject_id: sid, category: 'level' })).status, 400);
  assert.strictEqual((await asTeacher('POST', `/api/students/${st.id}/notes`, { subject_id: sid, category: 'level', audio_id: clip.id })).status, 201);
  const file = (await admin('GET', `/api/students/${st.id}`)).body;
  const note = file.notes.find((n) => n.audio_id === clip.id);
  assert.deepStrictEqual([note.author_name, note.author_role, note.audio_seconds], ['علاء المعلّم', 'teacher', 8]);
  // الولي يسمعه، ولي آخر لا
  const parent = await login('vn-p', 'secret1');
  const other = await login('vn-q', 'secret1');
  assert.strictEqual((await other('GET', `/api/voice-clips/${clip.id}`)).status, 403);
  const pc = (await call('POST', '/api/login', { username: 'vn-p', password: 'secret1' })).headers.get('set-cookie').split(';')[0];
  const listen = await handle(new Request(`http://localhost/api/voice-clips/${clip.id}`, { headers: { cookie: pc } }));
  assert.strictEqual(listen.status, 200);
  assert.ok((await parent('GET', `/api/students/${st.id}`)).body.notes.some((n) => n.audio_id === clip.id));
  // الرجوع إلى حساب الإدارة ثم إلغاء الربط
  const back = await handle(new Request('http://localhost/api/me/switch', { method: 'POST', headers: { cookie } }));
  assert.strictEqual((await back.json()).user.id, 1);
  await admin('PUT', '/api/me/switch-link', { user_id: null });
  assert.strictEqual((await admin('GET', '/api/me')).body.user.switch_to, null);
  assert.strictEqual((await teacherSelf('POST', '/api/me/switch')).status, 404);
});

test('live parents poll: admin creates it, parents vote anonymously without an account (one vote per device, can edit), live results', async () => {
  const admin = await login('admin', 'admin123');
  const list0 = (await admin('GET', '/api/polls')).body;
  assert.strictEqual(list0.defaults.length, 9);
  assert.deepStrictEqual(list0.scale.map((s) => s.label), ['ممتاز', 'جيد', 'متوسط', 'دون المتوسط', 'ضعيف']);
  await admin('POST', '/api/users', { role: 'teacher', username: 'poll-t', full_name: 'م', password: 'secret1' });
  assert.strictEqual((await (await login('poll-t', 'secret1'))('POST', '/api/polls', { title: 'x', criteria: ['a'] })).status, 403);
  const { poll } = (await admin('POST', '/api/polls', { title: 'اجتماع الإعدادي', criteria: 'الفرنسية\nالعربية\nمركز فيد إجمالًا' })).body;
  assert.match(poll.code, /^\d{6}$/);
  // الولي: دون حساب
  const pub = await call('GET', `/api/public/polls/${poll.code}`);
  assert.deepStrictEqual(pub.body.poll.criteria, ['الفرنسية', 'العربية', 'مركز فيد إجمالًا']);
  const dev = (n) => 'device' + String(n).padStart(12, '0');
  assert.strictEqual((await call('POST', `/api/public/polls/${poll.code}/vote`, { device: 'x', answers: { 0: 'excellent' } })).status, 400);
  assert.strictEqual((await call('POST', `/api/public/polls/${poll.code}/vote`, { device: dev(1), answers: { 0: 'super' } })).status, 400);
  assert.strictEqual((await call('POST', `/api/public/polls/${poll.code}/vote`, { device: dev(1), answers: {} })).status, 400);
  assert.strictEqual((await call('POST', `/api/public/polls/${poll.code}/vote`, { device: dev(1), answers: { 0: 'excellent', 1: 'very_good', 2: 'very_good' }, comment: 'شكرًا' })).status, 201);
  assert.strictEqual((await call('POST', `/api/public/polls/${poll.code}/vote`, { device: dev(2), answers: { 0: 'weak', 2: 'excellent' } })).status, 201);
  // نفس الجهاز يعدّل تقييمه (لا صوت ثانٍ)
  const again = await call('POST', `/api/public/polls/${poll.code}/vote`, { device: dev(2), answers: { 0: 'average', 2: 'excellent' } });
  assert.deepStrictEqual([again.status, again.body.updated], [200, true]);
  const r = (await admin('GET', `/api/polls/${poll.id}/results`)).body;
  assert.strictEqual(r.votes, 2);
  assert.deepStrictEqual([r.criteria[0].n, r.criteria[0].avg, r.criteria[0].counts.average, r.criteria[0].satisfied], [2, 4, 1, 50]);
  assert.deepStrictEqual([r.criteria[1].n, r.criteria[1].satisfied], [1, 100]);
  assert.strictEqual(r.comments[0].text, 'شكرًا');
  assert.ok(!JSON.stringify(r).includes(dev(1)));
  // النتائج للإدارة فقط
  assert.strictEqual((await call('GET', `/api/polls/${poll.id}/results`)).status, 401);
  // إغلاق التصويت
  await admin('PATCH', `/api/polls/${poll.id}`, { active: false });
  assert.strictEqual((await call('POST', `/api/public/polls/${poll.code}/vote`, { device: dev(3), answers: { 0: 'very_good' } })).status, 409);
  assert.strictEqual((await call('GET', '/api/public/polls/999999')).status, 404);
});

test('public exams: admin builds an exam, anyone takes it by link with name/surname/age, scored on the server, attempts listed for the admin', async () => {
  const admin = await login('admin', 'admin123');
  await admin('POST', '/api/users', { role: 'teacher', username: 'exam-t', full_name: 'م', password: 'secret1' });
  const teacher = await login('exam-t', 'secret1');
  const body = {
    title: 'امتحان تجريبي', intro: 'سؤالان', show_feedback: false,
    sections: [{ title: 'الاسم والفعل', advice: 'راجع علامات الاسم' }, { title: 'القراءة', passage: 'ذهب سامي إلى الحديقة.' }],
    questions: [
      { sec: 0, prompt: 'ما نوع هذه الكلمة؟', word: 'الشَّمْسُ', options: ['اسم', 'فعل', 'حرف'], answer: 0, why: 'تقبل ال' },
      { sec: 0, prompt: 'ما نوع هذه الكلمة؟', word: 'يَرْكُضُ', options: ['اسم', 'فعل', 'حرف'], answer: 1 },
      { sec: 1, prompt: 'إلى أين ذهب سامي؟', options: ['المدرسة', 'الحديقة'], answer: 1 },
    ],
  };
  assert.strictEqual((await teacher('POST', '/api/exams', body)).status, 403);
  assert.strictEqual((await admin('POST', '/api/exams', { ...body, questions: [{ sec: 5, prompt: 'x', options: ['a', 'b'], answer: 0 }] })).status, 400);
  assert.strictEqual((await admin('POST', '/api/exams', { ...body, questions: [{ sec: 0, prompt: 'x', options: ['a', 'a'], answer: 0 }] })).status, 400);
  const { exam } = (await admin('POST', '/api/exams', body)).body;
  assert.match(exam.code, /^\d{6}$/);
  // العموم: دون حساب، ودون الأجوبة إذا كان التصحيح الفوريّ مغلقًا
  const pub = (await call('GET', `/api/public/exams/${exam.code}`)).body.exam;
  assert.strictEqual(pub.questions.length, 3);
  assert.ok(!('answer' in pub.questions[0]));
  assert.strictEqual((await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'سامي', last_name: '', age: 9, answers: {} })).status, 400);
  assert.strictEqual((await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'سامي', last_name: 'بن علي', age: 'x', answers: {} })).status, 400);
  const r = await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'سامي', last_name: 'بن علي', age: 9, answers: { 0: 0, 1: 2, 2: 1 } });
  assert.strictEqual(r.status, 201);
  assert.deepStrictEqual([r.body.total, r.body.correct, r.body.count, r.body.grade], [67, 2, 3, 'جيّد']);
  assert.deepStrictEqual(r.body.skills.map((s) => [s.t, s.pct]), [['الاسم والفعل', 50], ['القراءة', 100]]);
  // الإدارة ترى المحاولة بتفاصيلها
  const { attempts } = (await admin('GET', `/api/exams/${exam.id}/attempts`)).body;
  assert.strictEqual(attempts.length, 1);
  assert.deepStrictEqual([attempts[0].first_name, attempts[0].age, attempts[0].answers[1].ok, attempts[0].answers[1].c, attempts[0].answers[1].a], ['سامي', 9, false, 'حرف', 'فعل']);
  assert.strictEqual((await call('GET', `/api/exams/${exam.id}/attempts`)).status, 401);
  assert.strictEqual((await admin('GET', '/api/exams')).body.exams.find((x) => x.id === exam.id).attempts, 1);
  // التصحيح الفوريّ: الأجوبة تُرسل للعرض فقط
  await admin('PUT', `/api/exams/${exam.id}`, { ...body, show_feedback: true });
  assert.strictEqual((await call('GET', `/api/public/exams/${exam.code}`)).body.exam.questions[0].answer, 0);
  // إغلاق الامتحان
  await admin('PATCH', `/api/exams/${exam.id}`, { active: false });
  assert.strictEqual((await call('GET', `/api/public/exams/${exam.code}`)).body.exam.active, false);
  assert.strictEqual((await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'أ', last_name: 'ب', age: 10, answers: {} })).status, 409);
  assert.strictEqual((await admin('DELETE', `/api/exam-attempts/${attempts[0].id}`)).status, 200);
});

test('public exams: time limit, score-only result (no correction shown) and name/surname without age', async () => {
  const admin = await login('admin', 'admin123');
  const body = {
    title: 'مسابقة', sections: [{ title: 'م1' }, { title: 'م2' }], show_feedback: true, score_only: true, ask_age: false, time_limit: 20,
    questions: [
      { sec: 0, prompt: 'س1', options: ['أ', 'ب', 'ج', 'د'], answer: 2 },
      { sec: 1, prompt: 'س2', options: ['أ', 'ب', 'ج', 'د'], answer: 0 },
    ],
  };
  assert.strictEqual((await admin('POST', '/api/exams', { ...body, time_limit: 0 })).status, 400);
  assert.strictEqual((await admin('POST', '/api/exams', { ...body, time_limit: 'x' })).status, 400);
  const { exam } = (await admin('POST', '/api/exams', body)).body;
  // «العلامة فقط» يُلغي التصحيح الفوريّ: الأجوبة لا تصل للمتصفّح
  assert.deepStrictEqual([exam.time_limit, exam.score_only, exam.ask_age, exam.show_feedback], [20, true, false, false]);
  const pub = (await call('GET', `/api/public/exams/${exam.code}`)).body.exam;
  assert.deepStrictEqual([pub.time_limit, pub.score_only, pub.ask_age], [20, true, false]);
  assert.ok(!('answer' in pub.questions[0]));
  assert.strictEqual((await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'سامي', last_name: '', answers: {} })).status, 400);
  // دون عمر، وانتهى الوقت: يرى عدد أجوبته الصحيحة فقط
  const r = await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'سامي', last_name: 'بن علي', answers: { 0: 2 }, timed_out: true });
  assert.strictEqual(r.status, 201);
  assert.deepStrictEqual(Object.keys(r.body).sort(), ['correct', 'count', 'id']);
  assert.deepStrictEqual([r.body.correct, r.body.count], [1, 2]);
  const a = (await admin('GET', `/api/exams/${exam.id}/attempts`)).body.attempts[0];
  assert.deepStrictEqual([a.age, a.timed_out, a.correct, a.total, a.answers[1].ok], [null, true, 1, 50, false]);
  // امتحان يطلب العمر: يبقى إجباريًا
  await admin('PUT', `/api/exams/${exam.id}`, { ...body, ask_age: true, time_limit: null });
  assert.strictEqual((await call('POST', `/api/public/exams/${exam.code}/submit`, { first_name: 'أ', last_name: 'ب', answers: {} })).status, 400);
  assert.strictEqual((await admin('GET', '/api/exams')).body.exams.find((x) => x.id === exam.id).time_limit, null);
  // نقاط المخيّم إلى جانب الكويز، ومشارك دون كويز
  assert.strictEqual((await admin('PUT', `/api/exam-attempts/${a.id}/extra`, { prayer: 15 })).status, 400);
  assert.strictEqual((await call('PUT', `/api/exam-attempts/${a.id}/extra`, { prayer: 3 })).status, 401);
  assert.deepStrictEqual((await admin('PUT', `/api/exam-attempts/${a.id}/extra`, { prayer: 12, adhkar: 5, majalis: 3, speech: 24, junk: 9 })).body.attempt.extra, { prayer: 12, adhkar: 5, majalis: 3, speech: 24 });
  assert.strictEqual((await admin('POST', `/api/exams/${exam.id}/participants`, { first_name: 'ليلى', last_name: '' })).status, 400);
  assert.strictEqual((await admin('POST', `/api/exams/${exam.id}/participants`, { first_name: 'ليلى', last_name: 'ب' })).status, 201);
  const all2 = (await admin('GET', `/api/exams/${exam.id}/attempts`)).body.attempts;
  assert.deepStrictEqual(all2.map((x) => [x.first_name, x.correct, x.q_count, x.extra]), [['ليلى', 0, 2, {}], ['سامي', 1, 2, { prayer: 12, adhkar: 5, majalis: 3, speech: 24 }]]);
});

test('past dues for teachers (months before the app): added by hours or amount, owed by the center until paid, shown with fixed expenses and in the forecast', async () => {
  const admin = await login('admin', 'admin123');
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'past-t', full_name: 'مدرّس سبتمبر', password: 'secret1', hourly_rate: 12 })).body.user;
  const now = new Date().toISOString().slice(0, 7);
  const [y, m] = now.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const teacher = await login('past-t', 'secret1');
  assert.strictEqual((await teacher('POST', `/api/payroll/${t.id}/past-dues`, { month: prev, amount: 50 })).status, 403);
  assert.strictEqual((await admin('POST', `/api/payroll/${t.id}/past-dues`, { month: next, amount: 50 })).status, 400);
  assert.strictEqual((await admin('POST', `/api/payroll/${t.id}/past-dues`, { month: prev })).status, 400);
  // 20 ساعة × 12 = 240، ثمّ 60 بالمبلغ
  assert.strictEqual((await admin('POST', `/api/payroll/${t.id}/past-dues`, { month: prev, hours: 20, note: 'ساعات قبل التطبيقة' })).body.past_due.amount, 240);
  const extra = (await admin('POST', `/api/payroll/${t.id}/past-dues`, { month: prev, amount: '60' })).body.past_due;
  const pm = (await admin('GET', `/api/payroll/${t.id}?month=${prev}`)).body;
  assert.deepStrictEqual([pm.due, pm.past_total, pm.past_dues.length, pm.remaining], [300, 300, 2, 300]);
  // المتخلّد بذمّة الإدارة + الربح المتوقّع + التنبيهات
  let ar = (await admin('GET', '/api/teacher-arrears')).body;
  const mine = ar.items.find((x) => x.teacher_id === t.id);
  assert.deepStrictEqual([mine.month, mine.remaining], [prev, 300]);
  const fc = (await admin('GET', '/api/board/forecast')).body;
  assert.ok(fc.arrears_left >= 300);
  assert.ok(fc.arrears_items.some((x) => x.teacher_id === t.id));
  const al = (await admin('GET', '/api/alerts')).body;
  assert.ok(JSON.stringify(al).includes('أجور مدرّسي الدعم متخلّدة'));
  // خلاص جزئي ثمّ كامل
  await admin('POST', `/api/payroll/${t.id}/payments`, { month: prev, amount: 100, kind: 'advance' });
  ar = (await admin('GET', '/api/teacher-arrears')).body;
  assert.strictEqual(ar.items.find((x) => x.teacher_id === t.id).remaining, 200);
  await admin('DELETE', `/api/payroll/past-dues/${extra.id}`);
  await admin('POST', `/api/payroll/${t.id}/payments`, { month: prev, amount: 140, kind: 'full' });
  ar = (await admin('GET', '/api/teacher-arrears')).body;
  assert.ok(!ar.items.some((x) => x.teacher_id === t.id));
  // المدرّس يرى المستحق في سنته
  const yr = (await teacher('GET', `/api/payroll/${t.id}/year`)).body;
  const row = yr.months.find((x) => x.month === prev);
  if (row) assert.deepStrictEqual([row.due, row.paid, row.remaining], [240, 240, 0]);
});

test('every teacher can add game questions for their own subjects and levels, and edit only their own', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const fit = meta.subjects.filter((x) => !x.levels || x.levels.includes('9'));
  const [s1, s2] = fit;
  await admin('POST', '/api/users', { role: 'teacher', username: 'gq-a', full_name: 'أستاذة أ', password: 'secret1', subject_ids: [s1.id] });
  await admin('POST', '/api/users', { role: 'teacher', username: 'gq-b', full_name: 'أستاذ ب', password: 'secret1', subject_ids: [s1.id, s2.id] });
  const ta = await login('gq-a', 'secret1');
  const tb = await login('gq-b', 'secret1');
  const q = (b) => ({ level: '9', kind: 'truefalse', prompt: 'سؤال', data: { answer: true }, ...b });
  // مادة ليست له، أو دون مادة
  assert.strictEqual((await ta('POST', '/api/game/questions', q({ subject_id: s2.id }))).status, 403);
  assert.strictEqual((await ta('POST', '/api/game/questions', q({}))).status, 400);
  const mine = (await ta('POST', '/api/game/questions', q({ subject_id: s1.id, prompt: 'سؤال الأستاذة أ' }))).body.question;
  assert.strictEqual(mine.mine, true);
  // زميله يراه (نفس المادة) لكن لا يعدّله ولا يحذفه
  const seen = (await tb('GET', '/api/game/questions?level=9')).body.questions.find((x) => x.id === mine.id);
  assert.deepStrictEqual([!!seen, seen.mine, seen.author_name], [true, false, 'أستاذة أ']);
  assert.strictEqual((await tb('PUT', `/api/game/questions/${mine.id}`, q({ subject_id: s1.id }))).status, 403);
  assert.strictEqual((await tb('DELETE', `/api/game/questions/${mine.id}`)).status, 403);
  // صاحبه يعدّله؛ الإدارة تعدّل الكل
  assert.strictEqual((await ta('PUT', `/api/game/questions/${mine.id}`, q({ subject_id: s1.id, prompt: 'معدّل' }))).body.question.prompt, 'معدّل');
  assert.strictEqual((await admin('PUT', `/api/game/questions/${mine.id}`, q({ subject_id: s1.id, prompt: 'من الإدارة' }))).status, 200);
  // لوحة المعلّم: أقسامه فقط، وتجربة جولة في قسمه
  const hub = (await ta('GET', '/api/game/hub')).body;
  assert.strictEqual(hub.teacher, true);
  assert.ok(hub.levels.some((l) => l.code === '9'));
  assert.strictEqual((await ta('POST', '/api/game/sessions', { level: '9' })).status, 201);
  // المدير يوقف الخاصية للمعلّمين
  await admin('PUT', '/api/role-features', { values: { teacher: { game: false } } });
  assert.strictEqual((await ta('GET', '/api/game/questions')).status, 403);
  await admin('PUT', '/api/role-features', { values: {} });
  assert.strictEqual((await ta('DELETE', `/api/game/questions/${mine.id}`)).status, 200);
});

test('room booking at Dar Oguz: hidden until the director enables it, prices per room, one live booking per room', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const pu = (await admin('POST', '/api/users', { role: 'parent', username: 'stay-p', full_name: 'ولي الحجز', password: 'secret1' })).body.user;
  const qu = (await admin('POST', '/api/users', { role: 'parent', username: 'stay-q', full_name: 'ولي ثان', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'parent', username: 'stay-r', full_name: 'ولي دون تلميذ', password: 'secret1' });
  for (const [n, pid] of [['Stay Kid', pu.id], ['Stay Kid2', qu.id]]) await admin('POST', '/api/students', { full_name: n, level: '7', parent_id: pid, subject_ids: [meta.subjects[0].id] });
  await admin('POST', '/api/users', { role: 'teacher', username: 'stay-t', full_name: 'مدرّس الحجز', password: 'secret1', subject_ids: [meta.subjects[0].id] });
  const p = await login('stay-p', 'secret1');
  const q = await login('stay-q', 'secret1');
  const r0 = await login('stay-r', 'secret1');
  const t = await login('stay-t', 'secret1');
  const anon = (m, path, b) => call(m, path, b);

  // 17 غرفة وجناح من ملف التوزيع، بالصور
  const a0 = (await admin('GET', '/api/stay')).body;
  assert.strictEqual(a0.rooms.length, 17);
  assert.strictEqual(a0.rooms.filter((r) => r.kind === 'suite').length, 5);
  assert.strictEqual(a0.settings.enabled, false);
  assert.ok(a0.rooms.every((r) => r.photos.length >= 3));
  // جولة 360° من موقع دار أوغوز (Rimel 4 دون جولة)
  assert.deepStrictEqual(a0.rooms.find((r) => r.slug === 'oguz-2').tour.map((x) => x.name), ['الغرفة', 'الشرفة', 'بيت الماء']);
  assert.strictEqual(a0.rooms.find((r) => r.slug === 'rimel-4').tour.length, 0);
  const rimel6 = a0.rooms.find((r) => r.slug === 'rimel-6');
  assert.deepStrictEqual([rimel6.adults, rimel6.children, rimel6.floor], [2, 2, '1']);

  // مخفيّة عن الأولياء حتى التفعيل
  assert.strictEqual((await p('GET', '/api/stay')).status, 403);
  assert.strictEqual((await p('GET', '/api/me')).body.user.stay_enabled, false);
  assert.strictEqual((await p('PUT', '/api/stay/settings', { enabled: true })).status, 403);
  assert.strictEqual((await admin('PUT', '/api/stay/settings', { enabled: true, info: 'من 1 إلى 3 أوت' })).status, 200);
  assert.strictEqual(!!(await p('GET', '/api/me')).body.user.stay_enabled, true);
  // حسب اختيار المدير: أولياء الدعم والتربوي افتراضيًا، لا المدرّسون ولا العموم
  assert.strictEqual((await r0('GET', '/api/me')).body.user.stay_enabled, false);
  assert.strictEqual((await t('GET', '/api/stay')).status, 403);
  assert.strictEqual((await anon('GET', '/api/public/stay')).status, 403);
  assert.strictEqual((await admin('PUT', '/api/stay/settings', { audience: [] })).status, 400);
  assert.deepStrictEqual((await admin('PUT', '/api/stay/settings', { audience: ['support', 'teachers', 'public', 'x'] })).body.settings.audience, ['support', 'teachers', 'public']);
  assert.strictEqual(!!(await t('GET', '/api/me')).body.user.stay_enabled, true);
  // أسعار موقع دار أوغوز لا تظهر
  assert.ok(!('site_price' in (await admin('GET', '/api/stay')).body.rooms[0]));

  // الحجز بعد إعلان السعر فقط
  assert.strictEqual((await p('POST', '/api/stay/bookings', { room_id: rimel6.id, adults: 2, children: 1 })).status, 400);
  assert.strictEqual((await p('PUT', `/api/stay/rooms/${rimel6.id}`, { price: 300 })).status, 403);
  assert.strictEqual((await admin('PUT', `/api/stay/rooms/${rimel6.id}`, { price: 320 })).body.room.price, 320);
  // الطاقة: 2 كبار + 2 أطفال
  assert.strictEqual((await p('POST', '/api/stay/bookings', { room_id: rimel6.id, adults: 3, children: 0 })).status, 400);
  assert.strictEqual((await p('POST', '/api/stay/bookings', { room_id: rimel6.id, adults: 2, children: 3 })).status, 400);
  const b = (await p('POST', '/api/stay/bookings', { room_id: rimel6.id, adults: 2, children: 2, note: 'طفلان 5 و8 سنوات' }));
  assert.strictEqual(b.status, 201);
  assert.strictEqual(b.body.booking.price, 320);
  // غرفة واحدة = حجز واحد
  assert.strictEqual((await q('POST', '/api/stay/bookings', { room_id: rimel6.id, adults: 1 })).status, 409);
  const qv = (await q('GET', '/api/stay')).body;
  assert.strictEqual(qv.rooms.find((r) => r.id === rimel6.id).status, 'taken');
  assert.strictEqual(qv.bookings.length, 0);
  assert.strictEqual((await p('GET', '/api/stay')).body.rooms.find((r) => r.id === rimel6.id).status, 'mine');
  // الولي لا يؤكّد ولا يلمس حجز غيره
  assert.strictEqual((await p('PUT', `/api/stay/bookings/${b.body.booking.id}`, { status: 'confirmed' })).status, 403);
  assert.strictEqual((await q('PUT', `/api/stay/bookings/${b.body.booking.id}`, { status: 'cancelled' })).status, 404);
  // الإدارة تؤكّد: الولي لا يلغي بعدها
  assert.strictEqual((await admin('PUT', `/api/stay/bookings/${b.body.booking.id}`, { status: 'confirmed' })).body.booking.status, 'confirmed');
  assert.strictEqual((await p('PUT', `/api/stay/bookings/${b.body.booking.id}`, { status: 'cancelled' })).status, 400);
  const ab = (await admin('GET', '/api/stay')).body;
  assert.strictEqual(ab.bookings[0].parent_name, 'ولي الحجز');
  // الإلغاء يحرّر الغرفة
  await admin('PUT', `/api/stay/bookings/${b.body.booking.id}`, { status: 'cancelled' });
  assert.strictEqual((await q('POST', '/api/stay/bookings', { room_id: rimel6.id, adults: 1 })).status, 201);
  // شخص من خارج فيد بالرابط العمومي: الاسم والهاتف
  const pub = (await anon('GET', '/api/public/stay')).body;
  assert.strictEqual(pub.rooms.find((r) => r.id === rimel6.id).status, 'taken');
  assert.ok(!pub.bookings);
  const oguz5 = a0.rooms.find((r) => r.slug === 'oguz-5');
  await admin('PUT', `/api/stay/rooms/${oguz5.id}`, { price: 300 });
  assert.strictEqual((await anon('POST', '/api/public/stay/bookings', { room_id: oguz5.id, adults: 2, name: 'ضيف', phone: '12' })).status, 400);
  assert.strictEqual((await anon('POST', '/api/public/stay/bookings', { room_id: oguz5.id, adults: 2, name: 'ضيف خارجي', phone: '+216 22 333 444' })).status, 201);
  const guestB = (await admin('GET', '/api/stay')).body.bookings.find((b) => b.room_id === oguz5.id);
  assert.deepStrictEqual([guestB.parent_name, guestB.parent_phone, guestB.booker], ['ضيف خارجي', '+21622333444', 'guest']);
  // المدرّس يحجز
  const oguz6 = a0.rooms.find((r) => r.slug === 'oguz-6');
  await admin('PUT', `/api/stay/rooms/${oguz6.id}`, { price: 280 });
  assert.strictEqual((await t('POST', '/api/stay/bookings', { room_id: oguz6.id, adults: 1 })).status, 201);
  // 🔒 الإدارة تجعل غرفة محجوزة ثمّ 🟢 متاحة
  const rimel7 = a0.rooms.find((r) => r.slug === 'rimel-7');
  await admin('PUT', `/api/stay/rooms/${rimel7.id}`, { price: 300 });
  assert.strictEqual((await p('PUT', `/api/stay/rooms/${rimel7.id}/hold`, { held: true })).status, 403);
  assert.strictEqual((await admin('PUT', `/api/stay/rooms/${rimel7.id}/hold`, { held: true })).status, 200);
  assert.strictEqual((await admin('PUT', `/api/stay/rooms/${rimel7.id}/hold`, { held: true })).status, 409);
  assert.strictEqual((await p('GET', '/api/stay')).body.rooms.find((r) => r.id === rimel7.id).status, 'taken');
  assert.strictEqual((await p('POST', '/api/stay/bookings', { room_id: rimel7.id, adults: 2 })).status, 409);
  await admin('PUT', `/api/stay/rooms/${rimel7.id}/hold`, { held: false });
  assert.strictEqual((await p('GET', '/api/stay')).body.rooms.find((r) => r.id === rimel7.id).status, 'free');
  assert.strictEqual(a0.rooms.find((r) => r.slug === 'rimel-8').children, 1);
  // غرفة مخفيّة لا تظهر للولي
  await admin('PUT', `/api/stay/rooms/${a0.rooms[0].id}`, { active: false });
  assert.strictEqual((await p('GET', '/api/stay')).body.rooms.length, 16);
  // 💰 المبلغ الجملي (سعر الليلة × عدد الليالي، أو ما يحدّده المشرف) والدفعات
  const ev0 = (await admin('GET', '/api/stay')).body;
  assert.strictEqual(ev0.settings.nights, 3);
  const qb = ev0.bookings.find((x) => x.room_id === rimel6.id && x.status !== 'cancelled');
  assert.strictEqual(qb.total, 960);
  assert.strictEqual((await p('PUT', `/api/stay/bookings/${qb.id}/total`, { total: 900 })).status, 403);
  await admin('PUT', `/api/stay/bookings/${qb.id}/total`, { total: 900 });
  assert.strictEqual((await q('POST', `/api/stay/bookings/${qb.id}/payments`, { amount: 100 })).status, 403);
  assert.strictEqual((await admin('POST', `/api/stay/bookings/${qb.id}/payments`, { amount: 0 })).status, 400);
  const pay1 = (await admin('POST', `/api/stay/bookings/${qb.id}/payments`, { amount: 300, paid_on: '2026-11-20' })).body.payment;
  await admin('POST', `/api/stay/bookings/${qb.id}/payments`, { amount: 200, note: 'تسبقة ثانية' });
  const mineQ = (await q('GET', '/api/stay')).body.bookings.find((x) => x.id === qb.id);
  assert.deepStrictEqual([mineQ.total, mineQ.paid, mineQ.remaining, mineQ.payments.length], [900, 500, 400, 2]);
  assert.strictEqual((await admin('DELETE', `/api/stay/payments/${pay1.id}`)).status, 200);
  assert.strictEqual((await q('GET', '/api/stay')).body.bookings.find((x) => x.id === qb.id).remaining, 700);
  // ➕ أسعار إضافيّة لكل غرفة (الخرجة العائلية…) تُضاف إلى المبلغ الجملي، والولي يرى التفصيل والباقي
  if (qb.status !== 'confirmed') await admin('PUT', `/api/stay/bookings/${qb.id}`, { status: 'confirmed' });
  assert.strictEqual((await q('POST', `/api/stay/bookings/${qb.id}/extras`, { label: 'نشاط', unit_price: 10 })).status, 403);
  assert.strictEqual((await admin('POST', `/api/stay/bookings/${qb.id}/extras`, { label: '', unit_price: 10 })).status, 400);
  assert.strictEqual((await admin('POST', `/api/stay/bookings/${qb.id}/extras`, { label: 'نشاط', unit_price: -1 })).status, 400);
  assert.strictEqual((await admin('POST', `/api/stay/bookings/${qb.id}/extras`, { label: 'نشاط', unit_price: 5, qty: 0 })).status, 400);
  const x1 = (await admin('POST', `/api/stay/bookings/${qb.id}/extras`, { label: 'وجبة إضافية', unit_price: 12.5, qty: 2 })).body.extra;
  const bulk = (await admin('POST', `/api/stay/events/${ev0.event.id}/extras`, { label: 'الخرجة العائلية', unit_price: 40, per: 'person' })).body;
  assert.ok(bulk.added >= 1);
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev0.event.id}/extras`, { label: 'الخرجة العائلية', unit_price: 40, per: 'person' })).body.added, 0);
  let mx = (await q('GET', '/api/stay')).body.bookings.find((x) => x.id === qb.id);
  const people = mx.adults + mx.children;
  assert.deepStrictEqual(mx.extras.map((x) => [x.label, x.qty, x.amount]), [['وجبة إضافية', 2, 25], ['الخرجة العائلية', people, 40 * people]]);
  assert.deepStrictEqual([mx.room_total, mx.extras_total, mx.total, mx.paid, mx.remaining], [900, 25 + 40 * people, 925 + 40 * people, 200, 725 + 40 * people]);
  // تعديل العدد (طفل دون 3 سنوات مجّانًا) ثمّ الحذف
  const outing = mx.extras.find((x) => x.label === 'الخرجة العائلية');
  assert.strictEqual((await admin('PUT', `/api/stay/extras/${outing.id}`, { label: 'الخرجة العائلية', unit_price: 40, qty: 1 })).status, 200);
  assert.strictEqual((await admin('DELETE', `/api/stay/extras/${x1.id}`)).status, 200);
  assert.strictEqual((await admin('DELETE', `/api/stay/extras/${x1.id}`)).status, 404);
  mx = (await q('GET', '/api/stay')).body.bookings.find((x) => x.id === qb.id);
  assert.deepStrictEqual([mx.extras_total, mx.total, mx.remaining], [40, 940, 740]);
  // في الصفحة الرئيسيّة: الغرفة والمدفوع والباقي
  const meQ = (await q('GET', '/api/me')).body.user.stay_enabled;
  assert.deepStrictEqual(meQ.bookings.map((b) => [b.paid, b.remaining, b.total]), [[200, 740, 940]]);
  assert.ok(meQ.title && meQ.bookings[0].room);

  // 🏕️ ملتقى جديد: بغرف منسوخة أو غرف جديدة، ولا يظهر قبل تفعيله
  assert.strictEqual((await admin('POST', '/api/stay/events', { title: 'ملتقى الربيع', start_date: '2027-04-01', end_date: '2027-03-30' })).status, 400);
  const ev2 = (await admin('POST', '/api/stay/events', { title: 'ملتقى الربيع', venue: 'نزل الواحة', start_date: '2027-04-01', end_date: '2027-04-03', copy_from: ev0.event.id })).body.event;
  assert.strictEqual(ev2.nights, 2);
  const a2 = (await admin('GET', `/api/stay?event=${ev2.id}`)).body;
  assert.strictEqual(a2.rooms.length, 17);
  assert.ok(a2.rooms.every((r) => r.price == null && r.status === 'free'));
  assert.strictEqual(a2.events.length, 2);
  const extra = (await admin('POST', `/api/stay/events/${ev2.id}/rooms`, { name: 'Bungalow 1', kind: 'room', adults: 2, children: 1, price: 150, features: 'مكيّف، شرفة' })).body.room;
  assert.deepStrictEqual(extra.features, ['مكيّف', 'شرفة']);
  assert.strictEqual((await p('GET', `/api/stay?event=${ev2.id}`)).body.event.id, ev0.event.id);
  assert.strictEqual((await p('POST', '/api/stay/bookings', { room_id: extra.id, adults: 2 })).status, 404);
  await admin('PUT', `/api/stay/events/${ev2.id}`, { enabled: true, audience: ['support'] });
  const pv = (await p('GET', `/api/stay?event=${ev2.id}`)).body;
  assert.strictEqual(pv.events.length, 2);
  assert.strictEqual(pv.settings.title, 'ملتقى الربيع');
  assert.strictEqual((await p('POST', '/api/stay/bookings', { room_id: extra.id, adults: 2, children: 1 })).status, 201);
  assert.strictEqual((await p('GET', `/api/stay?event=${ev2.id}`)).body.bookings[0].total, 300);
  // الولي الذي له حجز يبقى يرى الملتقى وغرفته حتى إن تغيّرت الفئة المستهدفة
  await admin('PUT', `/api/stay/events/${ev2.id}`, { audience: ['teachers'] });
  const pv2 = (await p('GET', `/api/stay?event=${ev2.id}`)).body;
  assert.deepStrictEqual([pv2.event.id, pv2.bookings[0].total], [ev2.id, 300]);
  await admin('PUT', `/api/stay/events/${ev2.id}`, { archived: true });

  // الإخفاء من جديد
  await admin('PUT', '/api/stay/settings', { enabled: false });
  assert.strictEqual((await p('GET', '/api/stay')).status, 403);
  assert.strictEqual((await anon('GET', '/api/public/stay')).status, 403);
});

test('family meetup invites: any account or an outsider with a new account sees the meetup and books; a public guest becomes an account holder', async () => {
  const admin = await login('admin', 'admin123');
  const ev = (await admin('POST', '/api/stay/events', { title: 'ملتقى الدعوات', start_date: '2027-03-10', end_date: '2027-03-12' })).body.event;
  assert.strictEqual((await admin('PUT', `/api/stay/events/${ev.id}`, { enabled: true, audience: ['support', 'public'] })).status, 200);
  const room = (await admin('POST', `/api/stay/events/${ev.id}/rooms`, { name: 'غرفة الدعوة', adults: 2, children: 1, price: 100 })).body.room;
  const room2 = (await admin('POST', `/api/stay/events/${ev.id}/rooms`, { name: 'غرفة الزائر', adults: 2, price: 80 })).body.room;
  await admin('POST', '/api/users', { role: 'teacher', username: 'inv-t', full_name: 'مؤطّرة مدعوّة', password: 'secret1' });
  const tUser = (await admin('GET', '/api/users?role=teacher')).body.users.find((u) => u.username === 'inv-t');
  const t = await login('inv-t', 'secret1');
  const seesEvent = async (c) => ((await c('GET', `/api/stay?event=${ev.id}`)).body.events || []).some((e) => e.id === ev.id);
  assert.strictEqual(await seesEvent(t), false);
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/invites`, { user_id: tUser.id })).status, 201);
  assert.strictEqual(await seesEvent(t), true);
  assert.strictEqual(!!(await t('GET', '/api/me')).body.user.stay_enabled, true);
  // شخص من خارج فيد: حساب جديد باسم المستخدم = الهاتف، وكلمة سر تُرسَل كما هي
  const n = (await admin('POST', `/api/stay/events/${ev.id}/invites`, { full_name: 'سلمى الخارجية', phone: '+216 55 123 987' })).body;
  assert.strictEqual(n.created, true);
  assert.strictEqual(n.user.username, '55123987');
  const creds = (await admin('POST', `/api/users/${n.user.id}/send-login`)).body;
  const out = await login('55123987', creds.password);
  assert.strictEqual(await seesEvent(out), true);
  assert.strictEqual((await out('POST', '/api/stay/bookings', { room_id: room.id, adults: 2, children: 1 })).status, 201);
  // نفس الرقم مرّة أخرى: نفس الحساب، دون تكرار
  const again = (await admin('POST', `/api/stay/events/${ev.id}/invites`, { full_name: 'سلمى', phone: '55123987' })).body;
  assert.deepStrictEqual([again.created, again.user.id], [false, n.user.id]);
  assert.strictEqual((await admin('GET', `/api/stay/events/${ev.id}/invites`)).body.invites.length, 2);
  // إلغاء الدعوة: لا يرى الملتقى
  await admin('DELETE', `/api/stay/events/${ev.id}/invites/${tUser.id}`);
  assert.strictEqual(await seesEvent(t), false);
  // زائر بالرابط العمومي ← حساب
  const g = await call('POST', '/api/public/stay/bookings', { room_id: room2.id, adults: 2, name: 'زائر مسجّل', phone: '22 444 777' });
  assert.strictEqual(g.status, 201);
  const acc = (await admin('POST', `/api/stay/bookings/${g.body.booking.id}/account`)).body;
  assert.strictEqual(acc.user.username, '22444777');
  const gc = await login('22444777', (await admin('POST', `/api/users/${acc.user.id}/send-login`)).body.password);
  const mine = (await gc('GET', `/api/stay?event=${ev.id}`)).body;
  assert.ok(mine.bookings.some((b) => b.room_id === room2.id));
  assert.strictEqual((await admin('POST', `/api/stay/bookings/${g.body.booking.id}/account`)).status, 400);
});

test('family meetup program: agenda Sat→Tue, groups by age, polls for participants, each shown or hidden by the supervisor', async () => {
  const admin = await login('admin', 'admin123');
  const ev = (await admin('POST', '/api/stay/events', { title: 'ملتقى البرنامج', start_date: '2027-04-03', end_date: '2027-04-06' })).body.event;
  await admin('PUT', `/api/stay/events/${ev.id}`, { enabled: true, audience: ['public'] });
  const room = (await admin('POST', `/api/stay/events/${ev.id}/rooms`, { name: 'غرفة البرنامج', adults: 2, children: 2, price: 90 })).body.room;
  let prog = (await admin('GET', `/api/stay/events/${ev.id}/program`)).body;
  assert.deepStrictEqual(prog.days, ['2027-04-03', '2027-04-04', '2027-04-05', '2027-04-06']);
  assert.deepStrictEqual(prog.show, { agenda: false, groups: false, polls: false, roles: false });
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/agenda`, { day: '2027-04-10', title: 'خارج الأيّام' })).status, 400);
  const a1 = (await admin('POST', `/api/stay/events/${ev.id}/agenda`, { day: '2027-04-03', start_time: '10:00', end_time: '12:00', title: 'ورشة رسم', groups: ['k6', 'k9'] })).body.item;
  await admin('POST', `/api/stay/events/${ev.id}/agenda`, { day: '2027-04-04', start_time: '20:00', title: 'سهرة عائلية' });
  assert.strictEqual((await admin('PUT', `/api/stay/agenda/${a1.id}`, { day: '2027-04-03', start_time: '09:30', end_time: '12:00', title: 'ورشة رسم', place: 'القاعة', groups: ['k6'] })).status, 200);
  // ضيف بحساب وحجز
  const n = (await admin('POST', `/api/stay/events/${ev.id}/invites`, { full_name: 'عائلة المشاركة', phone: '27 000 111' })).body;
  const par = await login('27000111', (await admin('POST', `/api/users/${n.user.id}/send-login`)).body.password);
  const other = (await admin('POST', `/api/stay/events/${ev.id}/invites`, { full_name: 'مدعوّ دون حجز', phone: '27 000 222' })).body;
  const nob = await login('27000222', (await admin('POST', `/api/users/${other.user.id}/send-login`)).body.password);
  assert.strictEqual((await par('POST', '/api/stay/bookings', { room_id: room.id, adults: 2, children: 2 })).status, 201);
  // كل شيء مخفيّ
  prog = (await par('GET', `/api/stay/events/${ev.id}/program`)).body;
  assert.strictEqual(prog.participant, true);
  assert.ok(!prog.agenda && !prog.members && !prog.polls);
  assert.strictEqual((await par('POST', `/api/stay/events/${ev.id}/members`, { full_name: 'ياسين', category: 'k9' })).status, 403);
  // جدول الأعمال ظاهر: للجميع (حتى الرابط العمومي)
  await admin('PUT', `/api/stay/events/${ev.id}/show`, { agenda: true });
  prog = (await par('GET', `/api/stay/events/${ev.id}/program`)).body;
  assert.strictEqual(prog.agenda.length, 2);
  assert.deepStrictEqual(prog.agenda[0].groups, ['k6']);
  assert.strictEqual((await call('GET', `/api/public/stay/program?event=${ev.id}`)).body.agenda.length, 2);
  // المجموعات: الإدارة تضيف أسماء، والعائلة تضيف أفرادها
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/members`, { full_name: 'منى\nسامي', category: 'parent' })).body.added, 2);
  await admin('PUT', `/api/stay/events/${ev.id}/show`, { groups: true });
  assert.strictEqual((await par('POST', `/api/stay/events/${ev.id}/members`, { full_name: 'ياسين', category: 'k9' })).status, 201);
  assert.strictEqual((await par('POST', `/api/stay/events/${ev.id}/members`, { full_name: 'x', category: 'bad' })).status, 400);
  prog = (await par('GET', `/api/stay/events/${ev.id}/program`)).body;
  assert.strictEqual(prog.members.length, 3);
  const mineM = prog.members.find((m) => m.mine);
  assert.strictEqual(mineM.full_name, 'ياسين');
  const notMine = prog.members.find((m) => !m.mine);
  assert.strictEqual((await par('DELETE', `/api/stay/members/${notMine.id}`)).status, 403);
  assert.ok(!(await nob('GET', `/api/stay/events/${ev.id}/program`)).body.members); // دون حجز
  // التصويت: للمشاركين فقط، والنتائج يرونها
  const poll = (await admin('POST', `/api/stay/events/${ev.id}/polls`, { question: 'السهرة؟', options: 'موسيقى\nمسابقة' })).body.poll;
  assert.strictEqual((await par('POST', `/api/stay/polls/${poll.id}/vote`, { option: 1 })).status, 403);
  await admin('PUT', `/api/stay/events/${ev.id}/show`, { polls: true });
  assert.strictEqual((await par('POST', `/api/stay/polls/${poll.id}/vote`, { option: 1 })).status, 200);
  assert.strictEqual((await par('POST', `/api/stay/polls/${poll.id}/vote`, { option: 0 })).status, 200); // يغيّر صوته
  assert.strictEqual((await nob('POST', `/api/stay/polls/${poll.id}/vote`, { option: 0 })).status, 403);
  prog = (await par('GET', `/api/stay/events/${ev.id}/program`)).body;
  assert.deepStrictEqual([prog.polls[0].counts, prog.polls[0].my_vote, prog.polls[0].total], [[1, 0], 0, 1]);
  await admin('PUT', `/api/stay/polls/${poll.id}`, { open: false });
  assert.strictEqual((await par('POST', `/api/stay/polls/${poll.id}/vote`, { option: 1 })).status, 400);
  // 🧭 المسؤوليات: مخفيّة ثمّ ظاهرة للمشاركين
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/roles`, { full_name: 'هالة', phone: '12', role: 'الأكل' })).status, 400);
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/roles`, { full_name: 'هالة', phone: '22 333 444', role: 'الأكل', day: '2027-04-09' })).status, 400);
  const role = (await admin('POST', `/api/stay/events/${ev.id}/roles`, { full_name: 'هالة', phone: '22 333 444', role: 'الأكل', day: '2027-04-06' })).body.role;
  await admin('POST', `/api/stay/events/${ev.id}/roles`, { full_name: 'كريم (تلميذ)', phone: '55 666 777', role: 'تنظيم الأطفال' });
  assert.ok(!(await par('GET', `/api/stay/events/${ev.id}/program`)).body.roles);
  await admin('PUT', `/api/stay/events/${ev.id}/show`, { roles: true });
  let roles = (await par('GET', `/api/stay/events/${ev.id}/program`)).body.roles;
  assert.strictEqual(roles.length, 2);
  assert.ok(roles.some((r) => r.role === 'الأكل' && r.day === '2027-04-06' && r.phone === '22 333 444'));
  assert.ok(!(await nob('GET', `/api/stay/events/${ev.id}/program`)).body.roles);
  assert.strictEqual((await par('POST', `/api/stay/events/${ev.id}/roles`, { full_name: 'x', role: 'y' })).status, 403);
  await admin('PUT', `/api/stay/roles/${role.id}`, { full_name: 'هالة', phone: '22 333 444', role: 'الأكل يوم الثلاثاء', day: '2027-04-06' });
  await admin('DELETE', `/api/stay/roles/${role.id}`);
  roles = (await admin('GET', `/api/stay/events/${ev.id}/program`)).body.roles;
  assert.deepStrictEqual(roles.map((r) => r.role), ['تنظيم الأطفال']);
  // إخفاء من جديد
  await admin('PUT', `/api/stay/events/${ev.id}/show`, { agenda: false });
  assert.ok(!(await call('GET', `/api/public/stay/program?event=${ev.id}`)).body.agenda);
});

test('game v2: branches (حساب/إيقاظ), topics and comprehensive questions, images, new kinds, wrong answers come back first, per-student stats', async () => {
  const admin = await login('admin', 'admin123');
  const sci = (await admin('POST', '/api/subjects', { name: 'علوم(حساب+إيقاظ)' })).body.subject;
  const other = (await admin('GET', '/api/meta')).body.subjects[0];
  const pu = (await admin('POST', '/api/users', { role: 'parent', username: 'g2-p', full_name: 'ولي', password: 'secret1' })).body.user;
  const kid = (await admin('POST', '/api/students', { full_name: 'Salma Quiz', level: '5', parent_id: pu.id, subject_ids: [sci.id] })).body.student;
  await admin('POST', '/api/users', { role: 'teacher', username: 'g2-t', full_name: 'معلّم العلوم', password: 'secret1', subject_ids: [sci.id] });
  const t = await login('g2-t', 'secret1');
  const p = await login('g2-p', 'secret1');
  const base = { level: '5', subject_id: sci.id, points: 10 };

  // الفرع إجباري لمادّة «علوم(حساب+إيقاظ)»
  assert.strictEqual((await t('POST', '/api/game/questions', { ...base, kind: 'truefalse', prompt: 'x', data: { answer: true } })).status, 400);
  assert.deepStrictEqual((await t('GET', '/api/game/topics?level=5')).body.branches[sci.id], ['حساب', 'إيقاظ']);
  // صورة
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const img = (await t('POST', '/api/game/images', { data: png })).body;
  assert.ok(img.id);
  assert.strictEqual((await t('POST', '/api/game/images', { data: 'data:text/html;base64,AAAA' })).status, 400);
  const img2 = (await t('POST', '/api/game/images', { data: png })).body;

  const mk = async (b) => {
    const r = await t('POST', '/api/game/questions', { ...base, ...b });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    return r.body.question;
  };
  const q1 = await mk({ branch: 'حساب', topic: 'الجمع', kind: 'type', prompt: '7 + 5 = ؟', data: { answers: ['12', 'اثنا عشر'] } });
  const q2 = await mk({ branch: 'حساب', topic: 'الجمع', kind: 'mcq', prompt: 'اختر الصورة الصحيحة', image: img.id, data: { options: [{ img: img.id, t: 'أ' }, { img: img2.id }, 'لا شيء'], answer: 0 } });
  const q3 = await mk({ branch: 'حساب', topic: 'الطرح', kind: 'connect', prompt: 'اربط بسهم', data: { pairs: [['9-4', '5'], ['8-2', '6'], ['7-4', '3']] } });
  const q4 = await mk({ branch: 'حساب', kind: 'categorize', prompt: 'صنّف الأعداد', data: { groups: ['زوجي', 'فردي'], items: [{ c: '2', g: 0 }, { c: '7', g: 1 }, { c: '10', g: 0 }, { c: '3', g: 1 }] } });
  const q5 = await mk({ branch: 'إيقاظ', topic: 'النبات', kind: 'order', prompt: 'رتّب مراحل نموّ النبتة', data: { items: [{ img: img.id, t: 'بذرة' }, 'برعم', 'نبتة'] } });
  assert.strictEqual(q1.topic, 'الجمع');
  assert.strictEqual(q4.topic, null);
  // المعلّم لا يضع مادّة ليست له
  assert.strictEqual((await t('POST', '/api/game/questions', { ...base, subject_id: other.id, kind: 'truefalse', prompt: 'x', data: { answer: true } })).status, 403);
  assert.deepStrictEqual((await t('GET', `/api/game/topics?level=5&subject_id=${sci.id}&branch=حساب`)).body.topics.map((x) => x.topic), ['الجمع', 'الطرح']);
  assert.strictEqual((await t('GET', `/api/game/questions?level=5&topic=*`)).body.questions.length, 1);

  // التلميذ: مسارا حساب وإيقاظ منفصلان، بالمحاور والأسئلة الشاملة
  const hub = (await p('GET', '/api/game/hub')).body;
  const calc = hub.subjects.find((x) => x.branch === 'حساب');
  assert.deepStrictEqual([calc.key, calc.total, calc.topics.map((x) => x.name), calc.comprehensive.total], [`${sci.id}:حساب`, 4, ['الجمع', 'الطرح'], 1]);
  assert.strictEqual(hub.subjects.find((x) => x.branch === 'إيقاظ').total, 1);
  assert.ok(hub.leaderboard.by_subject[`${sci.id}:حساب`]);

  // جولة محور «الجمع»: سؤالان فقط، صور وإجابة مكتوبة
  const play = async (topic, answer) => {
    const ss = (await p('POST', '/api/game/sessions', { student_id: kid.id, subject_id: sci.id, branch: 'حساب', topic })).body;
    const out = [];
    for (let i = 0; i < ss.total; i++) {
      const n = (await p('GET', `/api/game/sessions/${ss.id}/next`)).body;
      const r = (await p('POST', `/api/game/sessions/${ss.id}/answer`, { answer: answer(n.question) })).body;
      out.push({ q: n.question, r });
    }
    return out;
  };
  const r1 = await play('الجمع', (q) => (q.kind === 'type' ? ' ١٢ ' : 2));
  assert.strictEqual(r1.length, 2);
  const typed = r1.find((x) => x.q.kind === 'type');
  assert.deepStrictEqual([typed.r.correct, typed.r.points > 10], [true, true]);
  const pic = r1.find((x) => x.q.kind === 'mcq');
  assert.ok(pic.q.image.startsWith('/api/game/images/'));
  assert.ok(pic.q.options.some((o) => o.img && o.text === 'أ'));
  assert.strictEqual(pic.r.correct, false);
  assert.strictEqual((await p('GET', pic.q.image)).status, 200);
  // الأسئلة الشاملة فقط
  const r2 = await play('*', (q) => q.items.map((x) => (['2', '10'].includes(x.text) ? 0 : 1)).reduce((acc, g, k) => ((acc[q.items[k].i] = g), acc), []));
  assert.deepStrictEqual(r2.map((x) => [x.q.kind, x.r.correct]), [['categorize', true]]);
  // كل المسار: السؤال الخاطئ يعود أوّلًا (السلسلة الموالية)، بإجابات مخلوطة، ثمّ بنصف النقاط
  const ss = (await p('POST', '/api/game/sessions', { student_id: kid.id, subject_id: sci.id, branch: 'حساب' })).body;
  assert.strictEqual(ss.total, 2);
  for (let k = 0; k < 2; k++) {
    const n = (await p('GET', `/api/game/sessions/${ss.id}/next`)).body.question;
    if (n.kind === 'mcq') {
      assert.deepStrictEqual([n.id, n.retry], [q2.id, 1]);
      const half = (await p('POST', `/api/game/sessions/${ss.id}/answer`, { answer: 0 })).body;
      assert.deepStrictEqual([half.correct, half.points, half.bonus.retry], [true, 5, 'half']);
    } else {
      assert.deepStrictEqual([n.kind, n.left.length], ['connect', 3]);
      const conn = (await p('POST', `/api/game/sessions/${ss.id}/answer`, { answer: [0, 1, 2] })).body;
      assert.strictEqual(conn.correct, true);
      assert.strictEqual(conn.reveal.pairs[0][0].text, '9-4');
    }
  }

  // ترتيب حسب المسار
  const hub2 = (await p('GET', '/api/game/hub')).body;
  assert.strictEqual(hub2.leaderboard.by_subject[`${sci.id}:حساب`].all[0].name, 'Salma Q.');
  assert.strictEqual(hub2.leaderboard.by_subject[`${sci.id}:إيقاظ`].all.length, 0);

  // إحصائيات المعلّم: من أوّل مرّة / ثانية / تنتظر، وتفاصيل كل سؤال
  const st = (await t('GET', `/api/game/stats?level=5&subject_id=${sci.id}&branch=حساب`)).body;
  const me = st.students.find((x) => x.id === kid.id);
  assert.deepStrictEqual([me.first_try, me.second_try, me.later, me.pending_wrong, me.done, st.total], [3, 1, 0, 0, 4, 4]);
  const det = (await t('GET', `/api/game/stats/students/${kid.id}?subject_id=${sci.id}&branch=حساب`)).body;
  assert.strictEqual(det.questions.find((x) => x.id === q2.id).result, 'second');
  assert.strictEqual(det.questions.find((x) => x.id === q1.id).result, 'first');
  assert.deepStrictEqual(det.topics.map((x) => [x.topic, x.total]), [['الجمع', 2], ['الطرح', 1], [null, 1]]);
  const det2 = (await t('GET', `/api/game/stats/students/${kid.id}?subject_id=${sci.id}&topic=النبات`)).body;
  assert.strictEqual(det2.questions[0].result, 'unseen');
  assert.strictEqual((await t('GET', `/api/game/stats/students/${kid.id}?subject_id=${other.id}`)).status, 403);
  assert.strictEqual((await p('GET', `/api/game/stats/students/${kid.id}`)).status, 403);
});

test('parent timetable: tutoring (الدعم) and the educational program (التربوي) are kept separate', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const sid = meta.subjects[0].id;
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'tt-sep-t', full_name: 'معلم', password: 'secret1', subject_ids: [sid] })).body.user;
  await admin('POST', '/api/timetable', { level: '8', day: 2, start_time: '09:00', end_time: '10:00', subject_id: sid, teacher_id: t.id });
  const cls = (await admin('POST', '/api/program/classes', { name: 'قسم الفصل' })).body.class;
  await admin('POST', '/api/program/slots', { class_id: cls.id, day: 3, start_time: '14:00', end_time: '16:00', title: 'رسم' });
  // وليّ في التربوي فقط
  const pp = (await admin('POST', '/api/users', { role: 'parent', username: 'tt-sep-p', full_name: 'ولي التربوي', password: 'secret1' })).body.user;
  await admin('POST', '/api/program/children', { full_name: 'طفل التربوي', class_id: cls.id, parent_id: pp.id, monthly_fee: 80, start_date: '2026-09-01' });
  const p = await login('tt-sep-p', 'secret1');
  const r = (await p('GET', '/api/timetable/children')).body;
  assert.deepStrictEqual(r.children, []);
  assert.deepStrictEqual(r.program.map((c) => [c.full_name, c.class_name, c.slots.map((x) => [x.day, x.subject_name])]), [['طفل التربوي', 'قسم الفصل', [[3, 'رسم']]]]);
  // وليّ في الدعم فقط: لا شيء من التربوي
  const sp = (await admin('POST', '/api/users', { role: 'parent', username: 'tt-sep-s', full_name: 'ولي الدعم', password: 'secret1' })).body.user;
  await admin('POST', '/api/students', { full_name: 'Support Kid', level: '8', parent_id: sp.id, subject_ids: [sid] });
  const s = await login('tt-sep-s', 'secret1');
  const r2 = (await s('GET', '/api/timetable/children')).body;
  assert.deepStrictEqual([r2.children.length, r2.program.length], [1, 0]);
  assert.ok(r2.children[0].slots.some((x) => x.day === 2));
});

test('live poll, one question at a time: the presenter shows each question, parents vote on it, results per option exclude non-answers', async () => {
  const admin = await login('admin', 'admin123');
  const { poll } = (await admin('POST', '/api/polls', { title: 'اجتماع', criteria: 'السؤال أ\nالسؤال ب', mode: 'step' })).body;
  const vote = (device, body) => call('POST', `/api/public/polls/${poll.code}/vote`, { device, ...body });
  const d1 = 'a'.repeat(20);
  const d2 = 'b'.repeat(20);
  assert.strictEqual((await call('GET', `/api/public/polls/${poll.code}`)).body.poll.current, null);
  // لا سؤال معروض بعد: الصوت مرفوض
  assert.strictEqual((await vote(d1, { answers: { 0: 'excellent' } })).status, 409);
  await admin('PATCH', `/api/polls/${poll.id}`, { current: 0 });
  assert.strictEqual((await vote(d1, { answers: { 0: 'excellent' } })).status, 201);
  assert.strictEqual((await vote(d2, { answers: { 0: 'weak' } })).status, 201);
  // سؤال غير معروض: مرفوض
  assert.strictEqual((await vote(d1, { answers: { 1: 'excellent' } })).status, 409);
  await admin('PATCH', `/api/polls/${poll.id}`, { current: 1 });
  // الإجابة الجديدة تُضاف إلى السابقة (لا تمحوها)
  assert.strictEqual((await vote(d1, { answers: { 1: 'average' } })).status, 200);
  // ملاحظة وحدها مقبولة في هذا الوضع
  await admin('PATCH', `/api/polls/${poll.id}`, { current: null });
  assert.strictEqual((await vote(d2, { answers: {}, comment: 'شكرًا' })).status, 200);
  const r = (await admin('GET', `/api/polls/${poll.id}/results`)).body;
  assert.strictEqual(r.votes, 2);
  // السؤال أ: صوتان (50% ممتاز، 50% ضعيف) · السؤال ب: صوت واحد فقط (من لم يُجب لا يُحتسب)
  assert.deepStrictEqual([r.criteria[0].n, r.criteria[0].pct.excellent, r.criteria[0].pct.weak], [2, 50, 50]);
  assert.deepStrictEqual([r.criteria[1].n, r.criteria[1].skipped, r.criteria[1].pct.average], [1, 1, 100]);
  assert.deepStrictEqual(r.comments.map((c) => c.text), ['شكرًا']);
  assert.strictEqual((await admin('PATCH', `/api/polls/${poll.id}`, { current: 5 })).status, 400);
  // 🔄 إعادة من البداية: لا أصوات، لا سؤال معروض، جولة جديدة (الهواتف تنسى تصويتها)
  await admin('PATCH', `/api/polls/${poll.id}`, { current: 1, active: false });
  assert.strictEqual((await admin('POST', `/api/polls/${poll.id}/reset`)).body.removed, 2);
  const after = (await admin('GET', `/api/polls/${poll.id}/results`)).body;
  assert.deepStrictEqual([after.votes, after.poll.current, after.poll.active, after.comments.length], [0, null, true, 0]);
  assert.strictEqual((await call('GET', `/api/public/polls/${poll.code}`)).body.poll.round, 1);
});

test('live poll «سبر آراء»: the director sets up to 5 choices per question, parents pick one, results per choice', async () => {
  const admin = await login('admin', 'admin123');
  const bad = await admin('POST', '/api/polls', { title: 'x', kind: 'choice', questions: [{ q: 'س', options: ['أ'] }] });
  assert.strictEqual(bad.status, 400);
  const tooMany = await admin('POST', '/api/polls', { title: 'x', kind: 'choice', questions: [{ q: 'س', options: ['1', '2', '3', '4', '5', '6'] }] });
  assert.strictEqual(tooMany.status, 400);
  const { poll } = (await admin('POST', '/api/polls', {
    title: 'سبر آراء', kind: 'choice',
    questions: [{ q: 'أهمّ جانب تربوي بالنسبة إليك؟', options: ['الصلاة', 'الأخلاق', 'المسؤولية'] }, { q: 'أفضل يوم للاجتماع؟', options: ['السبت', 'الأحد'] }],
  })).body;
  const pub = (await call('GET', `/api/public/polls/${poll.code}`)).body.poll;
  assert.deepStrictEqual([pub.kind, pub.options[0]], ['choice', ['الصلاة', 'الأخلاق', 'المسؤولية']]);
  const vote = (d, answers) => call('POST', `/api/public/polls/${poll.code}/vote`, { device: d.repeat(20), answers });
  assert.strictEqual((await vote('a', { 0: 'excellent' })).status, 400);
  assert.strictEqual((await vote('a', { 0: 5 })).status, 400);
  assert.strictEqual((await vote('a', { 0: 1, 1: 0 })).status, 201);
  assert.strictEqual((await vote('b', { 0: '1' })).status, 201);
  assert.strictEqual((await vote('c', { 0: 2 })).status, 201);
  const r = (await admin('GET', `/api/polls/${poll.id}/results`)).body;
  assert.deepStrictEqual([r.criteria[0].counts, r.criteria[0].pct, r.criteria[0].n], [[0, 2, 1], [0, 67, 33], 3]);
  assert.deepStrictEqual([r.criteria[1].counts, r.criteria[1].n, r.criteria[1].skipped], [[1, 0], 1, 2]);
  assert.strictEqual(r.overall, null);
});

test('poll word cloud: parents type a word, words are grouped and counted; the director can edit a poll (texts and additions only once votes exist)', async () => {
  const admin = await login('admin', 'admin123');
  const { poll } = (await admin('POST', '/api/polls', {
    title: 'سحابة', kind: 'choice',
    questions: [{ q: 'ما هو أكثر إشكال تجده مع ابنك؟', type: 'words' }, { q: 'يوم الاجتماع؟', options: ['السبت', 'الأحد'] }],
  })).body;
  const vote = (d, answers) => call('POST', `/api/public/polls/${poll.code}/vote`, { device: d.repeat(20), answers });
  assert.strictEqual((await vote('a', { 0: 'الهاتف' })).status, 201);
  assert.strictEqual((await vote('b', { 0: '  الهاتف ' })).status, 201);
  assert.strictEqual((await vote('c', { 0: 'التركيز', 1: 0 })).status, 201);
  assert.strictEqual((await vote('d', { 0: 'x'.repeat(41) })).status, 400);
  let r = (await admin('GET', `/api/polls/${poll.id}/results`)).body;
  assert.deepStrictEqual(r.criteria[0].words, [{ text: 'الهاتف', count: 2 }, { text: 'التركيز', count: 1 }]);
  assert.strictEqual(r.criteria[0].n, 3);
  // التعديل بعد بدء التصويت: النصوص والإضافة مسموحة، الحذف لا
  const edit = (questions) => admin('PUT', `/api/polls/${poll.id}`, { title: 'سحابة الأولياء', kind: 'choice', mode: 'step', questions });
  assert.strictEqual((await edit([{ q: 'أكبر تحدٍّ؟', type: 'words' }])).status, 409);
  assert.strictEqual((await edit([{ q: 'أكبر تحدٍّ؟', type: 'words' }, { q: 'يوم الاجتماع؟', options: ['السبت'] }])).status, 400);
  assert.strictEqual((await edit([{ q: 'أكبر تحدٍّ؟', type: 'words' }, { q: 'يوم الاجتماع القادم؟', options: ['السبت', 'الأحد', 'الجمعة'] }, { q: 'ملاحظة؟', type: 'words' }])).status, 200);
  r = (await admin('GET', `/api/polls/${poll.id}/results`)).body;
  assert.deepStrictEqual([r.poll.title, r.poll.mode, r.poll.criteria.length, r.criteria[1].options.length, r.criteria[0].words.length], ['سحابة الأولياء', 'step', 3, 3, 2]);
  // تقييم دون أصوات: كل شيء قابل للتعديل
  const { poll: p2 } = (await admin('POST', '/api/polls', { title: 'تقييم', criteria: 'أ\nب' })).body;
  assert.strictEqual((await admin('PUT', `/api/polls/${p2.id}`, { title: 'تقييم جديد', kind: 'rating', criteria: 'ج' })).status, 200);
  assert.deepStrictEqual((await admin('GET', `/api/polls/${p2.id}/results`)).body.poll.criteria, ['ج']);
});

test('admin can set a parent username to their WhatsApp number (unique)', async () => {
  const admin = await login('admin', 'admin123');
  const a = (await admin('POST', '/api/users', { role: 'parent', username: 'old-name', full_name: 'ولي', phone: '98111222', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'parent', username: '98333444', full_name: 'ولي آخر', password: 'secret1' });
  assert.strictEqual((await admin('PUT', `/api/users/${a.id}/username`, { username: '98333444' })).status, 409);
  assert.strictEqual((await admin('PUT', `/api/users/${a.id}/username`, { username: ' 98111222 ' })).body.username, '98111222');
  assert.strictEqual((await call('POST', '/api/login', { username: '98111222', password: 'secret1' })).status, 200);
});

test('messages: a parent can attach an image or a file; only people who see the conversation can open it', async () => {
  const admin = await login('admin', 'admin123');
  const { body: meta } = await admin('GET', '/api/meta');
  const pa = (await admin('POST', '/api/users', { role: 'parent', username: 'att-p', full_name: 'ولي المرفق', password: 'secret1' })).body.user;
  await admin('POST', '/api/users', { role: 'parent', username: 'att-q', full_name: 'ولي آخر', password: 'secret1' });
  const st = (await admin('POST', '/api/students', { full_name: 'Att Kid', level: '7', parent_id: pa.id, subject_ids: [meta.subjects[0].id] })).body.student;
  const p = await login('att-p', 'secret1');
  const q = await login('att-q', 'secret1');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.strictEqual((await p('POST', '/api/thread-files', { filename: 'x.exe', data: 'data:application/x-msdownload;base64,AAAA' })).status, 400);
  const f1 = (await p('POST', '/api/thread-files', { filename: 'واجب.png', data: png })).body.id;
  const f2 = (await p('POST', '/api/thread-files', { filename: 'شهادة.pdf', data: 'data:application/pdf;base64,JVBERi0xLjQK' })).body.id;
  // رسالة بمرفق فقط (دون نصّ)
  const { thread } = (await p('POST', '/api/threads', { student_id: st.id, target: 'admin', body: '', file_ids: [f1] })).body;
  await p('POST', `/api/threads/${thread.id}/messages`, { body: 'وهذه الشهادة', file_ids: [f2] });
  const msgs = (await admin('GET', `/api/threads/${thread.id}`)).body.messages;
  assert.deepStrictEqual(msgs.map((m) => [m.body, m.files.map((f) => f.filename)]), [['📎 مرفق', ['واجب.png']], ['وهذه الشهادة', ['شهادة.pdf']]]);
  assert.strictEqual((await admin('GET', `/api/thread-files/${f1}`)).status, 200);
  assert.strictEqual((await q('GET', `/api/thread-files/${f1}`)).status, 403);
  // لا يمكن ربط ملف شخص آخر
  const f3 = (await q('POST', '/api/thread-files', { filename: 'q.png', data: png })).body.id;
  await p('POST', `/api/threads/${thread.id}/messages`, { body: 'سرقة؟', file_ids: [f3] });
  assert.strictEqual((await admin('GET', `/api/threads/${thread.id}`)).body.messages.at(-1).files.length, 0);
  // دون نصّ ولا مرفق: مرفوض
  assert.strictEqual((await p('POST', `/api/threads/${thread.id}/messages`, { body: '' })).status, 400);
});

test('student skills cards: list with photo flag, save what the student is good at and wants to learn (admin only)', async () => {
  const admin = await login('admin', 'admin123');
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ المهارات', level: '7', start_date: '2026-10-01' })).body.student;
  let row = (await admin('GET', '/api/students-skills')).body.students.find((x) => x.id === st.id);
  assert.deepStrictEqual([row.has_photo, row.skill_good, row.skill_want], [false, '', '']);
  assert.strictEqual((await admin('PUT', `/api/students/${st.id}/skills`, { skill_good: 'الرسم', skill_want: 'البرمجة' })).status, 200);
  row = (await admin('GET', '/api/students-skills')).body.students.find((x) => x.id === st.id);
  assert.deepStrictEqual([row.skill_good, row.skill_want], ['الرسم', 'البرمجة']);
  assert.strictEqual((await admin('PUT', '/api/students/99999999/skills', { skill_good: 'x' })).status, 404);
  await admin('POST', '/api/users', { role: 'teacher', username: 'sk-t', full_name: 'مدرّس', password: 'secret1' });
  const t = await login('sk-t', 'secret1');
  assert.strictEqual((await t('GET', '/api/students-skills')).status, 403);
});

test('programme staff absences: a full day, recorded on the team absences page, never changes the monthly pay', async () => {
  const admin = await login('admin', 'admin123');
  const f = (await admin('POST', '/api/users', { role: 'teacher', username: 'abs-fac', full_name: 'مؤطّرة غياب', password: 'secret1', program_staff: true, monthly_salary: 500 })).body.user;
  const k = (await admin('POST', '/api/program/classes', { name: 'قسم غياب', teacher_id: f.id })).body.class;
  const day = new Date().toISOString().slice(0, 10);
  const wd = new Date(day + 'T00:00:00Z').getUTCDay() || 7;
  await admin('POST', '/api/program/slots', { class_id: k.id, day: wd, start_time: '09:00', end_time: '11:00', title: 'رسم', teacher_id: f.id });
  const month = day.slice(0, 7);
  const before = (await admin('GET', `/api/program/staff-pay?month=${month}`)).body.staff.find((s) => s.id === f.id).expected;
  let r = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body;
  let me = r.staff.find((x) => x.id === f.id);
  assert.deepStrictEqual([me.absent, me.slots.length, me.slots[0].start_time, me.slots[0].class_name], [false, 1, '09:00', 'قسم غياب']);
  assert.strictEqual((await admin('POST', '/api/teacher-attendance', { date: day, staff_id: f.id, absent: true, note: 'مريضة' })).status, 200);
  // مرّة ثانية: لا تكرار
  await admin('POST', '/api/teacher-attendance', { date: day, staff_id: f.id, absent: true, note: 'مريضة' });
  me = (await admin('GET', `/api/teacher-attendance?date=${day}`)).body.staff.find((x) => x.id === f.id);
  assert.deepStrictEqual([me.absent, me.note], [true, 'مريضة']);
  const sp = (await admin('GET', `/api/program/staff-pay?month=${month}`)).body.staff.find((s) => s.id === f.id);
  assert.deepStrictEqual([sp.absences.length, sp.expected], [1, before]);
  const stats = (await admin('GET', `/api/board/attendance?month=${month}`)).body;
  assert.strictEqual(stats.teachers.find((x) => x.id === f.id).n, 1);
  // مدرّس دعم فقط ليس مؤطّرًا: مرفوض
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'abs-sup', full_name: 'مدرّس دعم', password: 'secret1' })).body.user;
  assert.strictEqual((await admin('POST', '/api/teacher-attendance', { date: day, staff_id: t.id, absent: true })).status, 400);
  await admin('POST', '/api/teacher-attendance', { date: day, staff_id: f.id, absent: false });
  assert.strictEqual((await admin('GET', `/api/teacher-attendance?date=${day}`)).body.staff.find((x) => x.id === f.id).absent, false);
  // المؤطّر لا يصل لهذه الصفحة
  const fac = await login('abs-fac', 'secret1');
  assert.strictEqual((await fac('GET', `/api/teacher-attendance?date=${day}`)).status, 403);
});

test('partner summary: the partner role sees the overall summary, an admin without the partners permission does not', async () => {
  const admin = await login('admin', 'admin123');
  const u = (await admin('POST', '/api/users', { role: 'admin', username: 'sharik-x', full_name: 'شريك', password: 'secret1' })).body.user;
  assert.strictEqual((await admin('PUT', `/api/users/${u.id}/permissions`, { role: 'partner' })).status, 200);
  const sh = await login('sharik-x', 'secret1');
  const r = await sh('GET', '/api/partners/summary?month=2026-12');
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.activities.map((a) => a.key), ['support', 'program', 'courses', 'general']);
  assert.ok(Number.isInteger(r.body.counts.students) && Number.isInteger(r.body.counts.children));
  assert.ok('due' in r.body.salaries && Array.isArray(r.body.salaries.groups));
  assert.ok('left' in r.body.fixed && r.body.trend.length === 6);
  assert.ok(!JSON.stringify(r.body.salaries).includes('full_name')); // مجاميع فقط
  // اطّلاع فقط: ما ينجمش يزيد مصروف
  assert.strictEqual((await sh('POST', '/api/ledger', { direction: 'expense', amount: 5, category: 'other', activity: 'general' })).status, 403);
  // إداري بلا صلاحية الشركاء
  const v = (await admin('POST', '/api/users', { role: 'admin', username: 'sec-y', full_name: 'س', password: 'secret1' })).body.user;
  await admin('PUT', `/api/users/${v.id}/permissions`, { perms: { school: true } });
  assert.strictEqual((await (await login('sec-y', 'secret1'))('GET', '/api/partners/summary')).status, 403);
});

test('stay hub: expenses give each gathering its financial result, a new gathering copies a template', async () => {
  const admin = await login('admin', 'admin123');
  const ev = (await admin('POST', '/api/stay/events', { title: 'ملتقى أ', venue: 'نزل تجريبي', start_date: '2027-01-10', end_date: '2027-01-12', deposit: 80 })).body.event;
  assert.strictEqual(ev.deposit, 80);
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/expenses`, { label: 'كراء', category: 'venue', amount: 1000, paid: 400 })).status, 201);
  assert.strictEqual((await admin('POST', `/api/stay/events/${ev.id}/expenses`, { label: 'نقل', amount: 50, paid: 80 })).status, 400); // المدفوع أكثر
  const x = (await admin('POST', `/api/stay/events/${ev.id}/expenses`, { label: 'نقل', category: 'transport', amount: 200 })).body.expense;
  assert.strictEqual(x.left, 200);
  assert.strictEqual((await admin('PUT', `/api/stay/expenses/${x.id}`, { paid: 200 })).body.expense.left, 0);
  const list = (await admin('GET', '/api/stay/events')).body.events;
  const s = list.find((e) => e.id === ev.id).stats;
  assert.strictEqual(s.expenses, 1200);
  assert.strictEqual(s.expenses_paid, 600);
  assert.strictEqual(s.result, -1200);
  // قالب: المكان والدفعة وقائمة المصاريف (بلا مبالغ)
  const nw = (await admin('POST', '/api/stay/events', { title: 'ملتقى ب', start_date: '2027-05-01', end_date: '2027-05-03', copy_from: ev.id, copy_info: true, copy_expenses: true })).body.event;
  assert.strictEqual(nw.venue, 'نزل تجريبي');
  assert.strictEqual(nw.deposit, 80);
  const ex = (await admin('GET', `/api/stay/events/${nw.id}/expenses`)).body.expenses;
  assert.deepStrictEqual(ex.map((e) => [e.label, e.amount, e.paid]), [['كراء', 0, 0], ['نقل', 0, 0]]);
  // صورة مرفوعة
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const up = await admin('POST', '/api/stay/media', { data: png, event_id: nw.id });
  assert.strictEqual(up.status, 201);
  assert.strictEqual((await admin('PUT', `/api/stay/events/${nw.id}`, { photos: [up.body.url, 'https://evil.example/x.jpg'] })).body.settings.photos.length, 1);
  assert.strictEqual((await call('GET', up.body.url)).headers.get('content-type'), 'image/png');
});

test('forms: the admin builds a form, anyone answers it at /f/<slug>, answers are checked', async () => {
  const admin = await login('admin', 'admin123');
  const r = await admin('POST', '/api/forms', { title: 'رحلة', slug: 'Trip 2027!', fields: [
    { type: 'text', label: 'الاسم', required: true }, { type: 'radio', label: 'الحافلة', options: ['نعم', 'لا'], required: true },
    { type: 'checkbox', label: 'الأنشطة', options: ['سباحة', 'رسم'] }, { type: 'section', label: 'فقرة' }] });
  assert.strictEqual(r.status, 201);
  const f = r.body.form;
  assert.strictEqual(f.slug, 'trip-2027');
  assert.strictEqual((await admin('POST', '/api/forms', { title: 'x', fields: [{ type: 'select', label: 'بلا اختيارات' }] })).status, 400);
  const pub = await call('GET', '/api/public/forms?slug=trip-2027');
  assert.strictEqual(pub.status, 200);
  const [k1, k2, k3] = pub.body.form.fields.map((x) => x.key);
  assert.strictEqual((await call('POST', '/api/public/forms', { slug: 'trip-2027', answers: { [k2]: 'نعم' } })).status, 400); // الاسم ناقص
  assert.strictEqual((await call('POST', '/api/public/forms', { slug: 'trip-2027', answers: { [k1]: 'سامي', [k2]: 'ربّما' } })).status, 400);
  assert.strictEqual((await call('POST', '/api/public/forms', { slug: 'trip-2027', answers: { [k1]: 'سامي', [k2]: 'لا', [k3]: ['رسم', 'قفز'] } })).status, 201);
  const res = (await admin('GET', `/api/forms/${f.id}/responses`)).body.responses;
  assert.deepStrictEqual(res[0].data[k3], ['رسم']);
  assert.strictEqual((await admin('PUT', `/api/form-responses/${res[0].id}`, { status: 'done' })).body.response.status, 'done');
  // مسكّرة: ما عادش تقبل
  await admin('PUT', `/api/forms/${f.id}`, { active: false });
  assert.strictEqual((await call('GET', '/api/public/forms?slug=trip-2027')).status, 404);
  // الوليّ ما يشوفش الاستمارات
  const parent = await login('wali.trabelsi', '123456').catch(() => null);
  if (parent) assert.strictEqual((await parent('GET', '/api/forms')).status, 403);
});

test('team profile: identity details for a teacher or a worker, only with the salaries permission', async () => {
  const admin = await login('admin', 'admin123');
  const t = (await admin('POST', '/api/users', { role: 'teacher', username: 'tp-t', full_name: 'مدرّس', password: 'secret1' })).body.user;
  const r = await admin('PUT', `/api/team/user/${t.id}`, { cin: '01234567', birth_date: '1990-01-02', hire_date: '2025-09-01', email: 'x@y.tn' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.profile.cin, '01234567');
  assert.strictEqual((await admin('GET', `/api/team/user/${t.id}`)).body.profile.hire_date, '2025-09-01');
  assert.strictEqual((await admin('PUT', `/api/team/user/${t.id}`, { birth_date: '02/01/1990' })).status, 400);
  const s = (await admin('POST', '/api/staff', { full_name: 'عامل', role: 'عامل نظافة', monthly_salary: 300, activity: 'general' })).body;
  const sid = (s.staff || s.member || s).id;
  if (sid) assert.strictEqual((await admin('PUT', `/api/team/staff/${sid}`, { cin: '07654321' })).body.profile.cin, '07654321');
  const v = (await admin('POST', '/api/users', { role: 'admin', username: 'tp-sec', full_name: 'س', password: 'secret1' })).body.user;
  await admin('PUT', `/api/users/${v.id}/permissions`, { perms: { school: true } });
  assert.strictEqual((await (await login('tp-sec', 'secret1'))('GET', `/api/team/user/${t.id}`)).status, 403);
});

test('teacher fills in their own details, but not the hire date', async () => {
  const admin = await login('admin', 'admin123');
  await admin('POST', '/api/users', { role: 'teacher', username: 'self-t', full_name: 'مدرّس', password: 'secret1' });
  const t = await login('self-t', 'secret1');
  const r = await t('PUT', '/api/me/profile', { cin: '11223344', birth_date: '1995-03-04', hire_date: '2000-01-01', full_name: 'اسم آخر' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.profile.cin, '11223344');
  assert.strictEqual(r.body.profile.hire_date, '');
  assert.strictEqual(r.body.profile.full_name, 'مدرّس');
  assert.strictEqual((await admin('GET', `/api/team/user/${r.body.profile.id}`)).body.profile.birth_date, '1995-03-04');
});

test('an expense spread over 3 months counts a third in each month of the profit', async () => {
  const admin = await login('admin', 'admin123');
  const r = await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'utilities', amount: '300', date: '2027-03-10', description: 'STEG', spread_months: 3, spread_from: '2027-01' });
  assert.strictEqual(r.status, 201);
  const g = (await admin('GET', '/api/finance/general?month=2027-02')).body;
  assert.strictEqual(g.categories.find((c) => c.category === 'utilities')?.total, 100);
  const s = (await admin('GET', '/api/finance/summary?month=2027-03')).body;
  const util = s.activities.find((a) => a.key === 'general').expense_lines.find((l) => /ماء/.test(l.label));
  assert.strictEqual(util.amount, 100);
  const bad = await admin('POST', '/api/ledger', { direction: 'expense', activity: 'general', category: 'utilities', amount: '300', spread_months: 3 });
  assert.strictEqual(bad.status, 400);
});

test('internships: company offer via public link, approved by admin, parent applies for own child only, admin matches', async () => {
  const admin = await login('admin', 'admin123');
  const anon = (method, url, body) => call(method, url, body);
  const meta = await anon('GET', '/api/public/stage');
  const field = meta.body.fields[1];
  assert.strictEqual((await anon('POST', '/api/public/stage', { company: 'Atelier', field, contact_phone: '20 111 222' })).status, 201);
  assert.strictEqual((await anon('POST', '/api/public/stage', { company: 'X', field: 'nope', contact_phone: '20111222' })).status, 400);
  const all1 = (await admin('GET', '/api/stage')).body;
  const offer = all1.offers.find((o) => o.company === 'Atelier');
  assert.strictEqual(offer.status, 'pending');
  // parent: a pending offer is not visible, and contact details never are
  const pid = (await admin('POST', '/api/users', { role: 'parent', username: 'stage-p', full_name: 'وليّ', password: 'secret1' })).body.user.id;
  const st = (await admin('POST', '/api/students', { full_name: 'تلميذ تربّص', level: '8', parent_id: pid })).body.student;
  const other = (await admin('POST', '/api/students', { full_name: 'تلميذ آخر', level: '8' })).body.student;
  const p = await login('stage-p', 'secret1');
  assert.strictEqual((await p('GET', '/api/stage/parent')).body.offers.length, 0);
  await admin('PUT', `/api/stage/offers/${offer.id}`, { status: 'open' });
  const pv = (await p('GET', '/api/stage/parent')).body;
  assert.strictEqual(pv.offers.length, 1);
  assert.strictEqual(pv.offers[0].contact_phone, undefined);
  assert.strictEqual((await p('POST', '/api/stage/applications', { student_id: other.id, fields: [field], goals: 'x', consent: true })).status, 400);
  assert.strictEqual((await p('POST', '/api/stage/applications', { student_id: st.id, fields: [field], goals: 'x' })).status, 400);
  const ap = await p('POST', '/api/stage/applications', { student_id: st.id, fields: [field], goals: 'يحبّ يتعلّم', consent: true, wish_offer_id: offer.id });
  assert.strictEqual(ap.status, 201);
  assert.strictEqual((await p('POST', '/api/stage/applications', { student_id: st.id, fields: [field], goals: 'x', consent: true })).status, 400);
  assert.strictEqual((await admin('PUT', `/api/stage/applications/${ap.body.id}`, { status: 'proposed' })).status, 400);
  assert.strictEqual((await admin('PUT', `/api/stage/applications/${ap.body.id}`, { status: 'accepted', offer_id: offer.id })).status, 200);
  const mine = (await p('GET', '/api/stage/parent')).body.applications[0];
  assert.strictEqual(mine.status, 'accepted');
  assert.strictEqual(mine.offer_company, 'Atelier');
});
