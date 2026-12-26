// ---------- 🏨 حجز الغرف في دار أوغوز ----------
// الغرف والأجنحة مأخوذة من daroguz.com ومربوطة بملف «Répartition des chambres» (الطابق، عدد الكبار والصغار).
// الصفحة مخفيّة حتى يفعّلها المدير، ويختار من يراها ويحجز: أولياء الدعم، أولياء التربوي، المدرّسون،
// أو أشخاص من خارج فيد برابط عمومي (education.feed.tn/rooms). المدير يدخل سعر كل غرفة، والإدارة تؤكّد الحجز.
// غرفة واحدة = حجز واحد قائم (فهرس فريد في القاعدة).

export const FLOORS = { rdc: 'الطابق الأرضي', 1: 'الطابق الأوّل', 2: 'الطابق الثاني' };
export const STAY_AUDIENCES = {
  support: 'أولياء تلاميذ دروس الدعم',
  program: 'أولياء أطفال البرنامج التربوي',
  teachers: 'المدرّسون والمؤطّرون',
  public: 'أشخاص من خارج فيد (رابط عمومي)',
};
const AUD_DEFAULT = ['support', 'program'];
// مجموعات المشاركين (لبرنامج كل مجموعة)
export const STAY_GROUPS = {
  parent: 'الأولياء',
  teen_boy: 'الأبناء أكثر من 12 سنة',
  teen_girl: 'البنات أكثر من 12 سنة',
  k9: 'من 9 إلى 12 سنة',
  k6: 'من 6 إلى 9 سنوات',
  k0: 'دون 6 سنوات',
};
// الأقسام التي يظهرها المشرف للمشاركين أو يخفيها
const STAY_SECTIONS = ['agenda', 'groups', 'polls', 'roles'];

export function registerStay({ route, one, all, pool, HttpError, text, stayAccount }) {
  const bad = (m) => new HttpError(400, m);
  const num = (v) => (v == null ? null : Number(v));
  const iso = (d) => (d == null ? null : d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  // عدد الليالي بين تاريخ البداية والنهاية (1 إن لم تُحدَّد التواريخ)
  const nightsOf = (ev) => {
    if (!ev.start_date || !ev.end_date) return 1;
    return Math.max(1, Math.round((new Date(iso(ev.end_date)) - new Date(iso(ev.start_date))) / 86400000));
  };
  const evOut = (e) => {
    const audience = (Array.isArray(e.audience) ? e.audience : AUD_DEFAULT).filter((a) => STAY_AUDIENCES[a]);
    return {
      id: e.id, title: e.title, venue: e.venue || '', start_date: iso(e.start_date), end_date: iso(e.end_date), nights: nightsOf(e),
      info: e.info || '', unit: e.unit, enabled: e.enabled, audience, archived: e.archived,
      deposit: num(e.deposit), photos: Array.isArray(e.photos) ? e.photos : [],
      show: Object.fromEntries(STAY_SECTIONS.map((k) => [k, !!e.show_sections?.[k]])),
    };
  };
  const eventById = async (id) => {
    const e = await one('SELECT * FROM stay_events WHERE id = $1', [Number(id) || 0]);
    if (!e) throw new HttpError(404, 'الملتقى غير موجود');
    return evOut(e);
  };
  const allEvents = async () => (await all('SELECT * FROM stay_events ORDER BY archived, COALESCE(start_date, created_at::date) DESC, id DESC')).map(evOut);
  const roomOut = (r) => ({
    id: r.id, event_id: r.event_id, slug: r.slug, name: r.name, kind: r.kind, floor: r.floor, floor_label: FLOORS[r.floor] || r.floor,
    bedrooms: r.bedrooms, adults: r.adults, children: r.children, label: r.label, features: r.features, photos: r.photos, tour: r.tour || [],
    price: num(r.price), active: r.active,
  });
  const live = `status IN ('pending', 'confirmed')`;

  // هل يرى هذا الحساب هذا الملتقى؟ (حسب اختيار المدير)
  async function eligible(user, ev) {
    if (!ev.enabled || ev.archived || !user) return false;
    if (user.role === 'admin') return true;
    // 👥 مدعوّ بالاسم: يرى الملتقى مهما كانت الفئة
    if (await one('SELECT 1 FROM stay_invites WHERE event_id = $1 AND user_id = $2', [ev.id, user.id])) return true;
    // 🏨 عنده حجز في هذا الملتقى: يرى غرفته وخلاصه مهما كانت الفئة
    if (await one(`SELECT 1 FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id WHERE r.event_id = $1 AND b.parent_id = $2 AND b.status <> 'cancelled' LIMIT 1`, [ev.id, user.id])) return true;
    if (user.role === 'teacher') return ev.audience.includes('teachers');
    if (user.role !== 'parent') return false;
    if (ev.audience.includes('support') && (await one(`SELECT 1 FROM students WHERE parent_id = $1 AND status = 'studying' LIMIT 1`, [user.id]))) return true;
    if (ev.audience.includes('program') && (await one(`SELECT 1 FROM program_children WHERE parent_id = $1 AND status = 'active' LIMIT 1`, [user.id]))) return true;
    return false;
  }
  const visibleEvents = async (user) => {
    // دون ملتقى مفعّل: لا طلبات أخرى (يُستدعى عند كل دخول)
    const open = (await allEvents()).filter((e) => e.enabled && !e.archived);
    const out = [];
    for (const ev of open) if (await eligible(user, ev)) out.push(ev);
    return out;
  };
  // للقائمة: هل يظهر رابط الملتقى
  // للصفحة الرئيسيّة: الملتقى المفتوح + غرفة الوليّ وخلاصه (false إن لا ملتقى)
  const stayVisible = async (user) => {
    const list = await visibleEvents(user);
    if (!list.length) return false;
    const ev = list[0];
    const mine = (await bookingsOf(ev, { parentId: user.id })).filter((b) => b.status !== 'cancelled');
    const rooms = mine.length ? await all('SELECT id, name FROM stay_rooms WHERE id = ANY($1::int[])', [mine.map((b) => b.room_id)]) : [];
    return {
      id: ev.id, title: ev.title,
      bookings: mine.map((b) => ({ room: rooms.find((r) => r.id === b.room_id)?.name || '', status: b.status, total: b.total, paid: b.paid, remaining: b.remaining })),
    };
  };

  const takenRooms = async (eventId) =>
    new Set((await all(`SELECT b.room_id FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id WHERE r.event_id = $1 AND b.${live}`, [eventId])).map((r) => r.room_id));
  const publicView = (ev, rooms, taken, mine = new Map()) => ({
    settings: { title: ev.title, info: ev.info, unit: ev.unit, venue: ev.venue, start_date: ev.start_date, end_date: ev.end_date, nights: ev.nights },
    event: { id: ev.id, title: ev.title },
    rooms: rooms.map((r) => ({ ...roomOut(r), status: mine.has(r.id) ? 'mine' : taken.has(r.id) ? 'taken' : 'free' })),
  });

  // الحجوزات مع المبلغ الجملي والدفعات
  async function bookingsOf(ev, { parentId = null, staff = false } = {}) {
    const rows = await all(
      `SELECT b.id, b.room_id, b.parent_id, b.adults, b.children, b.note, b.status, b.price, b.total, b.created_at,
         COALESCE(u.full_name, b.guest_name) AS parent_name, COALESCE(u.phone, b.guest_phone) AS parent_phone,
         CASE WHEN b.parent_id IS NULL THEN 'guest' ELSE u.role END AS booker,
         (SELECT string_agg(st.full_name, '، ' ORDER BY st.full_name) FROM students st WHERE st.parent_id = u.id AND st.status <> 'left') AS kids,
         COALESCE((SELECT json_agg(json_build_object('id', p.id, 'amount', p.amount, 'paid_on', p.paid_on, 'note', p.note) ORDER BY p.paid_on, p.id)
           FROM stay_payments p WHERE p.booking_id = b.id), '[]') AS payments,
         COALESCE((SELECT json_agg(json_build_object('id', x.id, 'label', x.label, 'unit_price', x.unit_price, 'qty', x.qty, 'amount', x.amount) ORDER BY x.id)
           FROM stay_extras x WHERE x.booking_id = b.id), '[]') AS extras
       FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id LEFT JOIN users u ON u.id = b.parent_id
       WHERE r.event_id = $1 AND ${staff ? `(b.status <> 'cancelled' OR b.updated_at > now() - interval '30 days')` : 'b.parent_id = $2'}
       ORDER BY b.created_at DESC`,
      staff ? [ev.id] : [ev.id, parentId]
    );
    return rows.map((b) => {
      const payments = b.payments.map((p) => ({ ...p, amount: Number(p.amount), paid_on: iso(p.paid_on) }));
      const r3 = (n) => Math.round(n * 1000) / 1000;
      // المبلغ الجملي = الإقامة (سعر الليلة × الليالي أو المبلغ المعدَّل) + الأسعار الإضافيّة
      const roomTotal = b.total != null ? Number(b.total) : b.price != null ? Number(b.price) * ev.nights : null;
      const extras = b.extras.map((x) => ({ ...x, unit_price: Number(x.unit_price), qty: Number(x.qty), amount: Number(x.amount) }));
      const extrasTotal = r3(extras.reduce((t, x) => t + x.amount, 0));
      const total = roomTotal == null && !extras.length ? null : r3((roomTotal || 0) + extrasTotal);
      const paid = r3(payments.reduce((t, p) => t + p.amount, 0));
      return {
        ...b, price: num(b.price), room_total: roomTotal, extras, extras_total: extrasTotal, total, total_set: b.total != null, payments, paid,
        remaining: total == null ? null : Math.max(0, Math.round((total - paid) * 1000) / 1000),
        ...(staff ? {} : { parent_phone: undefined, kids: undefined }),
      };
    });
  }

  // الملتقى المطلوب (?event=) أو الأحدث المتاح لهذا الحساب
  async function pickEvent(user, query) {
    const want = Number(query?.get?.('event')) || 0;
    if (user.role === 'admin') {
      const list = await allEvents();
      const ev = list.find((e) => e.id === want) || list.find((e) => !e.archived) || list[0];
      if (!ev) throw new HttpError(404, 'لا يوجد ملتقى');
      return { ev, list };
    }
    const list = await visibleEvents(user);
    const ev = list.find((e) => e.id === want) || list[0];
    if (!ev) throw new HttpError(403, 'هذه الصفحة غير متاحة حاليًا');
    return { ev, list };
  }
  const brief = (list) => list.map((e) => ({ id: e.id, title: e.title, start_date: e.start_date, end_date: e.end_date, enabled: e.enabled, archived: e.archived }));

  route('GET', '/api/stay', ['admin', 'parent', 'teacher'], async ({ user, query }) => {
    const { ev, list } = await pickEvent(user, query);
    const staff = user.role === 'admin';
    const rooms = await all(`SELECT * FROM stay_rooms WHERE event_id = $1 ${staff ? '' : 'AND active'} ORDER BY kind, sort, id`, [ev.id]);
    const bookings = await bookingsOf(ev, { parentId: user.id, staff });
    const taken = await takenRooms(ev.id);
    if (!staff) {
      const mine = new Map(bookings.filter((b) => b.status !== 'cancelled').map((b) => [b.room_id, b]));
      return { ...publicView(ev, rooms, taken, mine), events: brief(list), bookings };
    }
    return {
      settings: ev,
      event: { id: ev.id, title: ev.title },
      events: brief(list),
      audiences: STAY_AUDIENCES,
      rooms: rooms.map((r) => ({ ...roomOut(r), status: taken.has(r.id) ? 'taken' : 'free' })),
      bookings,
    };
  });

  // إعدادات الملتقى (العنوان، المكان، التواريخ، النصّ، من يراه): التفعيل ومن يراه من صلاحيات المدير
  function readEvent(body, cur = {}) {
    const pick = (k, f) => (body?.[k] === undefined ? cur[k] : f(body[k]));
    const dateOf = (v, name) => {
      if (v === null || v === '') return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw bad(`${name} غير صالح`);
      return String(v);
    };
    const v = {
      title: pick('title', (x) => text(x, { required: true, max: 120, name: 'العنوان' })),
      venue: pick('venue', (x) => text(x, { max: 120, name: 'المكان' }) || ''),
      start_date: pick('start_date', (x) => dateOf(x, 'تاريخ البداية')),
      end_date: pick('end_date', (x) => dateOf(x, 'تاريخ النهاية')),
      info: pick('info', (x) => text(x, { max: 1500, name: 'المعلومات' }) || ''),
      unit: pick('unit', (x) => text(x, { required: true, max: 40, name: 'وحدة السعر' })),
      enabled: pick('enabled', (x) => x === true),
      archived: pick('archived', (x) => x === true),
      deposit: pick('deposit', (x) => {
        if (x === null || x === '') return null;
        const n = Number(x);
        if (!Number.isFinite(n) || n < 0 || n > 100000) throw bad('الدفعة الأولى غير صالحة');
        return n;
      }),
      photos: pick('photos', (x) => (Array.isArray(x) ? x.map(String).filter((u) => /^(stay\/|\/api\/stay\/media\/\d+$)/.test(u)).slice(0, 30) : [])),
      audience: pick('audience', (x) => {
        if (!Array.isArray(x)) throw bad('اختر من يرى الصفحة');
        const a = [...new Set(x.map(String))].filter((k) => STAY_AUDIENCES[k]);
        if (!a.length) throw bad('اختر فئة واحدة على الأقلّ');
        return a;
      }),
    };
    if (!v.title) throw bad('العنوان مطلوب');
    if (v.start_date && v.end_date && v.end_date <= v.start_date) throw bad('تاريخ النهاية يجب أن يكون بعد البداية');
    return v;
  }
  const saveEvent = async (id, v) =>
    evOut(
      await one(
        `UPDATE stay_events SET title = $2, venue = $3, start_date = $4, end_date = $5, info = $6, unit = $7, enabled = $8, archived = $9, audience = $10,
           deposit = $11, photos = $12
         WHERE id = $1 RETURNING *`,
        [id, v.title, v.venue, v.start_date, v.end_date, v.info, v.unit, v.enabled, v.archived, JSON.stringify(v.audience), v.deposit ?? null, JSON.stringify(v.photos || [])]
      )
    );
  const putSettings = async (user, ev, body) => {
    if (!user.super_admin && (body?.enabled !== undefined || body?.audience !== undefined || body?.archived !== undefined)) {
      throw new HttpError(403, 'التفعيل من صلاحيات المدير');
    }
    return { settings: await saveEvent(ev.id, readEvent(body, ev)) };
  };
  route('PUT', '/api/stay/events/:id', ['admin'], async ({ user, params, body }) => putSettings(user, await eventById(params.id), body));
  // توافق: إعدادات الملتقى الحالي
  route('PUT', '/api/stay/settings', ['admin'], async ({ user, body }) => {
    if (!user.super_admin) throw new HttpError(403, 'التفعيل من صلاحيات المدير');
    const { ev } = await pickEvent(user, null);
    return putSettings(user, ev, body);
  });

  // ➕ ملتقى جديد من قالب: ملتقى سابق (المكان، النصّ، الصور، الغرف وصورها، الأسعار، الدفعة الأولى، جدول الأعمال) أو فارغ
  route('POST', '/api/stay/events', ['admin'], async ({ user, body }) => {
    if (!user.super_admin) throw new HttpError(403, 'إنشاء ملتقى من صلاحيات المدير');
    const from = Number(body?.copy_from) || 0;
    const tpl = from ? await eventById(from) : null;
    const want = (k) => body?.[k] === true || (body?.[k] === undefined && k === 'copy_rooms' && !!tpl);
    const base = tpl && want('copy_info') ? { venue: tpl.venue, info: tpl.info, unit: tpl.unit, deposit: tpl.deposit, photos: tpl.photos } : {};
    const v = readEvent({ unit: 'د.ت / الليلة', info: '', venue: '', enabled: false, archived: false, audience: tpl?.audience || AUD_DEFAULT, ...base, ...body }, {});
    const e = await one(
      `INSERT INTO stay_events (title, venue, start_date, end_date, info, unit, enabled, archived, audience, deposit, photos, show_sections)
       VALUES ($1, $2, $3, $4, $5, $6, false, false, $7, $8, $9, $10) RETURNING *`,
      [v.title, v.venue, v.start_date, v.end_date, v.info, v.unit, JSON.stringify(v.audience), v.deposit ?? null, JSON.stringify(v.photos || []),
        JSON.stringify(tpl ? tpl.show : {})]
    );
    if (tpl && want('copy_rooms')) {
      await pool.query(
        `INSERT INTO stay_rooms (event_id, slug, name, kind, floor, bedrooms, adults, children, label, features, photos, tour, site_price, source_url, sort, price, active)
         SELECT $1::int, regexp_replace(slug, '~\\d+$', '') || '~' || $1::text, name, kind, floor, bedrooms, adults, children, label, features, photos, tour, site_price, source_url, sort,
           CASE WHEN $3::boolean THEN price END, active
         FROM stay_rooms WHERE event_id = $2`,
        [e.id, from, body?.copy_prices === true]
      );
    }
    // جدول الأعمال: نفس الأنشطة، تتزحزح بنفس الفرق بين تاريخي البداية
    if (tpl && want('copy_agenda') && tpl.start_date && v.start_date) {
      const shift = Math.round((new Date(v.start_date) - new Date(tpl.start_date)) / 86400000);
      await pool.query(
        `INSERT INTO stay_agenda (event_id, day, start_time, end_time, title, place, note, groups)
         SELECT $1, day + $3::int, start_time, end_time, title, place, note, groups FROM stay_agenda WHERE event_id = $2`,
        [e.id, from, shift]
      );
    }
    // المصاريف كقائمة جاهزة (نفس البيانات، المبالغ فارغة للتعمير)
    if (tpl && want('copy_expenses')) {
      await pool.query(
        `INSERT INTO stay_expenses (event_id, label, category, amount, paid, created_by)
         SELECT $1, label, category, CASE WHEN $3::boolean THEN amount ELSE 0 END, 0, $4 FROM stay_expenses WHERE event_id = $2 ORDER BY id`,
        [e.id, from, body?.copy_prices === true, user.id]
      );
    }
    return [201, { event: evOut(e) }];
  });

  // 🏕️ كل الملتقيات مع حصيلتها: الحجوزات، المداخيل (الجملي والمقبوض) والمصاريف (الجملي والمدفوع)
  route('GET', '/api/stay/events', ['admin'], async () => {
    const list = await allEvents();
    const stats = await all(
      `SELECT e.id,
         (SELECT COUNT(*) FROM stay_rooms r WHERE r.event_id = e.id)::int AS rooms,
         (SELECT COUNT(*) FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id WHERE r.event_id = e.id AND b.status IN ('pending', 'confirmed'))::int AS bookings,
         (SELECT COALESCE(SUM(b.adults + b.children), 0) FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id WHERE r.event_id = e.id AND b.status = 'confirmed')::int AS persons,
         (SELECT COALESCE(SUM(p.amount), 0) FROM stay_payments p JOIN stay_bookings b ON b.id = p.booking_id JOIN stay_rooms r ON r.id = b.room_id WHERE r.event_id = e.id)::float8 AS collected,
         (SELECT COALESCE(SUM(x.amount), 0) FROM stay_expenses x WHERE x.event_id = e.id)::float8 AS expenses,
         (SELECT COALESCE(SUM(x.paid), 0) FROM stay_expenses x WHERE x.event_id = e.id)::float8 AS expenses_paid
       FROM stay_events e`
    );
    const byId = new Map(stats.map((x) => [x.id, x]));
    const out = [];
    for (const ev of list) {
      const bks = (await bookingsOf(ev, { staff: true })).filter((b) => b.status === 'confirmed');
      const billed = Math.round(bks.reduce((t, b) => t + (b.total || 0), 0) * 1000) / 1000;
      const st = byId.get(ev.id) || {};
      out.push({ ...ev, stats: { ...st, billed, result: Math.round((billed - (st.expenses || 0)) * 1000) / 1000, cash: Math.round(((st.collected || 0) - (st.expenses_paid || 0)) * 1000) / 1000 } });
    }
    return { events: out };
  });

  // 💸 مصاريف الملتقى
  const STAY_EXP_CATS = { venue: 'الإقامة والمكان', food: 'الأكل', transport: 'النقل', activities: 'الأنشطة والتنشيط', staff: 'المؤطّرون', gifts: 'الهدايا والجوائز', print: 'الطباعة', other: 'أخرى' };
  const readExpense = (body, cur = {}) => {
    const pick = (k, f) => (body?.[k] === undefined ? cur[k] : f(body[k]));
    const money_ = (v, n) => {
      const x = Number(v);
      if (!Number.isFinite(x) || x < 0 || x > 1000000) throw bad(`${n} غير صالح`);
      return Math.round(x * 1000) / 1000;
    };
    const v = {
      label: pick('label', (x) => text(x, { required: true, max: 120, name: 'البيان' })),
      category: pick('category', (x) => (STAY_EXP_CATS[x] ? x : 'other')) || 'other',
      amount: pick('amount', (x) => money_(x, 'المبلغ')),
      paid: pick('paid', (x) => money_(x === '' || x == null ? 0 : x, 'المدفوع')) ?? 0,
      date: pick('date', (x) => (x && /^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? String(x) : null)),
      note: pick('note', (x) => text(x, { max: 200, name: 'الملاحظة' }) || null),
    };
    if (!v.label) throw bad('البيان مطلوب');
    if (v.amount == null) throw bad('المبلغ مطلوب');
    if (v.paid > v.amount) throw bad('المدفوع أكثر من المبلغ');
    return v;
  };
  const expOut = (x) => ({ ...x, amount: Number(x.amount), paid: Number(x.paid), left: Math.round((Number(x.amount) - Number(x.paid)) * 1000) / 1000, date: iso(x.date), category_label: STAY_EXP_CATS[x.category] || x.category });
  route('GET', '/api/stay/events/:id/expenses', ['admin'], async ({ params }) => {
    const ev = await eventById(params.id);
    const rows = (await all('SELECT * FROM stay_expenses WHERE event_id = $1 ORDER BY COALESCE(date, created_at::date), id', [ev.id])).map(expOut);
    return { expenses: rows, categories: STAY_EXP_CATS };
  });
  route('POST', '/api/stay/events/:id/expenses', ['admin'], async ({ user, params, body }) => {
    const ev = await eventById(params.id);
    const v = readExpense(body);
    const x = await one(
      `INSERT INTO stay_expenses (event_id, label, category, amount, paid, date, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [ev.id, v.label, v.category, v.amount, v.paid, v.date, v.note, user.id]
    );
    return [201, { expense: expOut(x) }];
  });
  route('PUT', '/api/stay/expenses/:id', ['admin'], async ({ params, body }) => {
    const cur = await one('SELECT * FROM stay_expenses WHERE id = $1', [params.id]);
    if (!cur) throw new HttpError(404, 'المصروف غير موجود');
    const v = readExpense(body, { ...cur, amount: Number(cur.amount), paid: Number(cur.paid), date: iso(cur.date) });
    const x = await one('UPDATE stay_expenses SET label = $2, category = $3, amount = $4, paid = $5, date = $6, note = $7 WHERE id = $1 RETURNING *',
      [cur.id, v.label, v.category, v.amount, v.paid, v.date, v.note]);
    return { expense: expOut(x) };
  });
  route('DELETE', '/api/stay/expenses/:id', ['admin'], async ({ params }) => {
    const { rowCount } = await pool.query('DELETE FROM stay_expenses WHERE id = $1', [params.id]);
    if (!rowCount) throw new HttpError(404, 'المصروف غير موجود');
    return { ok: true };
  });

  // 📷 رفع صورة (المكان أو غرفة): صورة مصغّرة من المتصفّح (data URL)
  route('POST', '/api/stay/media', ['admin'], async ({ body }) => {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/=]+$/.exec(String(body?.data || ''));
    if (!m) throw bad('الصورة غير صالحة');
    if (body.data.length > 2_500_000) throw bad('الصورة كبيرة برشا');
    const evId = Number(body?.event_id) || null;
    const r = await one('INSERT INTO stay_media (event_id, mime, data) VALUES ($1, $2, $3) RETURNING id', [evId, m[1], body.data]);
    return [201, { url: `/api/stay/media/${r.id}` }];
  });
  route('GET', '/api/stay/media/:id', null, async ({ params }) => {
    const d = await one('SELECT mime, data FROM stay_media WHERE id = $1', [params.id]);
    if (!d) throw new HttpError(404, 'الصورة غير موجودة');
    return new Response(Buffer.from(d.data.slice(d.data.indexOf(',') + 1), 'base64'), {
      headers: { 'Content-Type': d.mime, 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
  });

  // ➕ غرفة جديدة في ملتقى (مكان آخر غير دار أوغوز)
  route('POST', '/api/stay/events/:id/rooms', ['admin'], async ({ params, body }) => {
    const ev = await eventById(params.id);
    const name = text(body?.name, { required: true, max: 60, name: 'اسم الغرفة' });
    const kind = body?.kind === 'suite' ? 'suite' : 'room';
    const int = (v, min, max, n) => {
      const x = Number(v);
      if (!Number.isInteger(x) || x < min || x > max) throw bad(`${n} غير صالح`);
      return x;
    };
    const adults = int(body?.adults, 1, 20, 'عدد الأسرّة');
    const children = int(body?.children ?? 0, 0, 20, 'عدد الكنابات');
    const bedrooms = int(body?.bedrooms ?? (kind === 'suite' ? 2 : 1), 1, 10, 'عدد الغرف');
    const price = body?.price === '' || body?.price == null ? null : Number(body.price);
    if (price != null && (!Number.isFinite(price) || price < 0 || price > 100000)) throw bad('السعر غير صالح');
    const features = String(body?.features || '').split(/\n|،|,/).map((x) => x.trim()).filter(Boolean).slice(0, 15);
    const sort = (await one('SELECT COALESCE(max(sort), 0) + 1 AS n FROM stay_rooms WHERE event_id = $1', [ev.id])).n;
    const r = await one(
      `INSERT INTO stay_rooms (event_id, slug, name, kind, floor, bedrooms, adults, children, label, features, sort, price)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [ev.id, `r${Date.now().toString(36)}~${ev.id}`, name, kind, text(body?.floor, { max: 40, name: 'الطابق' }) || '', bedrooms, adults, children,
        text(body?.label, { max: 120, name: 'الوصف' }) || '', JSON.stringify(features), sort, price]
    );
    return [201, { room: roomOut(r) }];
  });

  // 🔒 الإدارة تجعل الغرفة محجوزة (دون وليّ: حجز مؤكَّد باسم الإدارة) أو 🔓 متاحة من جديد (إلغاء الحجز القائم)
  route('PUT', '/api/stay/rooms/:id/hold', ['admin'], async ({ user, params, body }) => {
    const room = await one('SELECT * FROM stay_rooms WHERE id = $1', [params.id]);
    if (!room) throw new HttpError(404, 'الغرفة غير موجودة');
    const liveB = await one(`SELECT id FROM stay_bookings WHERE room_id = $1 AND ${live}`, [room.id]);
    if (body?.held) {
      if (liveB) throw new HttpError(409, 'الغرفة محجوزة أصلًا');
      const note = text(body?.note, { max: 200, name: 'الملاحظة' }) || 'محجوزة من الإدارة';
      await one(
        `INSERT INTO stay_bookings (room_id, parent_id, adults, children, note, status, price, total) VALUES ($1, $2, 1, 0, $3, 'confirmed', 0, 0) RETURNING id`,
        [room.id, user.id, note]
      );
    } else if (liveB) {
      await pool.query(`UPDATE stay_bookings SET status = 'cancelled', updated_at = now() WHERE id = $1`, [liveB.id]);
    }
    return { ok: true };
  });

  // السعر وإظهار/إخفاء الغرفة
  route('PUT', '/api/stay/rooms/:id', ['admin'], async ({ params, body }) => {
    const room = await one('SELECT * FROM stay_rooms WHERE id = $1', [params.id]);
    if (!room) throw new HttpError(404, 'الغرفة غير موجودة');
    let price = room.price;
    if (body?.price !== undefined) {
      if (body.price === null || body.price === '') price = null;
      else {
        price = Number(body.price);
        if (!Number.isFinite(price) || price < 0 || price > 100000) throw bad('السعر غير صالح');
      }
    }
    const active = body?.active === undefined ? room.active : body.active === true;
    const photos = Array.isArray(body?.photos)
      ? body.photos.map(String).filter((u) => /^(stay\/|\/api\/stay\/media\/\d+$)/.test(u)).slice(0, 20)
      : room.photos;
    const r = await one('UPDATE stay_rooms SET price = $2, active = $3, photos = $4 WHERE id = $1 RETURNING *', [room.id, price, active, JSON.stringify(photos)]);
    return { room: roomOut(r) };
  });

  // 💰 المبلغ الجملي لعائلة (يحدّده المشرف) والدفعات (تسبقات حتى الخلاص الكامل)
  const bookingFor = async (id) => {
    const b = await one('SELECT * FROM stay_bookings WHERE id = $1', [Number(id) || 0]);
    if (!b) throw new HttpError(404, 'الحجز غير موجود');
    return b;
  };
  route('PUT', '/api/stay/bookings/:id/total', ['admin'], async ({ params, body }) => {
    const b = await bookingFor(params.id);
    let total = null;
    if (body?.total !== null && body?.total !== '') {
      total = Number(body?.total);
      if (!Number.isFinite(total) || total < 0 || total > 1000000) throw bad('المبلغ غير صالح');
    }
    await pool.query('UPDATE stay_bookings SET total = $2, updated_at = now() WHERE id = $1', [b.id, total]);
    return { ok: true };
  });
  route('POST', '/api/stay/bookings/:id/payments', ['admin'], async ({ user, params, body }) => {
    const b = await bookingFor(params.id);
    if (b.status === 'cancelled') throw bad('الحجز ملغى');
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) throw bad('المبلغ غير صالح');
    const paidOn = body?.paid_on ? String(body.paid_on) : null;
    if (paidOn && !/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) throw bad('التاريخ غير صالح');
    const p = await one(
      `INSERT INTO stay_payments (booking_id, amount, paid_on, note, created_by) VALUES ($1, $2, COALESCE($3::date, CURRENT_DATE), $4, $5) RETURNING id`,
      [b.id, amount, paidOn, text(body?.note, { max: 200, name: 'الملاحظة' }), user.id]
    );
    return [201, { payment: p }];
  });
  route('DELETE', '/api/stay/payments/:id', ['admin'], async ({ params }) => {
    const { rowCount } = await pool.query('DELETE FROM stay_payments WHERE id = $1', [params.id]);
    if (!rowCount) throw new HttpError(404, 'الدفعة غير موجودة');
    return { ok: true };
  });

  // ➕ أسعار إضافيّة لكل غرفة (الخرجة العائلية، وجبة كبار، نشاط…): البيان × سعر الوحدة × العدد
  const readExtra = (body) => {
    const label = text(body?.label, { required: true, max: 120, name: 'البيان' });
    const unit = Number(body?.unit_price);
    if (body?.unit_price === '' || body?.unit_price == null || !Number.isFinite(unit) || unit < 0 || unit > 100000) throw bad('السعر غير صالح');
    const qty = body?.qty === undefined || body?.qty === '' || body?.qty === null ? 1 : Number(body.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw bad('العدد غير صالح');
    return { label, unit, qty, amount: Math.round(unit * qty * 1000) / 1000 };
  };
  const extraFor = async (id) => {
    const x = await one('SELECT * FROM stay_extras WHERE id = $1', [Number(id) || 0]);
    if (!x) throw new HttpError(404, 'السعر الإضافي غير موجود');
    return x;
  };
  route('POST', '/api/stay/bookings/:id/extras', ['admin'], async ({ user, params, body }) => {
    const b = await bookingFor(params.id);
    if (b.status === 'cancelled') throw bad('الحجز ملغى');
    const x = readExtra(body);
    const row = await one(
      'INSERT INTO stay_extras (booking_id, label, unit_price, qty, amount, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [b.id, x.label, x.unit, x.qty, x.amount, user.id]
    );
    return [201, { extra: row }];
  });
  route('PUT', '/api/stay/extras/:id', ['admin'], async ({ params, body }) => {
    const cur = await extraFor(params.id);
    const x = readExtra(body);
    await pool.query('UPDATE stay_extras SET label = $2, unit_price = $3, qty = $4, amount = $5 WHERE id = $1', [cur.id, x.label, x.unit, x.qty, x.amount]);
    return { ok: true };
  });
  route('DELETE', '/api/stay/extras/:id', ['admin'], async ({ params }) => {
    const cur = await extraFor(params.id);
    await pool.query('DELETE FROM stay_extras WHERE id = $1', [cur.id]);
    return { ok: true };
  });
  // لكل الغرف المؤكّدة دفعة واحدة: مبلغ للغرفة، أو للشخص (× عدد الأفراد ثمّ يُعدَّل لكل عائلة).
  // الحجز الذي فيه نفس البيان لا يُكرَّر، وغرف الإدارة لا تُحتسب.
  route('POST', '/api/stay/events/:id/extras', ['admin'], async ({ user, params, body }) => {
    const ev = await eventById(params.id);
    const x = readExtra({ ...body, qty: 1 });
    const perPerson = body?.per === 'person';
    const rows = await all(
      `SELECT b.id, b.adults, b.children FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id LEFT JOIN users u ON u.id = b.parent_id
        WHERE r.event_id = $1 AND b.status = 'confirmed' AND COALESCE(u.role, '') <> 'admin'
          AND NOT EXISTS (SELECT 1 FROM stay_extras e WHERE e.booking_id = b.id AND e.label = $2)`,
      [ev.id, x.label]
    );
    for (const b of rows) {
      const qty = perPerson ? Math.min(100, Math.max(1, b.adults + b.children)) : 1;
      await pool.query(
        'INSERT INTO stay_extras (booking_id, label, unit_price, qty, amount, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
        [b.id, x.label, x.unit, qty, Math.round(x.unit * qty * 1000) / 1000, user.id]
      );
    }
    return { added: rows.length };
  });

  // التحقّق من الغرفة والعدد ثمّ الحجز (حساب فيد أو شخص خارجي)
  async function book({ eventIds, userId = null, guestName = null, guestPhone = null, body }) {
    const room = await one('SELECT * FROM stay_rooms WHERE id = $1 AND active', [Number(body?.room_id) || 0]);
    if (!room || !eventIds.includes(room.event_id)) throw new HttpError(404, 'الغرفة غير موجودة');
    if (room.price == null) throw bad('سعر هذه الغرفة لم يُحدَّد بعد');
    const adults = Number(body?.adults);
    const children = Number(body?.children || 0);
    if (!Number.isInteger(adults) || adults < 1) throw bad('عدد الكبار غير صالح');
    if (!Number.isInteger(children) || children < 0) throw bad('عدد الأطفال غير صالح');
    // طفل ينام في سرير كبير لا العكس
    if (adults > room.adults || adults + children > room.adults + room.children) {
      throw bad(`طاقة هذه الغرفة: ${room.adults} كبار${room.children ? ` و${room.children} ${room.children > 1 ? 'أطفال' : 'طفل'}` : ''}`);
    }
    const note = text(body?.note, { max: 500, name: 'الملاحظة' });
    try {
      const b = await one(
        `INSERT INTO stay_bookings (room_id, parent_id, guest_name, guest_phone, adults, children, note, price)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [room.id, userId, guestName, guestPhone, adults, children, note, room.price]
      );
      return [201, { booking: { ...b, price: num(b.price) } }];
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'هذه الغرفة حُجزت للتوّ، اختر غرفة أخرى');
      throw err;
    }
  }

  route('POST', '/api/stay/bookings', ['parent', 'teacher'], async ({ user, body }) => {
    const evs = await visibleEvents(user);
    if (!evs.length) throw new HttpError(403, 'هذه الصفحة غير متاحة حاليًا');
    return book({ eventIds: evs.map((e) => e.id), userId: user.id, body });
  });

  // ---------- 🌐 شخص من خارج فيد: الرابط العمومي education.feed.tn/rooms ----------
  const publicEvents = async () => (await allEvents()).filter((e) => e.enabled && !e.archived && e.audience.includes('public'));
  route('GET', '/api/public/stay', null, async ({ query }) => {
    const list = await publicEvents();
    const ev = list.find((e) => e.id === Number(query.get('event'))) || list[0];
    if (!ev) throw new HttpError(403, 'الحجز غير متاح حاليًا');
    return { ...publicView(ev, await all('SELECT * FROM stay_rooms WHERE event_id = $1 AND active ORDER BY kind, sort, id', [ev.id]), await takenRooms(ev.id)), events: brief(list) };
  });
  route('POST', '/api/public/stay/bookings', null, async ({ body }) => {
    const list = await publicEvents();
    if (!list.length) throw new HttpError(403, 'الحجز غير متاح حاليًا');
    const name = text(body?.name, { required: true, max: 120, name: 'الاسم واللقب' });
    const phone = String(body?.phone || '').replace(/[^\d+]/g, '');
    if (phone.replace(/\D/g, '').length < 8 || phone.length > 16) throw bad('رقم الهاتف غير صالح');
    return book({ eventIds: list.map((e) => e.id), guestName: name, guestPhone: phone, body });
  });

  // ---------- 👥 المدعوّون بحساب ----------
  const invitesOf = (eventId) =>
    all(
      `SELECT u.id, u.full_name, u.role, u.phone, u.username, u.program_staff, u.also_program, u.login_sent_at,
         (SELECT COUNT(*)::int FROM students st WHERE st.parent_id = u.id) + (SELECT COUNT(*)::int FROM program_children c WHERE c.parent_id = u.id) AS kids
       FROM stay_invites i JOIN users u ON u.id = i.user_id WHERE i.event_id = $1 ORDER BY i.created_at DESC`,
      [eventId]
    );
  const invite = (eventId, userId, by) =>
    pool.query('INSERT INTO stay_invites (event_id, user_id, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [eventId, userId, by]);
  route('GET', '/api/stay/events/:id/invites', ['admin'], async ({ params }) => {
    const ev = await eventById(params.id);
    return { invites: await invitesOf(ev.id) };
  });
  // حساب موجود (user_id) أو شخص جديد (الاسم + الهاتف ← حساب جديد)
  route('POST', '/api/stay/events/:id/invites', ['admin'], async ({ user, params, body }) => {
    const ev = await eventById(params.id);
    let target;
    let created = false;
    if (body?.user_id) {
      target = await one(`SELECT id, role FROM users WHERE id = $1`, [Number(body.user_id) || 0]);
      if (!target || !['parent', 'teacher'].includes(target.role)) throw new HttpError(404, 'الحساب غير موجود');
    } else {
      ({ user: target, created } = await stayAccount(body, user));
      if (!['parent', 'teacher'].includes(target.role)) throw bad('رقم الهاتف لحساب إداري: اختر رقمًا آخر');
    }
    await invite(ev.id, target.id, user.id);
    return [201, { user: (await invitesOf(ev.id)).find((x) => x.id === target.id), created }];
  });
  route('DELETE', '/api/stay/events/:id/invites/:userId', ['admin'], async ({ params }) => {
    await pool.query('DELETE FROM stay_invites WHERE event_id = $1 AND user_id = $2', [Number(params.id) || 0, Number(params.userId) || 0]);
    return { ok: true };
  });
  // 🔑 زائر حجز بالرابط العمومي ← حساب: الحجز يصبح باسم الحساب، ويُدعى للملتقى
  route('POST', '/api/stay/bookings/:id/account', ['admin'], async ({ user, params }) => {
    const b = await bookingFor(params.id);
    if (b.parent_id) throw bad('هذا الحجز مربوط بحساب أصلًا');
    const { user: target, created } = await stayAccount({ full_name: b.guest_name, phone: b.guest_phone }, user);
    if (!['parent', 'teacher'].includes(target.role)) throw bad('رقم الهاتف لحساب إداري');
    const room = await one('SELECT event_id FROM stay_rooms WHERE id = $1', [b.room_id]);
    await pool.query('UPDATE stay_bookings SET parent_id = $2, updated_at = now() WHERE id = $1', [b.id, target.id]);
    await invite(room.event_id, target.id, user.id);
    return { user: { id: target.id, full_name: target.full_name, role: target.role, phone: target.phone, username: target.username }, created };
  });

  // ---------- 🗓️ برنامج الملتقى: جدول الأعمال، المجموعات، التصويت ----------
  const daysOf = (ev) => {
    if (!ev.start_date || !ev.end_date) return [];
    const out = [];
    for (let d = new Date(ev.start_date + 'T12:00:00Z'); d <= new Date(ev.end_date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
    return out.slice(0, 31);
  };
  // مشارك = عنده حجز قائم في هذا الملتقى
  const bookingOfUser = (ev, userId) =>
    one(`SELECT b.* FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id WHERE r.event_id = $1 AND b.parent_id = $2 AND b.status <> 'cancelled' ORDER BY b.id LIMIT 1`, [ev.id, userId]);
  const agendaOf = async (ev) =>
    (await all(`SELECT id, day::text AS day, start_time, end_time, title, place, note, groups FROM stay_agenda WHERE event_id = $1 ORDER BY day, start_time NULLS FIRST, id`, [ev.id])).map((a) => ({
      ...a, day: iso(a.day), groups: Array.isArray(a.groups) ? a.groups : [],
    }));
  const pollsOf = async (ev, userId) => {
    const polls = await all(`SELECT id, question, options, open, created_at FROM stay_polls WHERE event_id = $1 ORDER BY id DESC`, [ev.id]);
    const votes = polls.length ? await all(`SELECT poll_id, user_id, option FROM stay_votes WHERE poll_id = ANY($1)`, [polls.map((p) => p.id)]) : [];
    return polls.map((p) => {
      const mine = votes.filter((v) => v.poll_id === p.id);
      return {
        id: p.id, question: p.question, options: p.options, open: p.open,
        counts: p.options.map((_, i) => mine.filter((v) => v.option === i).length), total: mine.length,
        my_vote: mine.find((v) => v.user_id === userId)?.option ?? null,
      };
    });
  };
  async function programAccess(user, ev) {
    if (user.role === 'admin') return { admin: true, booking: null };
    if (!(await eligible(user, ev))) throw new HttpError(403, 'هذه الصفحة غير متاحة حاليًا');
    return { admin: false, booking: await bookingOfUser(ev, user.id) };
  }
  route('GET', '/api/stay/events/:id/program', ['admin', 'parent', 'teacher'], async ({ user, params }) => {
    const ev = await eventById(params.id);
    const { admin, booking } = await programAccess(user, ev);
    const out = { show: ev.show, days: daysOf(ev), groups: STAY_GROUPS, participant: !!booking };
    if (admin || ev.show.agenda) out.agenda = await agendaOf(ev);
    if (admin || (ev.show.groups && booking)) {
      const rows = await all(
        `SELECT m.id, m.full_name, m.category, m.booking_id, COALESCE(u.full_name, b.guest_name) AS family
         FROM stay_members m LEFT JOIN stay_bookings b ON b.id = m.booking_id LEFT JOIN users u ON u.id = b.parent_id
         WHERE m.event_id = $1 ORDER BY m.category, m.full_name`,
        [ev.id]
      );
      out.members = admin ? rows : rows.map(({ id, full_name, category, booking_id }) => ({ id, full_name, category, mine: booking_id === booking.id }));
      if (admin) out.bookings = await all(
        `SELECT b.id, COALESCE(u.full_name, b.guest_name) AS family FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id LEFT JOIN users u ON u.id = b.parent_id
         WHERE r.event_id = $1 AND b.status <> 'cancelled' AND (b.parent_id IS NULL OR u.role <> 'admin') ORDER BY 2`, [ev.id]);
    }
    if (admin || (ev.show.polls && booking)) out.polls = await pollsOf(ev, user.id);
    if (admin || (ev.show.roles && booking)) out.roles = await rolesOf(ev);
    return out;
  });
  // ما يظهر للمشاركين
  route('PUT', '/api/stay/events/:id/show', ['admin'], async ({ params, body }) => {
    const ev = await eventById(params.id);
    const show = { ...ev.show };
    for (const k of STAY_SECTIONS) if (body?.[k] !== undefined) show[k] = body[k] === true;
    await pool.query('UPDATE stay_events SET show_sections = $2 WHERE id = $1', [ev.id, JSON.stringify(show)]);
    return { show };
  });
  // جدول الأعمال
  const readAgenda = (ev, body) => {
    const day = String(body?.day || '');
    if (!daysOf(ev).includes(day)) throw bad('اختر يومًا من أيّام الملتقى (حدّد تواريخ الملتقى أوّلًا)');
    const time = (v, n) => {
      if (v == null || v === '') return null;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw bad(`${n} غير صالح`);
      return String(v);
    };
    const groups = Array.isArray(body?.groups) ? [...new Set(body.groups.map(String))].filter((g) => STAY_GROUPS[g]) : [];
    return [day, time(body?.start_time, 'وقت البداية'), time(body?.end_time, 'وقت النهاية'), text(body?.title, { required: true, max: 160, name: 'النشاط' }),
      text(body?.place, { max: 120, name: 'المكان' }), text(body?.note, { max: 500, name: 'الملاحظة' }), JSON.stringify(groups.length === Object.keys(STAY_GROUPS).length ? [] : groups)];
  };
  route('POST', '/api/stay/events/:id/agenda', ['admin'], async ({ params, body }) => {
    const ev = await eventById(params.id);
    const r = await one(`INSERT INTO stay_agenda (event_id, day, start_time, end_time, title, place, note, groups) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, [ev.id, ...readAgenda(ev, body)]);
    return [201, { item: r }];
  });
  route('PUT', '/api/stay/agenda/:id', ['admin'], async ({ params, body }) => {
    const a = await one('SELECT event_id FROM stay_agenda WHERE id = $1', [Number(params.id) || 0]);
    if (!a) throw new HttpError(404, 'النشاط غير موجود');
    const ev = await eventById(a.event_id);
    await pool.query(`UPDATE stay_agenda SET day = $2, start_time = $3, end_time = $4, title = $5, place = $6, note = $7, groups = $8 WHERE id = $1`, [Number(params.id), ...readAgenda(ev, body)]);
    return { ok: true };
  });
  route('DELETE', '/api/stay/agenda/:id', ['admin'], async ({ params }) => {
    await pool.query('DELETE FROM stay_agenda WHERE id = $1', [Number(params.id) || 0]);
    return { ok: true };
  });
  // المشاركون: الإدارة لكل العائلات، والعائلة لنفسها (إن أظهر المشرف المجموعات)
  route('POST', '/api/stay/events/:id/members', ['admin', 'parent', 'teacher'], async ({ user, params, body }) => {
    const ev = await eventById(params.id);
    const { admin, booking } = await programAccess(user, ev);
    if (!admin && !(ev.show.groups && booking)) throw new HttpError(403, 'غير متاح');
    const category = String(body?.category || '');
    if (!STAY_GROUPS[category]) throw bad('اختر المجموعة');
    let bookingId = admin ? Number(body?.booking_id) || null : booking.id;
    if (admin && bookingId) {
      const ok = await one(`SELECT 1 FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id WHERE b.id = $1 AND r.event_id = $2`, [bookingId, ev.id]);
      if (!ok) throw bad('العائلة غير موجودة في هذا الملتقى');
    }
    const names = String(body?.full_name || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 30);
    if (!names.length) throw bad('الاسم مطلوب');
    for (const n of names) {
      await pool.query(`INSERT INTO stay_members (event_id, booking_id, full_name, category, created_by) VALUES ($1, $2, $3, $4, $5)`,
        [ev.id, bookingId, text(n, { required: true, max: 120, name: 'الاسم' }), category, user.id]);
    }
    return [201, { added: names.length }];
  });
  const memberFor = async (user, id) => {
    const m = await one('SELECT * FROM stay_members WHERE id = $1', [Number(id) || 0]);
    if (!m) throw new HttpError(404, 'غير موجود');
    if (user.role !== 'admin') {
      const ev = await eventById(m.event_id);
      const { booking } = await programAccess(user, ev);
      if (!ev.show.groups || !booking || m.booking_id !== booking.id) throw new HttpError(403, 'ليس لديك صلاحية');
    }
    return m;
  };
  route('PUT', '/api/stay/members/:id', ['admin', 'parent', 'teacher'], async ({ user, params, body }) => {
    const m = await memberFor(user, params.id);
    const category = body?.category === undefined ? m.category : String(body.category);
    if (!STAY_GROUPS[category]) throw bad('اختر المجموعة');
    const name = body?.full_name === undefined ? m.full_name : text(body.full_name, { required: true, max: 120, name: 'الاسم' });
    await pool.query('UPDATE stay_members SET full_name = $2, category = $3 WHERE id = $1', [m.id, name, category]);
    return { ok: true };
  });
  route('DELETE', '/api/stay/members/:id', ['admin', 'parent', 'teacher'], async ({ user, params }) => {
    const m = await memberFor(user, params.id);
    await pool.query('DELETE FROM stay_members WHERE id = $1', [m.id]);
    return { ok: true };
  });
  // 🗳️ التصويت: للمشاركين في الملتقى، والنتائج يراها المشاركون
  route('POST', '/api/stay/events/:id/polls', ['admin'], async ({ params, body }) => {
    const ev = await eventById(params.id);
    const question = text(body?.question, { required: true, max: 300, name: 'السؤال' });
    const options = (Array.isArray(body?.options) ? body.options : String(body?.options || '').split('\n')).map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
    if (options.length < 2) throw bad('اكتب خيارين على الأقلّ');
    if (options.some((o) => o.length > 120)) throw bad('خيار طويل جدًّا');
    const r = await one(`INSERT INTO stay_polls (event_id, question, options) VALUES ($1, $2, $3) RETURNING id`, [ev.id, question, JSON.stringify(options)]);
    return [201, { poll: r }];
  });
  route('PUT', '/api/stay/polls/:id', ['admin'], async ({ params, body }) => {
    const { rowCount } = await pool.query('UPDATE stay_polls SET open = $2 WHERE id = $1', [Number(params.id) || 0, body?.open === true]);
    if (!rowCount) throw new HttpError(404, 'غير موجود');
    return { ok: true };
  });
  route('DELETE', '/api/stay/polls/:id', ['admin'], async ({ params }) => {
    await pool.query('DELETE FROM stay_polls WHERE id = $1', [Number(params.id) || 0]);
    return { ok: true };
  });
  route('POST', '/api/stay/polls/:id/vote', ['parent', 'teacher'], async ({ user, params, body }) => {
    const p = await one('SELECT * FROM stay_polls WHERE id = $1', [Number(params.id) || 0]);
    if (!p) throw new HttpError(404, 'غير موجود');
    const ev = await eventById(p.event_id);
    const { booking } = await programAccess(user, ev);
    if (!ev.show.polls || !booking) throw new HttpError(403, 'التصويت للمشاركين في الملتقى');
    if (!p.open) throw bad('التصويت مغلق');
    const option = Number(body?.option);
    if (!Number.isInteger(option) || option < 0 || option >= p.options.length) throw bad('اختيار غير صالح');
    await pool.query(
      `INSERT INTO stay_votes (poll_id, user_id, option) VALUES ($1, $2, $3) ON CONFLICT (poll_id, user_id) DO UPDATE SET option = EXCLUDED.option, created_at = now()`,
      [p.id, user.id, option]
    );
    return { ok: true };
  });
  // 🧭 المسؤوليات: من يتكفّل بماذا (والفريق يتواصل معه)
  const rolesOf = (ev) =>
    all(`SELECT id, full_name, phone, role, day::text AS day, note FROM stay_roles WHERE event_id = $1 ORDER BY day NULLS FIRST, role, id`, [ev.id]);
  const readRole = (ev, body) => {
    const day = body?.day ? String(body.day) : null;
    if (day && !daysOf(ev).includes(day)) throw bad('اختر يومًا من أيّام الملتقى');
    const phone = text(body?.phone, { max: 40, name: 'الهاتف' });
    if (phone && phone.replace(/\D/g, '').length < 8) throw bad('رقم الهاتف غير صالح');
    return [text(body?.full_name, { required: true, max: 120, name: 'الاسم' }), phone, text(body?.role, { required: true, max: 200, name: 'الدور' }), day,
      text(body?.note, { max: 300, name: 'الملاحظة' })];
  };
  route('POST', '/api/stay/events/:id/roles', ['admin'], async ({ params, body }) => {
    const ev = await eventById(params.id);
    const r = await one(`INSERT INTO stay_roles (event_id, full_name, phone, role, day, note) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [ev.id, ...readRole(ev, body)]);
    return [201, { role: r }];
  });
  route('PUT', '/api/stay/roles/:id', ['admin'], async ({ params, body }) => {
    const r = await one('SELECT event_id FROM stay_roles WHERE id = $1', [Number(params.id) || 0]);
    if (!r) throw new HttpError(404, 'غير موجود');
    await pool.query('UPDATE stay_roles SET full_name = $2, phone = $3, role = $4, day = $5, note = $6 WHERE id = $1', [Number(params.id), ...readRole(await eventById(r.event_id), body)]);
    return { ok: true };
  });
  route('DELETE', '/api/stay/roles/:id', ['admin'], async ({ params }) => {
    await pool.query('DELETE FROM stay_roles WHERE id = $1', [Number(params.id) || 0]);
    return { ok: true };
  });
  // الرابط العمومي: جدول الأعمال فقط (إن أظهره المشرف)
  route('GET', '/api/public/stay/program', null, async ({ query }) => {
    const list = await publicEvents();
    const ev = list.find((e) => e.id === Number(query.get('event'))) || list[0];
    if (!ev) throw new HttpError(403, 'غير متاح');
    return { show: { agenda: ev.show.agenda }, days: daysOf(ev), groups: STAY_GROUPS, agenda: ev.show.agenda ? await agendaOf(ev) : undefined };
  });

  // صاحب الحجز يلغي حجزه (قبل التأكيد)، الإدارة تؤكّد أو تلغي
  route('PUT', '/api/stay/bookings/:id', ['admin', 'parent', 'teacher'], async ({ user, params, body }) => {
    const b = await one('SELECT * FROM stay_bookings WHERE id = $1', [params.id]);
    const staff = user.role === 'admin';
    if (!b || (!staff && b.parent_id !== user.id)) throw new HttpError(404, 'الحجز غير موجود');
    const status = String(body?.status || '');
    if (!staff) {
      if (status !== 'cancelled') throw new HttpError(403, 'الإدارة هي التي تؤكّد الحجز');
      if (b.status !== 'pending') throw bad('الحجز مؤكَّد: اتّصل بالإدارة لإلغائه');
    } else if (!['confirmed', 'cancelled', 'pending'].includes(status)) throw bad('حالة غير صالحة');
    if (status === b.status) return { booking: b };
    try {
      const r = await one('UPDATE stay_bookings SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [b.id, status]);
      return { booking: { ...r, price: num(r.price) } };
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'الغرفة محجوزة لشخص آخر الآن');
      throw err;
    }
  });

  return { stayVisible };
}
