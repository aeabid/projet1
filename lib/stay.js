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

export function registerStay({ route, one, all, pool, HttpError, text }) {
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
  const stayVisible = async (user) => (await visibleEvents(user)).length > 0;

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
           FROM stay_payments p WHERE p.booking_id = b.id), '[]') AS payments
       FROM stay_bookings b JOIN stay_rooms r ON r.id = b.room_id LEFT JOIN users u ON u.id = b.parent_id
       WHERE r.event_id = $1 AND ${staff ? `(b.status <> 'cancelled' OR b.updated_at > now() - interval '30 days')` : 'b.parent_id = $2'}
       ORDER BY b.created_at DESC`,
      staff ? [ev.id] : [ev.id, parentId]
    );
    return rows.map((b) => {
      const payments = b.payments.map((p) => ({ ...p, amount: Number(p.amount), paid_on: iso(p.paid_on) }));
      const total = b.total != null ? Number(b.total) : b.price != null ? Number(b.price) * ev.nights : null;
      const paid = payments.reduce((t, p) => t + p.amount, 0);
      return {
        ...b, price: num(b.price), total, total_set: b.total != null, payments, paid,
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
        `UPDATE stay_events SET title = $2, venue = $3, start_date = $4, end_date = $5, info = $6, unit = $7, enabled = $8, archived = $9, audience = $10
         WHERE id = $1 RETURNING *`,
        [id, v.title, v.venue, v.start_date, v.end_date, v.info, v.unit, v.enabled, v.archived, JSON.stringify(v.audience)]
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

  // ➕ ملتقى جديد (مع نسخ غرف ملتقى سابق اختياريًا: الصور والجولة والأسعار)
  route('POST', '/api/stay/events', ['admin'], async ({ user, body }) => {
    if (!user.super_admin) throw new HttpError(403, 'إنشاء ملتقى من صلاحيات المدير');
    const v = readEvent({ unit: 'د.ت / الليلة', info: '', venue: '', enabled: false, archived: false, audience: AUD_DEFAULT, ...body }, {});
    const e = await one(
      `INSERT INTO stay_events (title, venue, start_date, end_date, info, unit, enabled, archived, audience)
       VALUES ($1, $2, $3, $4, $5, $6, false, false, $7) RETURNING *`,
      [v.title, v.venue, v.start_date, v.end_date, v.info, v.unit, JSON.stringify(v.audience)]
    );
    const from = Number(body?.copy_from) || 0;
    if (from) {
      await eventById(from);
      await pool.query(
        `INSERT INTO stay_rooms (event_id, slug, name, kind, floor, bedrooms, adults, children, label, features, photos, tour, site_price, source_url, sort, price, active)
         SELECT $1::int, regexp_replace(slug, '~\\d+$', '') || '~' || $1::text, name, kind, floor, bedrooms, adults, children, label, features, photos, tour, site_price, source_url, sort,
           CASE WHEN $3::boolean THEN price END, active
         FROM stay_rooms WHERE event_id = $2`,
        [e.id, from, body?.copy_prices === true]
      );
    }
    return [201, { event: evOut(e) }];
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
    const r = await one('UPDATE stay_rooms SET price = $2, active = $3 WHERE id = $1 RETURNING *', [room.id, price, active]);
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
