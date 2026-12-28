// ---------- 🧭 التربّصات: همزة وصل بين أصحاب المشاريع وتلاميذ المركز (13–16 سنة) ----------
// العروض: رابط عام education.feed.tn/stage، والعرض ما يطلع للأولياء كان بعد موافقة الإدارة.
// المطالب: الوليّ من حسابو، لأبنائو برك، وبموافقتو. الشركة ما تشوف حتى معطى على التلميذ: المركز هو الوسيط.

export const STAGE_FIELDS = [
  'تجارة وبيع', 'إعلامية وبرمجة', 'تصميم وميديا', 'صحّة وصيدلية', 'مطاعم وطبخ', 'حِرف (نجارة، كهرباء، ميكانيك…)',
  'تجميل وحلاقة', 'فلاحة وبيئة', 'تعليم وطفولة', 'رياضة', 'سياحة وفندقة', 'إدارة ومحاسبة', 'فنون وموسيقى', 'أخرى',
];
const OFFER_STATUS = ['pending', 'open', 'closed', 'rejected'];
const APP_STATUS = ['new', 'proposed', 'accepted', 'done', 'declined', 'withdrawn'];

export function registerStage({ route, one, all, HttpError, text }) {
  const bad = (m) => new HttpError(400, m);
  const int = (v, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const readOffer = (b) => {
    const field = text(b.field, { required: true, max: 80, name: 'المجال' });
    if (!STAGE_FIELDS.includes(field)) throw bad('المجال غير صالح');
    const phone = text(b.contact_phone, { required: true, max: 40, name: 'الهاتف' });
    if (phone.replace(/\D/g, '').length < 8) throw bad('رقم الهاتف غير صالح');
    const email = text(b.contact_email, { max: 120, name: 'البريد' }) || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('البريد غير صالح');
    const age_min = int(b.age_min, 10, 20), age_max = int(b.age_max, 10, 20);
    if (age_min && age_max && age_min > age_max) throw bad('العمر الأدنى أكبر من الأقصى');
    return {
      company: text(b.company, { required: true, max: 160, name: 'اسم الشركة أو المحلّ' }),
      field,
      activity: text(b.activity, { max: 200, name: 'النشاط' }) || null,
      city: text(b.city, { max: 80, name: 'المدينة' }) || null,
      address: text(b.address, { max: 300, name: 'العنوان' }) || null,
      contact_name: text(b.contact_name, { max: 120, name: 'اسم المسؤول' }) || null,
      contact_phone: phone,
      contact_email: email,
      places: int(b.places, 1, 50) || 1,
      age_min, age_max,
      period: text(b.period, { max: 200, name: 'الفترة' }) || null,
      details: text(b.details, { max: 2000, name: 'التفاصيل' }) || null,
    };
  };
  const insertOffer = (v, status) => one(
    `INSERT INTO intern_offers (company, field, activity, city, address, contact_name, contact_phone, contact_email, places, age_min, age_max, period, details, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [v.company, v.field, v.activity, v.city, v.address, v.contact_name, v.contact_phone, v.contact_email, v.places, v.age_min, v.age_max, v.period, v.details, status]
  );
  // ما يشوفو الوليّ من العرض: بلا هاتف ولا عنوان ولا مسؤول
  const OFFER_PUBLIC = 'o.id, o.company, o.field, o.activity, o.city, o.places, o.age_min, o.age_max, o.period, o.details';

  // ---- العموم: صاحب المشروع يحطّ عرض ----
  route('GET', '/api/public/stage', null, async () => ({ fields: STAGE_FIELDS }));
  route('POST', '/api/public/stage', null, async ({ body }) => {
    if (body?.website) throw bad('طلب غير صالح');
    const recent = await one(`SELECT COUNT(*)::int AS n FROM intern_offers WHERE created_at > now() - interval '1 hour'`);
    if (recent.n > 40) throw new HttpError(429, 'طلبات كثيرة، حاول لاحقًا');
    const o = await insertOffer(readOffer(body || {}), 'pending');
    return [201, { ok: true, id: o.id }];
  });

  // ---- الوليّ: أبنائو، العروض المفتوحة، ومطالبو ----
  route('GET', '/api/stage/parent', ['parent'], async ({ user }) => {
    const children = await all(
      `SELECT id, full_name, level, birth_date::text, CASE WHEN birth_date IS NULL THEN NULL ELSE date_part('year', age(birth_date))::int END AS age
       FROM students WHERE parent_id = $1 ORDER BY full_name`, [user.id]);
    const offers = await all(`SELECT ${OFFER_PUBLIC} FROM intern_offers o WHERE o.status = 'open' ORDER BY o.created_at DESC`);
    const applications = await all(
      `SELECT a.id, a.student_id, s.full_name AS student_name, a.fields, a.goals, a.skills, a.availability, a.status, a.created_at,
         w.company AS wish_company, o.company AS offer_company, o.field AS offer_field, o.city AS offer_city, o.period AS offer_period
       FROM intern_applications a JOIN students s ON s.id = a.student_id
       LEFT JOIN intern_offers w ON w.id = a.wish_offer_id LEFT JOIN intern_offers o ON o.id = a.offer_id
       WHERE s.parent_id = $1 ORDER BY a.created_at DESC`, [user.id]);
    return { children, offers, applications, fields: STAGE_FIELDS };
  });
  route('POST', '/api/stage/applications', ['parent'], async ({ user, body }) => {
    const st = await one('SELECT id FROM students WHERE id = $1 AND parent_id = $2', [Number(body?.student_id) || 0, user.id]);
    if (!st) throw bad('اختار واحد من أبنائك');
    if (body?.consent !== true) throw bad('لازم توافق كوليّ قبل ما تبعث المطلب');
    const fields = (Array.isArray(body.fields) ? body.fields : []).filter((f) => STAGE_FIELDS.includes(f));
    if (!fields.length) throw bad('اختار مجال واحد على الأقلّ');
    if (fields.length > 5) throw bad('5 مجالات أقصى حدّ');
    const open = await one(`SELECT 1 FROM intern_applications WHERE student_id = $1 AND status IN ('new', 'proposed', 'accepted')`, [st.id]);
    if (open) throw bad('عندو مطلب مفتوح من قبل. استنّى ردّ المركز والا اسحبو.');
    let wish = Number(body.wish_offer_id) || null;
    if (wish && !(await one(`SELECT 1 FROM intern_offers WHERE id = $1 AND status = 'open'`, [wish]))) wish = null;
    const a = await one(
      `INSERT INTO intern_applications (student_id, parent_id, fields, goals, skills, availability, wish_offer_id, consent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING id`,
      [st.id, user.id, JSON.stringify(fields), text(body.goals, { required: true, max: 1500, name: 'شنوّة يحبّ يتعلّم' }),
        text(body.skills, { max: 1000, name: 'المهارات' }) || null, text(body.availability, { max: 300, name: 'الوقت المتاح' }) || null, wish]
    );
    return [201, { id: a.id }];
  });
  route('POST', '/api/stage/applications/:id/withdraw', ['parent'], async ({ user, params }) => {
    const r = await one(
      `UPDATE intern_applications a SET status = 'withdrawn', updated_at = now() FROM students s
       WHERE a.id = $1 AND s.id = a.student_id AND s.parent_id = $2 AND a.status IN ('new', 'proposed') RETURNING a.id`, [params.id, user.id]);
    if (!r) throw new HttpError(404, 'المطلب غير موجود');
    return { ok: true };
  });

  // ---- الإدارة ----
  route('GET', '/api/stage', ['admin'], async () => {
    const offers = await all(`SELECT o.*, (SELECT COUNT(*) FROM intern_applications a WHERE a.offer_id = o.id AND a.status IN ('proposed', 'accepted', 'done'))::int AS taken
      FROM intern_offers o ORDER BY CASE o.status WHEN 'pending' THEN 0 WHEN 'open' THEN 1 ELSE 2 END, o.created_at DESC`);
    const applications = await all(
      `SELECT a.*, s.full_name AS student_name, s.level, CASE WHEN s.birth_date IS NULL THEN NULL ELSE date_part('year', age(s.birth_date))::int END AS age,
         p.full_name AS parent_name, p.phone AS parent_phone, w.company AS wish_company, o.company AS offer_company
       FROM intern_applications a JOIN students s ON s.id = a.student_id LEFT JOIN users p ON p.id = s.parent_id
       LEFT JOIN intern_offers w ON w.id = a.wish_offer_id LEFT JOIN intern_offers o ON o.id = a.offer_id
       ORDER BY CASE a.status WHEN 'new' THEN 0 WHEN 'proposed' THEN 1 WHEN 'accepted' THEN 2 ELSE 3 END, a.created_at DESC`);
    return { offers, applications, fields: STAGE_FIELDS };
  });
  route('POST', '/api/stage/offers', ['admin'], async ({ body }) => [201, { offer: await insertOffer(readOffer(body || {}), 'open') }]);
  route('PUT', '/api/stage/offers/:id', ['admin'], async ({ params, body }) => {
    const cur = await one('SELECT * FROM intern_offers WHERE id = $1', [params.id]);
    if (!cur) throw new HttpError(404, 'العرض غير موجود');
    const v = body?.company !== undefined ? readOffer(body) : cur;
    const status = body?.status === undefined ? cur.status : OFFER_STATUS.includes(body.status) ? body.status : null;
    if (!status) throw bad('الحالة غير صالحة');
    const note = body?.admin_note === undefined ? cur.admin_note : text(body.admin_note, { max: 1000, name: 'الملاحظة' }) || null;
    const o = await one(
      `UPDATE intern_offers SET company = $2, field = $3, activity = $4, city = $5, address = $6, contact_name = $7, contact_phone = $8, contact_email = $9,
         places = $10, age_min = $11, age_max = $12, period = $13, details = $14, status = $15, admin_note = $16, updated_at = now() WHERE id = $1 RETURNING *`,
      [params.id, v.company, v.field, v.activity, v.city, v.address, v.contact_name, v.contact_phone, v.contact_email, v.places, v.age_min, v.age_max, v.period, v.details, status, note]
    );
    return { offer: o };
  });
  route('DELETE', '/api/stage/offers/:id', ['admin'], async ({ params }) => {
    const r = await one('DELETE FROM intern_offers WHERE id = $1 RETURNING id', [params.id]);
    if (!r) throw new HttpError(404, 'العرض غير موجود');
    return { ok: true };
  });
  route('PUT', '/api/stage/applications/:id', ['admin'], async ({ params, body }) => {
    const cur = await one('SELECT * FROM intern_applications WHERE id = $1', [params.id]);
    if (!cur) throw new HttpError(404, 'المطلب غير موجود');
    const status = body?.status === undefined ? cur.status : APP_STATUS.includes(body.status) ? body.status : null;
    if (!status) throw bad('الحالة غير صالحة');
    let offer = body?.offer_id === undefined ? cur.offer_id : Number(body.offer_id) || null;
    if (offer && !(await one('SELECT 1 FROM intern_offers WHERE id = $1', [offer]))) throw bad('العرض غير موجود');
    if (['proposed', 'accepted', 'done'].includes(status) && !offer) throw bad('اختار العرض اللي تقترحو عليه');
    const note = body?.admin_note === undefined ? cur.admin_note : text(body.admin_note, { max: 1000, name: 'الملاحظة' }) || null;
    await one('UPDATE intern_applications SET status = $2, offer_id = $3, admin_note = $4, updated_at = now() WHERE id = $1 RETURNING id', [params.id, status, offer, note]);
    return { ok: true };
  });
}
