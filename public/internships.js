// 🧭 التربّصات: همزة وصل بين أصحاب المشاريع وتلاميذ المركز (13–16 سنة)
// - صاحب المشروع: education.feed.tn/stage (عرض يستنّى موافقة الإدارة)
// - الوليّ: «التربّصات» في حسابو: يقدّم مطلب لولدو ويشوف العروض المفتوحة (بلا معطيات الاتّصال)
// - الإدارة: تقبل العروض، تقرا المطالب، وتربط كل تلميذ بعرض. الشركة ما تشوف حتى معطى على التلميذ.

const STAGE_URL = `${PUBLIC_URL}/stage`;
const OFFER_ST = { pending: ['ينتظر موافقتك', 'warn'], open: ['مفتوح', 'ok'], closed: ['مسكّر', 'muted'], rejected: ['مرفوض', 'bad'] };
const APP_ST = {
  new: ['جديد', 'warn'], proposed: ['اقترحناه على الشركة', 'info'], accepted: ['مقبول', 'ok'], done: ['كمّل التربّص', 'ok'],
  declined: ['ما تقبلش', 'bad'], withdrawn: ['مسحوب', 'muted'],
};
const stBadge = (map, k) => `<span class="ip-st ${map[k]?.[1] || ''}">${esc(map[k]?.[0] || k)}</span>`;
const ageRange = (o) => (o.age_min && o.age_max ? `${o.age_min}–${o.age_max} سنة` : o.age_min ? `من ${o.age_min} سنة` : o.age_max ? `حتى ${o.age_max} سنة` : '');
const chips = (list) => `<span class="ip-chips">${(list || []).map((f) => `<span>${esc(f)}</span>`).join('')}</span>`;

// ---------- 🌐 صفحة صاحب المشروع ----------
async function viewPublicStage(el) {
  document.title = 'عرض تربّص · فيد';
  let fields = [];
  try { ({ fields } = await api('GET', '/api/public/stage')); } catch { /* يبقى فارغ */ }
  el.innerHTML = `<div class="pf-page"><img class="st-logo" src="feed-logo.png" alt="فيد">
    <form class="pf-card" id="ps-form" novalidate>
      <h2>اقبل تلاميذ في تربّص عندك</h2>
      <p class="pf-intro">مركز فيد يربط أصحاب المشاريع بتلاميذ عمرهم بين 13 و16 سنة يحبّو يكتشفو مهنة. عمّر العرض، والمركز يتّصل بيك ويقترحلك التلاميذ المناسبين بعد موافقة أوليائهم.</p>
      <label>اسم الشركة أو المحلّ *<input name="company" required maxlength="160"></label>
      <label>المجال *<select name="field" required><option value="">— اختار —</option>${fields.map((f) => `<option>${esc(f)}</option>`).join('')}</select></label>
      <label>شنوّة تعمل بالضبط؟<input name="activity" maxlength="200" placeholder="مثال: صيدلية، ورشة نجارة، وكالة تصميم…"></label>
      <div class="row"><label>المدينة<input name="city" maxlength="80"></label><label>عدد البلايص<input name="places" type="number" min="1" max="50" value="1"></label></div>
      <label>العنوان<input name="address" maxlength="300"></label>
      <div class="row"><label>العمر من<input name="age_min" type="number" min="10" max="20" value="13"></label><label>حتى<input name="age_max" type="number" min="10" max="20" value="16"></label></div>
      <label>الفترة<input name="period" maxlength="200" placeholder="مثال: عطلة الربيع، جويلية، السبت صباحًا…"></label>
      <label>شنوّة يتعلّم التلميذ عندك؟<textarea name="details" rows="3" maxlength="2000"></textarea></label>
      <h3>الاتّصال (للمركز برك)</h3>
      <label>اسم المسؤول<input name="contact_name" maxlength="120"></label>
      <div class="row"><label>الهاتف *<input name="contact_phone" dir="ltr" inputmode="tel" required maxlength="40"></label><label>البريد<input name="contact_email" type="email" dir="ltr" maxlength="120"></label></div>
      <input name="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">
      <p class="error" id="ps-err" hidden></p><button class="btn" type="submit">بعث العرض</button>
    </form></div>`;
  $('#ps-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const err = $('#ps-err');
    const miss = !d.company.trim() ? 'اسم الشركة أو المحلّ' : !d.field ? 'المجال' : !d.contact_phone.trim() ? 'الهاتف' : '';
    if (miss) { err.textContent = `«${miss}» مطلوب`; err.hidden = false; return; }
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'جاري الإرسال…';
    try {
      await api('POST', '/api/public/stage', d);
      e.target.outerHTML = `<div class="pf-card pf-done"><div class="pf-check" aria-hidden="true">✓</div><h2>شكرًا، وصلنا العرض.</h2><p class="pf-intro">المركز يتّصل بيك في أقرب وقت.</p></div>`;
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; btn.textContent = 'بعث العرض'; }
  });
}

// ---------- 👪 الوليّ ----------
async function viewParentInternships(el) {
  const d = await api('GET', '/api/stage/parent');
  const openApp = (sid) => d.applications.find((a) => a.student_id === sid && ['new', 'proposed', 'accepted'].includes(a.status));
  el.innerHTML = `<div class="page-head"><div><h2>التربّصات</h2><p class="muted">ولدك (13–16 سنة) يكتشف مهنة عند صاحب مشروع. المركز يختار العرض المناسب ويتّصل بالشركة، ومعطياتكم ما تتعطى لحدّ من غير موافقتك.</p></div></div>
    <section class="card"><h3>أبنائي</h3>${d.children.length ? `<ul class="ip-kids">${d.children.map((c) => {
      const a = openApp(c.id);
      return `<li><span><b>${esc(c.full_name)}</b><small>${[c.age ? `${c.age} سنة` : '', c.level ? levelLabel(c.level) : ''].filter(Boolean).map(esc).join(' · ')}</small></span>
        ${a ? stBadge(APP_ST, a.status) : `<button class="btn small" data-apply="${c.id}">قدّم مطلب</button>`}</li>`;
    }).join('')}</ul>` : '<p class="muted">ما فمّا حتى ابن مسجّل في حسابك.</p>'}</section>
    ${d.applications.length ? `<section class="card"><h3>مطالبي</h3><ul class="ip-list">${d.applications.map((a) => `<li class="ip-app">
        <div class="ip-h"><b>${esc(a.student_name)}</b>${stBadge(APP_ST, a.status)}</div>${chips(a.fields)}
        ${a.offer_company ? `<p class="small">العرض: <b>${esc(a.offer_company)}</b>${a.offer_city ? ` · ${esc(a.offer_city)}` : ''}${a.offer_period ? ` · ${esc(a.offer_period)}` : ''}</p>` : a.wish_company ? `<p class="muted small">يحبّ: ${esc(a.wish_company)}</p>` : ''}
        ${['new', 'proposed'].includes(a.status) ? `<button class="link danger small" data-withdraw="${a.id}">سحب المطلب</button>` : ''}</li>`).join('')}</ul></section>` : ''}
    <section class="card"><h3>العروض المتوفّرة</h3>${d.offers.length ? `<ul class="ip-list">${d.offers.map((o) => `<li class="ip-offer">
        <div class="ip-h"><b>${esc(o.company)}</b><span class="ip-field">${esc(o.field)}</span></div>
        <p class="small muted">${[o.activity, o.city, o.period, ageRange(o), `${o.places} ${o.places === 1 ? 'بلاصة' : 'بلايص'}`].filter(Boolean).map(esc).join(' · ')}</p>
        ${o.details ? `<p class="small">${esc(o.details)}</p>` : ''}
        ${d.children.some((c) => !openApp(c.id)) ? `<button class="btn ghost small" data-wish="${o.id}">نحبّ هذا</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted">ما فمّا حتى عرض توّا. تنجم تقدّم مطلب، والمركز يلقالو العرض المناسب كي يجي.</p>'}</section>`;
  const form = (sid, wish) => {
    const kids = d.children.filter((c) => !openApp(c.id));
    if (!kids.length) return;
    openModal('مطلب تربّص', `
      <label>الابن<select name="student_id">${kids.map((c) => `<option value="${c.id}" ${c.id === sid ? 'selected' : ''}>${esc(c.full_name)}</option>`).join('')}</select></label>
      <fieldset class="ip-pick"><legend>المجالات اللي يحبّها (حتى 5)</legend>${d.fields.map((f) => {
        const o = d.offers.find((x) => x.id === wish);
        return `<label><input type="checkbox" name="fields" value="${esc(f)}" ${o?.field === f ? 'checked' : ''}><span>${esc(f)}</span></label>`;
      }).join('')}</fieldset>
      <label>شنوّة يحبّ يتعلّم والا يطوّر؟ *<textarea name="goals" rows="3" maxlength="1500" required placeholder="مثال: يحبّ يعرف كيفاش تتصنع لعبة فيديو، ويحسّن في التواصل مع الناس"></textarea></label>
      <label>شنوّة يعرف يعمل؟<textarea name="skills" rows="2" maxlength="1000" placeholder="هوايات، مهارات، لغات…"></textarea></label>
      <label>الوقت المتاح<input name="availability" maxlength="300" placeholder="مثال: العطل، السبت صباحًا"></label>
      <label>عرض يحبّو (اختياري)<select name="wish_offer_id"><option value="">— المركز يختار —</option>${d.offers.map((o) => `<option value="${o.id}" ${o.id === wish ? 'selected' : ''}>${esc(o.company)} · ${esc(o.field)}</option>`).join('')}</select></label>
      <label class="ip-consent"><input type="checkbox" name="consent" value="1" required><span>أنا الوليّ، موافق إلّي المركز يقترح ولدي على أصحاب المشاريع ويتّصل بيّ قبل أي تربّص.</span></label>`,
    async () => {
      const fd = new FormData($('#modal-form'));
      await api('POST', '/api/stage/applications', {
        student_id: Number(fd.get('student_id')), fields: fd.getAll('fields'), goals: fd.get('goals'), skills: fd.get('skills'),
        availability: fd.get('availability'), wish_offer_id: Number(fd.get('wish_offer_id')) || null, consent: fd.get('consent') === '1',
      });
      toast('وصل المطلب. المركز يتّصل بيك.');
      viewParentInternships(el);
    });
    const max = () => { const b = [...document.querySelectorAll('#modal-form [name=fields]')]; const n = b.filter((x) => x.checked).length; b.forEach((x) => (x.disabled = !x.checked && n >= 5)); };
    document.querySelectorAll('#modal-form [name=fields]').forEach((x) => x.addEventListener('change', max));
  };
  el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => form(Number(b.dataset.apply))));
  el.querySelectorAll('[data-wish]').forEach((b) => b.addEventListener('click', () => form(null, Number(b.dataset.wish))));
  el.querySelectorAll('[data-withdraw]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirmAction('تسحب المطلب؟')) return;
    try { await api('POST', `/api/stage/applications/${b.dataset.withdraw}/withdraw`, {}); viewParentInternships(el); } catch (err) { toast(err.message, true); }
  }));
}

// ---------- 🏢 الإدارة ----------
async function viewInternships(el, tab = sessionStorage.getItem('ipTab') || 'apps') {
  if (state.user.role === 'parent') return viewParentInternships(el);
  const d = await api('GET', '/api/stage');
  const pendingOffers = d.offers.filter((o) => o.status === 'pending').length;
  const newApps = d.applications.filter((a) => a.status === 'new').length;
  const openOffers = d.offers.filter((o) => o.status === 'open');
  el.innerHTML = `<div class="page-head"><div><h2>التربّصات</h2><p class="muted">أصحاب المشاريع يحطّو عروض، الأولياء يقدّمو مطالب لأبنائهم، وانت تربط. الشركة ما تشوف حتى معطى على التلميذ.</p></div>
      <div class="actions"><button class="btn ghost" id="ip-add">+ عرض</button></div></div>
    <section class="ip-link"><span><b>رابط أصحاب المشاريع</b><small dir="ltr">${esc(STAGE_URL.replace(/^https?:\/\//, ''))}</small></span>
      <button class="btn small" id="ip-copy">نسخ الرابط</button><a class="wa-btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`السلام عليكم، مركز فيد يربط أصحاب المشاريع بتلاميذ (13–16 سنة) يحبّو يكتشفو مهنة. كان تحبّ تقبل تلميذ في تربّص، عمّر العرض هنا: ${STAGE_URL}`)}">${WA_ICON} واتساب</a></section>
    <div class="ip-tabs"><button data-tab="apps" class="${tab === 'apps' ? 'on' : ''}">المطالب${newApps ? ` <span class="ip-n">${newApps}</span>` : ''}</button>
      <button data-tab="offers" class="${tab === 'offers' ? 'on' : ''}">العروض${pendingOffers ? ` <span class="ip-n">${pendingOffers}</span>` : ''}</button></div>
    <div id="ip-body"></div>`;
  const body = $('#ip-body');
  if (tab === 'apps') {
    body.innerHTML = d.applications.length ? `<ul class="ip-list">${d.applications.map((a) => `<li class="ip-app">
        <div class="ip-h"><b>${esc(a.student_name)}</b><small class="muted">${[a.age ? `${a.age} سنة` : '', a.level ? levelLabel(a.level) : ''].filter(Boolean).map(esc).join(' · ')}</small>${stBadge(APP_ST, a.status)}</div>
        ${chips(a.fields)}<p class="small">${esc(a.goals || '')}</p>
        ${a.skills ? `<p class="small muted">يعرف: ${esc(a.skills)}</p>` : ''}${a.availability ? `<p class="small muted">متاح: ${esc(a.availability)}</p>` : ''}
        <p class="small">${a.offer_company ? `العرض: <b>${esc(a.offer_company)}</b>` : a.wish_company ? `يحبّ: <b>${esc(a.wish_company)}</b>` : '<span class="muted">ما ترابطش بعرض</span>'}
          · الوليّ: ${esc(a.parent_name || '—')} ${waButton(a.parent_phone)}</p>
        <button class="btn small" data-match="${a.id}">ربط وحالة</button></li>`).join('')}</ul>`
      : `<div class="empty-state"><p>ما فمّا حتى مطلب. الأولياء يلقاو «التربّصات» في حسابهم.</p></div>`;
    body.querySelectorAll('[data-match]').forEach((b) => b.addEventListener('click', () => {
      const a = d.applications.find((x) => x.id === Number(b.dataset.match));
      const fit = (o) => (a.fields.includes(o.field) ? 0 : 1);
      const list = [...openOffers].sort((x, y) => fit(x) - fit(y));
      openModal(`${a.student_name}: ربط بعرض`, `
        <label>العرض<select name="offer_id"><option value="">—</option>${list.map((o) => `<option value="${o.id}" ${o.id === (a.offer_id || a.wish_offer_id) ? 'selected' : ''}>${fit(o) ? '' : '★ '}${esc(o.company)} · ${esc(o.field)} (${o.taken}/${o.places})</option>`).join('')}</select></label>
        <label>الحالة<select name="status">${Object.entries(APP_ST).map(([k, [l]]) => `<option value="${k}" ${k === a.status ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>ملاحظة (للإدارة)<textarea name="admin_note" rows="2">${esc(a.admin_note || '')}</textarea></label>
        <p class="muted small">★ = نفس المجال اللي يحبّو. «اقترحناه» = حكيت مع الشركة. «مقبول» = الشركة والوليّ موافقين.</p>`,
      async (v) => { await api('PUT', `/api/stage/applications/${a.id}`, { offer_id: Number(v.offer_id) || null, status: v.status, admin_note: v.admin_note }); toast('تسجّل'); viewInternships(el, 'apps'); });
    }));
  } else {
    body.innerHTML = d.offers.length ? `<ul class="ip-list">${d.offers.map((o) => `<li class="ip-offer">
        <div class="ip-h"><b>${esc(o.company)}</b><span class="ip-field">${esc(o.field)}</span>${stBadge(OFFER_ST, o.status)}</div>
        <p class="small muted">${[o.activity, o.city, o.period, ageRange(o), `${o.taken}/${o.places} بلايص`].filter(Boolean).map(esc).join(' · ')}</p>
        ${o.details ? `<p class="small">${esc(o.details)}</p>` : ''}
        <p class="small">${esc(o.contact_name || '')} <span dir="ltr">${esc(o.contact_phone)}</span> ${waButton(o.contact_phone)}${o.address ? ` · ${esc(o.address)}` : ''}</p>
        <div class="ip-acts">${o.status === 'pending' ? `<button class="btn small" data-os="${o.id}:open">قبول</button><button class="btn ghost small" data-os="${o.id}:rejected">رفض</button>` : ''}
          ${o.status === 'open' ? `<button class="btn ghost small" data-os="${o.id}:closed">تسكير</button>` : ''}${o.status === 'closed' ? `<button class="btn ghost small" data-os="${o.id}:open">إعادة فتح</button>` : ''}
          <button class="link small" data-oe="${o.id}">تعديل</button><button class="link danger small" data-od="${o.id}">حذف</button></div></li>`).join('')}</ul>`
      : `<div class="empty-state"><p>ما فمّا حتى عرض. ابعث الرابط لأصحاب المشاريع، والا زيد عرض بيدك.</p></div>`;
    body.querySelectorAll('[data-os]').forEach((b) => b.addEventListener('click', async () => {
      const [id, status] = b.dataset.os.split(':');
      try { await api('PUT', `/api/stage/offers/${id}`, { status }); viewInternships(el, 'offers'); } catch (err) { toast(err.message, true); }
    }));
    body.querySelectorAll('[data-od]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirmAction('تحذف العرض؟')) return;
      try { await api('DELETE', `/api/stage/offers/${b.dataset.od}`); viewInternships(el, 'offers'); } catch (err) { toast(err.message, true); }
    }));
    body.querySelectorAll('[data-oe]').forEach((b) => b.addEventListener('click', () => offerForm(d.offers.find((o) => o.id === Number(b.dataset.oe)))));
  }
  const offerForm = (o) => openModal(o ? 'تعديل العرض' : 'عرض جديد', `
      <label>الشركة أو المحلّ<input name="company" value="${esc(o?.company || '')}" required></label>
      <label>المجال<select name="field">${d.fields.map((f) => `<option ${o?.field === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
      <label>النشاط<input name="activity" value="${esc(o?.activity || '')}"></label>
      <div class="row"><label>المدينة<input name="city" value="${esc(o?.city || '')}"></label><label>البلايص<input name="places" type="number" min="1" max="50" value="${o?.places || 1}"></label></div>
      <label>العنوان<input name="address" value="${esc(o?.address || '')}"></label>
      <div class="row"><label>العمر من<input name="age_min" type="number" value="${o?.age_min ?? 13}"></label><label>حتى<input name="age_max" type="number" value="${o?.age_max ?? 16}"></label></div>
      <label>الفترة<input name="period" value="${esc(o?.period || '')}"></label>
      <label>التفاصيل<textarea name="details" rows="2">${esc(o?.details || '')}</textarea></label>
      <div class="row"><label>المسؤول<input name="contact_name" value="${esc(o?.contact_name || '')}"></label><label>الهاتف<input name="contact_phone" dir="ltr" value="${esc(o?.contact_phone || '')}" required></label></div>
      <label>البريد<input name="contact_email" dir="ltr" value="${esc(o?.contact_email || '')}"></label>`,
  async (v) => { if (o) await api('PUT', `/api/stage/offers/${o.id}`, v); else await api('POST', '/api/stage/offers', v); toast('تسجّل'); viewInternships(el, 'offers'); });
  $('#ip-add').addEventListener('click', () => offerForm(null));
  $('#ip-copy').addEventListener('click', async () => toast((await copyText(STAGE_URL)) ? 'تنسخ الرابط' : STAGE_URL));
  el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { sessionStorage.setItem('ipTab', b.dataset.tab); viewInternships(el, b.dataset.tab); }));
}
