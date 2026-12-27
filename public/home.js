'use strict';
// الصفحة الرئيسية لكل دور: المعلم (تلاميذه، ملاحظاته، غياباته، أجرته) والولي (الملاحظات، الدفعات، الغيابات)
// الإدارة: viewHome في business.js

const NOTE_KIND = { level: 'المستوى', behavior: 'السلوك', general: 'عامة', content: 'متابعة المحتوى' };

function noteBadges(n) {
  const lv = n.rating ? `<span class="badge ${n.rating}">${n.category === 'behavior' ? BEHAVIOR_WORDS[n.rating] : LEVEL_WORDS[n.rating]}</span>` : '';
  const bh = n.behavior ? `<span class="badge ${n.behavior}">السلوك: ${BEHAVIOR_WORDS[n.behavior]}</span>` : '';
  return `<span class="badge ${n.category}">${NOTE_KIND[n.category] || ''}</span> ${lv} ${bh}`;
}

async function viewTeacherHome(el) {
  const h = await api('GET', '/api/home/teacher');
  const p = h.pay;
  const now = nowMin();
  const slots = [...h.today].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const cur = slots.find((s) => timeMin(s.start_time) <= now && now < timeMin(s.end_time));
  const next = slots.find((s) => timeMin(s.start_time) > now);
  const lvl = (s) => `${esc(levelLabel(s.level))}${s.group_name ? ` · فوج ${esc(s.group_name)}` : ''}`;
  const focus = cur
    ? `<section class="td-now live"><span class="td-pill">الآن</span><div><h2>${esc(cur.subject_name || 'حصّة')} · ${lvl(cur)}</h2>
        <p>${esc(cur.start_time)} – ${esc(cur.end_time)} · باقي ${timeMin(cur.end_time) - now} دقيقة</p></div>
        <a class="btn td-primary" href="#/attendance">تسجيل الغيابات</a></section>`
    : next
    ? `<section class="td-now"><span class="td-pill">الحصّة القادمة</span><div><h2>${esc(next.subject_name || 'حصّة')} · ${lvl(next)}</h2>
        <p>${esc(next.start_time)} – ${esc(next.end_time)} · ${inMinutes(timeMin(next.start_time) - now)}</p></div>
        <a class="btn ghost" href="#/timetable">جدولي</a></section>`
    : `<section class="td-now calm"><span class="td-pill">اليوم</span><div><h2>${slots.length ? 'كمّلت حصص اليوم 👏' : 'لا حصص لك اليوم'}</h2>
        <p>${slots.length ? 'تنجم تكتب ملاحظات التلاميذ من «بطاقات التقييم».' : 'نهار مريڨل!'}</p></div><a class="btn ghost" href="#/evaluations">بطاقات التقييم</a></section>`;
  const feed = [
    ...h.notes.map((n) => ({ d: n.date, ic: 'note', tone: 'note', t: `ملاحظة لـ ${n.student_name}`, s: `${n.subject_name || ''}${n.content ? ` · ${n.content}` : ''}`, h: `#/students/${n.student_id}` })),
    ...h.absences.map((a) => ({ d: a.date, ic: 'absent', tone: 'abs', t: `غياب ${a.student_name}`, s: `${a.subject_name || ''}${a.justified ? ' · مبرّر' : ''}`, h: `#/students/${a.student_id}` })),
  ].sort((a, b) => String(b.d).localeCompare(String(a.d))).slice(0, 6);
  el.innerHTML = `
    ${todayHead(slots.length ? `عندك <b>${slots.length}</b> ${slots.length === 1 ? 'حصّة' : 'حصص'} اليوم.` : '')}
    <div id="td-prof"></div>
    ${focus}
    <div class="td-stats three">
      ${tdStat('#/students', h.students, 'تلميذ')}
      ${tdStat('#/my-pay', fmtHours(p.hours_done), 'هذا الشهر', '', p.hours_planned ? `+ ${fmtHours(p.hours_planned)} مبرمجة` : esc(monthLabel(h.month)))}
      ${tdStat('#/my-pay', fmtMoney(Math.max(p.remaining, 0)), 'باقي من أجرتي', p.remaining > 0 ? 'warn' : 'good', `المستحق ${fmtMoney(p.due)} · قبضت ${fmtMoney(p.paid)}`)}
    </div>
    <div class="td-grid">
      <section class="td-card"><div class="td-card-h"><h2>حصص اليوم</h2><a class="td-more" href="#/timetable">جدولي</a></div>
        ${slots.length ? `<ol class="td-time">${slots.map((s) => {
          const st = timeMin(s.end_time) <= now ? 'done' : s === cur ? 'now' : '';
          return `<li class="${st}"><time>${esc(s.start_time)}</time><div><b>${esc(s.subject_name || '')}</b><small>${lvl(s)} · حتى ${esc(s.end_time)}</small></div>${st === 'done' ? `<span class="td-ok">${tdIcon('check')}</span>` : ''}</li>`;
  api('GET', '/api/me/profile').then(({ profile: p }) => {
    if (p.cin && p.birth_date && $('#td-prof')) return;
    $('#td-prof') && ($('#td-prof').innerHTML = `<a class="td-nudge" href="#/account"><b>كمّل معطياتك</b><span>بطاقة التعريف وتاريخ الولادة ناقصين. تعمّرهم في دقيقة من «حسابي».</span>${tdIcon('arrow')}</a>`);
  }).catch(() => {});
        }).join('')}</ol>` : '<p class="td-empty">لا حصص اليوم.</p>'}</section>
      <section class="td-card"><div class="td-card-h"><h2>آخر نشاطي</h2><a class="td-more" href="#/evaluations">الملاحظات</a></div>
        ${feed.length ? `<ul class="td-feed">${feed.map((f) => `<li><a href="${f.h}"><span class="td-fi ${f.tone}">${tdIcon(f.ic)}</span>
          <span class="td-tx"><b>${esc(f.t)}</b><small>${esc(f.s)}</small></span><time>${shortDate(f.d)}</time></a></li>`).join('')}</ul>`
          : '<p class="td-empty">ما كتبت حتى ملاحظة بعد. افتح «بطاقات التقييم».</p>'}</section>
    </div>
    <nav class="td-chips"><a href="#/attendance">${tdIcon('check')} الغيابات</a><a href="#/evaluations">${tdIcon('star')} بطاقات التقييم</a><a href="#/students">${tdIcon('user')} تلاميذي</a><a href="#/messages">${tdIcon('note')} الرسائل</a></nav>`;
}

async function viewParentHome(el) {
  const h = await api('GET', '/api/home/parent');
  const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const fresh = h.payments.filter((x) => x.paid_on >= since);
  const last = fresh[0];
  const stay = (() => {
    const st = state.user.stay_enabled;
    if (!st) return '';
    const mine = (st.bookings || []).filter((b) => b.status !== 'cancelled');
    const sub = mine.length
      ? mine.map((b) => `غرفتك: <b>${esc(b.room)}</b>${b.status === 'pending' ? ' · في انتظار التأكيد' : b.total == null ? '' : b.remaining > 0 ? ` · الباقي <b>${fmtMoney(b.remaining)}</b>` : ' · خالص'}`).join('<br>')
      : 'الحجز مفتوح: تصفّح الغرف واحجز';
    return `<a class="td-banner stay" href="#/stay"><span class="td-bi">🏨</span><span class="td-tx"><b>${esc(st.title || 'الملتقى العائلي')}</b><small>${sub}</small></span><span class="td-go">${tdIcon('arrow')}</span></a>`;
  })();
  const kid = (s) => `<a class="td-kid" href="${s.link}">
      ${s.type === 'student' ? avatar(s, 'md') : avatar({ full_name: s.full_name }, 'md')}
      <span class="td-tx"><b>${esc(s.full_name)}</b><small>${[s.level && levelLabel(s.level), s.program && (s.program.class_name || 'البرنامج التربوي')].filter(Boolean).map(esc).join(' · ')}</small></span>
      <span class="td-kid-st">${s.balance > 0 ? `<em class="owe">${fmtMoney(s.balance)}</em>` : '<em class="ok">خالص</em>'}
        <small>${s.absence_count} غياب · ${s.note_count} ملاحظة</small></span></a>`;
  const feed = [
    ...h.notes.map((n) => ({ d: n.date, ic: 'note', tone: 'note', t: `ملاحظة على ${n.child}`, s: `${n.from || ''}${n.content ? ` · ${n.content}` : ''}`, h: n.link, audio: n.audio_id ? voicePlayer(n.audio_id, n.audio_seconds) : '' })),
    ...h.absences.map((a) => ({ d: a.date, ic: 'absent', tone: 'abs', t: `غياب ${a.child}`, s: `${a.subject_name || ''}${a.justified ? ' · مبرّر' : ''}` })),
    ...h.payments.map((x) => ({ d: x.paid_on, ic: 'receipt', tone: 'pay', t: `خلاص ${fmtMoney(x.amount)} · ${x.child}`, s: `${x.program}${x.month ? ` · ${monthLabel(x.month)}` : ''} · وصل ${x.receipt_no ?? ''}`, h: `#/receipt/${x.kind}/${x.id}` })),
  ].sort((a, b) => String(b.d).localeCompare(String(a.d)));
  let shown = 6;
  el.innerHTML = `
    ${todayHead(h.kids.length ? 'كل أخبار أبنائك في مكان واحد.' : '')}
    ${h.balance > 0 ? `<a class="td-banner due" href="#/my-receipts"><span class="td-bi">${tdIcon('receipt')}</span><span class="td-tx"><b>الباقي للخلاص: ${fmtMoney(h.balance)}</b><small>تنجم تخلّص في المركز، والوصل يوصلك هنا.</small></span><span class="td-go">${tdIcon('arrow')}</span></a>` : ''}
    ${last ? `<a class="td-banner fresh" href="#/receipt/${last.kind}/${last.id}"><span class="td-bi">${tdIcon('check')}</span><span class="td-tx"><b>وصل خلاص جديد · رقم ${last.receipt_no ?? ''}</b>
      <small>${esc(last.child)} · ${fmtMoney(fresh.filter((x) => x.receipt_no === last.receipt_no).reduce((t, x) => t + x.amount, 0))} · ${fmtDate(last.paid_on)}</small></span><span class="td-go">${tdIcon('arrow')}</span></a>` : ''}
    ${stay}
    <section class="td-card"><div class="td-card-h"><h2>أبنائي</h2></div>
      ${h.kids.length ? `<div class="td-kids">${h.kids.map(kid).join('')}</div>` : '<p class="td-empty">لم يتم ربط أي ابن بحسابك بعد. اتصل بالإدارة.</p>'}</section>
    <section class="td-card"><div class="td-card-h"><h2>آخر الأخبار</h2><a class="td-more" href="#/my-receipts">الوصولات</a></div>
      <div id="td-feed"></div></section>
    <nav class="td-chips"><a href="#/messages">${tdIcon('note')} مراسلة الأساتذة والإدارة</a><a href="#/timetable">${tdIcon('clock')} جدول الأوقات</a><a href="#/my-receipts">${tdIcon('receipt')} الوصولات</a></nav>`;
  const draw = () => {
    const list = feed.slice(0, shown);
    $('#td-feed').innerHTML = list.length
      ? `<ul class="td-feed">${list.map((f) => `<li>${f.h ? `<a href="${f.h}">` : '<div class="td-row">'}<span class="td-fi ${f.tone}">${tdIcon(f.ic)}</span>
          <span class="td-tx"><b>${esc(f.t)}</b><small>${esc(f.s)}</small></span><time>${shortDate(f.d)}</time>${f.h ? '</a>' : '</div>'}${f.audio ? `<div class="td-audio">${f.audio}</div>` : ''}</li>`).join('')}</ul>
        ${feed.length > shown ? '<button type="button" class="td-load" id="td-more">عرض المزيد</button>' : ''}`
      : '<p class="td-empty">ما فمّا حتى خبر بعد.</p>';
    $('#td-more')?.addEventListener('click', () => ((shown += 8), draw()));
  };
  draw();
}

// ======================================================================
// 🏠 «اليوم»: لغة تصميم موحّدة للصفحات الرئيسية
// تحيّة قصيرة ← ما يحتاج تدخّلك الآن ← تفاصيل اليوم ← اختصاراتك
// ======================================================================
const TD_SVG = {
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  dot: '<circle cx="12" cy="12" r="4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  arrow: '<path d="m15 18-6-6 6-6"/>',
  in: '<path d="M12 4v12M6 10l6 6 6-6"/>',
  out: '<path d="M12 20V8M6 14l6-6 6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  note: '<path d="M4 4h16v12H8l-4 4z"/><path d="M8 9h8M8 12h5"/>',
  receipt: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  absent: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
};
const tdIcon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TD_SVG[k] || TD_SVG.dot}</svg>`;
const firstName = () => {
  const f = String(state.user?.full_name || '').replace(/^(أ|ا)\.\s*/, '').split(/\s+/)[0] || '';
  return /^(الإدارة|الادارة|admin|المدير)$/i.test(f) ? '' : f;
};
// تاريخ قصير: 15/12 في السنة الحالية
const shortDate = (d) => (String(d).slice(0, 4) === today().slice(0, 4) ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}` : fmtDate(d));
function todayHead(sub, actions = '') {
  const h = new Date().getHours();
  const hello = h < 12 ? 'صباح الخير' : h < 18 ? 'السلام عليكم' : 'مساء الخير';
  const day = new Date().toLocaleDateString('ar-TN', { weekday: 'long', day: 'numeric', month: 'long' });
  return `<header class="td-head"><div><small>${esc(day)}</small><h1>${hello}${firstName() ? `، ${esc(firstName())}` : ''}</h1>${sub ? `<p>${sub}</p>` : ''}</div>
    ${actions ? `<div class="td-acts">${actions}</div>` : ''}</header>`;
}
// رقم يهزّ لصفحتو، كان الحساب عندو صلاحية عليها؛ وإلا يطلع رقم برك
const tdStat = (href, val, label, tone = '', sub = '') => {
  const tag = navAllowed(href.split('?')[0]) ? 'a' : 'div';
  return `<${tag} class="td-stat ${tone}"${tag === 'a' ? ` href="${href}"` : ''}><b>${val}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</${tag}>`;
};
const stripEmoji = (t) => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '');
const timeMin = (t) => { const [a, b] = String(t || '0:0').split(':').map(Number); return a * 60 + b; };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
function inMinutes(m) {
  if (m < 60) return `بعد ${m} دقيقة`;
  const h = Math.floor(m / 60), r = m % 60;
  return `بعد ${h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${h} ساعات`}${r ? ` و${r} دقيقة` : ''}`;
}

// اختصارات تتعلّم: الصفحات التي تفتحها أكثر تظهر أوّلًا (تُحفظ في المتصفّح فقط)
function homeTrack(hash) {
  if (state.user?.role !== 'admin' || !hash || /^#\/(home|login|$)/.test(hash) || /\/\d+/.test(hash)) return;
  const v = JSON.parse(localStorage.getItem('homeVisits') || '{}');
  const h = HUB_ALIAS[hash] && !hash.startsWith('#/h/') ? hash : hash;
  v[h] = (v[h] || 0) + 1;
  localStorage.setItem('homeVisits', JSON.stringify(v));
}
function homeShortcuts() {
  const pages = gsPages();
  const byHref = new Map(pages.map((p) => [p.h, p]));
  const v = JSON.parse(localStorage.getItem('homeVisits') || '{}');
  const learned = Object.entries(v).sort((a, b) => b[1] - a[1]).map(([h]) => byHref.get(h)).filter(Boolean);
  const defaults = ['#/attendance', '#/students', '#/debts', '#/cash', '#/timetable', '#/send', '#/program', '#/salaries'].map((h) => byHref.get(h)).filter(Boolean);
  return [...new Map([...learned, ...defaults].map((p) => [p.h, p])).values()].filter((p) => navAllowed(p.h) && hubSubAllowed(p.h)).slice(0, 6);
}

// 💼 هالشهر: قدّاش باقي نخلّصو (الأجور الكل، المصاريف القارّة، المتخلّد القديم) والربح المنتظر
async function monthLeftCard(box) {
  if (!box) return;
  box.innerHTML = '<section class="td-card ml-card"><div class="sk-line"></div><div class="sk-line"></div></section>';
  let f;
  try { f = await api('GET', '/api/board/forecast'); } catch { box.innerHTML = ''; return; }
  if (!box.isConnected) return;
  const left = (f.salaries_left || 0) + (f.fixed_left || 0) + (f.arrears_left || 0);
  const row = (label, v, href, sub = '') => {
    const tag = href && navAllowed(href) ? 'a' : 'div';
    return `<${tag} class="ml-row"${tag === 'a' ? ` href="${href}"` : ''}><span>${label}${sub ? `<small>${sub}</small>` : ''}</span><b class="${v > 0 ? 'due' : 'ok'}">${v > 0 ? fmtMoney(v) : 'خالص'}</b></${tag}>`;
  };
  box.innerHTML = `<section class="td-card ml-card">
    <div class="td-card-h"><h2>${esc(monthLabel(f.month))}: قدّاش باقي؟</h2><small class="muted">يتحدّث مع كل خلاص</small></div>
    <div class="ml-grid">
      <div class="ml-list">
        ${(f.salaries || []).map((g) => row(`أجور ${esc(g.label)}`, g.left, '#/salaries', g.expected ? `من ${fmtMoney(g.expected)}` : '')).join('')}
        ${f.arrears_left ? row('متخلّد المدرّسين من الأشهر اللي فاتت', f.arrears_left, '#/salaries') : ''}
        ${row('المصاريف القارّة', f.fixed_left, '#/fixed', (f.fixed_items || []).slice(0, 3).map((x) => esc(x.name)).join('، '))}
        <div class="ml-row total"><span>الجملة الباقية للخلاص</span><b>${fmtMoney(left)}</b></div>
      </div>
      <div class="ml-res">
        <div><small>الصافي توّا</small><b class="${f.net_now < 0 ? 'neg' : 'pos'}">${f.net_now < 0 ? '− ' : ''}${fmtMoney(Math.abs(f.net_now))}</b><i>داخل ${fmtMoney(f.income)} · خارج ${fmtMoney(f.expense)}</i></div>
        <div class="big"><small>${f.net_expected < 0 ? 'الخسارة المنتظرة آخر الشهر' : 'الربح المنتظر آخر الشهر'}</small><b class="${f.net_expected < 0 ? 'neg' : 'pos'}">${fmtMoney(Math.abs(f.net_expected))}</b><i>الصافي توّا − اللي باقي نخلّصوه</i></div>
      </div>
    </div></section>`;
}

async function viewHome(el) {
  // الشريك (اطّلاع، بلا التلاميذ): الرئيسية متاعو هي الملخّص العام
  if (!can('school') && can('partners')) return viewPartnerSummary(el);
  const canMoney = can('cash') || can('stats') || can('expenses');
  el.innerHTML = `
    ${todayHead('هذا المطلوب منك اليوم في المركز.')}
    <div class="td-stats" id="td-stats">${canMoney ? '<div class="td-stat sk"></div>'.repeat(4) : ''}</div>
    ${can('stats') ? '<div id="td-month"></div>' : ''}
    <div class="td-grid">
      ${can('school') ? `<section class="td-card"><div class="td-card-h"><h2>المطلوب اليوم</h2>${navAllowed('#/alerts') ? '<a href="#/alerts" class="td-more">الكل</a>' : ''}</div><div id="td-alerts"><div class="sk-line"></div><div class="sk-line"></div></div></section>` : ''}
      <section class="td-card"><div class="td-card-h"><h2>اختصاراتك</h2><small class="muted">تتعلّم من استعمالك</small></div>
        <div class="td-short">${homeShortcuts().map((p) => { let [g, l] = p.t.includes(' · ') ? p.t.split(' · ') : [p.s, p.t];
          if (/^(الدعم|التربوي|الكل|القائمة|العامّة|كل .+|.*\(.+\))$/.test(l)) [g, l] = [l, g];
          return `<a href="${p.h}" class="td-btn" role="button"><span><b>${esc(l)}</b><small>${esc(g || p.s || '')}</small></span>${tdIcon('arrow')}</a>`; }).join('')}</div></section>
    </div>
    ${state.user.super_admin ? '<p class="td-foot"><a href="#/try" id="td-try">👁 تجربة الواجهة كمعلّم أو وليّ</a></p><div id="home-db"></div>' : ''}`;
  $('#td-try')?.addEventListener('click', (e) => { e.preventDefault(); tryAsModal(); });
  monthLeftCard($('#td-month'));
  const day = today();
  // أرقام اليوم
  Promise.all([
    canMoney ? api('GET', '/api/board/today').catch(() => null) : null,
    can('school') ? api('GET', '/api/teacher-attendance?date=' + day).catch(() => null) : null,
  ]).then(([t, ta]) => {
    if (!$('#td-stats')) return;
    const sum = (l) => (l || []).reduce((a, x) => a + (x.amount || 0), 0);
    const inc = sum(t?.finance?.income), out = sum(t?.finance?.expense);
    const sessions = (ta?.sessions?.length || 0) + (ta?.staff || []).reduce((a, s) => a + s.slots.length, 0);
    const absentT = (ta?.sessions || []).filter((x) => x.absent).length + (ta?.staff || []).filter((x) => x.absent).length;
    $('#td-stats').innerHTML = [
      t?.finance && tdStat('#/cash', fmtMoney(inc), 'دخل اليوم', 'good', `${t.finance.income.length} عملية`),
      t?.finance && tdStat('#/cash', fmtMoney(out), 'خرج اليوم', 'bad', `${t.finance.expense.length} عملية`),
      ta && tdStat('#/schedule', sessions, 'حصّة اليوم', '', ta.pause ? `⏸ ${esc(ta.pause)}` : absentT ? `${absentT} غياب في الفريق` : 'الفريق حاضر'),
      t && tdStat('#/attendance', (t.absences || []).length, 'غياب تلاميذ اليوم', (t.absences || []).length ? 'warn' : '', `${(t.notes || []).length} ملاحظة جديدة`),
    ].filter(Boolean).join('');
  });
  // ما يحتاج تدخّلك: من التنبيهات (العاجل أوّلًا)
  if (can('school')) api('GET', '/api/alerts').then(({ alerts }) => {
    if (!$('#td-alerts')) return;
    const rank = { urgent: 0, warning: 1, info: 2 };
    const list = alerts.filter((a) => a.level !== 'info').sort((a, b) => rank[a.level] - rank[b.level]).slice(0, 6);
    $('#td-alerts').innerHTML = list.length
      ? `<ul class="td-list">${list.map((a) => `<li><a href="${a.link || '#/alerts'}" class="td-item ${a.level}">
          <span class="td-ic">${tdIcon(a.level === 'urgent' ? 'alert' : 'clock')}</span>
          <span class="td-tx"><b>${esc(stripEmoji(a.text))}</b>${a.items?.length ? `<small>${esc(a.items.slice(0, 2).join(' · '))}${a.items.length > 2 ? ` +${a.items.length - 2}` : ''}</small>` : ''}</span>
          <span class="td-go">${tdIcon('arrow')}</span></a></li>`).join('')}</ul>`
      : `<div class="td-zero"><span>${tdIcon('check')}</span><b>كل شيء تحت السيطرة</b><small>لا شيء عاجل اليوم.</small></div>`;
  }).catch(() => $('#td-alerts') && ($('#td-alerts').innerHTML = '<p class="muted small">تعذّر التحميل.</p>'));
  // نقل المعطيات إلى Supabase (يظهر فقط إن كانت قاعدة Supabase فارغة والقديمة فيها معطيات)
  if (state.user.super_admin)
    api('GET', '/api/admin/db-status').then((db) => {
      if (!$('#home-db') || !db.migration_available || db.target_rows > 0 || !db.source_rows) return;
      $('#home-db').innerHTML = `<div class="card alert-card"><b>🔄 قاعدة Supabase فارغة.</b> <button class="btn" id="db-migrate">نقل كل المعطيات إلى Supabase</button></div>`;
      $('#db-migrate').addEventListener('click', async (e) => {
        if (!confirmAction('نقل كل المعطيات من قاعدة Netlify إلى Supabase؟')) return;
        e.target.disabled = true;
        try { await api('POST', '/api/admin/migrate-db', {}); location.reload(); } catch (err) { toast(err.message, true); e.target.disabled = false; }
      });
    }).catch(() => {});
}
