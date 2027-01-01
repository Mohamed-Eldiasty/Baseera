/* Baseera: connects the existing contact form in index.html (#f-name, #f-phone, #f-units, #f-type, #f-msg) to /api/lead */
(function () {
  const WHATSAPP = '966556192129'; // company WhatsApp for quote requests: digits with country code (same number as CONFIG.whatsapp in index.html)
  const name = document.getElementById('f-name'); if (!name) return;
  const form = name.closest('form'); if (!form) return;
  const val = id => (document.getElementById(id)?.value || '').trim();
  let msg = document.getElementById('f-msgout') || form.querySelector('.bsr-msg');
  if (!msg) { msg = document.createElement('p'); msg.className = 'bsr-msg'; msg.setAttribute('aria-live', 'polite'); msg.style.fontWeight = 'bold'; form.appendChild(msg); }
  form.addEventListener('submit', async e => {
    e.preventDefault(); e.stopImmediatePropagation();
    const kind = val('f-type');
    const d = { type: kind === 'support' ? 'support' : 'demo', name: val('f-name'), phone: val('f-phone'), company: val('f-company'), units: val('f-units'), fleetType: kind,
      package: val('f-pkg'), preferredDate: val('f-date'), message: val('f-msg'), page: location.pathname };
    const ar = document.documentElement.lang !== 'en';
    if (!d.name || !/^(\+?966|0)?5\d{8}$/.test(d.phone.replace(/[\s-]/g, ''))) {
      msg.style.color = '#c62828'; msg.textContent = ar ? 'أدخل الاسم ورقم جوال سعودي صحيح (05XXXXXXXX)' : 'Enter your name and a valid Saudi mobile (05XXXXXXXX)'; return; }
    const btn = form.querySelector('[type=submit],button'); if (btn) btn.disabled = true;
    msg.style.color = ''; msg.textContent = ar ? 'جارِ الإرسال…' : 'Sending…';
    // The request always goes to the company WhatsApp as well, saved or not, so it reaches the team even when no
    // WhatsApp/Telegram alert is configured on the server. The tab is opened now, while the click still counts,
    // because browsers block windows opened after waiting for the server.
    const tab = window.open('', '_blank'); if (tab) tab.opener = null;
    const toWhatsApp = ref => {
      const text = ['Trackstations ' + (kind || 'demo') + ' request' + (ref ? ' ' + ref : ''), 'Name: ' + d.name, 'Preferred date: ' + (d.preferredDate || '-'), 'Mobile: ' + d.phone,
        'Company: ' + (d.company || '-'), 'Units: ' + (d.units || '-'), 'Package: ' + (d.package || '-'), 'Details:', d.message].join('\n');
      const url = 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(text);
      if (tab && !tab.closed) tab.location.href = url; else location.href = url;
    };
    try {
      const r = await fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      form.reset(); msg.style.color = '#1f8a4c';
      msg.textContent = ar ? '✅ تم حفظ طلبك برقم ' + j.id + '. فتحنا واتساب برسالة فيها الطلب، اضغط إرسال هناك عشان يوصلنا أسرع.'
        : '✅ Request saved, ref ' + j.id + '. WhatsApp opened with your request: press send there so it reaches us sooner.';
      toWhatsApp(j.id);
    } catch {
      // Not saved: WhatsApp is the only way the request reaches the company
      msg.style.color = '#1f8a4c';
      msg.textContent = ar ? 'فتحنا واتساب برسالة فيها طلبك. اضغط إرسال هناك عشان يوصلنا.' : 'WhatsApp opened with your request. Press send there so it reaches us.';
      toWhatsApp('');
    }
    finally { if (btn) btn.disabled = false; }
  }, true);
})();
