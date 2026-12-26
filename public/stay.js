// ---------- 🏨 حجز الغرف في دار أوغوز ----------
// الإدارة: تفعيل الصفحة، سعر كل غرفة، تأكيد/إلغاء الحجوزات وجدول توزيع الغرف.
// الولي (بعد التفعيل): يتصفّح الغرف بالصور ويحجز غرفة متاحة.

const STAY_STATUS = { pending: ['⏳ في انتظار التأكيد', 'warn'], confirmed: ['✅ مؤكَّد', 'ok'], cancelled: ['✘ ملغى', 'off'] };
const stayState = { kind: '' };
const stayEventId = () => {
  try { return Number(sessionStorage.getItem('stayEvent')) || 0; } catch { return 0; }
};
const setStayEvent = (id) => {
  try { sessionStorage.setItem('stayEvent', String(id)); } catch {}
};
// التواريخ والمكان تحت العنوان
const stayWhen = (st) => {
  const d = (x) => new Date(x + 'T12:00:00').toLocaleDateString('ar-TN', { day: 'numeric', month: 'long' });
  return [st.venue && `📍 ${st.venue}`, st.start_date && st.end_date && `📅 ${d(st.start_date)} ← ${d(st.end_date)} (${st.nights} ${st.nights > 2 ? 'ليالٍ' : st.nights === 2 ? 'ليلتان' : 'ليلة'})`]
    .filter(Boolean)
    .map(esc)
    .join(' · ');
};
// اختيار الملتقى (عند وجود أكثر من ملتقى)
function stayEventsBar(data, admin = false) {
  const list = data.events || [];
  if (list.length < 2 && !admin) return '';
  return `<div class="st-events">${list
    .map((e) => `<button type="button" data-ev="${e.id}" class="${e.id === data.event?.id ? 'on' : ''} ${e.archived ? 'arch' : ''}">${e.archived ? '🗄️ ' : admin && !e.enabled ? '🔒 ' : '🏕️ '}${esc(e.title)}</button>`)
    .join('')}${admin && state.user.super_admin ? '<button type="button" class="add" id="st-new-ev">+ ملتقى جديد</button>' : ''}</div>`;
}
const stayMoney = (b, unit) => {
  if (b.total == null) return '';
  const done = b.remaining <= 0;
  return `<div class="st-money ${done ? 'done' : ''}"><span>💰 المبلغ الجملي: <b>${stayNum(b.total)}</b></span><span>✅ مدفوع: <b>${stayNum(b.paid)}</b></span>
    <span class="${done ? 'ok' : 'rest'}">${done ? '🎉 خالص' : `⏳ الباقي: <b>${stayNum(b.remaining)}</b>`}</span></div>`;
};
const stayNum = (n) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 3 });
// 🧾 تفصيل الحساب: الإقامة + كل سعر إضافي (الخرجة، وجبة…) ثمّ المجموع
const stayBill = (b, nights, admin = false) => {
  if (b.total == null) return '';
  const rows = [];
  if (b.room_total != null)
    rows.push(`<li><span>🛏️ الإقامة${!b.total_set && b.price != null ? ` <small dir="ltr">${stayNum(b.price)} × ${nights}</small>` : ''}</span><b>${stayNum(b.room_total)}</b></li>`);
  (b.extras || []).forEach((x) =>
    rows.push(`<li><span>➕ ${esc(x.label)}${x.qty > 1 ? ` <small dir="ltr">${stayNum(x.unit_price)} × ${x.qty}</small>` : ''}</span><b>${stayNum(x.amount)}</b>${
      admin ? ` <button class="link small" data-edit-extra="${x.id}" title="تعديل">✏️</button><button class="link danger small" data-del-extra="${x.id}" title="حذف">✕</button>` : ''}</li>`)
  );
  return rows.length > 1 || (b.extras || []).length ? `<ul class="st-bill">${rows.join('')}</ul>` : '';
};
const STAY_EXTRA_LABELS = ['الخرجة العائلية', 'نشاط', 'وجبة إضافية', 'ترقية العشاء', 'سرير إضافي', 'نقل'];
const stayExtraForm = (x = {}) => `
  <label>البيان<input name="label" maxlength="120" list="st-extra-labels" value="${esc(x.label || '')}" placeholder="مثال: الخرجة العائلية" required>
    <datalist id="st-extra-labels">${STAY_EXTRA_LABELS.map((l) => `<option value="${l}">`).join('')}</datalist></label>
  <div class="row"><label>السعر (د.ت)<input type="number" name="unit_price" min="0" step="any" value="${x.unit_price ?? ''}" required></label>
    <label>العدد (أشخاص أو مرّات)<input type="number" name="qty" min="1" max="100" step="1" value="${x.qty ?? 1}" required></label></div>
  <p class="muted small">المبلغ = السعر × العدد، ويُضاف إلى المبلغ الجملي للغرفة.</p>`;

// الطاقة + نوع الأسرّة (ملف التوزيع): الكبير = lit simple ou double، الطفل = canapé
// العائلة دائمًا والدان (كبيران) والبقيّة أطفال: ما يفرّق بين الغرف هو عدد الأسرّة ونوعها
const stayKids = (r) => Math.max(0, r.adults + r.children - 2);
const stayCap = (r) =>
  `<span class="st-cap" title="الطاقة">👤 2 كبار${stayKids(r) ? ` + 🧒 ${stayKids(r)} ${stayKids(r) > 1 ? 'أطفال' : 'طفل'}` : ''}</span>
   <span class="st-beds" dir="ltr">🛏️ ${r.adults} lit${r.adults > 1 ? 's' : ''} (simple ou double)${r.children ? ` · 🛋️ ${r.children} canapé${r.children > 1 ? 's' : ''}` : ''}</span>`;
const stayName = (r) => (r.kind === 'suite' && !/\(suite\)/i.test(r.name) ? `${r.name} (Suite)` : r.name);
const stayPrice = (r, unit) =>
  r.price == null ? '<span class="st-price none">السعر يُعلن قريبًا</span>' : `<span class="st-price"><b>${stayNum(r.price)}</b> ${esc(unit)}</span>`;

function stayPhotos(r) {
  const photos = r.photos || [];
  return `<div class="st-photos">
      <div class="st-track" dir="ltr">${photos.map((p, i) => `<img src="${esc(p)}" alt="${esc(r.name)} ${i + 1}" loading="lazy" data-zoom="${esc(p)}">`).join('')}</div>
      ${photos.length > 1 ? `<span class="st-count">📷 ${photos.length}</span><div class="st-dots" dir="ltr">${photos.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}
      ${r.tour?.length ? `<button type="button" class="st-360" data-tour="${r.id}" title="جولة 360°">👁️ 360°</button>` : ''}
      <span class="st-kind ${r.kind}">${r.kind === 'suite' ? `🏠 جناح · ${r.bedrooms} غرف` : '🛏️ غرفة'}</span>
    </div>`;
}

// تمرير الصور + نقاط المؤشّر + تكبير الصورة
function stayWire(root, rooms = []) {
  root.querySelectorAll('[data-tour]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = rooms.find((x) => x.id === Number(b.dataset.tour));
      if (r) stayTour(r);
    })
  );
  root.querySelectorAll('.st-photos').forEach((box) => {
    const track = box.querySelector('.st-track');
    const dots = [...box.querySelectorAll('.st-dots i')];
    if (dots.length)
      track.addEventListener('scroll', () => {
        const i = Math.round(track.scrollLeft / track.clientWidth);
        dots.forEach((d, k) => d.classList.toggle('on', k === i));
      }, { passive: true });
  });
  root.querySelectorAll('[data-zoom]').forEach((img) =>
    img.addEventListener('click', () => {
      const all = [...img.parentElement.querySelectorAll('img')].map((x) => x.dataset.zoom);
      let i = all.indexOf(img.dataset.zoom);
      const lb = document.createElement('div');
      lb.className = 'st-lightbox';
      const show = () => (lb.innerHTML = `<img src="${esc(all[i])}" alt=""><button class="st-lb-x" aria-label="إغلاق">✕</button>${all.length > 1 ? '<button class="st-lb-prev">›</button><button class="st-lb-next">‹</button>' : ''}<span class="st-lb-n">${i + 1} / ${all.length}</span>`);
      show();
      lb.addEventListener('click', (e) => {
        if (e.target.closest('.st-lb-next')) (i = (i + 1) % all.length), show();
        else if (e.target.closest('.st-lb-prev')) (i = (i - 1 + all.length) % all.length), show();
        else if (e.target.tagName !== 'IMG') lb.remove();
      });
      document.body.appendChild(lb);
    })
  );
}

async function viewStay(el) {
  let data;
  try {
    data = await api('GET', '/api/stay' + (stayEventId() ? `?event=${stayEventId()}` : ''));
  } catch (err) {
    // الصفحة غير مفعّلة (أو غير موجّهة لهذا الحساب): صفحة فارغة لطيفة
    el.innerHTML = `<section class="st-hero"><div><small>🏨 الملتقى العائلي</small><h2>لا توجد حجوزات متاحة حاليًا</h2>
      <p>عندما تفتح الإدارة الحجز، ستجد هنا الغرف بالصور والأسعار وتحجز مباشرة.</p></div></section>
      <div class="card empty-state"><span>🛏️</span><p>لا توجد برامج إقامة إلى حدّ الآن.</p></div>`;
    return;
  }
  state.user.role === 'admin' ? stayAdmin(el, data) : stayParent(el, data);
}
function stayWireEvents(el) {
  el.querySelectorAll('[data-ev]').forEach((b) => b.addEventListener('click', () => (setStayEvent(b.dataset.ev), viewStay(el))));
}

function stayKindTabs(rooms) {
  const n = (k) => rooms.filter((r) => !k || r.kind === k).length;
  return `<div class="st-tabs">${[['', 'الكل'], ['room', '🛏️ الغرف'], ['suite', '🏠 الأجنحة']]
    .map(([k, l]) => `<button data-kind="${k}" class="${stayState.kind === k ? 'on' : ''}">${l} <small>${n(k)}</small></button>`)
    .join('')}</div>`;
}

// ---------- الولي ----------
function stayParent(el, data, guest = false) {
  const { settings, rooms, bookings = [], events = [], event } = data;
  const live = bookings.filter((b) => b.status !== 'cancelled');
  const shown = rooms.filter((r) => !stayState.kind || r.kind === stayState.kind);
  const free = rooms.filter((r) => r.status === 'free').length;
  el.innerHTML = `
    <section class="st-hero">
      <div><small>🏨 ${stayWhen(settings) || 'الملتقى العائلي'}</small><h2>${esc(settings.title)}</h2>
        ${settings.info ? `<p>${esc(settings.info).replace(/\n/g, '<br>')}</p>` : ''}
        <span class="st-hero-n">${free} غرفة متاحة من ${rooms.length}</span></div>
    </section>
    ${guest ? '' : stayEventsBar({ events, event })}
    ${live.length ? `<div class="card st-mine"><h3>حجوزاتي</h3>${live
      .map((b) => {
        const r = rooms.find((x) => x.id === b.room_id);
        const [label, cls] = STAY_STATUS[b.status];
        return `<div class="st-mine-row"><img src="${esc(r?.photos?.[0] || '')}" alt=""><div><b>🔑 غرفتك: ${esc(r ? stayName(r) : '')}</b>
            ${r ? `<small>${esc(r.label || '')}${r.label && r.floor_label ? ' · ' : ''}${esc(r.floor_label || '')}</small>` : ''}
            <small>${b.adults} كبار${b.children ? ` · ${b.children} أطفال` : ''}${b.price != null ? ` · ${stayNum(b.price)} ${esc(settings.unit)}` : ''}</small>
            <span class="st-badge ${cls}">${label}</span>
            ${b.status === 'confirmed' ? stayBill(b, settings.nights) + stayMoney(b, settings.unit) : ''}
            ${b.payments?.length ? `<div class="st-adv"><b>💵 التسبقات</b><ul>${b.payments.map((p) => `<li><span>${fmtDate(p.paid_on)}${p.note ? ` · ${esc(p.note)}` : ''}</span><b>${stayNum(p.amount)}</b></li>`).join('')}</ul></div>`
              : b.status === 'confirmed' && b.total != null ? '<small class="muted">لم تُسجَّل أيّ تسبقة بعد.</small>' : ''}</div>
            ${b.status === 'pending' ? `<button class="btn small ghost" data-cancel="${b.id}">إلغاء</button>` : ''}</div>`;
      })
      .join('')}</div>` : ''}
    <div id="st-prog"></div>
    <div class="st-legend">العائلة: الوالدان + الأطفال (دون 18 سنة) · 🛏️ lit simple ou double · 🛋️ canapé · السعر لليلة الواحدة</div>
    ${stayKindTabs(rooms)}
    <div class="st-grid">${shown
      .map(
        (r) => `<article class="st-card ${r.status}">
          ${stayPhotos(r)}
          <div class="st-body">
            <div class="st-head"><h3>${esc(stayName(r))}</h3>${stayPrice(r, settings.unit)}</div>
            <p class="st-label">${esc(r.label || '')} · ${esc(r.floor_label)}</p>
            ${stayCap(r)}
            <ul class="st-feat">${(r.features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
            ${
              r.status === 'mine'
                ? '<div class="st-state mine">⭐ هذه غرفتك</div>'
                : r.status === 'taken'
                  ? '<div class="st-state taken">محجوزة</div>'
                  : r.price == null
                    ? '<div class="st-state taken">الحجز يُفتح بعد إعلان السعر</div>'
                    : `<button class="btn st-book" data-book="${r.id}">احجز هذه الغرفة</button>`
            }
          </div></article>`
      )
      .join('')}</div>`;
  stayWire(el, rooms);
  stayWireEvents(el);
  el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => ((stayState.kind = b.dataset.kind), stayParent(el, data, guest))));
  stayProgram($('#st-prog'), event?.id, { guest });
  el.querySelectorAll('[data-cancel]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('إلغاء هذا الحجز؟')) return;
      try {
        await api('PUT', `/api/stay/bookings/${b.dataset.cancel}`, { status: 'cancelled' });
        toast('أُلغي الحجز');
        viewStay(el);
      } catch (err) {
        toast(err.message, true);
      }
    })
  );
  el.querySelectorAll('[data-book]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = rooms.find((x) => x.id === Number(b.dataset.book));
      const opts = (from, to, sel) => Array.from({ length: to - from + 1 }, (_, k) => from + k).map((n) => `<option ${n === sel ? 'selected' : ''}>${n}</option>`).join('');
      openModal(
        `حجز ${stayName(r)}`,
        `<p class="muted">${esc(r.label || '')} · ${esc(r.floor_label)} · ${stayPrice(r, settings.unit)}</p>
         <p class="small">طاقة الغرفة: 2 كبار${stayKids(r) ? ` + ${stayKids(r)} ${stayKids(r) > 1 ? 'أطفال' : 'طفل'}` : ''} · الأسرّة: ${r.adults} lit${r.adults > 1 ? 's' : ''} (simple ou double)${r.children ? ` + ${r.children} canapé${r.children > 1 ? 's' : ''}` : ''}.</p>
         ${guest ? '<label>الاسم واللقب<input name="name" required maxlength="120" autocomplete="name"></label><label>رقم الهاتف<input name="phone" required inputmode="tel" dir="ltr" maxlength="16" autocomplete="tel" placeholder="2X XXX XXX"></label>' : ''}
         <label>عدد الكبار<select name="adults">${opts(1, Math.min(2, r.adults), Math.min(2, r.adults))}</select></label>
         <label>عدد الأطفال (دون 18 سنة)<select name="children">${opts(0, r.adults + r.children - 1, Math.min(stayKids(r), 0))}</select></label>
         <label>ملاحظة (اختياري)<textarea name="note" rows="2" maxlength="500" placeholder="مثلًا: أعمار الأطفال، طلب خاص…"></textarea></label>
         <p class="muted small">الحجز يبقى «في انتظار التأكيد» حتى تؤكّده الإدارة.</p>`,
        async (f) => {
          const body = { room_id: r.id, adults: Number(f.adults), children: Number(f.children), note: f.note };
          if (guest) {
            await api('POST', '/api/public/stay/bookings', { ...body, name: f.name, phone: f.phone });
            alert('✅ تمّ تسجيل حجزك. ستتّصل بك إدارة فيد لتأكيده.');
            return viewPublicStay(el);
          }
          await api('POST', '/api/stay/bookings', body);
          toast('✅ تمّ إرسال الحجز، في انتظار تأكيد الإدارة');
          viewStay(el);
        }
      );
      $('#modal-form button[type=submit]').textContent = 'تأكيد الحجز';
    })
  );
}

// ---------- الإدارة ----------
function stayAdmin(el, data) {
  const { settings, rooms, bookings } = data;
  const isSuper = !!state.user.super_admin;
  const liveOf = (id) => bookings.find((b) => b.room_id === id && b.status !== 'cancelled');
  const live = bookings.filter((b) => b.status !== 'cancelled');
  const confirmed = live.filter((b) => b.status === 'confirmed');
  const shown = rooms.filter((r) => !stayState.kind || r.kind === stayState.kind);
  const persons = live.reduce((t, b) => t + b.adults + b.children, 0);
  const priced = rooms.filter((r) => r.price != null).length;
  el.innerHTML = `
    <section class="st-hero">
      <div><small>🏨 ${stayWhen(settings) || 'الملتقى العائلي'}</small><h2>${esc(settings.title)}</h2>
        <span class="st-hero-n ${settings.enabled ? 'on' : ''}">${settings.enabled ? `🟢 الصفحة ظاهرة: ${esc(settings.audience.map((a) => ({ support: 'أولياء الدعم', program: 'أولياء التربوي', teachers: 'المدرّسون', public: 'الرابط العمومي' })[a]).join('، '))}` : '🔒 الصفحة مخفيّة: لا يراها أحد'}</span></div>
      ${isSuper ? `<button class="btn ${settings.enabled ? 'ghost' : ''}" id="st-toggle">${settings.enabled ? 'إخفاء الصفحة' : '🚀 تفعيل الصفحة'}</button>` : ''}
    </section>
    <a href="#/stay" class="st-back">→ كل الملتقيات</a>
    <div class="st-kpis">
      <div><b>${live.length}/${rooms.length}</b><span>غرفة محجوزة</span></div>
      <div><b>${live.filter((b) => b.status === 'pending').length}</b><span>في انتظار التأكيد</span></div>
      <div><b>${persons}</b><span>شخص</span></div>
      <div><b>${priced}/${rooms.length}</b><span>غرفة بسعر</span></div>
      <div><b>${stayNum(confirmed.reduce((t, b) => t + (b.total || 0), 0))}</b><span>د.ت المبلغ الجملي (المؤكَّد)</span></div>
      <div><b>${stayNum(confirmed.reduce((t, b) => t + (b.paid || 0), 0))}</b><span>د.ت مقبوض</span></div>
      <div><b>${stayNum(confirmed.reduce((t, b) => t + (b.remaining || 0), 0))}</b><span>د.ت باقٍ</span></div>
    </div>
    ${isSuper ? `<div class="card st-aud"><h3>👥 من يرى الصفحة ويحجز؟</h3>
      <div class="st-aud-list">${Object.entries(data.audiences)
        .map(([k, l]) => `<label class="st-aud-item ${settings.audience.includes(k) ? 'on' : ''}"><input type="checkbox" value="${k}" ${settings.audience.includes(k) ? 'checked' : ''}><span>${{ support: '📚', program: '🎨', teachers: '👩‍🏫', public: '🌐' }[k]} ${esc(l)}</span></label>`)
        .join('')}</div>
      <div class="st-aud-actions"><button class="btn small ghost" id="st-all-feed">✨ كل فيد</button><button class="btn small" id="st-aud-save">حفظ الاختيار</button></div>
      ${settings.audience.includes('public') ? `<div class="st-link"><span>🔗 رابط الحجز لشخص من خارج فيد:</span><b dir="ltr">${esc(location.origin)}/rooms</b><button class="btn small ghost" id="st-copy">نسخ</button></div>
        ${settings.enabled ? '' : '<p class="muted small">الرابط يعمل بعد تفعيل الصفحة.</p>'}` : ''}
    </div>
    <div class="card st-inv" id="st-inv"><h3>🔑 المدعوّون بحساب</h3><p class="muted small">…</p></div>
    <section class="card" id="st-fin"></section>
    <div id="st-prog"></div>
    <details class="card st-settings"><summary>⚙️ إعدادات الملتقى: العنوان، المكان، التواريخ</summary>
      <div class="form-grid"><label>العنوان<input id="st-title" value="${esc(settings.title)}" maxlength="120"></label>
        <label>المكان<input id="st-venue" value="${esc(settings.venue || '')}" maxlength="120" placeholder="مثال: دار أوغوز"></label>
        <label>من<input type="date" id="st-start" value="${esc(settings.start_date || '')}"></label>
        <label>إلى<input type="date" id="st-end" value="${esc(settings.end_date || '')}"></label>
        <label>وحدة السعر<input id="st-unit" value="${esc(settings.unit)}" maxlength="40" placeholder="د.ت / الليلة"></label>
        <label>الدفعة الأولى المطلوبة (د.ت)<input type="number" id="st-deposit" min="0" step="any" value="${settings.deposit ?? ''}" placeholder="مثال: 100"></label></div>
      <div class="st-ev-photos"><b>صور المكان</b><div id="st-ev-photos"></div></div>
      <p class="muted small">المبلغ الجملي لكل عائلة = سعر الليلة × ${settings.nights} ${settings.nights > 2 ? 'ليالٍ' : 'ليلة'}، ويمكنك تعديله لكل عائلة.</p>
      <label>معلومات للأولياء (التواريخ، ما يشمله السعر، طريقة الخلاص…)<textarea id="st-info" rows="3" maxlength="1500">${esc(settings.info || '')}</textarea></label>
      <div class="actions"><button class="btn" id="st-save">حفظ</button>
        <button class="btn ghost" id="st-archive">${settings.archived ? '♻️ إرجاع من الأرشيف' : '🗄️ أرشفة الملتقى'}</button></div></details>` : ''}
    <div class="st-legend">العائلة: الوالدان + الأطفال (دون 18 سنة) · 🛏️ lit simple ou double للكبار · 🛋️ canapé للأطفال</div>
    <div class="st-tabs-row">${stayKindTabs(rooms)}<button class="btn small ghost" id="st-add-room">+ غرفة</button></div>
    <div class="st-grid">${shown
      .map((r) => {
        const b = liveOf(r.id);
        return `<article class="st-card ${r.active ? '' : 'hidden-room'}">
          ${stayPhotos(r)}
          <div class="st-body">
            <div class="st-head"><h3>${esc(stayName(r))}</h3>${stayPrice(r, settings.unit)}</div>
            <p class="st-label">${esc(r.label || '')} · ${esc(r.floor_label)}</p>
            ${stayCap(r)}
            <ul class="st-feat">${(r.features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
            <div class="st-admin">
              <div class="st-arow">
                <span class="st-albl">💰 السعر لليلة</span>
                <div class="st-pricebox">
                  <input type="number" min="0" step="10" inputmode="numeric" data-price="${r.id}" value="${r.price ?? ''}" data-orig="${r.price ?? ''}" placeholder="—" aria-label="السعر">
                  <span class="st-unit">د.ت</span>
                  <button type="button" class="st-save" data-save-price="${r.id}" disabled>حفظ</button>
                </div>
              </div>
              <div class="st-arow">
                <span class="st-albl">📷 الصور (${(r.photos || []).length})</span>
                <button type="button" class="btn small ghost" data-room-photos="${r.id}">إضافة / ترتيب</button>
              </div>
              <div class="st-arow">
                <span class="st-albl">👁️ ظاهرة في الحجز</span>
                <label class="st-switch"><input type="checkbox" data-active="${r.id}" ${r.active ? 'checked' : ''}><i></i></label>
              </div>
              <div class="st-arow">
                <span class="st-albl">📌 الحالة</span>
                ${
                  b?.status === 'pending'
                    ? '<span class="st-pill warn">● في انتظار التأكيد</span>'
                    : `<div class="st-seg2" role="group" aria-label="حالة الغرفة"><button type="button" class="${b ? '' : 'on free'}" data-hold="0" data-room="${r.id}">🟢 متاحة</button><button type="button" class="${b ? 'on held' : ''}" data-hold="1" data-room="${r.id}">🔒 محجوزة</button></div>`
                }
              </div>
            </div>
            ${
              b
                ? `<div class="st-booking ${b.status}"><span class="st-badge ${STAY_STATUS[b.status][1]}">${STAY_STATUS[b.status][0]}</span>
                    <b>${esc(b.parent_name)}</b> <small class="st-who">${{ guest: '🌐 من خارج فيد', teacher: '👩‍🏫 مدرّس', parent: '👪 وليّ' }[b.booker] || ''}</small>${b.parent_phone ? ` · <a href="tel:${esc(b.parent_phone)}" dir="ltr">${esc(b.parent_phone)}</a>` : ''}
                    <small>${b.adults} كبار${b.children ? ` · ${b.children} أطفال` : ''}${b.kids ? ` · التلاميذ: ${esc(b.kids)}` : ''}</small>
                    ${b.note ? `<small>📝 ${esc(b.note)}</small>` : ''}
                    ${b.booker === 'admin' ? '' : stayBill(b, settings.nights, true) + stayMoney(b, settings.unit)}
                    ${b.payments.length ? `<ul class="st-pays">${b.payments.map((p) => `<li>${fmtDate(p.paid_on)} · <b>${stayNum(p.amount)}</b>${p.note ? ` · ${esc(p.note)}` : ''} <button class="link danger small" data-del-pay="${p.id}" title="حذف الدفعة">✕</button></li>`).join('')}</ul>` : ''}
                    <div class="st-actions">${b.booker === 'guest' ? `<button class="btn small ghost" data-acc="${b.id}" title="يصبح صاحب حساب في فيد: يدخل ويتابع حجزه وخلاصه">🔑 فتح حساب</button>` : ''}${b.booker === 'admin' ? '' : `<button class="btn small" data-pay="${b.id}">+ دفعة</button><button class="btn small ghost" data-extra="${b.id}">➕ سعر إضافي</button><button class="btn small ghost" data-total="${b.id}">✏️ سعر الإقامة</button>`}${b.status === 'pending' ? `<button class="btn small" data-status="confirmed" data-b="${b.id}">تأكيد</button>` : ''}
                      <button class="btn small ghost" data-status="cancelled" data-b="${b.id}">إلغاء الحجز</button></div></div>`
                : ''
            }
          </div></article>`;
      })
      .join('')}</div>
    <div class="card"><h3>📋 توزيع الغرف</h3><div class="table-wrap"><table class="st-table">
      <thead><tr><th>الغرفة</th><th>النوع</th><th>الطابق</th><th>الطاقة</th><th>الوليّ</th><th>الأشخاص</th><th>الحالة</th><th>السعر</th></tr></thead>
      <tbody>${rooms
        .map((r) => {
          const b = liveOf(r.id);
          return `<tr><td><b>${esc(stayName(r))}</b></td><td>${r.kind === 'suite' ? 'Suite (غرفتان)' : 'غرفة'}</td><td>${esc(r.floor_label)}</td>
            <td>${r.adults} كبار${r.children ? ` + ${r.children}` : ''}</td><td>${b ? esc(b.parent_name) : '—'}</td>
            <td>${b ? `${b.adults}${b.children ? ` + ${b.children}` : ''}` : '—'}</td>
            <td>${b ? `<span class="st-badge ${STAY_STATUS[b.status][1]}">${STAY_STATUS[b.status][0]}</span>` : '<span class="muted">متاحة</span>'}</td>
            <td>${r.price == null ? '—' : `${stayNum(r.price)} ${esc(settings.unit)}`}</td></tr>`;
        })
        .join('')}</tbody></table></div></div>
    ${(() => {
      const fam = live.filter((b) => b.booker !== 'admin' && b.total != null);
      return fam.length
        ? `<div class="card"><div class="st-fin-head"><h3>💰 خلاص العائلات</h3><button class="btn small" id="st-bulk-extra">➕ سعر إضافي لكل الغرف</button></div><div class="table-wrap"><table class="st-table">
        <thead><tr><th>العائلة</th><th>الغرفة</th><th>الإقامة</th><th>إضافات</th><th>المبلغ الجملي</th><th>الدفعات</th><th>مدفوع</th><th>الباقي</th></tr></thead>
        <tbody>${fam
          .map((b) => {
            const r = rooms.find((x) => x.id === b.room_id);
            return `<tr><td><b>${esc(b.parent_name)}</b>${b.status === 'pending' ? ' <small class="muted">(في الانتظار)</small>' : ''}</td><td>${esc(r ? stayName(r) : '')}</td>
              <td>${b.room_total != null ? stayNum(b.room_total) : '—'}</td>
              <td>${b.extras.length ? `<small>${b.extras.map((x) => `${esc(x.label)}: ${stayNum(x.amount)}`).join('<br>')}</small>` : '—'}</td>
              <td><b>${stayNum(b.total)}</b></td><td><small>${b.payments.map((p) => `${fmtDate(p.paid_on)}: ${stayNum(p.amount)}`).join('<br>') || '—'}</small></td>
              <td>${stayNum(b.paid)}</td><td>${b.remaining > 0 ? `<b class="st-rest">${stayNum(b.remaining)}</b>` : '<span class="st-badge ok">خالص</span>'}</td></tr>`;
          })
          .join('')}</tbody>
        <tfoot><tr><th colspan="2">المجموع</th><th>${stayNum(fam.reduce((t, b) => t + (b.room_total || 0), 0))}</th><th>${stayNum(fam.reduce((t, b) => t + b.extras_total, 0))}</th><th>${stayNum(fam.reduce((t, b) => t + b.total, 0))}</th><th></th><th>${stayNum(fam.reduce((t, b) => t + b.paid, 0))}</th><th>${stayNum(fam.reduce((t, b) => t + b.remaining, 0))}</th></tr></tfoot></table></div></div>`
        : '';
    })()}`;
  stayWire(el, rooms);
  stayWireEvents(el);
  const reload = () => viewStay(el);
  const evUrl = `/api/stay/events/${data.event.id}`;
  const act = async (fn, ok) => {
    try {
      await fn();
      if (ok) toast(ok);
      reload();
    } catch (err) {
      toast(err.message, true);
    }
  };
  el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => ((stayState.kind = b.dataset.kind), stayAdmin(el, data))));
  stayInvites($('#st-inv'), data.event.id);
  stayProgram($('#st-prog'), data.event.id, { admin: true });
  // 🔑 زائر (رابط عمومي) ← صاحب حساب، ثمّ إرسال الدخول بواتساب
  el.querySelectorAll('[data-acc]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      if (!confirm('فتح حساب في فيد لهذا الشخص؟ يدخل باسم مستخدم (رقم هاتفه) وكلمة سر، ويتابع حجزه وخلاصه.')) return;
      try {
        const r = await api('POST', `/api/stay/bookings/${btn.dataset.acc}/account`);
        toast(r.created ? 'فُتح الحساب' : 'رُبط الحجز بحسابه الموجود');
        await issuePassword(r.user);
      } catch (err) {
        toast(err.message, true);
      }
      reload();
    })
  );
  $('#st-toggle')?.addEventListener('click', () => {
    if (!settings.enabled && !confirm('تفعيل صفحة الحجز؟ يراها ويحجز منها من اخترتهم في «من يرى الصفحة».')) return;
    act(() => api('PUT', evUrl, { enabled: !settings.enabled }), settings.enabled ? 'أُخفيت الصفحة' : '🚀 الصفحة مفعّلة');
  });
  const audBoxes = () => [...el.querySelectorAll('.st-aud-item input')];
  audBoxes().forEach((c) => c.addEventListener('change', () => c.closest('label').classList.toggle('on', c.checked)));
  $('#st-all-feed')?.addEventListener('click', () =>
    audBoxes().forEach((c) => {
      c.checked = c.value !== 'public' || c.checked;
      c.closest('label').classList.toggle('on', c.checked);
    })
  );
  $('#st-aud-save')?.addEventListener('click', () => act(() => api('PUT', evUrl, { audience: audBoxes().filter((c) => c.checked).map((c) => c.value) }), 'حُفظ الاختيار'));
  $('#st-copy')?.addEventListener('click', () => navigator.clipboard?.writeText(`${location.origin}/rooms`).then(() => toast('نُسخ الرابط')));
  $('#st-save')?.addEventListener('click', () =>
    act(
      () => api('PUT', evUrl, { title: $('#st-title').value, venue: $('#st-venue').value, start_date: $('#st-start').value, end_date: $('#st-end').value, unit: $('#st-unit').value, info: $('#st-info').value, deposit: $('#st-deposit').value }),
      'حُفظ'
    )
  );
  $('#st-archive')?.addEventListener('click', () => {
    if (!settings.archived && !confirm('أرشفة هذا الملتقى؟ يُخفى عن الجميع ويبقى سجلّه وخلاصه.')) return;
    act(() => api('PUT', evUrl, { archived: !settings.archived, ...(settings.archived ? {} : { enabled: false }) }), settings.archived ? 'أُرجع الملتقى' : '🗄️ أُرشف الملتقى');
  });
  // ➕ ملتقى جديد من قالب
  $('#st-new-ev')?.addEventListener('click', () => stayNewEvent(data.events || [], data.event.id));
  // 📷 صور الغرفة
  el.querySelectorAll('[data-room-photos]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = rooms.find((x) => x.id === Number(b.dataset.roomPhotos));
      stayPhotoEditor(`صور ${stayName(r)}`, r.photos || [], settings.id, async (photos) => {
        await api('PUT', `/api/stay/rooms/${r.id}`, { photos });
        reload();
      });
    })
  );
  // 🖼️ صور المكان + 💸 مالية الملتقى
  if ($('#st-ev-photos')) stayPhotoStrip($('#st-ev-photos'), settings.photos || [], settings.id, async (photos) => {
    await api('PUT', evUrl, { photos });
    settings.photos = photos;
  });
  if ($('#st-fin')) stayFinance($('#st-fin'), settings, bookings);
  // ➕ غرفة جديدة
  $('#st-add-room')?.addEventListener('click', () =>
    openModal(
      '+ غرفة',
      `<div class="row"><label>الاسم<input name="name" required maxlength="60" placeholder="مثال: Bungalow 1"></label>
         <label>النوع<select name="kind"><option value="room">غرفة</option><option value="suite">جناح</option></select></label></div>
       <div class="row"><label>🛏️ عدد الأسرّة (كبار)<input type="number" name="adults" min="1" max="20" value="2" required></label>
         <label>🛋️ عدد الكنابات (أطفال)<input type="number" name="children" min="0" max="20" value="0"></label></div>
       <div class="row"><label>الطابق<input name="floor" maxlength="40"></label><label>سعر الليلة (د.ت)<input type="number" name="price" min="0" step="10"></label></div>
       <label>الوصف<input name="label" maxlength="120" placeholder="مثال: تطلّ على البحر"></label>
       <label>المميّزات (واحدة في كل سطر)<textarea name="features" rows="3"></textarea></label>`,
      async (f) => {
        await api('POST', `/api/stay/events/${data.event.id}/rooms`, f);
        toast('أُضيفت الغرفة');
        reload();
      }
    )
  );
  // 💰 دفعة (تسبقة) والمبلغ الجملي
  el.querySelectorAll('[data-pay]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const b = bookings.find((x) => x.id === Number(btn.dataset.pay));
      openModal(
        `💰 دفعة — ${b.parent_name}`,
        `<p class="muted small">المبلغ الجملي ${stayNum(b.total)} · مدفوع ${stayNum(b.paid)} · الباقي <b>${stayNum(b.remaining)}</b></p>
         <div class="row"><label>المبلغ (د.ت)<input type="number" name="amount" min="1" step="any" value="${b.remaining || ''}" required></label>
           <label>التاريخ<input type="date" name="paid_on" value="${today()}"></label></div>
         <label>ملاحظة<input name="note" maxlength="200" placeholder="مثال: تسبقة، نقدًا…"></label>`,
        async (f) => {
          await api('POST', `/api/stay/bookings/${b.id}/payments`, f);
          toast('✅ سُجّلت الدفعة');
          reload();
        }
      );
    })
  );
  el.querySelectorAll('[data-total]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const b = bookings.find((x) => x.id === Number(btn.dataset.total));
      openModal(
        `✏️ سعر الإقامة — ${b.parent_name}`,
        `<label>سعر الإقامة للغرفة (د.ت)<input type="number" name="total" min="0" step="any" value="${b.room_total ?? ''}" required></label>
         <p class="muted small">الافتراضي: سعر الليلة ${b.price != null ? stayNum(b.price) : '—'} × ${settings.nights} = ${b.price != null ? stayNum(b.price * settings.nights) : '—'}.
           الأسعار الإضافيّة (${stayNum(b.extras_total || 0)}) تُضاف فوقه.</p>`,
        async (f) => {
          await api('PUT', `/api/stay/bookings/${b.id}/total`, f);
          toast('حُفظ المبلغ');
          reload();
        }
      );
    })
  );
  // ➕ سعر إضافي لغرفة واحدة / تعديله / حذفه / لكل الغرف
  el.querySelectorAll('[data-extra]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const b = bookings.find((x) => x.id === Number(btn.dataset.extra));
      openModal(`➕ سعر إضافي — ${b.parent_name}`, stayExtraForm({ qty: 1 }), async (f) => {
        await api('POST', `/api/stay/bookings/${b.id}/extras`, f);
        toast('✅ أُضيف السعر');
        reload();
      });
    })
  );
  el.querySelectorAll('[data-edit-extra]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.editExtra);
      const x = bookings.flatMap((b) => b.extras || []).find((e) => e.id === id);
      openModal('✏️ تعديل السعر الإضافي', stayExtraForm(x), async (f) => {
        await api('PUT', `/api/stay/extras/${id}`, f);
        toast('حُفظ');
        reload();
      });
    })
  );
  el.querySelectorAll('[data-del-extra]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (!confirm('حذف هذا السعر الإضافي؟')) return;
      act(() => api('DELETE', `/api/stay/extras/${btn.dataset.delExtra}`), 'حُذف');
    })
  );
  $('#st-bulk-extra')?.addEventListener('click', () =>
    openModal(
      '➕ سعر إضافي لكل الغرف المؤكّدة',
      `<label>البيان<input name="label" maxlength="120" list="st-extra-labels" placeholder="مثال: الخرجة العائلية" required>
         <datalist id="st-extra-labels">${STAY_EXTRA_LABELS.map((l) => `<option value="${l}">`).join('')}</datalist></label>
       <div class="row"><label>السعر (د.ت)<input type="number" name="unit_price" min="0" step="any" required></label>
         <label>يُحتسب<select name="per"><option value="room">مرّة لكل غرفة</option><option value="person">لكل شخص (× أفراد العائلة)</option></select></label></div>
       <p class="muted small">يُضاف لكل عائلة لها حجز مؤكَّد (العائلة التي عندها نفس البيان لا يُكرَّر لها). بعدها تنجم تعدّل العدد لكل عائلة (مثلا الأطفال دون 3 سنوات مجّانًا).</p>`,
      async (f) => {
        const { added } = await api('POST', `/api/stay/events/${data.event.id}/extras`, f);
        toast(`✅ أُضيف لـ ${added} عائلة`);
        reload();
      }
    )
  );
  el.querySelectorAll('[data-del-pay]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (!confirm('حذف هذه الدفعة؟')) return;
      act(() => api('DELETE', `/api/stay/payments/${btn.dataset.delPay}`), 'حُذفت الدفعة');
    })
  );
  el.querySelectorAll('[data-save-price]').forEach((b) =>
    b.addEventListener('click', () => {
      const v = el.querySelector(`[data-price="${b.dataset.savePrice}"]`).value;
      act(() => api('PUT', `/api/stay/rooms/${b.dataset.savePrice}`, { price: v === '' ? null : Number(v) }), 'حُفظ السعر');
    })
  );
  el.querySelectorAll('[data-price]').forEach((i) =>
    i.addEventListener('input', () => {
      const btn = el.querySelector(`[data-save-price="${i.dataset.price}"]`);
      btn.disabled = i.value === i.dataset.orig;
    })
  );
  el.querySelectorAll('[data-price]').forEach((i) => i.addEventListener('keydown', (e) => e.key === 'Enter' && el.querySelector(`[data-save-price="${i.dataset.price}"]`).click()));
  // 🔒/🟢 الإدارة تجعل الغرفة محجوزة أو متاحة بضغطة
  el.querySelectorAll('[data-hold]').forEach((btn) =>
    btn.addEventListener('click', () => {
      if (btn.classList.contains('on')) return;
      const held = btn.dataset.hold === '1';
      const b = liveOf(Number(btn.dataset.room));
      if (!held && b && !confirm(`جعل الغرفة متاحة؟ يُلغى حجز «${b.parent_name}» وتصبح الغرفة قابلة للحجز.`)) return;
      act(() => api('PUT', `/api/stay/rooms/${btn.dataset.room}/hold`, { held }), held ? '🔒 الغرفة محجوزة' : '🟢 الغرفة متاحة');
    })
  );
  el.querySelectorAll('[data-active]').forEach((c) => c.addEventListener('change', () => act(() => api('PUT', `/api/stay/rooms/${c.dataset.active}`, { active: c.checked }))));
  el.querySelectorAll('[data-b]').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.status === 'cancelled' && !confirm('إلغاء هذا الحجز؟ تصبح الغرفة متاحة لغيره.')) return;
      act(() => api('PUT', `/api/stay/bookings/${b.dataset.b}`, { status: b.dataset.status }), b.dataset.status === 'confirmed' ? '✅ أُكّد الحجز' : 'أُلغي الحجز');
    })
  );
}

// ---------- 🌐 الرابط العمومي education.feed.tn/rooms: شخص من خارج فيد يحجز دون حساب ----------
async function viewPublicStay(el) {
  let data;
  try {
    data = await api('GET', '/api/public/stay');
  } catch (err) {
    el.innerHTML = `<div class="st-public"><img class="st-logo" src="feed-logo.png" alt="فيد"><section class="st-hero"><div><small>🏨 الملتقى العائلي</small><h2>الحجز غير متاح حاليًا</h2><p>${esc(err.message)}</p></div></section></div>`;
    return;
  }
  el.innerHTML = '<div class="st-public"><img class="st-logo" src="feed-logo.png" alt="فيد"><div id="st-pub"></div></div>';
  stayParent($('#st-pub'), data, true);
}

// ---------- 👁️ جولة 360° (Pannellum، مكتبة مفتوحة المصدر، محمّلة عند الحاجة) ----------
let pannellumReady = null;
function loadPannellum() {
  pannellumReady ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'vendor/pannellum.css';
    document.head.appendChild(css);
    const sc = document.createElement('script');
    sc.src = 'vendor/pannellum.js';
    sc.onload = () => resolve(window.pannellum);
    sc.onerror = () => ((pannellumReady = null), reject(new Error('تعذّر تحميل الجولة 360°')));
    document.head.appendChild(sc);
  });
  return pannellumReady;
}
async function stayTour(r) {
  const box = document.createElement('div');
  box.className = 'st-tour';
  box.innerHTML = `<div class="st-tour-top"><b>👁️ ${esc(stayName(r))} · 360°</b><button class="st-tour-x" aria-label="إغلاق">✕</button></div>
    <div class="st-tour-view" id="st-tour-view"><div class="st-tour-load">⏳</div></div>
    ${r.tour.length > 1 ? `<div class="st-tour-scenes">${r.tour.map((x, k) => `<button data-scene="s${k}" class="${k ? '' : 'on'}">${esc(x.name)}</button>`).join('')}</div>` : ''}
    <p class="st-tour-hint">☝️ اسحب لتدور حول الغرفة · قرّب وبعّد بإصبعين</p>`;
  document.body.appendChild(box);
  document.body.classList.add('st-tour-open');
  let viewer = null;
  const close = () => {
    try {
      viewer?.destroy();
    } catch {}
    box.remove();
    document.body.classList.remove('st-tour-open');
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => e.key === 'Escape' && close();
  document.addEventListener('keydown', onKey);
  box.querySelector('.st-tour-x').addEventListener('click', close);
  try {
    const pannellum = await loadPannellum();
    if (!box.isConnected) return;
    box.querySelector('.st-tour-view').innerHTML = '';
    const scenes = Object.fromEntries(r.tour.map((x, k) => [`s${k}`, { title: x.name, type: 'equirectangular', panorama: x.src, hfov: 105 }]));
    viewer = pannellum.viewer('st-tour-view', {
      default: { firstScene: 's0', sceneFadeDuration: 600, autoLoad: true, autoRotate: -3, showFullscreenCtrl: true, compass: false },
      scenes,
    });
    viewer.on('scenechange', (id) => box.querySelectorAll('[data-scene]').forEach((b) => b.classList.toggle('on', b.dataset.scene === id)));
    box.querySelectorAll('[data-scene]').forEach((b) => b.addEventListener('click', () => viewer.loadScene(b.dataset.scene)));
  } catch (err) {
    box.querySelector('.st-tour-view').innerHTML = `<p class="st-tour-load">${esc(err.message)}</p>`;
  }
}

// 🔑 المدعوّون بحساب: مدرّس، مؤطّر، وليّ (حتى إن لم تشمله الفئات المختارة)، أو شخص من خارج فيد بحساب جديد
async function stayInvites(box, eventId) {
  if (!box) return;
  const url = `/api/stay/events/${eventId}/invites`;
  const who = (u) => (u.role === 'teacher' ? (u.program_staff || u.also_program ? '🎨 مؤطّر' : '👩‍🏫 مدرّس') : u.kids ? '👪 وليّ' : '🌐 من خارج فيد');
  const draw = async () => {
    const { invites } = await api('GET', url);
    box.innerHTML = `<div class="section-head"><h3>🔑 المدعوّون بحساب <small class="muted">(${invites.length})</small></h3>
        <span class="st-aud-actions"><button class="btn small ghost" id="inv-old">+ حساب موجود</button><button class="btn small" id="inv-new">+ شخص جديد (حساب)</button></span></div>
      <p class="muted small">يرون هذا الملتقى ويحجزون بأنفسهم من حسابهم، حتى إن لم تشملهم الفئات المختارة أعلاه. الشخص من خارج فيد يأخذ حسابًا (اسم المستخدم = رقم هاتفه) بدل الرابط العمومي.</p>
      ${invites.length ? `<div class="table-wrap"><table class="st-table"><thead><tr><th>الاسم</th><th>الصفة</th><th>اسم المستخدم</th><th></th></tr></thead><tbody>${invites
        .map((u) => `<tr><td><b>${esc(u.full_name)}</b>${u.phone ? ` <small class="muted" dir="ltr">${esc(u.phone)}</small>` : ''}</td><td>${who(u)}</td><td dir="ltr">${esc(u.username)}</td>
          <td class="row-actions"><button class="btn small wa" data-inv-pw="${u.id}">🔑 إرسال الدخول</button>${u.login_sent_at ? ` <small class="muted">أُرسل ${fmtDate(String(u.login_sent_at).slice(0, 10))}</small>` : ''}
            <button class="link danger small" data-inv-del="${u.id}" title="إلغاء الدعوة">✕</button></td></tr>`)
        .join('')}</tbody></table></div>` : ''}`;
    const byId = (id) => invites.find((u) => u.id === Number(id));
    box.querySelectorAll('[data-inv-pw]').forEach((b) => b.addEventListener('click', () => issuePassword(byId(b.dataset.invPw), draw)));
    box.querySelectorAll('[data-inv-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('إلغاء دعوة هذا الشخص؟ (الحساب يبقى)')) return;
        await api('DELETE', `${url}/${b.dataset.invDel}`).catch((err) => toast(err.message, true));
        draw();
      })
    );
    const added = async (r) => {
      toast(r.created ? 'فُتح الحساب وأُضيف للمدعوّين' : 'أُضيف للمدعوّين');
      draw();
      if (r.created && confirm('إرسال بيانات الدخول الآن عبر واتساب؟')) issuePassword(r.user, draw);
    };
    $('#inv-new').addEventListener('click', () =>
      openModal(
        '🔑 شخص جديد بحساب',
        `<label>الاسم واللقب<input name="full_name" required maxlength="120"></label>
         <label>رقم الهاتف (واتساب)<input name="phone" required inputmode="tel" dir="ltr" placeholder="2X XXX XXX"></label>
         <p class="muted small">يُفتح حساب: اسم المستخدم = رقم الهاتف، وكلمة سر تراها وترسلها من «إرسال الدخول». إن كان الرقم لحساب موجود يُدعى ذلك الحساب.</p>`,
        async (data) => added(await api('POST', url, data))
      )
    );
    $('#inv-old').addEventListener('click', async () => {
      const { users } = await api('GET', '/api/users');
      const list = users.filter((u) => ['teacher', 'parent'].includes(u.role) && !invites.some((x) => x.id === u.id));
      const label = (u) => `${u.full_name} — ${u.role === 'teacher' ? (u.program_staff || u.also_program ? 'مؤطّر' : 'مدرّس') : 'وليّ'}${u.phone ? ` (${u.phone})` : ''}`;
      openModal(
        '🔑 دعوة حساب موجود',
        `<label>ابحث بالاسم أو الهاتف<input name="q" list="inv-list" required autocomplete="off"></label>
         <datalist id="inv-list">${list.map((u) => `<option value="${esc(label(u))}"></option>`).join('')}</datalist>`,
        async (data) => {
          const u = list.find((x) => label(x) === data.q);
          if (!u) throw new Error('اختر حسابًا من القائمة');
          await added(await api('POST', url, { user_id: u.id }));
        }
      );
    });
  };
  draw().catch((err) => (box.innerHTML = `<p class="muted">${esc(err.message)}</p>`));
}

// ---------- 🗓️ برنامج الملتقى: جدول الأعمال، المجموعات، التصويت ----------
const STAY_GROUP_ICON = { parent: '👨‍👩', teen_boy: '👦', teen_girl: '👧', k9: '🧒', k6: '🎈', k0: '👶' };
const stayProgState = { group: '' };
const stayDay = (d) => {
  const x = new Date(d + 'T12:00:00');
  return `<b>${esc(x.toLocaleDateString('ar-TN', { weekday: 'long' }))}</b> <small>${esc(x.toLocaleDateString('ar-TN', { day: 'numeric', month: 'long' }))}</small>`;
};
async function stayProgram(box, eventId, { admin = false, guest = false } = {}) {
  if (!box || !eventId) return;
  let p;
  try {
    p = await api('GET', guest ? `/api/public/stay/program?event=${eventId}` : `/api/stay/events/${eventId}/program`);
  } catch {
    box.innerHTML = '';
    return;
  }
  const G = p.groups;
  const gBadge = (g) => `<span class="sp-g ${g}">${STAY_GROUP_ICON[g]} ${esc(G[g])}</span>`;
  const draw = () => {
    const agenda = p.agenda || [];
    const fg = stayProgState.group;
    const items = agenda.filter((a) => !fg || !a.groups.length || a.groups.includes(fg));
    const times = [...new Set(items.map((a) => a.start_time || ''))].sort();
    const item = (a, withStart) => `<div class="sp-item ${admin ? 'edit' : ''}" ${admin ? `data-ag="${a.id}"` : ''}>
            ${a.start_time && (withStart || a.end_time) ? `<small class="sp-time" dir="ltr">${esc(a.start_time)}${a.end_time ? `–${esc(a.end_time)}` : ''}</small>` : ''}
            <b>${esc(a.title)}</b>${a.place ? `<small>📍 ${esc(a.place)}</small>` : ''}${a.note ? `<small>${esc(a.note)}</small>` : ''}
            <div class="sp-gs">${a.groups.length ? a.groups.map(gBadge).join('') : '<span class="sp-g all">👥 الجميع</span>'}</div></div>`;
    const cell = (day, t) =>
      items
        .filter((a) => a.day === day && (a.start_time || '') === t)
        .map((a) => item(a, false))
        .join('');
    // في الهاتف: يومًا بيوم (قائمة) عوض جدول عريض
    const dayList = () =>
      `<div class="sp-days">${p.days
        .map((d) => {
          const list = items.filter((a) => a.day === d).sort((x, y) => (x.start_time || '').localeCompare(y.start_time || ''));
          return `<section class="sp-day"><h4>${stayDay(d)}</h4>${list.length ? list.map((a) => item(a, true)).join('') : '<p class="muted small">—</p>'}</section>`;
        })
        .join('')}</div>`;
    const showSw = (k, l) => `<label class="st-arow sp-sw"><span>${l}</span><label class="st-switch"><input type="checkbox" data-show="${k}" ${p.show[k] ? 'checked' : ''}><i></i></label></label>`;
    const members = p.members || [];
    const polls = p.polls || [];
    const sections = [];
    if (admin) {
      sections.push(`<div class="card sp-show"><h3>👁️ ما يظهر للمشاركين في الملتقى</h3>
        <div class="sp-show-list">${showSw('agenda', '🗓️ جدول الأعمال')}${showSw('groups', '👥 المجموعات وأسماؤها')}${showSw('polls', '🗳️ التصويت ونتائجه')}${showSw('roles', '🧭 المسؤوليات (من يتكفّل بماذا)')}</div>
        <p class="muted small">المخفيّ تراه الإدارة فقط. جدول الأعمال يظهر لكل من يرى الملتقى (وفي الرابط العمومي)، والمجموعات والتصويت والمسؤوليات للعائلات التي حجزت.</p></div>`);
    }
    if (p.agenda) {
      sections.push(`<div class="card sp-agenda" id="sp-agenda"><div class="section-head"><h3>🗓️ جدول أعمال الملتقى</h3>
          ${admin ? `<span class="st-aud-actions">${p.show.agenda ? '<span class="badge good">ظاهر</span>' : '<span class="badge general">مخفيّ</span>'}<button class="btn small" id="sp-add-ag">+ نشاط</button></span>` : ''}</div>
        <div class="sp-filter"><button data-fg="" class="${fg ? '' : 'on'}">👥 الكل</button>${Object.keys(G).map((g) => `<button data-fg="${g}" class="${fg === g ? 'on' : ''}">${STAY_GROUP_ICON[g]} ${esc(G[g])}</button>`).join('')}</div>
        ${
          !p.days.length
            ? '<p class="muted">حدّد تاريخ بداية الملتقى ونهايته (الإعدادات) ليظهر الجدول.</p>'
            : items.length
              ? `${dayList()}<div class="table-wrap as-table sp-grid"><table class="sp-table"><thead><tr><th class="sp-t">الوقت</th>${p.days.map((d) => `<th>${stayDay(d)}</th>`).join('')}</tr></thead>
                <tbody>${times.map((t) => `<tr><th class="sp-t" dir="ltr">${t ? esc(t) : '—'}</th>${p.days.map((d) => `<td>${cell(d, t)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
              : `<p class="muted">${fg ? 'لا أنشطة لهذه المجموعة بعد.' : 'لم تُضف أنشطة بعد.'}</p>`
        }</div>`);
    }
    if (p.members) {
      const mine = members.filter((m) => m.mine);
      sections.push(`<div class="card sp-groups"><div class="section-head"><h3>👥 المشاركون حسب المجموعات <small class="muted">(${members.length})</small></h3>
          ${admin ? `<span class="st-aud-actions">${p.show.groups ? '<span class="badge good">ظاهر</span>' : '<span class="badge general">مخفيّ</span>'}<button class="btn small" id="sp-add-m">+ أسماء</button></span>` : p.participant ? '<button class="btn small" id="sp-add-m">+ فرد من عائلتي</button>' : ''}</div>
        ${!admin && p.participant ? `<p class="muted small">أضف أفراد عائلتك في مجموعاتهم حتى يُعدّ لكل مجموعة برنامجها${mine.length ? ` · عائلتك: <b>${mine.length}</b>` : ''}.</p>` : ''}
        <div class="sp-gboxes">${Object.keys(G)
          .map((g) => {
            const list = members.filter((m) => m.category === g);
            return `<div class="sp-gbox ${g}"><div class="sp-ghead"><span>${STAY_GROUP_ICON[g]} <b>${esc(G[g])}</b></span><span class="sp-n">${list.length}</span></div>
              <ul>${list.map((m) => `<li class="${m.mine ? 'mine' : ''}">${esc(m.full_name)}${admin && m.family ? ` <small class="muted">· ${esc(m.family)}</small>` : ''}${admin || m.mine ? ` <button class="link danger small" data-mdel="${m.id}" title="حذف">✕</button>` : ''}</li>`).join('') || '<li class="muted">—</li>'}</ul>
              ${p.agenda ? `<button class="link small" data-gprog="${g}">📋 برنامج المجموعة</button>` : ''}</div>`;
          })
          .join('')}</div></div>`);
    }
    if (p.polls) {
      sections.push(`<div class="card sp-polls"><div class="section-head"><h3>🗳️ التصويت</h3>
          ${admin ? `<span class="st-aud-actions">${p.show.polls ? '<span class="badge good">ظاهر</span>' : '<span class="badge general">مخفيّ</span>'}<button class="btn small" id="sp-add-poll">+ تصويت</button></span>` : ''}</div>
        ${!admin && !p.participant ? '<p class="muted">التصويت للعائلات المشاركة في الملتقى.</p>' : ''}
        ${polls
          .map((q) => {
            const canVote = !admin && p.participant && q.open;
            return `<div class="sp-poll"><div class="sp-q"><b>${esc(q.question)}</b>${q.open ? '' : ' <span class="badge general">مغلق</span>'}<small class="muted">${q.total} صوت</small></div>
              ${q.options
                .map((o, i) => {
                  const pc = q.total ? Math.round((q.counts[i] / q.total) * 100) : 0;
                  return `<${canVote ? 'button type="button"' : 'div'} class="sp-opt ${q.my_vote === i ? 'mine' : ''}" ${canVote ? `data-vote="${q.id}" data-opt="${i}"` : ''}>
                    <i style="width:${pc}%"></i><span>${q.my_vote === i ? '✔ ' : ''}${esc(o)}</span><b>${q.counts[i]} · ${pc}%</b></${canVote ? 'button' : 'div'}>`;
                })
                .join('')}
              ${admin ? `<div class="st-actions"><button class="btn small ghost" data-popen="${q.id}" data-v="${q.open ? 0 : 1}">${q.open ? '🔒 غلق التصويت' : '🔓 فتح التصويت'}</button><button class="link danger small" data-pdel="${q.id}">حذف</button></div>` : canVote ? '<p class="muted small">اضغط على اختيارك (يمكنك تغييره ما دام التصويت مفتوحًا).</p>' : ''}</div>`;
          })
          .join('') || '<p class="muted">لا يوجد تصويت بعد.</p>'}</div>`);
    }
    if (p.roles) {
      const dayName = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('ar-TN', { weekday: 'long', day: 'numeric', month: 'long' }) : '');
      sections.push(`<div class="card sp-roles"><div class="section-head"><h3>🧭 المسؤوليات <small class="muted">(${p.roles.length})</small></h3>
          ${admin ? `<span class="st-aud-actions">${p.show.roles ? '<span class="badge good">ظاهر</span>' : '<span class="badge general">مخفيّ</span>'}<button class="btn small" id="sp-add-role">+ مسؤول</button></span>` : ''}</div>
        <p class="muted small">لكل شخص دور يتكفّل به: تواصلوا معه مباشرة لترتيب ما يخصّ دوره.</p>
        ${p.roles.length ? `<div class="sp-rlist">${p.roles
          .map((r) => `<div class="sp-role ${admin ? 'edit' : ''}" ${admin ? `data-role="${r.id}"` : ''}>
              <div class="sp-rrole">🧭 <b>${esc(r.role)}</b>${r.day ? `<span class="sp-g all">📅 ${esc(dayName(r.day))}</span>` : ''}</div>
              <div class="sp-rwho"><span>👤 ${esc(r.full_name)}</span>${r.phone ? `<span class="phone-line"><a href="tel:${esc(r.phone)}" dir="ltr">${esc(r.phone)}</a>${waButton(r.phone)}</span>` : ''}</div>
              ${r.note ? `<small class="muted">${esc(r.note)}</small>` : ''}</div>`)
          .join('')}</div>` : '<p class="muted">لم تُوزَّع المسؤوليات بعد.</p>'}</div>`);
    }
    box.innerHTML = sections.join('');
    wire();
  };
  const refresh = async () => {
    p = await api('GET', guest ? `/api/public/stay/program?event=${eventId}` : `/api/stay/events/${eventId}/program`);
    draw();
  };
  const run = async (fn, ok) => {
    try {
      await fn();
      if (ok) toast(ok);
      await refresh();
    } catch (err) {
      toast(err.message, true);
    }
  };
  const groupChecks = (sel = []) =>
    `<div class="sp-gchecks">${Object.keys(G).map((g) => `<label class="check"><input type="checkbox" data-grp value="${g}" ${sel.includes(g) ? 'checked' : ''}> ${STAY_GROUP_ICON[g]} ${esc(G[g])}</label>`).join('')}</div>`;
  const agendaForm = (a) =>
    openModal(
      a ? 'تعديل النشاط' : '+ نشاط في جدول الأعمال',
      `<label>النشاط<input name="title" required maxlength="160" value="${esc(a?.title || '')}" placeholder="مثال: ورشة رسم، جولة في الغابة، سهرة عائلية"></label>
       <label>اليوم<select name="day">${p.days.map((d) => `<option value="${d}" ${a?.day === d ? 'selected' : ''}>${esc(new Date(d + 'T12:00:00').toLocaleDateString('ar-TN', { weekday: 'long', day: 'numeric', month: 'long' }))}</option>`).join('')}</select></label>
       <div class="row"><label>من<input type="time" name="start_time" value="${esc(a?.start_time || '')}"></label><label>إلى<input type="time" name="end_time" value="${esc(a?.end_time || '')}"></label></div>
       <label>المكان<input name="place" maxlength="120" value="${esc(a?.place || '')}"></label>
       <fieldset class="sl-box"><legend>لمن؟ (دون اختيار = الجميع)</legend>${groupChecks(a?.groups || [])}</fieldset>
       <label>ملاحظة<input name="note" maxlength="500" value="${esc(a?.note || '')}"></label>
       ${a ? '<button type="button" class="btn danger small" id="sp-ag-del">حذف النشاط</button>' : ''}`,
      async (data) => {
        const body = { ...data, groups: [...document.querySelectorAll('#modal [data-grp]:checked')].map((c) => c.value) };
        await (a ? api('PUT', `/api/stay/agenda/${a.id}`, body) : api('POST', `/api/stay/events/${eventId}/agenda`, body));
        toast('حُفظ');
        await refresh();
      }
    );
  function wire() {
    box.querySelectorAll('[data-show]').forEach((c) => c.addEventListener('change', () => run(() => api('PUT', `/api/stay/events/${eventId}/show`, { [c.dataset.show]: c.checked }), c.checked ? 'أصبح ظاهرًا للمشاركين' : 'أُخفي')));
    box.querySelectorAll('[data-fg]').forEach((b) => b.addEventListener('click', () => ((stayProgState.group = b.dataset.fg), draw())));
    box.querySelectorAll('[data-gprog]').forEach((b) =>
      b.addEventListener('click', () => {
        stayProgState.group = b.dataset.gprog;
        draw();
        $('#sp-agenda')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
    );
    $('#sp-add-ag')?.addEventListener('click', () => (p.days.length ? agendaForm(null) : toast('حدّد تواريخ الملتقى أوّلًا (الإعدادات)', true)));
    box.querySelectorAll('[data-ag]').forEach((el) =>
      el.addEventListener('click', () => {
        const a = p.agenda.find((x) => x.id === Number(el.dataset.ag));
        agendaForm(a);
        $('#sp-ag-del')?.addEventListener('click', async () => {
          if (!confirm('حذف هذا النشاط؟')) return;
          $('#modal').close();
          run(() => api('DELETE', `/api/stay/agenda/${a.id}`), 'حُذف');
        });
      })
    );
    $('#sp-add-m')?.addEventListener('click', () =>
      openModal(
        admin ? '+ أسماء في مجموعة' : '+ فرد من عائلتي',
        `<label>المجموعة<select name="category">${Object.keys(G).map((g) => `<option value="${g}">${STAY_GROUP_ICON[g]} ${esc(G[g])}</option>`).join('')}</select></label>
         <label>${admin ? 'الأسماء (اسم في كل سطر)' : 'الاسم (أو عدّة أسماء، اسم في كل سطر)'}<textarea name="full_name" rows="4" required></textarea></label>
         ${admin && p.bookings?.length ? `<label>العائلة (اختياري)<select name="booking_id"><option value="">—</option>${p.bookings.map((b) => `<option value="${b.id}">${esc(b.family || '')}</option>`).join('')}</select></label>` : ''}`,
        async (data) => {
          const r = await api('POST', `/api/stay/events/${eventId}/members`, data);
          toast(`أُضيف ${r.added}`);
          await refresh();
        }
      )
    );
    box.querySelectorAll('[data-mdel]').forEach((b) => b.addEventListener('click', () => confirm('حذف هذا الاسم؟') && run(() => api('DELETE', `/api/stay/members/${b.dataset.mdel}`))));
    $('#sp-add-poll')?.addEventListener('click', () =>
      openModal(
        '🗳️ تصويت جديد للمشاركين',
        `<label>السؤال<input name="question" required maxlength="300" placeholder="مثال: أيّ نشاط تفضّلون للسهرة؟"></label>
         <label>الخيارات (خيار في كل سطر)<textarea name="options" rows="4" required placeholder="سهرة موسيقية\nمسابقة عائلية\nعرض فيلم"></textarea></label>
         <p class="muted small">يصوّت المشاركون في الملتقى (صوت لكل حساب)، والنتائج يراها المشاركون.</p>`,
        async (data) => {
          await api('POST', `/api/stay/events/${eventId}/polls`, data);
          toast('أُضيف التصويت');
          await refresh();
        }
      )
    );
    box.querySelectorAll('[data-popen]').forEach((b) => b.addEventListener('click', () => run(() => api('PUT', `/api/stay/polls/${b.dataset.popen}`, { open: b.dataset.v === '1' }))));
    box.querySelectorAll('[data-pdel]').forEach((b) => b.addEventListener('click', () => confirm('حذف هذا التصويت ونتائجه؟') && run(() => api('DELETE', `/api/stay/polls/${b.dataset.pdel}`), 'حُذف')));
    const roleForm = (r) =>
      openModal(
        r ? 'تعديل المسؤولية' : '🧭 مسؤول جديد',
        `<label>الدور / المسؤولية<input name="role" required maxlength="200" value="${esc(r?.role || '')}" placeholder="مثال: الأكل، تنظيم الأطفال، السهرة، النقل…"></label>
         <div class="row"><label>الاسم (وليّ، تلميذ، مؤطّر…)<input name="full_name" required maxlength="120" value="${esc(r?.full_name || '')}"></label>
           <label>رقم الهاتف<input name="phone" inputmode="tel" dir="ltr" maxlength="40" value="${esc(r?.phone || '')}"></label></div>
         <label>اليوم (اختياري)<select name="day"><option value="">طوال الملتقى</option>${p.days.map((d) => `<option value="${d}" ${r?.day === d ? 'selected' : ''}>${esc(new Date(d + 'T12:00:00').toLocaleDateString('ar-TN', { weekday: 'long', day: 'numeric', month: 'long' }))}</option>`).join('')}</select></label>
         <label>ملاحظة<input name="note" maxlength="300" value="${esc(r?.note || '')}"></label>
         ${r ? '<button type="button" class="btn danger small" id="sp-role-del">حذف</button>' : ''}`,
        async (data) => {
          await (r ? api('PUT', `/api/stay/roles/${r.id}`, data) : api('POST', `/api/stay/events/${eventId}/roles`, data));
          toast('حُفظ');
          await refresh();
        }
      );
    $('#sp-add-role')?.addEventListener('click', () => roleForm(null));
    box.querySelectorAll('[data-role]').forEach((el) =>
      el.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        const r = p.roles.find((x) => x.id === Number(el.dataset.role));
        roleForm(r);
        $('#sp-role-del')?.addEventListener('click', async () => {
          if (!confirm('حذف هذه المسؤولية؟')) return;
          $('#modal').close();
          run(() => api('DELETE', `/api/stay/roles/${r.id}`), 'حُذفت');
        });
      })
    );
    box.querySelectorAll('[data-vote]').forEach((b) => b.addEventListener('click', () => run(() => api('POST', `/api/stay/polls/${b.dataset.vote}/vote`, { option: Number(b.dataset.opt) }), '✔ تمّ التصويت')));
  }
  draw();
}

// ======================================================================
// 🏕️ الملتقيات: الصفحة الأولى (الحالية والسابقة)، القالب، الصور، المالية
// ======================================================================
async function stayResize(file, max = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('تعذّرت قراءة الصورة، جرّب JPG أو PNG.')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function stayUpload(files, eventId) {
  const out = [];
  for (const f of files) {
    const data = await stayResize(f);
    out.push((await api('POST', '/api/stay/media', { data, event_id: eventId })).url);
  }
  return out;
}
// شريط صور قابل للتعديل: إضافة، حذف، جعل صورة الغلاف (الأولى)
function stayPhotoStrip(box, photos, eventId, save) {
  let list = [...photos];
  const draw = () => {
    box.innerHTML = `<div class="st-ph-strip">${list.map((u, i) => `<figure class="${i ? '' : 'cover'}"><img src="${esc(u)}" alt="" loading="lazy">
        ${i ? `<button type="button" data-first="${i}" title="اجعلها الغلاف">★</button>` : '<span>الغلاف</span>'}<button type="button" class="del" data-del="${i}" title="حذف">✕</button></figure>`).join('')}
      <label class="st-ph-add"><input type="file" accept="image/*" multiple hidden><span>+ صور</span></label></div>`;
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => commit(list.filter((_, i) => i !== Number(b.dataset.del)))));
    box.querySelectorAll('[data-first]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.first);
      commit([list[i], ...list.filter((_, j) => j !== i)]);
    }));
    box.querySelector('input[type=file]').addEventListener('change', async (e) => {
      const files = [...e.target.files];
      if (!files.length) return;
      box.querySelector('.st-ph-add span').textContent = 'جاري الرفع…';
      try { commit([...list, ...(await stayUpload(files, eventId))]); } catch (err) { toast(err.message, true); draw(); }
    });
  };
  const commit = async (next) => {
    try { await save(next); list = next; } catch (err) { toast(err.message, true); }
    draw();
  };
  draw();
}
function stayPhotoEditor(title, photos, eventId, save) {
  openModal(title, '<div id="st-ph-modal"></div><p class="muted small">الصورة الأولى هي اللي تطلع في البطاقة. ★ تخلّي الصورة هي الأولى.</p>', async () => {});
  $('#modal-form button[type=submit]').textContent = 'تمّ';
  stayPhotoStrip($('#st-ph-modal'), photos, eventId, save);
}

// ➕ ملتقى جديد: من الصفر أو من قالب ملتقى سابق
function stayNewEvent(events, pre = null) {
  const opts = events.map((e) => `<option value="${e.id}" ${e.id === pre ? 'selected' : ''}>${esc(e.title)}</option>`).join('');
  openModal(
    'ملتقى جديد',
    `<label>العنوان<input name="title" required maxlength="120" placeholder="مثال: الملتقى العائلي - ربيع 2027"></label>
     <div class="row"><label>من<input type="date" name="start_date" required></label><label>إلى<input type="date" name="end_date" required></label></div>
     <label>القالب<select name="copy_from" id="st-tpl"><option value="">ملتقى فارغ (مكان جديد)</option>${opts}</select></label>
     <fieldset class="st-tpl" id="st-tpl-opts">
       <legend>شنوّة ناخذو من القالب؟</legend>
       <label class="check"><input type="checkbox" name="copy_info" value="1" checked> المكان، النصّ، صور المكان والدفعة الأولى</label>
       <label class="check"><input type="checkbox" name="copy_rooms" value="1" checked> الغرف بصورها وجولة 360°</label>
       <label class="check"><input type="checkbox" name="copy_prices" value="1"> الأسعار (الغرف والمصاريف)</label>
       <label class="check"><input type="checkbox" name="copy_agenda" value="1"> جدول الأعمال (يتزحزح للتواريخ الجديدة)</label>
       <label class="check"><input type="checkbox" name="copy_expenses" value="1" checked> قائمة المصاريف (البيانات، تعمّر المبالغ)</label>
     </fieldset>
     <div class="row"><label>المكان<input name="venue" maxlength="120" placeholder="يتعبّى من القالب"></label>
       <label>الدفعة الأولى (د.ت)<input type="number" name="deposit" min="0" step="any" placeholder="من القالب"></label></div>
     <p class="muted small">الملتقى الجديد يبقى مخفي حتى تفعّلو. الحجوزات والخلاص ما يتنسخوش.</p>`,
    async (f) => {
      const yes = (k) => f[k] === '1' || f[k] === true;
      const body = { title: f.title, start_date: f.start_date, end_date: f.end_date, copy_from: Number(f.copy_from) || null,
        copy_info: yes('copy_info'), copy_rooms: yes('copy_rooms'), copy_prices: yes('copy_prices'), copy_agenda: yes('copy_agenda'), copy_expenses: yes('copy_expenses') };
      if (f.venue) body.venue = f.venue;
      if (f.deposit !== '' && f.deposit != null) body.deposit = f.deposit;
      const { event } = await api('POST', '/api/stay/events', body);
      toast('أُنشئ الملتقى');
      location.hash = `#/stay/${event.id}`;
    }
  );
  const sync = () => ($('#st-tpl-opts').hidden = !$('#st-tpl').value);
  $('#st-tpl').addEventListener('change', sync);
  sync();
}

// 💸 مالية الملتقى: المداخيل (من الحجوزات) − المصاريف = النتيجة
async function stayFinance(box, ev, bookings) {
  const { expenses, categories } = await api('GET', `/api/stay/events/${ev.id}/expenses`);
  const conf = bookings.filter((b) => b.status === 'confirmed' && b.booker !== 'admin');
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const billed = r3(conf.reduce((t, b) => t + (b.total || 0), 0));
  const collected = r3(bookings.reduce((t, b) => t + (b.paid || 0), 0));
  const exp = r3(expenses.reduce((t, x) => t + x.amount, 0));
  const expPaid = r3(expenses.reduce((t, x) => t + x.paid, 0));
  const result = r3(billed - exp);
  const m = (n) => `${stayNum(n)} د.ت`;
  box.innerHTML = `
    <div class="st-fin-head"><h3>مالية الملتقى</h3><button class="btn small" id="sx-add">+ مصروف</button></div>
    <p class="muted small">حساب خاص بالملتقى: ما يدخلش في الصندوق العام متاع المركز. النتيجة النهائية تدخلها انت بيدك في المالية.</p>
    <div class="sx-sum">
      <div class="in"><small>المداخيل (الحجوزات المؤكّدة)</small><b>${m(billed)}</b><span>مقبوض ${m(collected)} · باقي ${m(Math.max(0, r3(billed - collected)))}</span></div>
      <div class="out"><small>المصاريف</small><b>${m(exp)}</b><span>مدفوع ${m(expPaid)} · متخلّد ${m(r3(exp - expPaid))}</span></div>
      <div class="res ${result < 0 ? 'neg' : 'pos'}"><small>${result < 0 ? 'خسارة الملتقى' : 'ربح الملتقى'}</small><b>${m(Math.abs(result))}</b><span>في الصندوق توّا: ${m(r3(collected - expPaid))}</span></div>
    </div>
    ${expenses.length ? `<div class="table-wrap"><table class="st-table sx-table"><thead><tr><th>البيان</th><th>الصنف</th><th>المبلغ</th><th>المدفوع</th><th>الباقي</th><th></th></tr></thead><tbody>
      ${expenses.map((x) => `<tr class="${x.left > 0 ? 'owe' : ''}"><td><b>${esc(x.label)}</b>${x.note ? `<div class="muted small">${esc(x.note)}</div>` : ''}</td><td>${esc(x.category_label)}</td>
        <td>${stayNum(x.amount)}</td><td>${stayNum(x.paid)}</td><td>${x.left > 0 ? `<b class="sx-left">${stayNum(x.left)}</b>` : '<span class="sx-ok">خالص</span>'}</td>
        <td class="nowrap">${x.left > 0 ? `<button class="btn small" data-sx-pay="${x.id}">خلاص</button>` : ''}<button class="link small" data-sx-edit="${x.id}">تعديل</button><button class="link danger small" data-sx-del="${x.id}">حذف</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">ما زلت ما زدت حتى مصروف. زيد الكراء، الأكل، النقل، الأنشطة… باش تعرف قدّاش خرج الملتقى.</p>'}`;
  const reload = () => stayFinance(box, ev, bookings);
  const form = (x = {}) => `
    <label>البيان<input name="label" required maxlength="120" value="${esc(x.label || '')}" placeholder="مثال: كراء النزل"></label>
    <div class="row"><label>الصنف<select name="category">${Object.entries(categories).map(([k, l]) => `<option value="${k}" ${x.category === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label>التاريخ<input type="date" name="date" value="${esc(x.date || '')}"></label></div>
    <div class="row"><label>المبلغ (د.ت)<input type="number" name="amount" min="0" step="any" required value="${x.amount ?? ''}"></label>
      <label>المدفوع منو (د.ت)<input type="number" name="paid" min="0" step="any" value="${x.paid ?? 0}"></label></div>
    <label>ملاحظة<input name="note" maxlength="200" value="${esc(x.note || '')}"></label>
    <p class="muted small">الباقي (المبلغ − المدفوع) يتحسب متخلّد بذمّة المركز.</p>`;
  $('#sx-add', box)?.addEventListener('click', () =>
    openModal('مصروف للملتقى', form(), async (f) => { await api('POST', `/api/stay/events/${ev.id}/expenses`, f); toast('تسجّل'); reload(); }));
  box.querySelectorAll('[data-sx-edit]').forEach((b) => b.addEventListener('click', () => {
    const x = expenses.find((e) => e.id === Number(b.dataset.sxEdit));
    openModal('تعديل المصروف', form(x), async (f) => { await api('PUT', `/api/stay/expenses/${x.id}`, f); toast('تسجّل'); reload(); });
  }));
  box.querySelectorAll('[data-sx-pay]').forEach((b) => b.addEventListener('click', () => {
    const x = expenses.find((e) => e.id === Number(b.dataset.sxPay));
    openModal(`خلاص: ${x.label}`, `<label>المبلغ المدفوع توّا (د.ت)<input type="number" name="add" min="0" step="any" value="${x.left}" required></label><p class="muted small">الباقي توّا ${stayNum(x.left)} د.ت.</p>`,
      async (f) => { await api('PUT', `/api/stay/expenses/${x.id}`, { paid: Math.min(x.amount, x.paid + Number(f.add || 0)) }); toast('تسجّل'); reload(); });
  }));
  box.querySelectorAll('[data-sx-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirmAction('حذف هذا المصروف؟')) return;
    await api('DELETE', `/api/stay/expenses/${b.dataset.sxDel}`).catch((err) => toast(err.message, true));
    reload();
  }));
}

// 🏕️ الصفحة الأولى للإدارة: الملتقيات الحالية والقادمة، والسابقة كل واحد في خانتو
async function viewStayHub(el) {
  const { events } = await api('GET', '/api/stay/events');
  const now = today();
  const past = (e) => e.archived || (e.end_date && e.end_date < now);
  const cur = events.filter((e) => !past(e)), old = events.filter(past);
  const m = (n) => `${stayNum(n)} د.ت`;
  const card = (e) => {
    const s = e.stats || {};
    const cover = (e.photos || [])[0];
    return `<a class="sh-card" href="#/stay/${e.id}">
      <div class="sh-cover" ${cover ? `style="background-image:url('${esc(cover)}')"` : ''}>${cover ? '' : '<span>🏕️</span>'}
        <em class="${e.archived ? 'arch' : e.enabled ? 'on' : 'off'}">${e.archived ? 'مؤرشف' : e.enabled ? 'ظاهر للحجز' : 'مخفي'}</em></div>
      <div class="sh-body"><h3>${esc(e.title)}</h3><p>${stayWhen(e) || '—'}</p>
        <div class="sh-n"><span><b>${s.bookings || 0}</b>/${s.rooms || 0} غرفة</span><span><b>${s.persons || 0}</b> شخص</span>${e.deposit ? `<span>دفعة أولى <b>${stayNum(e.deposit)}</b></span>` : ''}</div>
        <div class="sh-money">
          <div><small>المداخيل</small><b class="in">${m(s.billed || 0)}</b><i>مقبوض ${m(s.collected || 0)}</i></div>
          <div><small>المصاريف</small><b class="out">${m(s.expenses || 0)}</b><i>${(s.expenses || 0) - (s.expenses_paid || 0) > 0 ? `متخلّد ${m((s.expenses || 0) - (s.expenses_paid || 0))}` : 'خالصة'}</i></div>
          <div><small>${(s.result || 0) < 0 ? 'خسارة' : 'ربح'}</small><b class="${(s.result || 0) < 0 ? 'out' : 'in'}">${m(Math.abs(s.result || 0))}</b></div>
        </div></div></a>`;
  };
  el.innerHTML = `
    <div class="page-head"><div><h2>الملتقيات العائلية</h2><p class="muted">كل ملتقى بحجوزاتو ومداخيلو ومصاريفو. ملتقى جديد ينجم يتعمل من قالب ملتقى سابق.</p></div>
      ${state.user.super_admin ? '<div class="actions"><button class="btn" id="sh-new">+ ملتقى جديد</button></div>' : ''}</div>
    <h3 class="sh-sec">الحالية والقادمة</h3>
    ${cur.length ? `<div class="sh-grid">${cur.map(card).join('')}</div>` : '<div class="card muted">ما فمّا حتى ملتقى قادم. اعمل واحد جديد من قالب.</div>'}
    ${old.length ? `<h3 class="sh-sec">الملتقيات السابقة</h3><div class="sh-grid old">${old.map(card).join('')}</div>` : ''}`;
  $('#sh-new')?.addEventListener('click', () => stayNewEvent(events, (old[0] || cur[0])?.id));
}
