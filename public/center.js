'use strict';
// إدارة المركز: كل التلاميذ، المتخلّد بذمتهم، الوصولات، التعريفات، المهام، الاجتماعات، التنبيهات

const PROGRAM_TYPE_LABELS = {
  support: '📚 دعم',
  program: '🎨 تربوي',
  holiday: '📘 دورة',
  summer: '☀️ دورة صيفية',
  other: '👥 مجموعة',
  activity: '🎭 نشاط',
  trip: '🚌 رحلة',
  camp: '⛺ مخيم',
};

// ---------- كل تلاميذ المركز ----------
async function viewPeople(el) {
  const { people } = await api('GET', '/api/center/people');
  const types = ['support', 'program', 'courses'];
  const count = (t) =>
    people.filter((p) => p.programs.some((x) => (t === 'courses' ? !['support', 'program'].includes(x.type) : x.type === t))).length;
  el.innerHTML = `
    <h2>👥 كل تلاميذ المركز</h2>
    <p class="muted">كل شخص مرة واحدة، مع البرامج المسجّل فيها: دروس الدعم، البرنامج التربوي، الدورات والأنشطة والرحلات.</p>
    <div class="filters">
      <input id="pp-q" type="search" placeholder="بحث بالاسم أو الهاتف…">
      <select id="pp-type">
        <option value="">الكل (${people.length})</option>
        <option value="support">دروس الدعم (${count('support')})</option>
        <option value="program">البرنامج التربوي (${count('program')})</option>
        <option value="courses">الدورات والأنشطة (${count('courses')})</option>
        <option value="multi">مسجّل في أكثر من برنامج (${people.filter((p) => new Set(p.programs.map((x) => x.type)).size > 1).length})</option>
      </select>
    </div>
    <div id="pp-list"></div>`;
  const render = () => {
    const q = $('#pp-q').value.trim().toLowerCase();
    const t = $('#pp-type').value;
    const list = people.filter((p) => {
      if (q && !`${p.full_name} ${p.parent_name || ''} ${p.phone || ''}`.toLowerCase().includes(q)) return false;
      if (t === 'multi') return new Set(p.programs.map((x) => x.type)).size > 1;
      if (t === 'courses') return p.programs.some((x) => !['support', 'program'].includes(x.type));
      return !t || p.programs.some((x) => x.type === t);
    });
    $('#pp-list').innerHTML = list.length
      ? `<p class="muted small">${list.length} شخص</p><div class="table-wrap"><table>
          <thead><tr><th>الاسم</th><th>الولي</th><th>البرامج</th></tr></thead>
          <tbody>${list
            .map(
              (p) => `<tr>
                <td><a class="who-cell" href="${esc(p.programs[0]?.link || '#/people')}">${p.student_id ? avatar(p, 'sm') : `<span class="avatar sm">${esc(p.full_name.charAt(0))}</span>`}<b>${esc(p.full_name)}</b></a></td>
                <td>${esc(p.parent_name || '—')}${p.phone ? `<div class="phone-line small"><span dir="ltr">${esc(p.phone)}</span>${waButton(p.phone)}</div>` : ''}</td>
                <td><div class="programs">${p.programs
                  .map(
                    (x) => `<a class="prog-tag ${x.status === 'left' || x.status === 'cancelled' || x.status === 'stopped' ? 'off' : ''}" href="${x.link}">
                      ${PROGRAM_TYPE_LABELS[x.type] || x.type}: ${esc(x.label || '')}</a>`
                  )
                  .join('')}</div></td>
              </tr>`
            )
            .join('')}</tbody></table></div>`
      : '<div class="card muted">لا نتائج.</div>';
  };
  let timer;
  $('#pp-q').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(render, 200);
  });
  $('#pp-type').addEventListener('change', render);
  void types;
  render();
}

// ---------- الأولياء المتخلّد بذمتهم ----------
async function viewDebts(el) {
  const { families, total } = await api('GET', '/api/debts');
  const high = families.filter((f) => f.severity === 'high');
  el.innerHTML = `
    <h2>💸 الأولياء المتخلّد بذمتهم</h2>
    <div class="stats compact">
      <div class="stat warn"><b>${fmtMoney(total)}</b><span>مجموع الديون</span></div>
      <div class="stat"><b>${families.length}</b><span>عائلة</span></div>
      <div class="stat loss"><b>${high.length}</b><span>متأخرة شهرين أو أكثر</span></div>
    </div>
    <div class="filters">
      <select id="db-sev">
        <option value="">الكل</option>
        <option value="high">⛔ شهران أو أكثر</option>
        <option value="medium">⚠️ شهر واحد</option>
        <option value="low">الشهر الحالي فقط</option>
      </select>
      <button class="btn wa" id="db-remind-all">${WA_ICON} تذكير كل المعروضين</button>
    </div>
    <div id="db-list"></div>
    <p class="muted small">العائلة = نفس رقم الهاتف (أو نفس الاسم): ديون كل الأبناء في كل البرامج مجمّعة. الترتيب حسب الأقدم ثم الأكبر.</p>`;
  const reminder = (f) =>
    `السلام عليكم ${f.name || ''}،\nنذكّركم بأن المبالغ المتبقية لدى مركز فيد هي ${fmtMoney(f.total)}:\n${f.items
      .map((i) => `- ${i.label}: ${fmtMoney(i.amount)}`)
      .join('\n')}\nشكرًا لتفهمكم، إدارة فيد`;
  const render = () => {
    const sev = $('#db-sev').value;
    const list = families.filter((f) => !sev || f.severity === sev);
    $('#db-list').innerHTML = list.length
      ? `<div class="debts">${list
          .map(
            (f, i) => `<article class="card debt ${f.severity}">
              <div class="debt-top">
                <div class="debt-who"><a class="debt-name" href="${f.parent_id ? `#/parents/${f.parent_id}` : f.items[0].link}" title="${f.parent_id ? 'ملف الوليّ' : 'ملف الابن'}">${f.severity === 'high' ? '⛔' : f.severity === 'medium' ? '⚠️' : '🕓'} ${esc(f.name || `ولي ${f.items[0].student}`)}</a>
                  <small>${f.months_late ? `متأخر منذ ${f.months_late} شهر (منذ ${esc(monthLabel(f.oldest))})` : 'الشهر الحالي'}</small></div>
                <b class="debt-amt">${fmtMoney(f.total)}</b>
              </div>
              <ul class="debt-items">${f.items
                .map((x) => `<li><a href="${x.link}">${esc(x.label)}</a><span>${fmtMoney(x.amount)}</span></li>`)
                .join('')}</ul>
              <div class="debt-foot">
                ${f.phone ? `<span class="debt-phone" dir="ltr">${esc(f.phone)}</span>` : '<span class="muted small">لا هاتف</span>'}
                ${waNumber(f.phone) ? `<a class="btn wa small" target="_blank" rel="noopener" data-i="${i}" href="${esc(waUrl(f.phone, reminder(f)))}">${WA_ICON} تذكير</a>` : ''}
              </div>
            </article>`
          )
          .join('')}</div>`
      : '<div class="card muted">لا توجد ديون 🎉</div>';
    $('#db-list').querySelectorAll('a.wa').forEach((a) => a.addEventListener('click', () => a.classList.add('sent')));
  };
  $('#db-sev').addEventListener('change', render);
  // إرسال لكل المعروضين: واتساب لا يسمح برسالة واحدة لعدّة أرقام عبر رابط،
  // فإمّا رسالة شخصية لكل عائلة (واحدة تلو الأخرى)، أو رسالة موحّدة + نسخ الأرقام لقائمة بثّ واتساب
  $('#db-remind-all').addEventListener('click', () => {
    const sev = $('#db-sev').value;
    const list = families.filter((f) => (!sev || f.severity === sev) && waNumber(f.phone));
    if (!list.length) return toast('لا أرقام هاتف في القائمة المعروضة', true);
    let k = 0;
    const generic = `السلام عليكم،\nنذكّركم بوجود مبالغ متبقية لدى مركز فيد. الرجاء تسويتها في أقرب الآجال، والاطلاع على التفاصيل في فضاء الولي على التطبيقة.\nشكرًا لتفهمكم، إدارة فيد`;
    openModal(
      `📣 تذكير ${list.length} عائلة`,
      `<div class="bulk-opt">
         <h4>1️⃣ رسالة شخصية لكل عائلة (بمبلغها)</h4>
         <p class="muted small">واتساب ما يسمحش ببعث رسالة لبرشا أرقام مرّة وحدة من رابط. اضغط «التالي» وكل مرّة تتحلّ محادثة عائلة جاهزة، تبعث وترجع.</p>
         <div class="bulk-next"><div class="bulk-prog"><i id="bk-bar"></i></div><span id="bk-count" dir="ltr">0 / ${list.length}</span></div>
         <a class="btn wa block" id="bk-next" target="_blank" rel="noopener">${WA_ICON} <span></span></a>
       </div>
       <div class="bulk-opt">
         <h4>2️⃣ رسالة موحّدة للكل</h4>
         <p class="muted small">انسخ الأرقام وحطّهم في «قائمة بثّ» (Liste de diffusion) في واتساب، ومن بعد ابعث الرسالة مرّة وحدة.</p>
         <textarea id="bk-text" rows="4">${esc(generic)}</textarea>
         <div class="pw-acts"><button type="button" class="btn ghost" id="bk-copy-nums">📋 نسخ ${list.length} رقم</button><button type="button" class="btn ghost" id="bk-copy-msg">📋 نسخ الرسالة</button></div>
       </div>`,
      async () => {}
    );
    $('#modal-form button[type=submit]').textContent = 'تم';
    const next = $('#bk-next');
    const sync = () => {
      $('#bk-count').textContent = `${k} / ${list.length}`;
      $('#bk-bar').style.width = `${(k / list.length) * 100}%`;
      if (k >= list.length) {
        next.classList.add('disabled');
        next.removeAttribute('href');
        next.querySelector('span').textContent = '✓ تمّ فتح كل التذكيرات';
        return;
      }
      const f = list[k];
      next.href = waUrl(f.phone, reminder(f));
      next.querySelector('span').textContent = `${k ? 'التالي' : 'ابدأ'}: ${f.name || 'ولي'} — ${fmtMoney(f.total)}`;
    };
    next.addEventListener('click', () => {
      if (k >= list.length) return;
      const i = families.indexOf(list[k]);
      $('#db-list').querySelector(`a.wa[data-i="${i}"]`)?.classList.add('sent');
      setTimeout(() => { k++; sync(); }, 50);
    });
    const copy = async (t, msg) => {
      try { await navigator.clipboard.writeText(t); toast(msg); } catch { toast('تعذّر النسخ', true); }
    };
    $('#bk-copy-nums').addEventListener('click', () => copy(list.map((f) => '+' + waNumber(f.phone)).join('\n'), 'تم نسخ الأرقام'));
    $('#bk-copy-msg').addEventListener('click', () => copy($('#bk-text').value, 'تم نسخ الرسالة'));
    sync();
  });
  render();
}

// ---------- الوصولات ----------
async function viewReceipts(el) {
  el.innerHTML = `
    <div class="page-head"><h2>🧾 الوصولات</h2>${monthPicker('rc-month')}</div>
    <div id="rc-list"></div>
    <p class="muted small">كل دفعة تُسجَّل (دروس الدعم، البرنامج التربوي، الدورات والأنشطة) تأخذ رقم وصل تسلسليًا واحدًا للمركز.</p>`;
  const load = async () => {
    const { receipts } = await api('GET', '/api/receipts?month=' + $('#rc-month').value);
    const total = receipts.reduce((t, r) => t + r.amount, 0);
    $('#rc-list').innerHTML = receipts.length
      ? `<div class="stats compact"><div class="stat good"><b>${fmtMoney(total)}</b><span>${receipts.length} وصل</span></div></div>
        <div class="table-wrap"><table>
          <thead><tr><th>رقم</th><th>التاريخ</th><th>المستفيد</th><th>البرنامج</th><th>الطريقة</th><th>المبلغ</th><th></th></tr></thead>
          <tbody>${receipts
            .map(
              (r) => `<tr><td><b>${r.receipt_no}</b></td><td>${fmtDate(r.paid_on)}</td><td>${esc(r.beneficiary)}</td>
                <td>${esc(r.program)}</td><td>${esc(PAYMENT_LABELS[r.method] || r.method || '—')}</td><td><b>${fmtMoney(r.amount)}</b></td>
                <td><a class="btn ghost small" href="#/receipt/${r.kind}/${r.id}">🧾 الوصل</a></td></tr>`
            )
            .join('')}</tbody></table></div>`
      : '<div class="card muted">لا توجد وصولات في هذا الشهر.</div>';
  };
  bindMonth('rc-month', load);
  await load();
}

// ختم المركز (مرسوم بـ SVG ليبقى واضحًا عند الطباعة) وإمضاء المسؤول
const CENTER_STAMP = `<svg class="stamp" viewBox="0 0 300 300" aria-label="ختم Feed Education Center" role="img">
  <defs>
    <path id="stTop" d="M 40 150 A 110 110 0 0 1 260 150"/>
    <path id="stBot" d="M 46 150 A 104 104 0 0 0 254 150"/>
  </defs>
  <g fill="none" stroke="currentColor">
    <circle cx="150" cy="150" r="146" stroke-width="2.2"/><circle cx="150" cy="150" r="140" stroke-width="1.4"/><circle cx="150" cy="150" r="135" stroke-width="1.4"/>
    <circle cx="150" cy="150" r="86" stroke-width="2.2"/><circle cx="150" cy="150" r="81" stroke-width="1.4"/>
  </g>
  <g fill="currentColor" font-family="Oswald, 'Arial Narrow', Impact, sans-serif" font-weight="600">
    <text font-size="30" letter-spacing="1.5"><textPath href="#stTop" startOffset="50%" text-anchor="middle">FEED EDUCATION CENTER</textPath></text>
    <text font-size="28" letter-spacing="2"><textPath href="#stBot" startOffset="50%" text-anchor="middle" dominant-baseline="hanging">NOUVELLE ARIANA</textPath></text>
    <text x="150" y="146" font-size="25" text-anchor="middle">TEL: 93 400 219</text>
    <text x="150" y="176" font-size="23" text-anchor="middle">MF: 1816760 / C</text>
  </g>
</svg>`;
const CENTER_SIGNATURE = `<div class="signature"><span class="sig-hand">Alaa Abid</span><small>علاء عبيد · المدير</small></div>`;

async function viewReceipt(el, kind, id) {
  const { receipt: r } = await api('GET', `/api/receipts/${kind}/${id}`);
  const parent = state.user.role === 'parent';
  const back = state.user.role === 'admin' ? ['#/receipts', 'الوصولات'] : ['#/my-receipts', 'وصولاتي'];
  const lines = r.lines?.length ? r.lines : [{ month: r.month, amount: r.amount, beneficiary: r.beneficiary, program: r.program }];
  const multi = lines.length > 1;
  const oneKid = new Set(lines.map((l) => `${l.beneficiary}|${l.program}`)).size === 1;
  const months = [...new Set(lines.map((l) => l.month).filter(Boolean))];
  const total = r.total ?? r.amount;
  const wa = receiptWaText({ ...r, kind, id, total, months, beneficiary: [...new Set(lines.map((l) => l.beneficiary))].join(' و') });
  el.innerHTML = `
    <div class="page-head no-print">
      <a href="${back[0]}" class="muted small">→ ${back[1]}</a>
      <div class="actions">
        ${!parent && waNumber(r.phone) ? `<a class="btn wa" target="_blank" rel="noopener" href="${esc(waUrl(r.phone, wa))}">${WA_ICON} إرسال للولي</a>` : ''}
        <button class="btn" id="rc-print">🖨 طباعة / PDF</button>
      </div>
    </div>
    <article class="rc print-area">
      <header class="rc-band">
        <img src="feed-logo-white.png" alt="فيد">
        <div class="rc-title"><h2>وصل خلاص</h2><span>Reçu de paiement</span></div>
        <div class="rc-no"><small>رقم الوصل</small><b>${r.receipt_no ?? '—'}</b></div>
      </header>
      <div class="rc-center"><b>مركز فيد التربوي · Feed Education Center</b><span dir="ltr">Nouvelle Ariana · Tél 93 400 219 · MF 1816760/C</span></div>
      <section class="rc-info">
        <div><small>التاريخ</small><b>${fmtDate(r.paid_on)}</b></div>
        <div><small>تسلّمنا من</small><b>${esc(r.payer || '—')}</b></div>
        <div><small>طريقة الدفع</small><b>${esc(PAYMENT_LABELS[r.method] || r.method || '—')}</b></div>
        ${multi && !oneKid ? '' : `<div><small>لفائدة</small><b>${esc(r.beneficiary)}</b>${r.level ? `<i>${esc(levelLabel(r.level))}</i>` : ''}</div>`}
      </section>
      <table class="rc-lines">
        <thead><tr><th>البيان</th>${oneKid ? '' : '<th>لفائدة</th>'}<th>الشهر</th><th>المبلغ</th></tr></thead>
        <tbody>${lines
          .map((l) => `<tr><td>${esc(l.program || r.program || '—')}</td>${oneKid ? '' : `<td>${esc(l.beneficiary)}</td>`}<td>${l.month ? esc(monthLabel(l.month)) : '—'}</td><td class="rc-amt">${fmtMoney(l.amount)}</td></tr>`)
          .join('')}</tbody>
      </table>
      <div class="rc-total">
        <span class="rc-paid">✓ مدفوع</span>
        <div><small>${!oneKid ? `المجموع · ${new Set(lines.map((l) => l.beneficiary)).size} أبناء` : multi ? `المجموع · ${lines.length} أشهر` : 'المبلغ المدفوع'}</small><b>${fmtMoney(total)}</b></div>
      </div>
      ${r.note || r.edited_at ? `<p class="rc-note">${r.note ? `📝 ${esc(r.note)}` : ''}${r.edited_at ? `<span>وصل معدّل في ${fmtDate(r.edited_at)}</span>` : ''}</p>` : ''}
      <footer class="rc-foot">
        <div class="rc-thanks"><b>شكرًا لثقتكم 🌿</b><span>احتفظوا بهذا الوصل، وهو متاح أيضًا في فضاء الولي على التطبيقة.</span></div>
        <div class="rc-sign"><small>الإمضاء والختم</small><div class="rc-sign-art">${CENTER_SIGNATURE}${CENTER_STAMP}</div></div>
      </footer>
      <div class="rc-contact"><span>📞 <bdi dir="ltr">93 400 219</bdi></span><span>🌐 feed.tn</span><span>📍 Nouvelle Ariana</span></div>
    </article>`;
  $('#rc-print').addEventListener('click', () => window.print());
}

// الولي: كل وصولات أبنائه
async function viewMyReceipts(el) {
  const { receipts } = await api('GET', '/api/my-receipts');
  const total = receipts.reduce((t, r) => t + r.total, 0);
  el.innerHTML = `
    <div class="page-head"><div><h2>🧾 وصولاتي</h2><p class="muted">كل وصل خلاص لأبنائك يظهر هنا وحدو. اضغط عليه باش تشوفو ولا تطبعو.</p></div></div>
    ${
      receipts.length
        ? `<div class="stats compact"><div class="stat good"><b>${fmtMoney(total)}</b><span>${receipts.length} وصل</span></div></div>
          <div class="rcpts">${receipts
            .map(
              (r) => `<a class="rcpt" href="#/receipt/${r.kind}/${r.id}">
                <span class="rcpt-no">🧾<b>${r.receipt_no ?? '—'}</b></span>
                <span class="rcpt-main"><b>${esc(r.children.join(' و'))}</b><small>${r.months.map((m) => esc(monthLabel(m))).join('، ')} · ${fmtDate(r.paid_on)}</small></span>
                <b class="rcpt-amt">${fmtMoney(r.total)}</b></a>`
            )
            .join('')}</div>`
        : '<div class="card muted">لا توجد وصولات بعد.</div>'
    }`;
}

// ---------- التعريفات والتخفيضات ----------
async function viewFees(el) {
  const { support, classes, family, pricing } = await api('GET', '/api/settings/fees');
  const units = pricing?.units || {};
  const steps = pricing?.steps || {};
  const { courses } = await api('GET', '/api/courses');
  el.innerHTML = `
    <h2>🏷️ التعريفات والتخفيضات</h2>
    <form id="fees-form">
      <section class="card">
        <h3>📚 دروس الدعم — سعر الباقة (كل المواد) لكل مستوى</h3>
        <p class="muted small">الباقة = كل مواد المستوى، أو 4 حصص فأكثر في الأسبوع.</p>
        <div class="fee-grid">${state.meta.levels
          .map((l) => `<label>${esc(l.label)}<input name="s_${esc(l.code)}" inputmode="decimal" value="${esc(support[l.code] ?? '')}" placeholder="د.ت"></label>`)
          .join('')}</div>
      </section>
      <section class="card">
        <h3>🎨 البرنامج التربوي — المعلوم الشهري لكل قسم</h3>
        ${
          classes.length
            ? `<div class="fee-grid">${classes
                .map((k) => `<label>${esc(k.name)}${k.age_range ? ` <small class="muted">(${esc(k.age_range)})</small>` : ''}
                  <input name="c_${k.id}" inputmode="decimal" value="${esc(k.default_fee ?? '')}" placeholder="د.ت"></label>`)
                .join('')}</div>`
            : '<p class="muted">لا توجد أقسام بعد — أضفها من صفحة البرنامج التربوي.</p>'
        }
      </section>
      <section class="card">
        <h3>🧮 دروس الدعم — السعر حسب عدد الحصص في الأسبوع</h3>
        <p class="muted small">عند تسجيل تلميذ جديد يُحسب سعره وحده حسب المواد التي يختارها (يمكن تغييره). <b>4 حصص فأكثر = سعر الباقة</b> (يُحدَّد لكل قسم في الأعلى).</p>
        <div class="fee-grid">${['1', '2', '3']
          .map((n) => `<label>${n === '1' ? 'حصة واحدة' : n === '2' ? 'حصتان' : `${n} حصص`} في الأسبوع<input name="st_${n}" inputmode="decimal" value="${esc(steps[n] ?? '')}" placeholder="د.ت"></label>`)
          .join('')}</div>
        <h4>عدد حصص كل مادة في الأسبوع</h4>
        <div class="fee-grid">${state.meta.subjects
          .map((s) => `<label>${esc(s.name)} <small class="muted">(${esc(levelsText(s.levels))})</small>
            <select name="u_${s.id}">${[1, 2, 3].map((n) => `<option value="${n}" ${Number(units[s.id] || 1) === n ? 'selected' : ''}>${n === 1 ? 'حصة' : n === 2 ? 'حصتان' : '3 حصص'}</option>`).join('')}</select></label>`)
          .join('')}</div>
        <p class="muted small">مثال: الرياضيات (7، 8، 9) والعلوم (5، 6) بحصتين = 140 د.ت.</p>
      </section>
      <section class="card">
        <h3>🪪 معلوم التسجيل</h3>
        <p class="muted small">لم يعد منفصلًا: أضف 40 د.ت إلى أول شهر يدخل فيه التلميذ، من ملفه ← «✂️ تعديل» على الشهر ← «إضافة مبلغ لهذا الشهر».</p>
      </section>
      <section class="card">
        <h3>👨‍👩‍👧 تخفيض الإخوة</h3>
        <p class="muted small">نسبة تُخصم من المعلوم الشهري لكل طفل في العائلة (نفس حساب الولي)، حسب عدد الأبناء المسجّلين في ذلك الشهر في دروس الدعم أو البرنامج التربوي.
          الطفل المسجّل في البرنامجين يُحسب مرة واحدة، والمجاني لا يُحسب.</p>
        <div class="fee-grid">
          <label>أخوان (%)<input name="family_two" inputmode="decimal" value="${esc(family.two ?? '')}" placeholder="مثال: 10"></label>
          <label>ثلاثة إخوة أو أكثر (%)<input name="family_three" inputmode="decimal" value="${esc(family.three ?? '')}" placeholder="مثال: 15"></label>
        </div>
      </section>
      <button class="btn">حفظ التعريفات</button>
    </form>
    <section class="card">
      <h3>🏕️ الدورات والأنشطة — معلوم كل واحدة</h3>
      ${
        courses.length
          ? `<ul class="levels">${courses
              .map((c) => `<li><a href="#/courses/${c.id}">${COURSE_KIND_ICONS[c.kind]} ${esc(c.name)}</a><b>${c.price ? fmtMoney(c.price) : '—'}</b></li>`)
              .join('')}</ul>`
          : '<p class="muted">لا توجد دورات بعد.</p>'
      }
    </section>
    <section class="card">
      <h3>ℹ️ التخفيضات والتسبقة والأقساط</h3>
      <ul class="help">
        <li><b>التخفيض:</b> في بطاقة كل تلميذ أو طفل (تخفيض شهري بالدينار وسببه، مثل منحة)، وفي كل مشارك في دورة. خانة «مجاني» للإعفاء الكامل.
          تخفيض الإخوة يُحسب وحده بالنسب أعلاه.</li>
        <li><b>التسبقة:</b> سجّل دفعة لشهر قادم (أو مبلغًا أكبر من المستحق): يظهر «رصيد مسبق» ويُخصم تلقائيًا.</li>
        <li><b>الأقساط:</b> معلوم الدورة أو الرحلة يُدفع على عدّة دفعات؛ كل دفعة بوصل، والباقي يظهر حتى الخلاص الكامل.</li>
      </ul>
    </section>`;
  $('#fees-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = formData(e.target);
    try {
      await api('PUT', '/api/settings/fees', {
        support: Object.fromEntries(state.meta.levels.map((l) => [l.code, data[`s_${l.code}`]])),
        classes: classes.map((k) => ({ id: k.id, default_fee: data[`c_${k.id}`] })),
        family: { two: data.family_two, three: data.family_three },
        pricing: {
          steps: Object.fromEntries(['1', '2', '3', '4'].map((n) => [n, data[`st_${n}`]])),
          units: Object.fromEntries(state.meta.subjects.map((s) => [s.id, data[`u_${s.id}`]])),
        },
      });
      toast('تم حفظ التعريفات');
      state.meta = await api('GET', '/api/meta');
    } catch (err) {
      toast(err.message, true);
    }
  });
}

// ---------- المهام والمشاكل ----------
const PRIORITY_LABELS = { urgent: ['عاجل', 'weak'], high: ['مهم', 'average'], normal: ['عادي', 'general'] };
const TODO_STATUS = { todo: 'للإنجاز', doing: 'بصدد الإنجاز', done: 'أُنجزت' };

async function viewTodo(el) {
  const isAdmin = state.user.role === 'admin';
  const showDone = sessionStorage.getItem('todoDone') === '1';
  const { tasks } = await api('GET', '/api/todo' + (showDone ? '?done=1' : ''));
  const staffUsers = isAdmin
    ? [...(await api('GET', '/api/users?role=admin')).users, ...(await api('GET', '/api/users?role=teacher')).users]
    : [];
  const now = today();
  const late = (t) => t.status !== 'done' && t.due_date && t.due_date < now;
  const canMove = (t) => isAdmin || t.assignee_user_id === state.user.id;
  const progress = (t) => {
    const list = t.checklist || [];
    if (!list.length) return '';
    const done = list.filter((x) => x.done).length;
    return `<div class="kb-check ${done === list.length ? 'full' : ''}"><span>☑ ${done}/${list.length}</span><i><b style="width:${Math.round((done / list.length) * 100)}%"></b></i></div>`;
  };
  const card = (t) => `<article class="kb-card prio-${t.priority} ${t.kind} ${late(t) ? 'late' : ''} ${t.status === 'done' ? 'is-done' : ''}" data-id="${t.id}" ${canMove(t) ? 'data-drag' : ''} tabindex="0">
      <div class="kb-tags">
        ${t.kind === 'problem' ? '<span class="kb-tag problem">⚠️ مشكلة</span>' : ''}
        <span class="kb-tag prio ${t.priority}">${PRIORITY_LABELS[t.priority][0]}</span>
        ${t.decision_id ? '<span class="kb-tag">📌 قرار</span>' : ''}
      </div>
      <h4>${esc(t.title)}</h4>
      ${progress(t)}
      <div class="kb-foot">
        ${t.due_date ? `<span class="kb-due ${late(t) ? 'late' : ''}">📅 ${fmtDate(t.due_date)}</span>` : '<span></span>'}
        <span class="kb-who" title="${esc(t.assignee || 'غير مُسند')}">${t.assignee ? avatar({ full_name: t.assignee }, 'sm') : '<span class="muted small">غير مُسند</span>'}</span>
      </div>
    </article>`;
  const cols = ['todo', 'doing', 'done'];
  el.innerHTML = `
    <div class="page-head">
      <div><h2>${isAdmin ? '🗂️ المهام والمشاكل' : '🗂️ مهامي'}</h2>
        <p class="muted small">اسحب البطاقة من عمود لآخر (في الهاتف: اضغط عليها مطوّلًا ثم اسحب). اضغط على البطاقة لفتحها.</p></div>
      <div class="actions">
        <label class="check small"><input type="checkbox" id="td-done" ${showDone ? 'checked' : ''}> كل المنجزة</label>
        ${isAdmin ? '<button class="btn warn" id="add-problem">+ مشكلة عاجلة</button><button class="btn" id="add-task">+ مهمة</button>' : ''}
      </div>
    </div>
    <div class="kanban">${cols
      .map(
        (col) => `<section class="kb-col col-${col}" data-col="${col}">
          <header><b>${TODO_STATUS[col]}</b><span class="kb-count">${tasks.filter((t) => t.status === col).length}</span></header>
          <div class="kb-list" data-col="${col}">${tasks.filter((t) => t.status === col).map(card).join('')}</div>
          ${isAdmin && col === 'todo' ? '<button class="kb-add" id="kb-add">+ إضافة بطاقة</button>' : ''}
        </section>`
      )
      .join('')}</div>`;
  const reload = () => viewTodo(el);
  $('#td-done').addEventListener('change', (e) => {
    sessionStorage.setItem('todoDone', e.target.checked ? '1' : '');
    reload();
  });

  // ---- نافذة البطاقة: التفاصيل، الأولوية، الحالة، قائمة التحقق ----
  const checklistEditor = (list) => `<div class="cl-box">
      <div class="cl-head"><b>☑ قائمة التحقق</b><span class="muted small" id="cl-sum"></span></div>
      <div class="cl-bar"><b id="cl-bar"></b></div>
      <ul class="cl-list" id="cl-list">${list.map((x, i) => clItem(x, i)).join('')}</ul>
      <div class="cl-new"><input id="cl-input" placeholder="عنصر جديد… ثم Enter"><button type="button" class="btn small ghost" id="cl-add">إضافة</button></div>
    </div>`;
  const clItem = (x) => `<li class="${x.done ? 'done' : ''}"><label><input type="checkbox" ${x.done ? 'checked' : ''}><span>${esc(x.text)}</span></label><button type="button" class="link danger small" aria-label="حذف">✕</button></li>`;
  const readCl = () => [...$('#cl-list').children].map((li) => ({ text: li.querySelector('span').textContent, done: li.querySelector('input').checked }));
  const bindCl = (onChange) => {
    const sync = () => {
      const l = readCl();
      const d = l.filter((x) => x.done).length;
      $('#cl-sum').textContent = l.length ? `${d}/${l.length}` : '';
      $('#cl-bar').style.width = l.length ? `${Math.round((d / l.length) * 100)}%` : '0';
      [...$('#cl-list').children].forEach((li) => li.classList.toggle('done', li.querySelector('input').checked));
    };
    const add = () => {
      const v = $('#cl-input').value.trim();
      if (!v) return;
      $('#cl-list').insertAdjacentHTML('beforeend', clItem({ text: v, done: false }));
      $('#cl-input').value = '';
      sync();
      onChange?.();
    };
    $('#cl-add').addEventListener('click', add);
    $('#cl-input').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), add()));
    $('#cl-list').addEventListener('change', () => (sync(), onChange?.()));
    $('#cl-list').addEventListener('click', (e) => {
      if (!e.target.closest('button')) return;
      e.target.closest('li').remove();
      sync();
      onChange?.();
    });
    sync();
  };
  const form = (t, kind = 'task') => {
    const k = t?.kind || kind;
    openModal(
      t ? (k === 'problem' ? '⚠️ مشكلة' : '🗂️ مهمة') : k === 'problem' ? 'مشكلة عاجلة' : 'مهمة جديدة',
      `<input type="hidden" name="kind" value="${k}">
       <label>${k === 'problem' ? 'المشكلة' : 'المهمة'}<input name="title" value="${esc(t?.title || '')}" required></label>
       <label>التفاصيل<textarea name="description" rows="3">${esc(t?.description || '')}</textarea></label>
       <div class="prio-pick">${Object.entries(PRIORITY_LABELS)
         .map(([p, [v]]) => `<label class="pp ${p}"><input type="radio" name="priority" value="${p}" ${(t?.priority || (k === 'problem' ? 'urgent' : 'normal')) === p ? 'checked' : ''}><span>${v}</span></label>`)
         .join('')}</div>
       ${checklistEditor(t?.checklist || [])}
       <div class="row">
         <label>المسؤول<select name="assignee_user_id"><option value="">— آخر (اكتب الاسم) —</option>${staffUsers
           .map((u) => `<option value="${u.id}" ${t?.assignee_user_id === u.id ? 'selected' : ''}>${esc(u.full_name)} (${ROLE_LABELS[u.role]})</option>`)
           .join('')}</select></label>
         <label>أو اسم المسؤول<input name="assignee_name" value="${esc(t?.assignee_name || '')}" placeholder="مثال: المربية نادية"></label>
       </div>
       <div class="row">
         <label>آجال الإنجاز<input type="date" name="due_date" value="${esc(t?.due_date || '')}"></label>
         <label>الحالة<select name="status">${Object.entries(TODO_STATUS)
           .map(([s, v]) => `<option value="${s}" ${(t?.status || 'todo') === s ? 'selected' : ''}>${v}</option>`)
           .join('')}</select></label>
       </div>
       ${t ? '<button type="button" class="link danger small" id="kb-del">🗑 حذف البطاقة</button>' : ''}`,
      async (data) => {
        data.checklist = readCl();
        if (t) await api('PUT', `/api/todo/${t.id}`, data);
        else await api('POST', '/api/todo', data);
        toast('تم الحفظ');
        bellAt = 0;
        reload();
      }
    );
    bindCl();
    $('#kb-del')?.addEventListener('click', async () => {
      if (!confirmAction('حذف هذه البطاقة؟')) return;
      await api('DELETE', `/api/todo/${t.id}`).catch((err) => toast(err.message, true));
      $('#modal').close();
      reload();
    });
  };
  // المعلم: يرى البطاقة ويشطّب قائمة التحقق فقط
  const viewCard = (t) => {
    openModal(
      esc(t.title),
      `<div class="kb-tags"><span class="kb-tag prio ${t.priority}">${PRIORITY_LABELS[t.priority][0]}</span>${t.due_date ? `<span class="kb-due ${late(t) ? 'late' : ''}">📅 ${fmtDate(t.due_date)}</span>` : ''}</div>
       ${t.description ? `<p>${esc(t.description)}</p>` : ''}
       ${checklistEditor(t.checklist || [])}`,
      async () => {
        await api('PATCH', `/api/todo/${t.id}/checklist`, { checklist: readCl() });
        reload();
      }
    );
    bindCl();
  };
  $('#add-task')?.addEventListener('click', () => form(null, 'task'));
  $('#kb-add')?.addEventListener('click', () => form(null, 'task'));
  $('#add-problem')?.addEventListener('click', () => form(null, 'problem'));
  const open = (id) => {
    const t = tasks.find((x) => x.id === Number(id));
    if (t) (isAdmin ? form(t) : viewCard(t));
  };
  el.querySelectorAll('.kb-card').forEach((c) => c.addEventListener('keydown', (e) => e.key === 'Enter' && open(c.dataset.id)));

  // ---- السحب والإفلات (فأرة ولمس) ----
  let drag = null;
  const listAt = (x, y) => document.elementsFromPoint(x, y).map((n) => n.closest?.('.kb-col')).find(Boolean)?.querySelector('.kb-list');
  const after = (list, y) =>
    [...list.querySelectorAll('.kb-card:not(.ghost-src)')].find((c) => {
      const r = c.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
  const startDrag = (cardEl, e) => {
    const r = cardEl.getBoundingClientRect();
    const ghost = cardEl.cloneNode(true);
    ghost.classList.add('kb-ghost');
    Object.assign(ghost.style, { width: r.width + 'px', left: r.left + 'px', top: r.top + 'px' });
    document.body.append(ghost);
    const ph = document.createElement('div');
    ph.className = 'kb-ph';
    ph.style.height = r.height + 'px';
    cardEl.after(ph);
    cardEl.classList.add('ghost-src');
    document.body.classList.add('kb-dragging');
    navigator.vibrate?.(15);
    drag = { cardEl, ghost, ph, dx: e.clientX - r.left, dy: e.clientY - r.top };
  };
  const moveDrag = (e) => {
    const { ghost, ph, dx, dy } = drag;
    ghost.style.left = e.clientX - dx + 'px';
    ghost.style.top = e.clientY - dy + 'px';
    const list = listAt(e.clientX, e.clientY);
    el.querySelectorAll('.kb-col').forEach((c) => c.classList.toggle('over', c.contains(list)));
    if (list) {
      const ref = after(list, e.clientY);
      ref ? list.insertBefore(ph, ref) : list.append(ph);
    }
    // تمرير تلقائي قرب الحواف (الهاتف: الأعمدة أفقية)
    const board = el.querySelector('.kanban');
    const br = board.getBoundingClientRect();
    if (e.clientX < br.left + 40) board.scrollLeft -= 12;
    else if (e.clientX > br.right - 40) board.scrollLeft += 12;
    if (e.clientY < 80) scrollBy(0, -12);
    else if (e.clientY > innerHeight - 90) scrollBy(0, 12);
  };
  const endDrag = async () => {
    const { cardEl, ghost, ph } = drag;
    drag = null;
    const list = ph.parentElement;
    ph.replaceWith(cardEl);
    cardEl.classList.remove('ghost-src');
    ghost.remove();
    document.body.classList.remove('kb-dragging');
    el.querySelectorAll('.kb-col').forEach((c) => c.classList.remove('over'));
    const status = list.dataset.col;
    const ids = [...list.querySelectorAll('.kb-card')].map((c) => Number(c.dataset.id));
    try {
      await api('POST', '/api/todo/reorder', { id: Number(cardEl.dataset.id), status, ids });
      bellAt = 0;
    } catch (err) {
      toast(err.message, true);
    }
    reload();
  };
  el.querySelectorAll('.kb-card').forEach((c) => {
    c.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      const sx = e.clientX, sy = e.clientY;
      const touch = e.pointerType !== 'mouse';
      let started = false, timer = null;
      const can = c.hasAttribute('data-drag');
      if (can && touch) timer = setTimeout(() => { started = true; startDrag(c, e); }, 280);
      const mv = (ev) => {
        if (started) { ev.preventDefault(); return moveDrag(ev); }
        const far = Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 8;
        if (far && touch) clearTimeout(timer); // تمرير عادي
        else if (far && can) { started = true; startDrag(c, ev); moveDrag(ev); }
      };
      const up = () => {
        clearTimeout(timer);
        removeEventListener('pointermove', mv);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
        if (started) endDrag();
        else open(c.dataset.id);
      };
      addEventListener('pointermove', mv, { passive: false });
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
    c.addEventListener('touchmove', (e) => drag && e.preventDefault(), { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  });
}

// ---------- الاجتماعات والقرارات ----------
const DECISION_STATUS = { open: ['مفتوح', 'average'], done: ['نُفّذ', 'good'], cancelled: ['أُلغي', 'general'] };

async function viewMeetings(el) {
  const { meetings, open_decisions } = await api('GET', '/api/meetings');
  const now = today();
  el.innerHTML = `
    <div class="page-head"><h2>📝 الاجتماعات والقرارات</h2><button class="btn" id="add-meeting">+ اجتماع</button></div>
    ${
      open_decisions.length
        ? `<section class="card"><h3>📌 قرارات بصدد التنفيذ (${open_decisions.length})</h3><ul class="levels">${open_decisions
            .map(
              (d) => `<li><span>${esc(d.text)} <span class="muted small">${esc(d.owner || '')}</span></span>
                <span class="small ${d.due_date && d.due_date < now ? 'out' : 'muted'}">${d.due_date ? `📅 ${fmtDate(d.due_date)}` : ''}</span></li>`
            )
            .join('')}</ul></section>`
        : ''
    }
    ${
      meetings.length
        ? meetings
            .map(
              (m) => `<section class="card meeting">
                <div class="section-head">
                  <div><h3>${esc(m.title)}</h3><span class="muted small">📅 ${fmtDate(m.date)}${m.attendees ? ` · 👥 ${esc(m.attendees)}` : ''}</span></div>
                  <div class="actions"><button class="btn ghost small" data-edit="${m.id}">تعديل</button>
                    <button class="btn ghost small" data-print="${m.id}">🖨</button>
                    <button class="btn danger small" data-del="${m.id}">حذف</button></div>
                </div>
                ${m.agenda ? `<h4>جدول الأعمال</h4><p class="pre">${esc(m.agenda)}</p>` : ''}
                ${m.minutes ? `<details ${m.minutes.length < 400 ? 'open' : ''}><summary><b>المحضر</b></summary><p class="pre">${esc(m.minutes)}</p></details>` : ''}
                <h4>القرارات</h4>
                ${
                  m.decisions.length
                    ? `<ul class="decisions">${m.decisions
                        .map(
                          (d) => `<li><span class="badge ${DECISION_STATUS[d.status][1]}">${DECISION_STATUS[d.status][0]}</span>
                            <span>${esc(d.text)}${d.owner ? ` <span class="muted small">— ${esc(d.owner)}</span>` : ''}
                              ${d.due_date ? ` <span class="small ${d.status === 'open' && d.due_date < now ? 'out' : 'muted'}">📅 ${fmtDate(d.due_date)}</span>` : ''}</span>
                            <span class="task-actions">
                              ${d.status === 'open' ? `<button class="link" data-dst="done" data-d="${d.id}">✔ نُفّذ</button>` : `<button class="link" data-dst="open" data-d="${d.id}">إعادة فتح</button>`}
                              ${d.task_id ? '<a class="small" href="#/todo">🗂️ مهمة</a>' : `<button class="link" data-totask="${d.id}">→ مهمة</button>`}
                              <button class="link danger" data-ddel="${d.id}">حذف</button>
                            </span></li>`
                        )
                        .join('')}</ul>`
                    : '<p class="muted small">لا قرارات.</p>'
                }
                <button class="btn ghost small" data-add-dec="${m.id}">+ قرار</button>
              </section>`
            )
            .join('')
        : '<div class="card muted">لا توجد اجتماعات مسجّلة.</div>'
    }`;
  const reload = () => viewMeetings(el);
  const form = (m) =>
    openModal(
      m ? 'تعديل الاجتماع' : 'اجتماع جديد',
      `<div class="row">
         <label>العنوان<input name="title" value="${esc(m?.title || '')}" required placeholder="مثال: اجتماع الإطار التربوي"></label>
         <label>التاريخ<input type="date" name="date" value="${esc(m?.date || today())}"></label>
       </div>
       <label>الحاضرون<input name="attendees" value="${esc(m?.attendees || '')}"></label>
       <label>جدول الأعمال<textarea name="agenda" rows="3">${esc(m?.agenda || '')}</textarea></label>
       <label>المحضر<textarea name="minutes" rows="8">${esc(m?.minutes || '')}</textarea></label>`,
      async (data) => {
        if (m) await api('PUT', `/api/meetings/${m.id}`, data);
        else await api('POST', '/api/meetings', data);
        toast('تم الحفظ');
        reload();
      }
    );
  $('#add-meeting').addEventListener('click', () => form(null));
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => form(meetings.find((m) => m.id === Number(b.dataset.edit)))));
  el.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirmAction('حذف الاجتماع وقراراته؟')) return;
      await api('DELETE', `/api/meetings/${b.dataset.del}`);
      reload();
    })
  );
  el.querySelectorAll('[data-print]').forEach((b) =>
    b.addEventListener('click', () => {
      const card = b.closest('.meeting');
      card.classList.add('print-area');
      window.print();
      card.classList.remove('print-area');
    })
  );
  el.querySelectorAll('[data-add-dec]').forEach((b) =>
    b.addEventListener('click', () =>
      openModal(
        'قرار جديد',
        `<label>القرار<textarea name="text" rows="3" required></textarea></label>
         <div class="row"><label>المسؤول عن التنفيذ<input name="owner"></label>
           <label>الأجل<input type="date" name="due_date"></label></div>
         <label class="check"><input type="checkbox" name="as_task" checked> إضافته أيضًا إلى قائمة المهام</label>`,
        async (data) => {
          const { decision } = await api('POST', `/api/meetings/${b.dataset.addDec}/decisions`, data);
          if (data.as_task) await api('POST', `/api/decisions/${decision.id}/task`);
          toast('تمت إضافة القرار');
          reload();
        }
      )
    )
  );
  el.querySelectorAll('[data-dst]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api('PATCH', `/api/decisions/${b.dataset.d}`, { status: b.dataset.dst });
      reload();
    })
  );
  el.querySelectorAll('[data-totask]').forEach((b) =>
    b.addEventListener('click', async () => {
      await api('POST', `/api/decisions/${b.dataset.totask}/task`);
      toast('أُضيف إلى قائمة المهام');
      reload();
    })
  );
  el.querySelectorAll('[data-ddel]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirmAction('حذف القرار؟')) return;
      await api('DELETE', `/api/decisions/${b.dataset.ddel}`);
      reload();
    })
  );
}

// ---------- التنبيهات ----------
async function viewAlerts(el) {
  const { alerts } = await api('GET', '/api/alerts');
  // فتح الصفحة = قراءة التنبيهات: يختفي الرقم من الجرس
  $('#bell-count').hidden = true;
  api('POST', '/api/alerts/seen').catch(() => {});
  const icon = { urgent: '⛔', warning: '⚠️', info: 'ℹ️' };
  el.innerHTML = `
    <h2>🔔 التنبيهات</h2>
    ${
      alerts.length
        ? alerts
            .map(
              (a) => `<a class="card alert ${a.level}" href="${a.link}">
                <b>${icon[a.level]} ${esc(a.text)}${a.new ? ' <span class="badge weak">جديد</span>' : ''}</b>
                ${a.items.length ? `<ul>${a.items.slice(0, 8).map((x) => `<li>${esc(x)}</li>`).join('')}${a.items.length > 8 ? `<li>… و${a.items.length - 8} أخرى</li>` : ''}</ul>` : ''}
              </a>`
            )
            .join('')
        : '<div class="card"><b>✅ لا توجد تنبيهات. كل شيء على ما يرام.</b></div>'
    }
    <p class="muted small">التنبيهات: المهام المتأخرة والعاجلة، القرارات المتأخرة، العائلات المتخلّدة، التسجيلات الجديدة، الغيابات المتكرّرة، خلاص المعلمين، والأنشطة القريبة.</p>`;
}

// ---------- الصلاحيات (للمشرف العام) ----------
async function viewPermissions(el) {
  if (!state.user.super_admin) {
    el.innerHTML = '<div class="card muted">هذه الصفحة للمدير فقط.</div>';
    return;
  }
  const [data, rf] = await Promise.all([api('GET', '/api/permissions'), api('GET', '/api/role-features').catch(() => null)]);
  const { permissions, admins } = data;
  let roles = data.roles.map((r) => ({ ...r, perms: { ...r.perms } }));
  const switches = (perms, attr) =>
    Object.entries(permissions)
      .map(([k, l]) => `<label class="perm-row"><span>${esc(l)}</span><span class="switch"><input type="checkbox" ${attr}="${k}" ${perms[k] ? 'checked' : ''}><i></i></span></label>`)
      .join('');
  const countOf = (key) => admins.filter((a) => a.role_key === key).length;
  const render = () => {
    el.innerHTML = `
      <div class="page-head"><div><h2>🔐 الأدوار والصلاحيات</h2>
        <p class="muted">أنواع الحسابات: <b>المدير</b> (كل الصلاحيات) · <b>أدوار الإدارة</b> أسفله (الإدارة، شريك، محاسبة… تنجم تزيد وتنقّص) · <b>المعلمون والمؤطّرون والأولياء</b> (تبويب ثالث).
        لإضافة حساب إداري جديد: <a href="#/admins">الإدارة ← + حساب</a>، ثم اختر دوره هنا.</p></div></div>
      ${fileTabs([['roles', '🎭 الأدوار'], ['accounts', '👤 الحسابات'], rf ? ['others', '👩‍🏫 المعلمون والأولياء'] : null])}
      <div class="tab-panel" data-panel="roles">
        <div class="role-grid">${roles
          .map(
            (r, i) => `<section class="card role-card" data-i="${i}">
              <div class="role-head"><input class="role-name" value="${esc(r.name)}" aria-label="اسم الدور"><span class="badge">${countOf(r.key)} حساب</span>
                <button type="button" class="link danger small" data-del-role="${i}">حذف</button></div>
              <div class="perm-list">${switches(r.perms, 'data-rp')}</div>
            </section>`
          )
          .join('')}
          <button type="button" class="role-add" id="role-add">+ دور جديد</button>
        </div>
        <div class="perm-foot sticky"><button class="btn" id="roles-save">💾 حفظ الأدوار</button><span class="muted small">تعديل صلاحيات دور يُطبَّق على كل الحسابات اللي عندها هذا الدور.</span></div>
      </div>
      <div class="tab-panel" data-panel="accounts">
        ${admins
          .map((a) =>
            a.super_admin
              ? `<section class="card perm-card"><div class="perm-head"><div><b>${esc(a.full_name)}</b><span class="muted small" dir="ltr">${esc(a.google_email || a.email || a.username)}</span></div>
                  <span class="badge pack">👑 المدير · كل الصلاحيات</span></div></section>`
              : `<section class="card perm-card" data-id="${a.id}">
                  <div class="perm-head"><div><b>${esc(a.full_name)}</b><span class="muted small" dir="ltr">${esc(a.email || a.username)}${a.google_email ? ' · Google ✓' : ''}</span></div>
                    <label class="role-pick">الدور<select data-role>${roles.map((r) => `<option value="${esc(r.key)}" ${a.role_key === r.key ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}<option value="" ${!a.role_key ? 'selected' : ''}>صلاحيات مخصّصة</option></select></label></div>
                  <div class="perm-list custom" ${a.role_key ? 'hidden' : ''}>${switches(a.perms, 'data-perm')}</div>
                  <div class="perm-foot"><button class="btn small" data-save>حفظ</button></div>
                </section>`
          )
          .join('')}
      </div>
      ${rf ? `<div class="tab-panel" data-panel="others">
        <p class="muted">شنوّة يشوف وينجم يعمل كل نوع من الحسابات. اللي توقفو يتنحّى من القائمة والتطبيقة تمنعو.</p>
        <div class="role-grid">${[['teacher', '📚 مدرّسو دروس الدعم'], ['program_staff', '🎨 مؤطّرو البرنامج التربوي'], ['parent', '👪 الأولياء']]
          .map(([g, title]) => `<section class="card role-card"><div class="role-head"><b>${title}</b></div>
            <div class="perm-list">${Object.entries(rf.features[g])
              .map(([k, l]) => `<label class="perm-row"><span>${esc(l)}</span><span class="switch"><input type="checkbox" data-rf="${g}.${k}" ${rf.values[g][k] ? 'checked' : ''}><i></i></span></label>`)
              .join('')}</div></section>`)
          .join('')}</div>
        <div class="perm-foot sticky"><button class="btn" id="rf-save">💾 حفظ</button><span class="muted small">يُطبَّق على كل حسابات هذا النوع فورًا.</span></div>
      </div>` : ''}`;
    bindFileTabs(el);
    $('#rf-save')?.addEventListener('click', async () => {
      const values = {};
      el.querySelectorAll('[data-rf]').forEach((x) => {
        const [g, k] = x.dataset.rf.split('.');
        (values[g] ||= {})[k] = x.checked;
      });
      try {
        rf.values = (await api('PUT', '/api/role-features', { values })).values;
        toast('تم حفظ صلاحيات المعلمين والأولياء');
      } catch (err) {
        toast(err.message, true);
      }
    });
    const readRoles = () =>
      el.querySelectorAll('.role-card[data-i]').forEach((c) => {
        const r = roles[Number(c.dataset.i)];
        r.name = c.querySelector('.role-name').value;
        c.querySelectorAll('[data-rp]').forEach((x) => (r.perms[x.dataset.rp] = x.checked));
      });
    $('#role-add').addEventListener('click', () => {
      readRoles();
      roles.push({ key: '', name: 'دور جديد', perms: Object.fromEntries(Object.keys(permissions).map((k) => [k, k === 'stats' || k === 'read_only'])) });
      render();
      el.querySelector('[data-tab="roles"]').click();
      el.querySelector('.role-card:last-of-type .role-name')?.select();
    });
    el.querySelectorAll('[data-del-role]').forEach((b) =>
      b.addEventListener('click', () => {
        const r = roles[Number(b.dataset.delRole)];
        if (roles.length === 1) return toast('لازم يقعد دور واحد على الأقل', true);
        if (!confirmAction(`حذف دور «${r.name}»؟${countOf(r.key) ? `\nالحسابات اللي عندها هذا الدور (${countOf(r.key)}) تقعد بصلاحياتها الحالية كصلاحيات مخصّصة.` : ''}`)) return;
        readRoles();
        roles.splice(Number(b.dataset.delRole), 1);
        render();
        el.querySelector('[data-tab="roles"]').click();
      })
    );
    $('#roles-save').addEventListener('click', async () => {
      readRoles();
      try {
        const r = await api('PUT', '/api/roles', { roles });
        roles = r.roles;
        toast('تم حفظ الأدوار');
        viewPermissions(el);
      } catch (err) {
        toast(err.message, true);
      }
    });
    el.querySelectorAll('.perm-card[data-id]').forEach((card) => {
      const sel = card.querySelector('[data-role]');
      sel.addEventListener('change', () => (card.querySelector('.perm-list.custom').hidden = !!sel.value));
      card.querySelector('[data-save]').addEventListener('click', async () => {
        const perms = Object.fromEntries([...card.querySelectorAll('[data-perm]')].map((c) => [c.dataset.perm, c.checked]));
        try {
          await api('PUT', `/api/users/${card.dataset.id}/permissions`, sel.value ? { role: sel.value } : { perms });
          toast('تم الحفظ');
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  };
  render();
}

// ---------- فضاء المحاسبة: مداخيل البنك، مصاريف المحاسبة، الوصولات والملفات ----------
const readFileData = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
async function uploadDocs(files, extra) {
  for (const f of files) {
    if (f.size > 4 * 1024 * 1024) {
      toast(`${f.name}: أكبر من 4 ميغا`, true);
      continue;
    }
    await api('POST', '/api/documents', { ...extra, filename: f.name, data: await readFileData(f) });
  }
}

const ACC_CAT_ICON = { tax_monthly: '🏛️', tax_quarterly: '🏛️', tax_office: '🏛️', accountant_fee: '🧮', bilan_annual: '📑', acc_other: '🧾', annual_declaration: '📑', monthly_dues: '📆', accounting: '🧮', tax: '💼' };
const ACC_GROUP_ICON = { recette: '🏛️', accountant: '🧮', bilan: '📑', other: '🧾' };
const docIcon = (d) => (/pdf/.test(d.mime) ? '📄' : /image/.test(d.mime) ? '🖼️' : /sheet|excel|csv/.test(d.mime) ? '📊' : '📎');
const docTile = (d) => `<div class="doc-tile">
    <a href="/api/documents/${d.id}/file" target="_blank" rel="noopener"><span class="dt-ico">${docIcon(d)}</span><b>${esc(d.title || d.filename)}</b><small>${fmtDate(d.doc_date || d.created)}</small></a>
    <button type="button" class="dt-del" data-del-doc="${d.id}" aria-label="حذف">✕</button></div>`;
const attachCell = (docs, attr) => `<div class="att-cell">${docs.map((d) => `<a class="att-chip" href="/api/documents/${d.id}/file" target="_blank" rel="noopener" title="${esc(d.filename)}">${docIcon(d)}</a>`).join('')}
    <label class="att-add ${docs.length ? '' : 'missing'}">${docs.length ? '+' : '📎 وصل ناقص'}<input type="file" ${attr} multiple hidden></label></div>`;
const shortMonth = (m) => monthLabel(m).split(' ')[0];

async function viewAccounting(el) {
  el.innerHTML = `
    <section class="acc-hero">
      <div class="ah-top">
        <div><h2>ملفّ المحاسب</h2><p>كل شهر: مداخيل البنك بوصولاتها، الأداءات (القباضة، المحاسب، الـ Bilan…)، والملفات.</p></div>
        <div class="ah-acts">${monthPicker('ac-month')}</div>
      </div>
      <div class="ah-kpis" id="ac-kpis"></div>
    </section>
    ${fileTabs([['bank', '1 · مداخيل البنك'], ['pay', '2 · الأداءات والمحاسب'], ['files', '3 · الملفات']])}
    <div class="tab-panel" data-panel="bank"><div id="ac-bank"><p class="muted">جاري التحميل…</p></div></div>
    <div class="tab-panel" data-panel="pay"><div id="ac-year"></div><div id="ac-exp"></div></div>
    <div class="tab-panel" data-panel="files"><div id="ac-files"></div></div>`;
  bindFileTabs(el);
  let data, year;
  const month = () => $('#ac-month')?.value;
  const up = async (files, extra, after) => {
    if (!files.length) return;
    try {
      await uploadDocs(files, extra);
      toast(files.length > 1 ? `تم رفع ${files.length} ملفات` : 'تم رفع الملف');
    } catch (err) {
      toast(err.message, true);
    }
    after();
  };
  const bindDrop = (zone, onFiles) => {
    if (!zone) return;
    ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => (e.preventDefault(), zone.classList.add('over'))));
    ['dragleave', 'drop'].forEach((t) => zone.addEventListener(t, () => zone.classList.remove('over')));
    zone.addEventListener('drop', (e) => (e.preventDefault(), onFiles([...e.dataTransfer.files])));
    zone.querySelector('input[type=file]')?.addEventListener('change', (e) => onFiles([...e.target.files]));
  };

  // ---------- الشهر: البنك + تفاصيل المدفوعات ----------
  const load = async () => {
    if (!month()) return;
    const mo = month();
    data = await api('GET', '/api/accounting?month=' + mo);
    if (!$('#ac-bank')) return;
    const docsFor = (pred) => data.documents.filter(pred);
    const cats = { ...data.expense_categories };
    const expTotal = data.expenses.reduce((t, x) => t + x.amount, 0);
    const missBank = data.bank.filter((l) => !docsFor((d) => d.receipt_no === l.receipt_no).length).length;
    const missExp = data.expenses.filter((x) => !docsFor((d) => d.ledger_id === x.id).length).length;
    const missing = missBank + missExp;
    const step = (n, tab, title, val, sub, ok) => `<button type="button" class="ak ac-step ${ok ? 'ok' : 'warn'}" data-go="${tab}">
        <span><i class="ac-n">${ok ? '✓' : n}</i>${title}</span><b>${val}</b><small>${sub}</small></button>`;
    $('#ac-kpis').innerHTML = `
      ${step(1, 'bank', `مداخيل البنك · ${esc(shortMonth(mo))}`, fmtMoney(data.bank_total), missBank ? `${missBank} وصل ناقص من ${data.bank.length}` : `${data.bank.length} عملية · الوصولات كاملة`, !missBank)}
      ${step(2, 'pay', 'الأداءات والمحاسب', fmtMoney(expTotal), missExp ? `${missExp} وصل ناقص من ${data.expenses.length}` : data.expenses.length ? `${data.expenses.length} عملية · الوصولات كاملة` : 'ما فمّا حتى دفعة هالشهر', !missExp)}
      ${step(3, 'files', 'الملفات', `${data.documents.length}`, 'ملف مرفق هالشهر', data.documents.length > 0)}
      <div class="ak ac-ready ${missing ? 'warn' : 'ok'}"><span>${missing ? 'باقي ناقص' : 'جاهز للمحاسب'}</span><b>${missing ? `${missing} وصل` : '✓'}</b>
        <small>نقدًا خارج البنك: ${fmtMoney(data.by_method.cash || 0)} من ${fmtMoney(data.total)}</small></div>`;
    $('#ac-kpis').querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => el.querySelector(`.file-tabs [data-tab="${b.dataset.go}"]`)?.click()));
    // البنك
    $('#ac-bank').innerHTML = `<section class="card">
      <div class="section-head"><div><h3>ما دخل لحساب المركز في البنك · ${esc(monthLabel(mo))}</h3><p class="muted small">الدفوعات المسجّلة بـ«بنك الشركة» فقط (التحويلات والصكوك الأخرى لا تُحتسب هنا). أرفق وصل كل معاملة.</p></div>
        <button class="btn ghost small" id="ac-csv">⬇ Excel</button></div>
      ${
        data.bank.length
          ? `<ul class="acc-list">${data.bank
              .map((l) => `<li>
                  <span class="al-date"><b>${fmtDate(l.paid_on).slice(0, 5)}</b><small>${esc(PAYMENT_LABELS[l.method] || l.method)}</small></span>
                  <span class="al-main"><b>${esc(l.beneficiary)}</b><small>${esc(l.program)}${l.receipt_no ? ` · <a href="#/receipt/${l.kind}/${l.id}">وصل ${l.receipt_no}</a>` : ''}</small></span>
                  <b class="al-amt in">${fmtMoney(l.amount)}</b>
                  ${attachCell(docsFor((d) => d.receipt_no === l.receipt_no), `data-attach-receipt="${l.receipt_no}"`)}
                </li>`)
              .join('')}</ul>
            <div class="acc-total"><span>مجموع مداخيل البنك</span><b>${fmtMoney(data.bank_total)}</b></div>`
          : '<div class="empty-state"><span>🏦</span><p>لا مداخيل عبر البنك في هذا الشهر.</p><small>عند تسجيل دفعة، اختر «بنك الشركة» كطريقة دفع.</small></div>'
      }
    </section>`;
    // تفاصيل الشهر
    $('#ac-exp').innerHTML = `<section class="card">
      <div class="section-head"><h3>الأداءات والمحاسب · ${esc(monthLabel(mo))}</h3><button class="btn small" id="ac-add">+ دفعة</button></div>
      ${
        data.expenses.length
          ? `<ul class="acc-list">${data.expenses
              .map((x) => `<li>
                  <span class="al-date"><b>${fmtDate(x.date).slice(0, 5)}</b><small>${ACC_CAT_ICON[x.category] || '🧾'}</small></span>
                  <span class="al-main"><b>${esc(cats[x.category] || x.category)}</b><small>${esc(x.description || '—')}</small></span>
                  <b class="al-amt out">${fmtMoney(x.amount)}</b>
                  ${attachCell(docsFor((d) => d.ledger_id === x.id), `data-attach-ledger="${x.id}"`)}
                  <button type="button" class="al-del" data-del-exp="${x.id}" aria-label="حذف">✕</button>
                </li>`)
              .join('')}</ul>
            <div class="acc-total"><span>المجموع</span><b>${fmtMoney(expTotal)}</b></div>`
          : '<div class="empty-state small"><p>لا مدفوعات مسجّلة في هذا الشهر.</p></div>'
      }
    </section>`;
    el.querySelectorAll('[data-attach-receipt]').forEach((i) => i.addEventListener('change', () => up([...i.files], { folder: 'month', month: mo, receipt_no: i.dataset.attachReceipt }, load)));
    el.querySelectorAll('[data-attach-ledger]').forEach((i) => i.addEventListener('change', () => up([...i.files], { folder: 'month', month: mo, ledger_id: i.dataset.attachLedger }, load)));
    $('#ac-add').addEventListener('click', () => addPayment());
    el.querySelectorAll('[data-del-exp]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirmAction('حذف هذه الدفعة؟')) return;
        await api('DELETE', `/api/accounting/expenses/${b.dataset.delExp}`).catch((err) => toast(err.message, true));
        load();
        loadYear();
      })
    );
    $('#ac-csv').addEventListener('click', () => {
      const rows = [['التاريخ', 'رقم الوصل', 'المستفيد', 'البرنامج', 'الطريقة', 'المبلغ'], ...data.bank.map((l) => [l.paid_on, l.receipt_no ?? '', l.beneficiary, l.program, PAYMENT_LABELS[l.method] || l.method, l.amount])];
      rows.push([], ['المجموع عبر البنك', '', '', '', '', data.bank_total]);
      const csv = '﻿' + rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `bank-${data.month}.csv`;
      a.click();
    });
  };

  // ---------- جدول السنة: نوع × شهر ----------
  const loadYear = async () => {
    if (!month()) return;
    year = await api('GET', '/api/accounting/year?month=' + month());
    if (!$('#ac-year')) return;
    const cur = month();
    const v = (n) => (n ? fmtMoney(n).replace(/\s*د\.ت$/, '') : '<span class="zero">—</span>');
    const head = year.months.map((m) => `<th class="${m === cur ? 'cur' : ''}" data-goto-month="${m}">${esc(shortMonth(m))}</th>`).join('');
    const body = year.groups
      .map(
        (g) => `<tr class="grp"><th colspan="${year.months.length + 2}">${ACC_GROUP_ICON[g.key] || ''} ${esc(g.label)}</th></tr>${g.rows
          .map((r) => `<tr><th class="rl">${esc(r.label.replace(/^القباضة · /, ''))}</th>${r.months.map((n, i) => `<td class="${year.months[i] === cur ? 'cur' : ''} ${n ? 'has' : ''}">${v(n)}</td>`).join('')}<td class="tot">${v(r.total)}</td></tr>`)
          .join('')}`
      )
      .join('');
    $('#ac-year').innerHTML = `<section class="card">
      <div class="section-head"><div><h3>الأداءات على كامل العام ${esc(year.year)}</h3><p class="muted small">كل خانة = ما دُفع في ذلك الشهر (د.ت). اضغط على شهر لرؤية تفاصيله.</p></div>
        <button class="btn small" id="ac-add2">+ دفعة</button></div>
      <div class="yr-wrap"><table class="yr-table">
        <thead><tr><th class="rl">النوع</th>${head}<th class="tot">المجموع</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot>
          <tr class="sum"><th class="rl">مجموع المدفوعات</th>${year.month_totals.map((n, i) => `<td class="${year.months[i] === cur ? 'cur' : ''}">${v(n)}</td>`).join('')}<td class="tot">${v(year.totals.expenses)}</td></tr>
          <tr class="bank"><th class="rl">🏦 مداخيل البنك</th>${year.bank.map((n, i) => `<td class="${year.months[i] === cur ? 'cur' : ''}">${v(n)}</td>`).join('')}<td class="tot">${v(year.totals.bank)}</td></tr>
        </tfoot>
      </table></div>
    </section>`;
    $('#ac-add2').addEventListener('click', () => addPayment());
    $('#ac-year').querySelectorAll('[data-goto-month]').forEach((th) =>
      th.addEventListener('click', () => {
        $('#ac-month').value = th.dataset.gotoMonth;
        $('#ac-month').dispatchEvent(new Event('change'));
      })
    );
  };

  // ---------- إضافة دفعة ----------
  const addPayment = () => {
    const cats = data?.expense_categories || {};
    const list = data?.new_categories || [];
    const mo = month();
    openModal(
      'دفعة: أداء ولا محاسب',
      `<div class="cat-pick">${list
        .map((k, i) => `<label><input type="radio" name="category" value="${k}" ${i ? '' : 'checked'}><span><i>${ACC_CAT_ICON[k] || '🧾'}</i>${esc(cats[k] || k)}</span></label>`)
        .join('')}</div>
       <div class="row"><label>المبلغ (د.ت)<input name="amount" inputmode="decimal" required></label>
         <label>تاريخ الدفع<input type="date" name="date" value="${mo === today().slice(0, 7) ? today() : mo + '-01'}"></label></div>
       <label>البيان<input name="description" placeholder="مثال: قسط الثلاثي الأول، أجرة المحاسب لشهر أكتوبر… (إجباري لـ«أخرى»)"></label>
       <label class="drop-zone small"><span>📎</span><b id="exp-file-name">إرفاق الوصل (اختياري)</b><input type="file" name="file" hidden></label>`,
      async (f) => {
        const file = $('#modal input[name=file]').files[0];
        const { id } = await api('POST', '/api/accounting/expenses', { category: f.category, description: f.description, amount: f.amount, date: f.date });
        if (file) await uploadDocs([file], { folder: 'month', month: f.date.slice(0, 7), ledger_id: id });
        toast('تمت الإضافة');
        load();
        loadYear();
      }
    );
    $('#modal input[name=file]').addEventListener('change', (e) => ($('#exp-file-name').textContent = e.target.files[0]?.name || 'إرفاق الوصل (اختياري)'));
  };

  // ---------- الملفات: المركز، كشوفات البنك، محاضر الاجتماعات ----------
  const loadFiles = async () => {
    const [{ documents: center }, { documents: bank }, { documents: pvDocs }, { meetings }] = await Promise.all([
      api('GET', '/api/documents?folder=center'),
      api('GET', '/api/documents?folder=bank'),
      api('GET', '/api/documents?folder=pv'),
      api('GET', '/api/accounting/pv'),
    ]);
    if (!$('#ac-files')) return;
    const byMonth = {};
    for (const d of bank) (byMonth[d.month] ||= []).push(d);
    const mo = month();
    $('#ac-files').innerHTML = `
      <div class="folders">
        <a class="folder-card f-center" href="#fd-center"><span>🗂</span><b>ملفات المركز</b><small>${center.length} ملف</small></a>
        <a class="folder-card f-bank" href="#fd-bank"><span>🏦</span><b>Les extraits bancaires</b><small>${bank.length} كشف · ${Object.keys(byMonth).length} شهر</small></a>
        <a class="folder-card f-pv" href="#fd-pv"><span>📝</span><b>محاضر الاجتماعات (PV)</b><small>${meetings.length} اجتماع · ${pvDocs.length} ملف</small></a>
      </div>
      <section class="card" id="fd-center"><div class="section-head"><div><h3>🗂 ملفات المركز</h3><p class="muted small">وثائق دائمة: السجل التجاري، المعرّف الجبائي، العقود، التصاريح، الشهادات…</p></div></div>
        <label class="drop-zone"><span>⬆</span><b>اسحب الملفات هنا أو اضغط للاختيار</b><small>PDF أو صور، 4 ميغا كحدّ أقصى</small><input type="file" multiple hidden></label>
        <div class="doc-grid">${center.map(docTile).join('') || '<p class="muted">لا ملفات بعد.</p>'}</div></section>
      <section class="card" id="fd-bank"><div class="section-head"><div><h3>🏦 Les extraits bancaires</h3><p class="muted small">كشف الحساب البنكي لكل شهر، يرسله البنك وتضعه هنا للمحاسب.</p></div></div>
        <div class="bank-up"><label>الشهر<input type="month" id="bk-month" value="${esc(mo)}"></label>
          <label class="drop-zone small"><span>⬆</span><b>رفع كشف الشهر</b><input type="file" multiple hidden></label></div>
        ${
          Object.keys(byMonth).length
            ? Object.entries(byMonth)
                .map(([m, docs]) => `<div class="bank-month"><b>${esc(monthLabel(m))}</b><div class="doc-grid">${docs.map(docTile).join('')}</div></div>`)
                .join('')
            : '<p class="muted">لا كشوفات بعد.</p>'
        }</section>
      <section class="card" id="fd-pv"><div class="section-head"><div><h3>📝 محاضر الاجتماعات (PV)</h3><p class="muted small">ملخّص كل اجتماع من «الاجتماعات والقرارات»، والمحاضر الممضاة كملفات.</p></div>
        <a class="btn ghost small" href="#/meetings">+ اجتماع</a></div>
        ${
          meetings.length
            ? `<ul class="pv-list">${meetings
                .map((m) => `<li><span class="pv-date"><b>${fmtDate(m.date).slice(0, 5)}</b><small>${m.date.slice(0, 4)}</small></span>
                    <div><b>${esc(m.title)}</b>${m.summary ? `<p>${esc(m.summary)}</p>` : ''}<small>${m.attendees ? `👥 ${esc(m.attendees)}` : ''}${m.decisions ? ` · 📌 ${m.decisions} قرار` : ''}</small></div></li>`)
                .join('')}</ul>`
            : '<p class="muted">لا اجتماعات مسجّلة.</p>'
        }
        <label class="drop-zone small"><span>📎</span><b>رفع محضر ممضى (PV)</b><input type="file" multiple hidden></label>
        <div class="doc-grid">${pvDocs.map(docTile).join('')}</div></section>`;
    bindDrop($('#fd-center .drop-zone'), (f) => up(f, { folder: 'center' }, loadFiles));
    bindDrop($('#fd-bank .drop-zone'), (f) => up(f, { folder: 'bank', month: $('#bk-month').value || mo, title: `Extrait ${$('#bk-month').value || mo}` }, loadFiles));
    bindDrop($('#fd-pv .drop-zone'), (f) => up(f, { folder: 'pv', doc_date: today() }, loadFiles));
    $('#ac-files').querySelectorAll('.folder-card').forEach((a) =>
      a.addEventListener('click', (e) => {
        e.preventDefault();
        $(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
    );
  };

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del-doc]');
    if (!b) return;
    if (!confirmAction('حذف هذا الملف؟')) return;
    await api('DELETE', `/api/documents/${b.dataset.delDoc}`).catch((err) => toast(err.message, true));
    load();
    loadFiles();
  });
  bindMonth('ac-month', () => Promise.all([load(), loadYear()]));
  await Promise.all([load(), loadYear(), loadFiles()]);
}

// ---------- الصندوق اليومي ----------
const CASH_KIND = { withdraw: ['💼', 'سحب'], deposit: ['📥', 'إيداع في الصندوق'], count: ['🧮', 'عدّ الصندوق'] };
// بطاقة «اليوم» (في الرئيسية وفي صفحة الصندوق)
function cashTodayHtml(c, link = true) {
  const t = c.today;
  const net = t.cash_in - t.cash_out;
  return `<section class="cash-today">
    <div class="ct-head"><b>💵 صندوق اليوم · ${fmtDate(t.date)}</b>${link ? '<a class="link small" href="#/cash">التفاصيل ←</a>' : ''}</div>
    <div class="ct-eq three">
      <div class="ce in"><small>المدخول اليوم (نقدًا)</small><b>${fmtMoney(t.cash_in)}</b></div>
      <span class="op">−</span>
      <div class="ce out"><small>المصروف اليوم</small><b>${fmtMoney(t.cash_out)}</b></div>
      <span class="op">=</span>
      <div class="ce bal"><small>صافي اليوم</small><b class="${net < 0 ? 'neg' : ''}">${fmtMoney(net)}</b></div>
    </div>
    ${t.withdraw || t.deposit ? `<p class="ct-note">${t.withdraw ? `سحب ${fmtMoney(t.withdraw)}` : ''}${t.withdraw && t.deposit ? ' · ' : ''}${t.deposit ? `إيداع ${fmtMoney(t.deposit)}` : ''} (ليس مصروفًا)</p>` : ''}
  </section>`;
}

// قائمة معاملات يوم واحد مع المجاميع
const TX_SRC = {
  support: ['📚', 'دروس الدعم'], program: ['🎨', 'البرنامج التربوي'], courses: ['🏕️', 'دورة'], product: ['📦', 'منتج'],
  ledger: ['🧾', ''], salary: ['👩‍🏫', 'أجر'], move: ['💼', ''],
};
const txTime = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' });
function dayTxHtml(r) {
  const t = r.totals;
  const method = (m) => (m === 'owner' ? 'من سحب صاحب المشروع' : PAYMENT_LABELS[m] || m);
  const link = (x) =>
    x.src === 'support' ? `#/students/${x.who_id}` : x.src === 'program' ? `#/program/child/${x.who_id}` : x.src === 'courses' ? `#/courses/${x.who_id}` : null;
  const rows = r.items.map((x) => {
    const [ico0, name] = TX_SRC[x.src];
    const ico = x.src === 'move' ? CASH_KIND[x.detail][0] : ico0;
    const what =
      x.src === 'move' ? `${CASH_KIND[x.detail][1]}` :
      x.src === 'ledger' ? (x.dir === 'in' ? 'مدخول: ' : 'مصروف: ') + esc(x.label || '') :
      x.src === 'support' || x.src === 'program' ? `${name} · ${esc(monthLabel(x.detail))}` :
      x.src === 'salary' ? `أجر ${esc(monthLabel(x.detail))}` : `${name} · ${esc(x.detail || '')}`;
    const href = link(x);
    const who = x.who ? (href ? `<a href="${href}">${esc(x.who)}</a>` : esc(x.who)) : '';
    const cls = x.dir === 'in' ? 'in' : x.dir === 'out' ? 'out' : '';
    return `<li class="tx ${cls}${x.src === 'move' ? ' move' : ''}">
      <span class="tx-ico">${ico}</span>
      <span class="tx-main"><b>${who || what}</b><small>${who ? what + (x.src === 'move' ? '' : ' · ') : ''}${x.src === 'move' ? '' : esc(method(x.method))}${x.receipt_no ? ` · وصل ${x.receipt_no}` : ''}${
        x.note && x.src !== 'ledger' ? ` · ${esc(x.note)}` : ''}</small></span>
      <span class="tx-end"><span class="tx-amt ${cls}">${x.dir === 'in' ? '+' : x.dir === 'out' ? '−' : ''}${fmtMoney(x.amount)}</span>${x.created_at ? `<time>${txTime(x.created_at)}</time>` : ''}</span></li>`;
  });
  return `<div class="tx-sum">
      <div class="in"><small>المداخيل (${fmtDate(r.date)})</small><b>${fmtMoney(t.in_all)}</b><i>نقدًا ${fmtMoney(t.in_cash)} · بنك ${fmtMoney(t.in_bank)}</i></div>
      <div class="out"><small>المصاريف</small><b>${fmtMoney(t.out_all)}</b><i>منها نقدًا ${fmtMoney(t.out_cash)}</i></div>
      <div class="${t.net_cash >= 0 ? 'in' : 'out'}"><small>صافي الصندوق</small><b>${fmtMoney(t.net_cash)}</b><i>${t.count} معاملة${t.withdraw ? ` · سحب ${fmtMoney(t.withdraw)}` : ''}${t.deposit ? ` · إيداع ${fmtMoney(t.deposit)}` : ''}</i></div>
    </div>
    ${rows.length ? `<ul class="tx-list">${rows.join('')}</ul>` : '<p class="muted">لا معاملات في هذا اليوم.</p>'}`;
}

async function viewCash(el) {
  el.innerHTML = `
    <div class="page-head"><div><h2>💵 الصندوق اليومي</h2>
      <p class="muted">كل يوم: ما دخل نقدًا (دفوعات الأولياء، المبيعات) وما خرج من الصندوق (المصاريف، الأجور نقدًا)، وكل المعاملات بتوقيتها.</p></div>
      <div class="actions">${monthPicker('cs-month')}</div></div>
    <div id="cs-body"><p class="muted">جاري التحميل…</p></div>`;
  let c;
  let dayTxDate = today();
  const loadDay = async (d) => {
    dayTxDate = d || today();
    const box = $('#dt-body');
    if (!box) return;
    try {
      const r = await api('GET', '/api/cash/day?date=' + dayTxDate);
      if (box.isConnected && $('#dt-date')?.value === dayTxDate) box.innerHTML = dayTxHtml(r);
    } catch (e) {
      box.innerHTML = `<p class="error">${esc(e.message)}</p>`;
    }
  };
  const load = async () => {
    if (!$('#cs-month')) return;
    c = await api('GET', '/api/cash?month=' + $('#cs-month').value);
    if (!$('#cs-body')) return; // الصفحة تبدّلت قبل اكتمال التحميل
    $('#cs-body').innerHTML = `
      ${cashTodayHtml(c, false)}
      <section class="card day-tx"><div class="section-head"><h3>📋 معاملات يوم</h3>
        <input type="date" id="dt-date" value="${esc(dayTxDate)}" aria-label="اليوم"></div>
        <div id="dt-body"><p class="muted">جاري التحميل…</p></div></section>
      <section class="card"><div class="section-head"><h3>📅 أيام ${esc(monthLabel(c.month))}</h3>
        <span class="muted small">دخل ${fmtMoney(c.month_totals.cash_in)} · خرج ${fmtMoney(c.month_totals.cash_out)}</span></div>
        ${
          c.days.length
            ? `<div class="table-wrap"><table class="cash-days"><thead><tr><th>اليوم</th><th>+ المدخول</th><th>− المصروف</th><th>= صافي اليوم</th></tr></thead><tbody>${[...c.days]
                .reverse()
                .map((d) => {
                  const net = d.cash_in - d.cash_out;
                  return `<tr class="clickable" data-day="${d.date}" title="عرض معاملات هذا اليوم"><td class="nowrap"><b>${fmtDate(d.date)}</b></td>
                    <td class="in">${d.cash_in ? '+ ' + fmtMoney(d.cash_in) : '—'}</td>
                    <td class="out">${d.cash_out ? '− ' + fmtMoney(d.cash_out) : '—'}${d.withdraw ? `<div class="small">سحب ${fmtMoney(d.withdraw)}</div>` : ''}${d.deposit ? `<div class="small in">إيداع ${fmtMoney(d.deposit)}</div>` : ''}</td>
                    <td><b class="${net < 0 ? 'out' : 'in'}">${fmtMoney(net)}</b></td></tr>`;
                })
                .join('')}</tbody></table></div>`
            : '<p class="muted">لا حركة نقدية في هذا الشهر.</p>'
        }
      </section>`;
    $('#dt-date').addEventListener('change', () => loadDay($('#dt-date').value));
    el.querySelectorAll('[data-day]').forEach((r) =>
      r.addEventListener('click', () => {
        $('#dt-date').value = r.dataset.day;
        loadDay(r.dataset.day);
        $('.day-tx').scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
    );
    loadDay(dayTxDate);
  };
  bindMonth('cs-month', load);
  await load();
}

// ---------- ملف الولي (من ملف التلميذ أو من قائمة الأولياء) ----------
// تعديل سريع لمعطيات الولي (الاسم والهاتف…) دون المرور بقائمة الأولياء
async function parentQuickEdit(parentId, onDone) {
  const { parent: u } = await api('GET', `/api/parents/${parentId}`);
  openModal(
    `تعديل الولي — ${u.full_name}`,
    `<label>الاسم واللقب<input name="full_name" value="${esc(u.full_name)}" required></label>
     ${phoneFields(u.phone)}
     <div class="row">
       <label>البريد الإلكتروني (للدخول بـ Google)<input name="email" type="email" value="${esc(u.email || '')}" dir="ltr"></label>
       <label>رقم بطاقة التعريف<input name="cin" value="${esc(u.cin || '')}" dir="ltr" inputmode="numeric"></label>
     </div>
     <label>العنوان<input name="address" value="${esc(u.address || '')}"></label>
     <p class="muted small">اسم المستخدم للدخول: <b dir="ltr">${esc(u.username)}</b></p>`,
    async (data) => {
      const { phone } = joinPhones({ ...data });
      await api('PUT', `/api/users/${u.id}`, { full_name: data.full_name, username: u.username, phone, email: data.email, cin: data.cin, address: data.address });
      state.parentsCache = null;
      toast('تم حفظ معطيات الولي');
      onDone?.();
    }
  );
}

// شريط العائلة في ملف التلميذ/الطفل: الولي، إخوته، وإضافة ابن آخر
function familyStrip(parentId, parentName, current) {
  if (!parentId) {
    return `<section class="card fam-strip none"><span>👪 ما فماش حساب وليّ مربوط${parentName ? ` (${esc(parentName)})` : ''}.</span>
      <small class="muted">اربطو بحساب وليّ من «تعديل المعطيات» باش تنجم تزيد إخوته وتخلّصهم في وصل واحد.</small></section>`;
  }
  return `<section class="card fam-strip" data-cur="${current.kind}:${current.id}">
    <div class="fs-head"><a class="fs-parent" href="#/parents/${parentId}">${avatar({ full_name: parentName || '?' }, 'sm')}<span><small>الولي</small><b>${esc(parentName || 'ملف الولي')}</b></span><i>←</i></a>
      <span class="fs-acts"><button type="button" class="btn ghost small" data-edit-par>✏️ الولي والهاتف</button><button type="button" class="btn ghost small" data-add-sib>+ ابن آخر</button></span></div>
    <div class="fs-kids" id="fs-kids"></div>
  </section>`;
}
function bindFamilyStrip(el, parentId, onDone) {
  const box = el.querySelector('.fam-strip[data-cur]');
  if (!box || !parentId) return;
  box.querySelector('[data-add-sib]').addEventListener('click', () => addSiblingFor(parentId, onDone));
  box.querySelector('[data-edit-par]').addEventListener('click', () => parentQuickEdit(parentId, onDone));
  const [ck, ci] = box.dataset.cur.split(':');
  api('GET', `/api/parents/${parentId}`)
    .then(({ kids }) => {
      const others = kids.filter((k) => !((ck === 'support' && k.type === 'student' && k.id === Number(ci)) || (ck === 'program' && (k.program?.id === Number(ci) || (k.type === 'child' && k.id === Number(ci))))));
      const host = el.querySelector('#fs-kids');
      if (!host) return;
      host.innerHTML = others.length
        ? `<small class="muted">إخوته:</small>${others
            .map((k) => `<a class="fs-kid" href="${k.link}">${esc(k.full_name.split(' ')[0])}<i>${k.level ? esc(levelShort(k.level)) : '🎨'}</i>${k.balance > 0 ? `<em>${fmtMoney(k.balance)}</em>` : ''}</a>`)
            .join('')}`
        : '<small class="muted">ما عندوش إخوة مسجّلين.</small>';
    })
    .catch(() => {});
}
// إضافة ابن آخر لنفس الولي: في دروس الدعم أو في البرنامج التربوي
function addSiblingFor(parentId, onDone) {
  openModal(
    '+ ابن آخر لنفس الولي',
    `<p class="muted">وين تحب تسجّلو؟</p>
     <div class="sib-pick"><button type="button" class="sib-opt" data-sib-kind="support"><span>📚</span><b>دروس الدعم</b><small>تلميذ (5 إلى 9 أساسي)</small></button>
       <button type="button" class="sib-opt" data-sib-kind="program"><span>🎨</span><b>البرنامج التربوي</b><small>طفل في قسم</small></button></div>`,
    async () => {}
  );
  $('#modal-form button[type=submit]').hidden = true;
  document.querySelectorAll('[data-sib-kind]').forEach((b) =>
    b.addEventListener('click', async () => {
      $('#modal').close();
      if (b.dataset.sibKind === 'support') return studentForm(null, onDone, null, { parent_id: parentId });
      const [{ classes, children }, { users: parents }, { users: teachers }, { students }] = await Promise.all([
        api('GET', '/api/program'),
        api('GET', '/api/users?role=parent'),
        api('GET', '/api/users?role=teacher'),
        api('GET', '/api/students'),
      ]);
      childForm(null, { classes, parents, teachers, students, children }, onDone, { parent_id: parentId });
    })
  );
}

async function viewParent(el, id) {
  const { parent: p, kids, balance } = await api('GET', `/api/parents/${id}`);
  const phones = String(p.phone || '').split(/\s*[\/,;]\s*/).filter(Boolean);
  el.innerHTML = `
    <a href="#/parents" class="muted small">→ الأولياء</a>
    <div class="page-head"><div class="parent-head">${avatar({ full_name: p.full_name }, 'lg')}
      <div><h2>${esc(p.full_name)}${googleMark(p)}</h2>
        <div class="meta"><span class="pill">ولي</span>${activeSwitch(p)}${p.google_email ? `<span class="badge good">يدخل بـ Google · <span dir="ltr">${esc(p.google_email)}</span></span>` : ''}${balance > 0 ? `<span class="badge weak">باقي ${fmtMoney(balance)}</span>` : '<span class="badge good">خالص</span>'}</div></div></div></div>
    ${quickActions([
      phones[0] ? { href: `tel:${phones[0]}`, icon: 'phone', label: 'اتصال', tone: 'blue' } : null,
      waNumber(p.phone) ? { href: waUrl(p.phone, ''), icon: 'wa', label: 'واتساب', tone: 'green' } : null,
      { id: 'pp-edit', icon: 'edit', label: 'تعديل المعطيات', tone: 'gray' },
      { id: 'pp-pw', icon: 'key', label: 'إرسال الدخول', tone: 'purple' },
    ])}
    <section class="card info-card"><div class="section-head"><h3>🪪 معطيات الولي</h3></div>
      ${infoGrid([
        { icon: 'user', label: 'الهاتف', raw: true, value: phones.map((t) => `<a href="tel:${esc(t)}" dir="ltr">${esc(t)}</a>`).join(' · ') },
        { icon: 'school', label: 'اسم المستخدم للدخول', raw: true, value: `<span dir="ltr">${esc(p.username)}</span>` },
        { icon: 'calendar', label: 'البريد الإلكتروني', raw: true, value: p.email ? `<span dir="ltr">${esc(p.email)}</span>` : '' },
        { icon: 'book', label: 'رقم بطاقة التعريف', raw: true, value: p.cin ? `<span dir="ltr">${esc(p.cin)}</span>` : '' },
        { icon: 'pin', label: 'العنوان', value: p.address },
      ])}
    </section>
    <section class="card"><div class="section-head"><h3>👨‍👩‍👧 الأبناء (${kids.length})</h3><button type="button" class="btn small" id="pp-add-kid">+ ابن آخر</button></div>
      ${
        kids.length
          ? `<div class="pkids">${kids
              .map(
                (k) => `<a class="pkid" href="${k.link}">${k.type === 'student' ? avatar(k, 'md') : avatar({ full_name: k.full_name }, 'md')}
                  <span class="pk-main"><b>${esc(k.full_name)}</b><small>${k.level ? esc(levelLabel(k.level)) : ''}${k.program ? `${k.level ? ' · ' : ''}🎨 ${esc(k.program.class_name || 'البرنامج التربوي')}` : ''}</small></span>
                  <span class="pk-bal ${k.balance > 0 ? 'due' : 'ok'}">${k.balance > 0 ? fmtMoney(k.balance) : 'خالص ✓'}</span></a>`
              )
              .join('')}</div>`
          : '<p class="muted">لا أبناء مربوطين بهذا الولي.</p>'
      }
    </section>`;
  $('#pp-edit').addEventListener('click', () => parentQuickEdit(id, () => viewParent(el, id)));
  $('#pp-pw').addEventListener('click', () => issuePassword(p));
  $('#pp-add-kid').addEventListener('click', () => addSiblingFor(id, () => viewParent(el, id)));
  bindActiveSwitches(el, [p], () => viewParent(el, id));
}

// ---------- المصاريف القارّة: الكراء، المحاسبة والقباضة، أجور الإطار الإداري، الفواتير ----------
const FIXED_ICON = { rent: '🏠', accounting: '🧮', bills: '💡', other: '📌' };
const FIXED_PRESETS = [
  ['rent', 'كراء المحلّ', 5],
  ['accounting', 'أجرة المحاسب', 10],
  ['accounting', 'القباضة (قسط شهري)', 15],
  ['bills', 'الكهرباء والغاز (STEG)', 20],
  ['bills', 'الماء (SONEDE)', 20],
  ['bills', 'الإنترنت والهاتف', 10],
];
const FIXED_FROM_LABELS = { cash: '💵 من الصندوق', bank: '🏦 من البنك', owner: '👤 من سحب صاحب المشروع' };
const FIXED_STATUS = {
  paid: ['ok', '✓ مدفوع'],
  late: ['late', '⏰ متأخّر'],
  today: ['late', '📍 أجله اليوم'],
  upcoming: ['soon', '🗓 قادم'],
};

async function viewFixed(el) {
  el.innerHTML = `
    <div class="page-head"><div><h2>📌 المصاريف القارّة</h2>
      <p class="muted">كل ما يُدفع كل شهر في مكان واحد: الكراء، المحاسبة والقباضة، أجور الإطار الإداري، الفواتير. التطبيقة تذكّرك قبل الأجل وتطرحها من الربح المتوقّع.</p></div>
      <div class="actions">${monthPicker('fx-month')}<button class="btn ghost" id="fx-cats">🏷️ الأصناف</button><button class="btn" id="fx-add">+ مصروف قارّ</button></div></div>
    <div id="fx-body"><p class="muted">جاري التحميل…</p></div>`;
  let data;
  const month = () => $('#fx-month').value;
  const form = (f, preset) =>
    openModal(
      f ? 'تعديل مصروف قارّ' : 'مصروف قارّ جديد',
      `<label>الاسم<input name="name" required value="${esc(f?.name || preset?.[1] || '')}" placeholder="مثال: كراء المحلّ"></label>
       <div class="row">
         <label>الصنف<select name="category" id="fx-cat">${Object.entries(data.categories)
           .map(([k, v]) => `<option value="${k}" ${(f?.category || preset?.[0]) === k ? 'selected' : ''}>${FIXED_ICON[k] || '🏷️'} ${esc(v)}</option>`)
           .join('')}<option value="__new">＋ صنف جديد…</option></select></label>
         <label>المبلغ الشهري (د.ت)<input name="amount" inputmode="decimal" required value="${esc(f?.amount ?? '')}"></label>
       </div>
       <label id="fx-newcat" hidden>اسم الصنف الجديد<input name="new_category" placeholder="مثال: التأمين، النقل، الاشتراكات…"></label>
       <div class="row">
         <label>يوم الدفع في الشهر<input name="due_day" type="number" min="1" max="31" required value="${esc(f?.due_day ?? preset?.[2] ?? 1)}"></label>
         <label>يُدفع عادةً<select name="paid_from">${Object.entries(FIXED_FROM_LABELS)
           .map(([k, v]) => `<option value="${k}" ${(f?.paid_from || 'cash') === k ? 'selected' : ''}>${v}</option>`)
           .join('')}</select></label>
       </div>
       <label>ملاحظات<input name="notes" value="${esc(f?.notes || '')}" placeholder="مثال: رقم العقد، اسم صاحب المحلّ…"></label>
       <p class="muted small">أجور الإطار الإداري والعاملين تُضاف من «الأجور ← الموارد البشرية الأخرى» وتظهر هنا وحدها.</p>`,
      async (d) => {
        if (d.category === '__new' && !String(d.new_category || '').trim()) throw new Error('اكتب اسم الصنف الجديد');
        if (f) await api('PUT', `/api/fixed-expenses/${f.id}`, d);
        else await api('POST', '/api/fixed-expenses', d);
        toast('تم الحفظ');
        load();
      }
    ) || bindNewCat();
  const bindNewCat = () =>
    $('#fx-cat')?.addEventListener('change', (e) => {
      $('#fx-newcat').hidden = e.target.value !== '__new';
      if (e.target.value === '__new') $('#fx-newcat input').focus();
    });
  // الأصناف: تسمية، حذف، إضافة (كلها ما عدا «أخرى»)
  const cats = () => {
    let list = data.category_list.map((c) => ({ ...c }));
    const used = (k) => data.items.filter((x) => x.category === k).length;
    const draw = () => {
      $('#cat-list').innerHTML = list
        .map((c, i) => `<li class="fxc-row"><span>${FIXED_ICON[c.key] || '🏷️'}</span>
            <input data-cat="${i}" value="${esc(c.label)}" aria-label="اسم الصنف" placeholder="اسم الصنف">
            ${c.key && used(c.key) ? `<small class="muted">${used(c.key)} بند</small>` : ''}
            <button type="button" class="link danger small" data-rm="${i}" aria-label="حذف">🗑</button></li>`)
        .join('') + '<li class="fxc-row fixed"><span>📌</span><b>أخرى</b><small class="muted">ثابت</small></li>';
      $('#cat-list').querySelectorAll('[data-cat]').forEach((x) => x.addEventListener('input', () => (list[Number(x.dataset.cat)].label = x.value)));
      $('#cat-list').querySelectorAll('[data-rm]').forEach((b) =>
        b.addEventListener('click', () => {
          const c = list[Number(b.dataset.rm)];
          if (c.key && used(c.key) && !confirmAction(`حذف «${c.label}»؟ بنوده (${used(c.key)}) تولّي «أخرى».`)) return;
          list.splice(Number(b.dataset.rm), 1);
          draw();
        })
      );
    };
    openModal(
      '🏷️ أصناف المصاريف القارّة',
      `<p class="muted small">بدّل الاسم مباشرة، احذف بـ🗑، أو زيد صنف جديد. الحذف ما يفسخش البنود: تولّي في «أخرى».</p>
       <ul class="cat-list" id="cat-list"></ul>
       <button type="button" class="btn ghost small" id="cat-add">+ صنف جديد</button>`,
      async () => {
        await api('PUT', '/api/fixed-expenses/categories', { categories: list });
        toast('تم حفظ الأصناف');
        load();
      }
    );
    draw();
    $('#cat-add').addEventListener('click', () => {
      list.push({ key: '', label: '' });
      draw();
      $('#cat-list').querySelector(`[data-cat="${list.length - 1}"]`).focus();
    });
  };
  const pay = (f) =>
    openModal(
      `💸 دفع: ${f.name}`,
      `<p class="muted">شهر <b>${esc(monthLabel(data.month))}</b> · الباقي <b>${fmtMoney(f.left)}</b></p>
       <div class="row">
         <label>المبلغ (د.ت)<input name="amount" inputmode="decimal" value="${esc(f.left)}"></label>
         <label>تاريخ الدفع<input type="date" name="date" value="${today()}"></label>
       </div>
       <label>من أين؟<select name="paid_from">${Object.entries(FIXED_FROM_LABELS)
         .map(([k, v]) => `<option value="${k}" ${f.paid_from === k ? 'selected' : ''}>${v}</option>`)
         .join('')}</select></label>
       <p class="muted small">يتسجّل وحدو في «المداخيل والمصاريف» كمصروف قارّ.</p>`,
      async (d) => {
        await api('POST', `/api/fixed-expenses/${f.id}/pay`, { ...d, month: data.month });
        toast('تم تسجيل الدفع');
        load();
      }
    );
  const load = async () => {
    data = await api('GET', '/api/fixed-expenses?month=' + month());
    if (!$('#fx-body')) return;
    const g = data.grand;
    const pct = g.total ? Math.round((g.paid / g.total) * 100) : 0;
    const byCat = Object.keys(data.categories).map((c) => [c, data.items.filter((x) => x.category === c)]).filter(([, l]) => l.length);
    const card = (f) => {
      const [cls, label] = FIXED_STATUS[f.status];
      return `<article class="fx-item ${cls}">
        <div class="fx-main"><b>${esc(f.name)}</b>
          <small>${f.status === 'paid' ? `دُفع ${fmtDate(f.paid_on)}` : `يحلّ ${fmtDate(f.due_date)}`} · ${esc(FIXED_FROM_LABELS[f.paid_from] || '')}</small>
          ${f.notes ? `<small class="muted">${esc(f.notes)}</small>` : ''}</div>
        <div class="fx-amt"><b>${fmtMoney(f.amount)}</b><span class="fx-st ${cls}">${label}</span>
          ${f.paid && f.left ? `<small>الباقي ${fmtMoney(f.left)}</small>` : ''}</div>
        <div class="fx-acts">
          ${f.left ? `<button class="btn small" data-pay="${f.id}">💸 دفع</button>` : ''}
          <button class="btn ghost small" data-edit="${f.id}" aria-label="تعديل">✎</button>
          <button class="btn ghost small danger" data-del="${f.id}" aria-label="حذف">🗑</button>
        </div>
      </article>`;
    };
    const staff = data.staff;
    $('#fx-body').innerHTML = `
      <div class="fb-kpis">
        <div class="fb-kpi"><span>مجموع القارّ · ${esc(monthLabel(data.month))}</span><b>${fmtMoney(g.total)}</b><small>${data.items.length + staff.people.length} بند</small></div>
        <div class="fb-kpi in"><span>المدفوع</span><b>${fmtMoney(g.paid)}</b><small>${pct}%</small></div>
        <div class="fb-kpi out"><span>الباقي للدفع</span><b>${fmtMoney(g.left)}</b><small>يُطرح من الربح المتوقّع</small></div>
      </div>
      <div class="fx-bar"><i style="width:${pct}%"></i></div>
      ${byCat
        .map(
          ([c, list]) => `<section class="card fx-sec"><div class="section-head"><h3>${FIXED_ICON[c]} ${esc(data.categories[c])}</h3>
            <span class="muted small">${fmtMoney(list.reduce((t, x) => t + x.amount, 0))} / شهر</span></div>
            <div class="fx-list">${list.map(card).join('')}</div></section>`
        )
        .join('')}
      <section class="card fx-sec"><div class="section-head"><h3>👥 أجور الإطار الإداري والعاملين</h3>
        <a class="btn ghost small" href="#/salaries">الدفع من «الأجور» ←</a></div>
        ${staff.people.length
          ? `<div class="fx-list">${staff.people
              .map((p) => {
                const left = Math.max(p.due - p.paid, 0);
                const cls = left ? (data.month < today().slice(0, 7) ? 'late' : 'soon') : 'ok';
                return `<article class="fx-item ${cls}"><div class="fx-main"><b>${esc(p.name)}</b><small>${esc(p.basis || '')}</small></div>
                  <div class="fx-amt"><b>${fmtMoney(p.due)}</b><span class="fx-st ${cls}">${left ? `الباقي ${fmtMoney(left)}` : '✓ مدفوع'}</span></div></article>`;
              })
              .join('')}</div>`
          : '<p class="muted">لا أحد مسجّل. زيد الإطار الإداري والعاملين من «الأجور ← الموارد البشرية الأخرى».</p>'}
      </section>
      <section class="card fx-sec fx-arrears" id="fx-arrears" hidden></section>
      <section class="card fx-sec" id="fx-sal"><div class="section-head"><h3>👩‍🏫 أجور المدرّسين والمؤطّرين المتوقّعة إلى آخر الشهر</h3>
        <a class="btn ghost small" href="#/salaries">الأجور ←</a></div><p class="muted">جاري الحساب…</p></section>
      ${data.items.length ? '' : `<section class="card"><h3>⚡ إضافة سريعة</h3><p class="muted small">اضغط على المصروف وكمّل المبلغ:</p>
        <div class="fx-presets">${FIXED_PRESETS.map((p, i) => `<button class="chip-btn" data-preset="${i}">${FIXED_ICON[p[0]]} ${esc(p[1])}</button>`).join('')}</div></section>`}`;
    const mo = data.month;
    api('GET', '/api/fixed-expenses/salaries?month=' + mo)
      .then((sal) => {
        const box = $('#fx-sal');
        if (!box || data.month !== mo) return;
        box.innerHTML = `<div class="section-head"><div><h3>👩‍🏫 أجور المدرّسين والمؤطّرين المتوقّعة إلى آخر الشهر</h3>
            <p class="muted small">كل الحصص المبرمجة، دون غيابات · المتوقّع ${fmtMoney(sal.expected)} · المدفوع ${fmtMoney(sal.paid)}</p></div>
            <b class="fx-sal-left">${sal.left ? `الباقي ${fmtMoney(sal.left)}` : '✓ مدفوعة'}</b></div>
          ${sal.groups
            .filter((g) => g.people.length)
            .map((g) => `<h4 class="fx-sub">${esc(g.label)} <span class="muted small">${fmtMoney(g.expected)}</span></h4>
              <div class="fx-list">${g.people
                .map((p) => {
                  const cls = p.left ? (data.month < today().slice(0, 7) ? 'late' : 'soon') : 'ok';
                  return `<a class="fx-item ${cls}" href="${esc(p.link)}"><div class="fx-main"><b>${esc(p.name)}</b><small>${esc(p.basis || '')}</small></div>
                    <div class="fx-amt"><b>${fmtMoney(p.expected)}</b><span class="fx-st ${cls}">${p.left ? `الباقي ${fmtMoney(p.left)}` : '✓ مدفوع'}</span></div></a>`;
                })
                .join('')}</div>`)
            .join('') || '<p class="muted">لا أجور هذا الشهر.</p>'}`;
        // المجموع الكبير يشمل أجور المدرّسين
        const kp = $('#fx-body .fb-kpis');
        if (kp) kp.insertAdjacentHTML('afterend', `<p class="fx-grand">🧾 كل ما يُدفع هذا الشهر (قارّ + كل الأجور): <b>${fmtMoney(data.grand.total + sal.expected)}</b> · الباقي <b class="out">${fmtMoney(data.grand.left + sal.left)}</b></p>`);
      })
      .catch(() => $('#fx-sal') && ($('#fx-sal').hidden = true));
    loadArrears();
    const find = (id) => data.items.find((x) => x.id === Number(id));
    el.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', () => pay(find(b.dataset.pay))));
    el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => form(find(b.dataset.edit))));
    el.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => form(null, FIXED_PRESETS[Number(b.dataset.preset)])));
    el.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const f = find(b.dataset.del);
        if (!confirmAction(`حذف «${f.name}» من المصاريف القارّة؟\nالدفعات السابقة تبقى مسجّلة.`)) return;
        await api('DELETE', `/api/fixed-expenses/${f.id}`);
        toast('تم الحذف');
        load();
      })
    );
  };
  // مستحقات المدرّسين المتخلّدة بذمّة الإدارة (أشهر سابقة لم تُخلَّص)
  const loadArrears = () =>
    api('GET', '/api/teacher-arrears')
      .then((ar) => {
        const box = $('#fx-arrears');
        if (!box) return;
        box.hidden = false;
        box.innerHTML = `<div class="section-head"><div><h3>🧾 مستحقات المدرّسين المتخلّدة بذمّة الإدارة</h3>
            <p class="muted small">أشهر سابقة لم تُخلَّص كاملًا (مثلًا سبتمبر وأكتوبر قبل استعمال التطبيقة). تُطرح من الربح المتوقّع حتى تُدفع.</p></div>
            <div><b class="fx-sal-left">${ar.total ? `المجموع ${fmtMoney(ar.total)}` : '✓ لا شيء'}</b> <button class="btn small" id="ar-add">+ مستحق سابق</button></div></div>
          ${ar.items.length
            ? `<div class="fx-list">${ar.items
                .map((x, i) => `<article class="fx-item late"><div class="fx-main"><b>${esc(x.teacher_name)}</b>
                    <small>${esc(monthLabel(x.month))} · المستحق ${fmtMoney(x.due)}${x.paid ? ` · دُفع ${fmtMoney(x.paid)}` : ''}</small></div>
                  <div class="fx-amt"><b>${fmtMoney(x.remaining)}</b><span class="fx-st late">متخلّد</span></div>
                  <div class="fx-acts"><button class="btn small" data-ar-pay="${i}">💸 خلاص</button><a class="btn ghost small" href="#/payroll/${x.teacher_id}" data-ar-open="${x.month}">التفاصيل</a></div></article>`)
                .join('')}</div>`
            : '<p class="muted">لا توجد مستحقات سابقة غير مدفوعة.</p>'}`;
        $('#ar-add').addEventListener('click', () => pastDueForm(null, loadArrears));
        box.querySelectorAll('[data-ar-open]').forEach((a) => a.addEventListener('click', () => sessionStorage.setItem('payMonth', a.dataset.arOpen)));
        box.querySelectorAll('[data-ar-pay]').forEach((b) =>
          b.addEventListener('click', () => {
            const x = ar.items[Number(b.dataset.arPay)];
            openModal(
              `💸 خلاص ${x.teacher_name} — ${monthLabel(x.month)}`,
              `<p class="muted">الباقي <b>${fmtMoney(x.remaining)}</b></p>
               <div class="row"><label>المبلغ (د.ت)<input name="amount" inputmode="decimal" value="${esc(x.remaining)}"></label>
                 <label>تاريخ الدفع<input type="date" name="paid_on" value="${today()}"></label></div>
               <label>ملاحظة<input name="note" placeholder="اختياري"></label>`,
              async (d) => {
                const amount = Number(String(d.amount).replace(',', '.'));
                await api('POST', `/api/payroll/${x.teacher_id}/payments`, { month: x.month, amount: d.amount, paid_on: d.paid_on, note: d.note, kind: amount + 0.0005 >= x.remaining ? 'full' : 'advance' });
                toast('تم تسجيل الخلاص');
                load();
              }
            );
          })
        );
      })
      .catch(() => {});
  $('#fx-add').addEventListener('click', () => form(null));
  $('#fx-cats').addEventListener('click', () => data && cats());
  bindMonth('fx-month', load);
  await load();
}


// ---------- مستحق سابق لمدرّس (أشهر قبل استعمال التطبيقة) ----------
// teacher: {id, full_name} أو null (يُختار من القائمة)
async function pastDueForm(teacher, done, presetMonth) {
  const teachers = teacher ? [teacher] : (await api('GET', '/api/users?role=teacher')).users.filter((t) => !t.program_staff);
  const cur = today().slice(0, 7);
  const prev = (() => { const [y, m] = cur.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; })();
  openModal(
    '🧾 مستحق سابق لمدرّس',
    `<p class="muted small">للأشهر اللي التطبيقة ما حسبتش فيها الساعات (سبتمبر، أكتوبر…). يتزاد لمستحق ذاك الشهر، ويبقى متخلّد بذمّة الإدارة حتى يتخلّص.</p>
     <div class="row">
       <label>المدرّس<select name="teacher_id" id="pd-t" ${teacher ? 'disabled' : ''}>${teachers.map((t) => `<option value="${t.id}">${esc(t.full_name)}</option>`).join('')}</select></label>
       <label>الشهر<input type="month" name="month" id="pd-m" max="${cur}" value="${presetMonth || prev}" required></label>
     </div>
     <div class="row">
       <label>المبلغ (د.ت)<input name="amount" inputmode="decimal" placeholder="مثال: 240"></label>
       <label>أو عدد الساعات<input name="hours" inputmode="decimal" placeholder="× معلوم الساعة"></label>
     </div>
     <label>ملاحظة<input name="note" placeholder="مثال: ساعات سبتمبر قبل التطبيقة"></label>
     <p class="pd-info muted small" id="pd-info"></p>`,
    async (d) => {
      const tid = teacher ? teacher.id : Number(d.teacher_id);
      await api('POST', `/api/payroll/${tid}/past-dues`, { month: d.month, amount: d.amount, hours: d.hours, note: d.note });
      toast('تمّت إضافة المستحق ✓');
      done?.();
    }
  );
  // ما سُجّل لهذا الشهر: المستحق الحالي والمدفوع (المبلغ الجديد يُضاف للمستحق)
  const info = async () => {
    const tid = teacher ? teacher.id : Number($('#pd-t').value);
    const m = $('#pd-m').value;
    if (!tid || !m) return;
    try {
      const r = await api('GET', `/api/payroll/${tid}?month=${m}`);
      $('#pd-info').innerHTML = `مسجّل حاليًا لـ${esc(monthLabel(m))}: المستحق <b>${fmtMoney(r.due)}</b> · المدفوع <b>${fmtMoney(r.paid)}</b>${r.hourly_rate ? ` · معلوم الساعة ${fmtMoney(r.hourly_rate)}` : ''}.<br>المبلغ اللي تكتبو <b>يتزاد</b> على المستحق المسجّل، والدفعات تتنقص من المجموع.`;
    } catch {}
  };
  $('#pd-t')?.addEventListener('change', info);
  $('#pd-m').addEventListener('change', info);
  info();
}
