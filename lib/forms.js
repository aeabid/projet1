// ---------- 📝 الاستمارات: المدير يصنع الاستمارة اللي يحبّها، والأولياء يعمّروها برابط عمومي ----------
// الرابط: education.feed.tn/f/<slug>. الأجوبة تتسجّل وتتراجع من صفحة «الاستمارات».

export const FIELD_TYPES = {
  text: 'نصّ قصير', textarea: 'نصّ طويل', phone: 'رقم هاتف', email: 'بريد إلكتروني', number: 'رقم', date: 'تاريخ',
  select: 'قائمة اختيار', radio: 'اختيار واحد', checkbox: 'اختيارات متعدّدة', yesno: 'نعم / لا', section: 'عنوان فقرة',
};
const CHOICE = new Set(['select', 'radio', 'checkbox']);

export function registerForms({ route, one, all, pool, HttpError, text }) {
  const bad = (m) => new HttpError(400, m);
  const slugify = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const readFields = (list) => {
    if (!Array.isArray(list)) throw bad('الحقول غير صالحة');
    if (list.length > 60) throw bad('برشا حقول (60 أقصى حدّ)');
    const seen = new Set();
    return list.map((f, i) => {
      const type = FIELD_TYPES[f?.type] ? f.type : 'text';
      const label = text(f?.label, { required: true, max: 200, name: `الحقل ${i + 1}` });
      let key = String(f?.key || '').replace(/[^a-z0-9_]/gi, '').slice(0, 30) || `f${i + 1}`;
      while (seen.has(key)) key += '_';
      seen.add(key);
      const options = CHOICE.has(type)
        ? (Array.isArray(f.options) ? f.options : String(f.options || '').split('\n')).map((o) => String(o).trim()).filter(Boolean).slice(0, 40).map((o) => o.slice(0, 120))
        : [];
      if (CHOICE.has(type) && !options.length) throw bad(`«${label}»: زيد الاختيارات`);
      return { key, type, label, required: type !== 'section' && f?.required === true, options, help: text(f?.help, { max: 200, name: 'الشرح' }) || '' };
    });
  };
  const formOut = (f) => ({ ...f, url: `/f/${f.slug}` });
  const readForm = (body, cur = {}) => {
    const pick = (k, fn) => (body?.[k] === undefined ? cur[k] : fn(body[k]));
    return {
      title: pick('title', (x) => text(x, { required: true, max: 160, name: 'العنوان' })),
      intro: pick('intro', (x) => text(x, { max: 2000, name: 'المقدّمة' }) || null),
      thanks: pick('thanks', (x) => text(x, { max: 500, name: 'رسالة الشكر' }) || null),
      fields: pick('fields', readFields) || [],
      active: pick('active', (x) => x === true),
      slug: pick('slug', (x) => slugify(x)),
    };
  };
  const freeSlug = async (want, id = 0) => {
    let base = slugify(want) || `form-${Date.now().toString(36)}`;
    if (base.length < 3) base = `form-${base}`;
    let s = base;
    for (let n = 2; await one('SELECT 1 FROM forms WHERE slug = $1 AND id <> $2', [s, id]); n++) s = `${base}-${n}`;
    return s;
  };

  route('GET', '/api/forms', ['admin'], async () => {
    const rows = await all(`SELECT f.*, (SELECT COUNT(*) FROM form_responses r WHERE r.form_id = f.id)::int AS responses,
        (SELECT COUNT(*) FROM form_responses r WHERE r.form_id = f.id AND r.status = 'new')::int AS fresh
      FROM forms f ORDER BY f.active DESC, f.updated_at DESC`);
    return { forms: rows.map(formOut), types: FIELD_TYPES };
  });
  route('POST', '/api/forms', ['admin'], async ({ user, body }) => {
    const v = readForm({ active: true, ...body });
    const slug = await freeSlug(v.slug || '');
    const f = await one('INSERT INTO forms (slug, title, intro, thanks, fields, active, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *',
      [slug, v.title, v.intro, v.thanks, JSON.stringify(v.fields), v.active !== false, user.id]);
    return [201, { form: formOut(f) }];
  });
  route('PUT', '/api/forms/:id', ['admin'], async ({ params, body }) => {
    const cur = await one('SELECT * FROM forms WHERE id = $1', [params.id]);
    if (!cur) throw new HttpError(404, 'الاستمارة غير موجودة');
    const v = readForm(body, cur);
    const slug = body?.slug !== undefined ? await freeSlug(v.slug || cur.slug, cur.id) : cur.slug;
    const f = await one('UPDATE forms SET slug = $2, title = $3, intro = $4, thanks = $5, fields = $6, active = $7, updated_at = now() WHERE id = $1 RETURNING *',
      [cur.id, slug, v.title, v.intro, v.thanks, JSON.stringify(v.fields), v.active]);
    return { form: formOut(f) };
  });
  route('DELETE', '/api/forms/:id', ['admin'], async ({ params }) => {
    const { rowCount } = await pool.query('DELETE FROM forms WHERE id = $1', [params.id]);
    if (!rowCount) throw new HttpError(404, 'الاستمارة غير موجودة');
    return { ok: true };
  });
  route('GET', '/api/forms/:id/responses', ['admin'], async ({ params }) => {
    const f = await one('SELECT * FROM forms WHERE id = $1', [params.id]);
    if (!f) throw new HttpError(404, 'الاستمارة غير موجودة');
    return { form: formOut(f), responses: await all('SELECT * FROM form_responses WHERE form_id = $1 ORDER BY created_at DESC LIMIT 2000', [f.id]) };
  });
  route('PUT', '/api/form-responses/:id', ['admin'], async ({ params, body }) => {
    const status = ['new', 'done', 'archived'].includes(body?.status) ? body.status : 'new';
    const r = await one('UPDATE form_responses SET status = $2, note = COALESCE($3, note) WHERE id = $1 RETURNING *', [params.id, status, body?.note == null ? null : text(body.note, { max: 500, name: 'الملاحظة' })]);
    if (!r) throw new HttpError(404, 'الجواب غير موجود');
    return { response: r };
  });
  route('DELETE', '/api/form-responses/:id', ['admin'], async ({ params }) => {
    const { rowCount } = await pool.query('DELETE FROM form_responses WHERE id = $1', [params.id]);
    if (!rowCount) throw new HttpError(404, 'الجواب غير موجود');
    return { ok: true };
  });

  // للعموم: الاستمارة وإرسال الجواب
  const publicForm = async (slug) => {
    const f = await one('SELECT id, slug, title, intro, thanks, fields, active FROM forms WHERE slug = $1', [slugify(slug)]);
    if (!f || !f.active) throw new HttpError(404, 'الاستمارة غير متوفّرة');
    return f;
  };
  route('GET', '/api/public/forms', null, async ({ query }) => {
    const f = await publicForm(query.get('slug'));
    return { form: { slug: f.slug, title: f.title, intro: f.intro, fields: f.fields } };
  });
  route('POST', '/api/public/forms', null, async ({ body }) => {
    if (body?.website) throw bad('طلب غير صالح');
    const f = await publicForm(body?.slug);
    const recent = await one(`SELECT COUNT(*)::int AS n FROM form_responses WHERE form_id = $1 AND created_at > now() - interval '1 hour'`, [f.id]);
    if (recent.n > 200) throw new HttpError(429, 'طلبات كثيرة، حاول لاحقًا');
    const ans = body?.answers || {};
    const data = {};
    for (const fl of f.fields) {
      if (fl.type === 'section') continue;
      let v = ans[fl.key];
      if (fl.type === 'checkbox') {
        v = (Array.isArray(v) ? v : v ? [v] : []).map(String).filter((x) => fl.options.includes(x));
        if (fl.required && !v.length) throw bad(`«${fl.label}» مطلوب`);
        data[fl.key] = v;
        continue;
      }
      v = v == null ? '' : String(v).trim().slice(0, fl.type === 'textarea' ? 3000 : 300);
      if (!v) { if (fl.required) throw bad(`«${fl.label}» مطلوب`); continue; }
      if ((fl.type === 'select' || fl.type === 'radio') && !fl.options.includes(v)) throw bad(`«${fl.label}»: اختيار غير صالح`);
      if (fl.type === 'yesno' && !['نعم', 'لا'].includes(v)) throw bad(`«${fl.label}»: اختيار غير صالح`);
      if (fl.type === 'number' && !Number.isFinite(Number(v))) throw bad(`«${fl.label}»: لازم رقم`);
      if (fl.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`«${fl.label}»: تاريخ غير صالح`);
      if (fl.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw bad(`«${fl.label}»: بريد غير صالح`);
      if (fl.type === 'phone' && (v.replace(/\D/g, '').length < 8)) throw bad(`«${fl.label}»: رقم غير صالح`);
      data[fl.key] = v;
    }
    if (!Object.keys(data).length) throw bad('الاستمارة فارغة');
    await pool.query('INSERT INTO form_responses (form_id, data) VALUES ($1, $2)', [f.id, JSON.stringify(data)]);
    return [201, { ok: true, thanks: f.thanks || 'شكرًا، وصلنا جوابك.' }];
  });
}
