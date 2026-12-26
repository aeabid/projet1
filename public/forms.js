// ======================================================================
// 📝 الاستمارات: المدير يصنع الاستمارة (حقول على كيفو)، ويبعث رابطها education.feed.tn/f/…
// ======================================================================
const FORM_TYPES = {
  text: 'نصّ قصير', textarea: 'نصّ طويل', phone: 'رقم هاتف', email: 'بريد إلكتروني', number: 'رقم', date: 'تاريخ',
  select: 'قائمة اختيار', radio: 'اختيار واحد', checkbox: 'اختيارات متعدّدة', yesno: 'نعم / لا', section: 'عنوان فقرة',
};
const FORM_CHOICE = new Set(['select', 'radio', 'checkbox']);
// قوالب جاهزة: تبدا منها وتبدّل اللي تحبّ
const FORM_TEMPLATES = {
  blank: { title: '', fields: [] },
  signup: {
    title: 'تسجيل في نشاط',
    intro: 'عمّر المعطيات متاعك ونتّصلو بيك باش نأكّدو التسجيل.',
    fields: [
      { type: 'text', label: 'اسم الوليّ', required: true }, { type: 'phone', label: 'رقم الواتساب', required: true },
      { type: 'text', label: 'اسم الطفل', required: true }, { type: 'date', label: 'تاريخ الولادة' },
      { type: 'select', label: 'المستوى', options: ['تحضيري', 'أولى', 'ثانية', 'ثالثة', 'رابعة', 'خامسة', 'سادسة'] },
      { type: 'textarea', label: 'ملاحظات' },
    ],
  },
  survey: {
    title: 'رأيك يهمّنا',
    intro: 'عاوننا نحسّنو الخدمة: الاستبيان ياخذ دقيقة.',
    fields: [
      { type: 'radio', label: 'شنوّة رأيك في المتابعة؟', required: true, options: ['ممتازة', 'باهية', 'متوسّطة', 'ضعيفة'] },
      { type: 'yesno', label: 'تنصح بيه صحابك؟' }, { type: 'textarea', label: 'اقتراحاتك' },
    ],
  },
  event: {
    title: 'تأكيد الحضور',
    fields: [
      { type: 'text', label: 'الاسم واللقب', required: true }, { type: 'phone', label: 'الهاتف', required: true },
      { type: 'number', label: 'عدد الأشخاص', required: true }, { type: 'checkbox', label: 'شنوّة يهمّك؟', options: ['الورشات', 'العرض', 'الغداء'] },
    ],
  },
};
const formUrl = (f) => `${PUBLIC_URL}/f/${f.slug}`;

async function viewForms(el) {
  const { forms } = await api('GET', '/api/forms');
  el.innerHTML = `
    <div class="page-head"><div><h2>الاستمارات</h2><p class="muted">اصنع الاستمارة اللي تحبّ (تسجيل، استبيان، تأكيد حضور…)، وابعث رابطها للأولياء.</p></div>
      <div class="actions"><button class="btn" id="fm-new">+ استمارة جديدة</button></div></div>
    ${forms.length ? `<div class="fm-grid">${forms.map((f) => `<article class="fm-card ${f.active ? '' : 'off'}">
        <header><h3>${esc(f.title)}</h3><em class="${f.active ? 'on' : ''}">${f.active ? 'مفتوحة' : 'مسكّرة'}</em></header>
        <p class="muted small">${f.fields.filter((x) => x.type !== 'section').length} سؤال · <b>${f.responses}</b> جواب${f.fresh ? ` · <span class="fm-new">${f.fresh} جديد</span>` : ''}</p>
        <code dir="ltr">${esc(formUrl(f).replace('https://', ''))}</code>
        <div class="fm-acts">
          <button class="btn small" data-res="${f.id}">الأجوبة${f.fresh ? ` (${f.fresh})` : ''}</button>
          <button class="btn small ghost" data-edit="${f.id}">تعديل</button>
          <button class="btn small ghost" data-copy="${f.id}">نسخ الرابط</button>
          <a class="btn small wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${f.title}\n${formUrl(f)}`)}">${WA_ICON} واتساب</a>
        </div></article>`).join('')}</div>`
      : '<div class="card empty-state"><p>ما فمّا حتى استمارة. اعمل الأولى من «+ استمارة جديدة».</p></div>'}`;
  const byId = (id) => forms.find((f) => f.id === Number(id));
  $('#fm-new').addEventListener('click', () => formTemplatePick(el));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => formBuilder(el, byId(b.dataset.edit))));
  el.querySelectorAll('[data-res]').forEach((b) => b.addEventListener('click', () => formResponses(el, byId(b.dataset.res))));
  el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => navigator.clipboard?.writeText(formUrl(byId(b.dataset.copy))).then(() => toast('تنسخ الرابط'))));
}

function formTemplatePick(el) {
  const L = { blank: 'استمارة فارغة', signup: 'تسجيل في نشاط', survey: 'استبيان رأي', event: 'تأكيد حضور' };
  openModal('استمارة جديدة: منين نبداو؟', `<div class="fm-tpls">${Object.keys(FORM_TEMPLATES).map((k) =>
    `<button type="button" class="fm-tpl" data-tpl="${k}"><b>${L[k]}</b><small>${FORM_TEMPLATES[k].fields.length ? FORM_TEMPLATES[k].fields.map((x) => esc(x.label)).slice(0, 4).join('، ') + '…' : 'تزيد الأسئلة وحدك'}</small></button>`).join('')}</div>`, async () => {});
  $('#modal-form button[type=submit]').hidden = true;
  $('#modal').querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => {
    $('#modal').close();
    const t = structuredClone(FORM_TEMPLATES[b.dataset.tpl]);
    formBuilder(el, { title: t.title, intro: t.intro || '', thanks: '', fields: t.fields.map((x) => ({ options: [], required: false, help: '', ...x })), active: true });
  }));
}

// 🧱 صانع الاستمارة: كل سؤال بطاقة (النوع، السؤال، إجباري، الاختيارات)، ترتيب بالأسهم، ومعاينة مباشرة
function formBuilder(el, form) {
  const f = structuredClone(form);
  f.fields = f.fields || [];
  const draw = () => {
    el.innerHTML = `
      <div class="page-head"><div><a href="#/forms" class="muted small" id="fb-back">→ الاستمارات</a><h2>${f.id ? 'تعديل الاستمارة' : 'استمارة جديدة'}</h2></div>
        <div class="actions"><button class="btn" id="fb-save">حفظ</button></div></div>
      <div class="fb-wrap">
        <div class="fb-edit">
          <section class="card fb-head">
            <label>العنوان<input id="fb-title" value="${esc(f.title || '')}" maxlength="160" placeholder="مثال: تسجيل في الرحلة" required></label>
            <label>مقدّمة (اختياري)<textarea id="fb-intro" rows="2" maxlength="2000" placeholder="شرح قصير يطلع في أوّل الاستمارة">${esc(f.intro || '')}</textarea></label>
            <div class="row"><label>الرابط<span class="fb-slug" dir="ltr">education.feed.tn/f/<input id="fb-slug" value="${esc(f.slug || '')}" maxlength="40" placeholder="trip"></span></label>
              <label class="check fb-active"><input type="checkbox" id="fb-active" ${f.active !== false ? 'checked' : ''}> مفتوحة للأجوبة</label></div>
            <label>رسالة بعد الإرسال<input id="fb-thanks" value="${esc(f.thanks || '')}" maxlength="500" placeholder="شكرًا، وصلنا جوابك."></label>
          </section>
          <div id="fb-fields">${f.fields.map((x, i) => fieldCard(x, i, f.fields.length)).join('')}</div>
          <div class="fb-add"><span>زيد سؤال:</span>${Object.entries(FORM_TYPES).map(([k, l]) => `<button type="button" class="chip" data-add="${k}">+ ${l}</button>`).join('')}</div>
          ${f.id ? '<p><button class="link danger" id="fb-del">حذف الاستمارة وكل أجوبتها</button></p>' : ''}
        </div>
        <aside class="fb-preview"><small class="muted">معاينة: هكّا يشوفها الوليّ</small><div class="pf-card" id="fb-pv"></div></aside>
      </div>`;
    preview();
    bind();
  };
  const fieldCard = (x, i, n) => `<section class="card fb-field ${x.type === 'section' ? 'sec' : ''}" data-i="${i}">
      <div class="fb-fh"><select data-k="type">${Object.entries(FORM_TYPES).map(([k, l]) => `<option value="${k}" ${x.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span class="fb-tools"><button type="button" data-mv="-1" ${i ? '' : 'disabled'} title="لفوق">↑</button><button type="button" data-mv="1" ${i < n - 1 ? '' : 'disabled'} title="للوطا">↓</button>
          <button type="button" data-dup title="نسخ">⧉</button><button type="button" class="danger" data-rm title="حذف">✕</button></span></div>
      <input data-k="label" value="${esc(x.label || '')}" maxlength="200" placeholder="${x.type === 'section' ? 'عنوان الفقرة' : 'السؤال'}">
      ${FORM_CHOICE.has(x.type) ? `<textarea data-k="options" rows="3" placeholder="اختيار في كل سطر">${esc((x.options || []).join('\n'))}</textarea>` : ''}
      ${x.type === 'section' ? '' : `<div class="fb-fo"><input data-k="help" value="${esc(x.help || '')}" maxlength="200" placeholder="شرح صغير (اختياري)"><label class="check"><input type="checkbox" data-k="required" ${x.required ? 'checked' : ''}> إجباري</label></div>`}
    </section>`;
  const sync = () => {
    f.title = $('#fb-title').value; f.intro = $('#fb-intro').value; f.thanks = $('#fb-thanks').value; f.slug = $('#fb-slug').value; f.active = $('#fb-active').checked;
    el.querySelectorAll('.fb-field').forEach((c) => {
      const x = f.fields[Number(c.dataset.i)];
      c.querySelectorAll('[data-k]').forEach((inp) => {
        const k = inp.dataset.k;
        x[k] = k === 'required' ? inp.checked : k === 'options' ? inp.value.split('\n').map((o) => o.trim()).filter(Boolean) : inp.value;
      });
    });
  };
  const preview = () => { $('#fb-pv').innerHTML = formFieldsHtml({ ...f, title: f.title || 'عنوان الاستمارة' }, true); };
  const bind = () => {
    el.querySelectorAll('#fb-fields input, #fb-fields textarea, .fb-head input, .fb-head textarea').forEach((i) => i.addEventListener('input', () => (sync(), preview())));
    el.querySelectorAll('[data-k="type"]').forEach((s) => s.addEventListener('change', () => (sync(), draw())));
    el.querySelectorAll('[data-k="required"]').forEach((s) => s.addEventListener('change', () => (sync(), preview())));
    el.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
      sync();
      const t = b.dataset.add;
      f.fields.push({ type: t, label: '', required: false, options: FORM_CHOICE.has(t) ? ['اختيار 1', 'اختيار 2'] : [], help: '' });
      draw();
      el.querySelector('.fb-field:last-child [data-k="label"]')?.focus();
    }));
    el.querySelectorAll('.fb-field').forEach((c) => {
      const i = Number(c.dataset.i);
      c.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
        sync(); const j = i + Number(b.dataset.mv); [f.fields[i], f.fields[j]] = [f.fields[j], f.fields[i]]; draw();
      }));
      c.querySelector('[data-dup]').addEventListener('click', () => { sync(); f.fields.splice(i + 1, 0, { ...structuredClone(f.fields[i]), key: '' }); draw(); });
      c.querySelector('[data-rm]').addEventListener('click', () => { sync(); f.fields.splice(i, 1); draw(); });
    });
    $('#fb-back').addEventListener('click', (e) => { e.preventDefault(); viewForms(el); });
    $('#fb-del')?.addEventListener('click', async () => {
      if (!confirmAction(`حذف «${f.title}» وكل الأجوبة متاعها؟`)) return;
      await api('DELETE', `/api/forms/${f.id}`).catch((err) => toast(err.message, true));
      viewForms(el);
    });
    $('#fb-save').addEventListener('click', async () => {
      sync();
      if (!f.title.trim()) return toast('اكتب عنوان الاستمارة', true);
      if (!f.fields.length) return toast('زيد سؤال واحد على الأقل', true);
      const body = { title: f.title, intro: f.intro, thanks: f.thanks, active: f.active, fields: f.fields, slug: f.slug || f.title };
      try {
        const { form } = f.id ? await api('PUT', `/api/forms/${f.id}`, body) : await api('POST', '/api/forms', body);
        toast('تسجّلت الاستمارة');
        Object.assign(f, form);
        viewForms(el);
      } catch (err) { toast(err.message, true); }
    });
  };
  draw();
}

// الحقول كما يراها الوليّ (تُستعمل في المعاينة وفي الصفحة العمومية)
function formFieldsHtml(f, preview = false) {
  const name = (x, i) => esc(x.key || `f${i + 1}`);
  const inp = (x, i) => {
    const req = x.required ? 'required' : '';
    const n = name(x, i);
    switch (x.type) {
      case 'textarea': return `<textarea name="${n}" rows="3" ${req}></textarea>`;
      case 'phone': return `<input name="${n}" type="tel" inputmode="tel" dir="ltr" ${req}>`;
      case 'email': return `<input name="${n}" type="email" dir="ltr" ${req}>`;
      case 'number': return `<input name="${n}" type="number" inputmode="decimal" step="any" ${req}>`;
      case 'date': return `<input name="${n}" type="date" ${req}>`;
      case 'select': return `<select name="${n}" ${req}><option value="">— اختار —</option>${(x.options || []).map((o) => `<option>${esc(o)}</option>`).join('')}</select>`;
      case 'radio': return `<div class="pf-opts">${(x.options || []).map((o) => `<label><input type="radio" name="${n}" value="${esc(o)}" ${req}><span>${esc(o)}</span></label>`).join('')}</div>`;
      case 'checkbox': return `<div class="pf-opts">${(x.options || []).map((o) => `<label><input type="checkbox" name="${n}" value="${esc(o)}"><span>${esc(o)}</span></label>`).join('')}</div>`;
      case 'yesno': return `<div class="pf-opts row2">${['نعم', 'لا'].map((o) => `<label><input type="radio" name="${n}" value="${o}" ${req}><span>${o}</span></label>`).join('')}</div>`;
      default: return `<input name="${n}" ${req}>`;
    }
  };
  return `<h2>${esc(f.title)}</h2>${f.intro ? `<p class="pf-intro">${esc(f.intro)}</p>` : ''}
    ${(f.fields || []).map((x, i) => x.type === 'section'
      ? `<h3 class="pf-sec">${esc(x.label || 'فقرة')}</h3>`
      : `<div class="pf-q"><span class="pf-l">${esc(x.label || (preview ? 'السؤال…' : ''))}${x.required ? ' <i>*</i>' : ''}</span>${x.help ? `<small>${esc(x.help)}</small>` : ''}${inp(x, i)}</div>`).join('')}
    ${preview ? '<button type="button" class="btn" disabled>إرسال</button>' : ''}`;
}

// 📥 الأجوبة: جدول، فلترة (جديد / تعامل معاه)، تصدير CSV
async function formResponses(el, form) {
  const { form: f, responses } = await api('GET', `/api/forms/${form.id}/responses`);
  const cols = f.fields.filter((x) => x.type !== 'section');
  let flt = 'new';
  const val = (r, c) => { const v = r.data[c.key]; return Array.isArray(v) ? v.join('، ') : v ?? ''; };
  const draw = () => {
    const list = responses.filter((r) => !flt || r.status === flt);
    el.innerHTML = `
      <div class="page-head"><div><a href="#/forms" class="muted small" id="fr-back">→ الاستمارات</a><h2>${esc(f.title)}</h2><p class="muted">${responses.length} جواب</p></div>
        <div class="actions"><button class="btn ghost" id="fr-csv">تحميل Excel (CSV)</button><button class="btn ghost" id="fr-copy">نسخ الرابط</button></div></div>
      <div class="seg" id="fr-flt">${[['new', 'جديد'], ['done', 'تعاملنا معاه'], ['', 'الكل']].map(([k, l]) => `<button type="button" data-f="${k}" class="${flt === k ? 'on' : ''}">${l} <small>${responses.filter((r) => !k || r.status === k).length}</small></button>`).join('')}</div>
      ${list.length ? `<div class="card table-wrap"><table class="fr-table"><thead><tr><th>التاريخ</th>${cols.map((c) => `<th>${esc(c.label)}</th>`).join('')}<th></th></tr></thead><tbody>
        ${list.map((r) => `<tr class="${r.status}"><td class="nowrap">${fmtDate(r.created_at.slice(0, 10))}</td>${cols.map((c) => `<td>${c.type === 'phone' && val(r, c) ? `<span dir="ltr">${esc(val(r, c))}</span> ${waButton(val(r, c))}` : esc(val(r, c))}</td>`).join('')}
          <td class="nowrap">${r.status === 'done' ? `<button class="link small" data-st="new" data-r="${r.id}">رجّعو جديد</button>` : `<button class="btn small" data-st="done" data-r="${r.id}">تعاملنا معاه</button>`}<button class="link danger small" data-del="${r.id}">حذف</button></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="card muted">ما فمّا حتى جواب هنا.</div>'}`;
    $('#fr-back').addEventListener('click', (e) => { e.preventDefault(); viewForms(el); });
    $('#fr-copy').addEventListener('click', () => navigator.clipboard?.writeText(formUrl(f)).then(() => toast('تنسخ الرابط')));
    el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => ((flt = b.dataset.f), draw())));
    el.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', async () => {
      const r = responses.find((x) => x.id === Number(b.dataset.r));
      try { await api('PUT', `/api/form-responses/${r.id}`, { status: b.dataset.st }); r.status = b.dataset.st; draw(); } catch (err) { toast(err.message, true); }
    }));
    el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirmAction('حذف هذا الجواب؟')) return;
      try { await api('DELETE', `/api/form-responses/${b.dataset.del}`); responses.splice(responses.findIndex((x) => x.id === Number(b.dataset.del)), 1); draw(); } catch (err) { toast(err.message, true); }
    }));
    $('#fr-csv').addEventListener('click', () => {
      const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
      const rows = [['التاريخ', ...cols.map((c) => c.label), 'الحالة'], ...responses.map((r) => [r.created_at.slice(0, 16).replace('T', ' '), ...cols.map((c) => val(r, c)), r.status === 'done' ? 'تعاملنا معاه' : 'جديد'])];
      const blob = new Blob(['\ufeff' + rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${f.slug}.csv` });
      a.click();
      URL.revokeObjectURL(a.href);
    });
  };
  draw();
}

// 🌐 الصفحة العمومية: education.feed.tn/f/<slug>
async function viewPublicForm(el, slug) {
  let f;
  try { ({ form: f } = await api('GET', '/api/public/forms?slug=' + encodeURIComponent(slug))); } catch (err) {
    el.innerHTML = `<div class="pf-page"><img class="st-logo" src="feed-logo.png" alt="فيد"><div class="pf-card"><h2>الاستمارة غير متوفّرة</h2><p class="pf-intro">${esc(err.message)}</p></div></div>`;
    return;
  }
  document.title = `${f.title} · فيد`;
  el.innerHTML = `<div class="pf-page"><img class="st-logo" src="feed-logo.png" alt="فيد">
    <form class="pf-card" id="pf-form" novalidate>${formFieldsHtml(f)}
      <input name="website" tabindex="-1" autocomplete="off" class="hp" aria-hidden="true">
      <p class="error" id="pf-err" hidden></p><button class="btn" type="submit">إرسال</button></form></div>`;
  $('#pf-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const answers = {};
    f.fields.forEach((x, i) => {
      if (x.type === 'section') return;
      const k = x.key || `f${i + 1}`;
      answers[k] = x.type === 'checkbox' ? fd.getAll(k) : fd.get(k) || '';
    });
    const missing = f.fields.find((x, i) => x.required && x.type !== 'section' && (Array.isArray(answers[x.key || `f${i + 1}`]) ? !answers[x.key || `f${i + 1}`].length : !String(answers[x.key || `f${i + 1}`]).trim()));
    const err = $('#pf-err');
    if (missing) { err.textContent = `«${missing.label}» مطلوب`; err.hidden = false; return; }
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'جاري الإرسال…';
    try {
      const r = await api('POST', '/api/public/forms', { slug: f.slug, website: fd.get('website'), answers });
      el.querySelector('.pf-card').outerHTML = `<div class="pf-card pf-done"><div class="pf-check" aria-hidden="true">✓</div><h2>${esc(r.thanks)}</h2></div>`;
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; btn.textContent = 'إرسال'; }
  });
}
