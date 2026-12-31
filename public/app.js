// Auswahlfelder wirken sofort; leere Felder bleiben aus der Adresse draussen.
const form = document.getElementById('filters');
if (form) {
  form.addEventListener('submit', () => { for (const el of form.elements) if (el.name && !el.value) el.disabled = true; });
  window.addEventListener('pageshow', () => { for (const el of form.elements) el.disabled = false; });
  form.addEventListener('change', (e) => { if (e.target.matches('select, [type=checkbox]') && !e.target.closest('.pop')) {
    // Wechsel zwischen Absender und Domains ohne Zahl: die vorgeschlagene Zahl nehmen
    if (e.target.name === 'group' && !form.elements.many.value) form.elements.many.value = form.elements.many.placeholder;
    form.requestSubmit();
  } });
  // Aufklappfelder: immer nur eins offen, Klick daneben oder Esc schliesst
  const pops = [...form.querySelectorAll('.pop')];
  document.addEventListener('click', (e) => { for (const p of pops) if (p.open && !p.contains(e.target)) p.open = false; });
  form.addEventListener('keydown', (e) => { const p = pops.find((x) => x.open); if (e.key === 'Escape' && p) { p.open = false; p.querySelector('summary').focus(); } });
}

const viewer = document.getElementById('viewer');
if (viewer) {
  const $ = (id) => document.getElementById(id);
  // Zwei Reihen zum Blaettern: Anhaenge und Mails
  const files = [...document.querySelectorAll('a.preview')], mails = [...document.querySelectorAll('a.openmail')]; let list = files, at = 0;
  // replace() statt src: sonst landet jede Vorschau im Verlauf und "Zurueck" blaettert durch alte PDFs
  const frame = (url) => $('vframe').contentWindow.location.replace(url);
  const show = (i) => {
    if (i < 0 || i >= list.length) return;
    at = i; const a = list[i], image = a.dataset.kind === 'image';
    $('vname').textContent = a.textContent; $('vpos').textContent = `${i + 1} von ${list.length}`;
    $('vprev').disabled = i === 0; $('vnext').disabled = i === list.length - 1;
    $('vtab').href = a.href; $('vdown').href = a.href.replace('/view/', '/download/');
    const mail = list === mails; $('vdown').hidden = mail; $('varch').hidden = $('vdel').hidden = !mail; if (mail) $('varch').href = a.dataset.archive;
    $('vimg').hidden = !image; $('vframe').hidden = image;
    if (image) { frame('about:blank'); $('vimg').alt = a.textContent; $('vimg').src = a.href; } else { $('vimg').removeAttribute('src'); frame(a.href); }
    a.scrollIntoView({ block: 'nearest' });
  };
  $('vprev').addEventListener('click', () => show(at - 1));
  $('vnext').addEventListener('click', () => show(at + 1));
  // Mail sofort loeschen und die naechste zeigen. Gehaltene Taste zaehlt nur einmal, waehrend des Loeschens ist sie gesperrt.
  let busy = false, gone = 0;
  const drop = async () => {
    if (busy || list !== mails || !viewer.open) return;
    busy = true; $('vdel').disabled = true; const a = list[at]; let ok = false, msg = 'Nicht gelöscht: keine Verbindung';
    try {
      const r = await fetch(`${new URL(a.href).pathname}/delete`, { method: 'POST', body: new URLSearchParams({ csrf: document.querySelector('#bulk [name=csrf]').value }) });
      ok = r.ok; msg = r.status < 500 ? await r.text() : 'Nicht gelöscht: Fehler, siehe Container-Log';
    } catch { /* msg steht schon */ }
    if (ok) {
      const row = a.closest('tr'), i = mails.indexOf(a); gone++;
      for (const x of row.querySelectorAll('a.preview')) files.splice(files.indexOf(x), 1);
      mails.splice(i, 1); row.remove(); document.dispatchEvent(new Event('mailgone'));
      if (viewer.open && list === mails) { if (!mails.length) viewer.close(); else show(Math.min(at > i ? at - 1 : at, mails.length - 1)); }
      else if (!viewer.open) refresh();
    }
    if (viewer.open && list === mails) $('vpos').textContent = `${msg} · ${at + 1} von ${mails.length}`;
    busy = false; $('vdel').disabled = false; if (viewer.open) $('vclose').focus();
  };
  // Nach dem Schliessen Zahlen und Liste auffrischen, aber keine angekreuzte Auswahl verwerfen
  const refresh = () => { if (gone && !document.querySelector('.mails td input:checked')) location.replace('/after-delete' + location.search); };
  $('vdel').addEventListener('click', drop);
  viewer.addEventListener('keydown', (e) => {
    if (e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) { e.preventDefault(); if (!e.repeat) drop(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault(); show(at + (e.key === 'ArrowRight' ? 1 : -1));
  });
  // Die PDF-Ansicht nimmt sich den Fokus; zurueckholen, damit die Pfeiltasten weiter blaettern
  $('vframe').addEventListener('load', () => { if (viewer.open) $('vclose').focus(); });
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a.preview, a.openmail');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault(); list = a.matches('.openmail') ? mails : files;
    viewer.showModal(); show(list.indexOf(a)); $('vclose').focus();
  });
  $('vclose').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
  // Kein lesbares Bild (z. B. falsche Dateiendung): normale Ansicht versuchen
  $('vimg').addEventListener('error', () => { if (!viewer.open || !$('vimg').hasAttribute('src')) return; $('vimg').hidden = true; $('vframe').hidden = false; frame($('vtab').href); });
  viewer.addEventListener('close', () => { if (viewer.open) return; frame('about:blank'); $('vimg').removeAttribute('src'); refresh(); });
}

const bulk = document.getElementById('bulk');
if (bulk) {
  const all = document.getElementById('all');
  let mails = [...document.querySelectorAll('input.mail')].map((box) => ({ box, files: [...box.closest('tr').querySelectorAll('[name=id]')] }));
  const update = () => {
    let m = 0, n = 0;
    for (const { box, files } of mails) {
      if (!files.length) { if (box.checked) m++; continue; }
      const k = files.filter((b) => b.checked).length;
      box.checked = k > 0 && k === files.length; box.indeterminate = k > 0 && k < files.length;
      n += k; if (k) m++;
    }
    document.getElementById('count').textContent = m ? `${m} ${m === 1 ? 'Mail' : 'Mails'}, ${n} ${n === 1 ? 'Anhang' : 'Anhänge'} ausgewählt` : '';
    bulk.hidden = !m;
    for (const b of bulk.querySelectorAll('button:not(#none)')) b.disabled = b.value === 'mails' ? !m : !n;
    all.checked = m > 0 && mails.every((x) => x.box.checked); all.indeterminate = m > 0 && !all.checked;
  };
  all.addEventListener('change', () => { for (const x of mails) { x.box.checked = all.checked; for (const b of x.files) b.checked = all.checked; } update(); });
  for (const { box, files } of mails) {
    box.addEventListener('change', () => { for (const b of files) b.checked = box.checked; update(); });
    for (const b of files) b.addEventListener('change', update);
  }
  document.getElementById('none').addEventListener('click', () => { for (const x of mails) { x.box.checked = false; for (const b of x.files) b.checked = false; } update(); all.focus(); });
  document.addEventListener('mailgone', () => { mails = mails.filter((x) => x.box.isConnected); update(); });
  document.addEventListener('picked', update); window.addEventListener('pageshow', update); update();
}

// Auswahl in der Absender- und Domainliste
const sbulk = document.getElementById('sbulk');
if (sbulk) {
  const all = document.getElementById('all'), boxes = [...document.querySelectorAll('.pickaddr')], word = (n, one, many) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`;
  const domains = new URLSearchParams(location.search).get('group') === 'domain';
  const update = () => {
    const on = boxes.filter((b) => b.checked), n = on.reduce((s, b) => s + Number(b.dataset.n), 0);
    document.getElementById('count').textContent = on.length ? `${domains ? word(on.length, 'Domain', 'Domains') : word(on.length, 'Absender', 'Absender')} mit ${word(n, 'Mail', 'Mails')} ausgewählt` : '';
    sbulk.hidden = !on.length; all.checked = on.length === boxes.length; all.indeterminate = on.length > 0 && !all.checked;
  };
  all.addEventListener('change', () => { for (const b of boxes) b.checked = all.checked; update(); });
  for (const b of boxes) b.addEventListener('change', update);
  document.getElementById('none').addEventListener('click', () => { for (const b of boxes) b.checked = false; update(); all.focus(); });
  document.addEventListener('picked', update); window.addEventListener('pageshow', update); update();
}

// Mailansicht: Umschalten der externen Bilder ohne neuen Eintrag im Verlauf
document.querySelector('a.swap')?.addEventListener('click', (e) => { e.preventDefault(); location.replace(e.currentTarget.href); });
// Tasten aus der eingebetteten Mailansicht an das Fenster darueber weitergeben (der HTML-Teil selbst ist abgeschottet und kann das nicht)
if (parent !== window && document.querySelector('.mailview')) document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !['Delete', 'ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return;
  const top = parent.document.getElementById('viewer'); if (!top) return;
  e.preventDefault();
  if (e.key === 'Escape') top.close(); else top.dispatchEvent(new parent.KeyboardEvent('keydown', { key: e.key, repeat: e.repeat, cancelable: true }));
});

// Auswahlrahmen: mit gedrueckter Maustaste ueber die Zeilen ziehen. Beginnt der Zug auf einer angekreuzten Zeile, werden die Zeilen abgewaehlt.
// Mit Umschalt, Strg oder Alt bleibt das normale Verhalten des Browsers (z. B. Text markieren).
const table = document.querySelector('table.mails, table.senders');
if (table) {
  const root = document.documentElement, BOXES = 'input.mail, input[name=id], input.pickaddr';
  let drag = null;
  const paint = () => {
    const x = drag.x + scrollX, y = drag.y + scrollY, r = { l: Math.min(x, drag.x0), t: Math.min(y, drag.y0), r: Math.max(x, drag.x0), b: Math.max(y, drag.y0) };
    // Der Rahmen haengt am Fenster, damit er die Seite nicht verlaengert
    Object.assign(drag.el.style, { left: r.l - scrollX + 'px', top: r.t - scrollY + 'px', width: r.r - r.l + 'px', height: r.b - r.t + 'px' });
    const t = table.getBoundingClientRect(), across = r.r >= t.left + scrollX && r.l <= t.right + scrollX;
    for (const row of drag.rows) {
      const q = row.tr.getBoundingClientRect(), hit = across && q.bottom + scrollY > r.t && q.top + scrollY < r.b;
      if (hit === row.hit) continue;
      row.hit = hit; row.boxes.forEach((b, i) => { b.checked = hit ? drag.on : row.was[i]; });
    }
    document.dispatchEvent(new Event('picked'));
  };
  // Am oberen und unteren Rand weiterscrollen
  const roll = () => {
    if (!drag?.el) return;
    const edge = 50, by = drag.y < edge ? drag.y - edge : drag.y > innerHeight - edge ? drag.y - innerHeight + edge : 0;
    if (by) { const before = scrollY; scrollBy(0, Math.max(-25, Math.min(25, by / 2))); if (scrollY !== before) paint(); }
    drag.raf = requestAnimationFrame(roll);
  };
  const stop = (cancel) => {
    if (!drag) return;
    const d = drag;
    if (d.el) {
      cancelAnimationFrame(d.raf); d.el.remove(); root.classList.remove('dragging');
      if (cancel) { for (const row of d.rows) row.boxes.forEach((b, i) => { b.checked = row.was[i]; }); document.dispatchEvent(new Event('picked')); }
    }
    drag = null;
  };
  document.addEventListener('mousedown', (e) => {
    stop(true);
    if (e.button || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.clientX >= root.clientWidth) return;
    if (!e.target.closest('table') && !e.target.matches('html, body, main')) return;
    const box = e.target.closest('tr')?.querySelector(BOXES);
    drag = { x0: e.clientX + scrollX, y0: e.clientY + scrollY, on: !(box && (box.checked || box.indeterminate)) };
  });
  document.addEventListener('mousemove', (e) => {
    if (!drag) return;
    if (!(e.buttons & 1)) return stop(false);
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.el) {
      if (Math.hypot(e.clientX + scrollX - drag.x0, e.clientY + scrollY - drag.y0) < 6) return;
      drag.rows = [...table.querySelectorAll('tbody tr')].map((tr) => ({ tr, boxes: [...tr.querySelectorAll(BOXES)], hit: false })).filter((r) => r.boxes.length);
      for (const r of drag.rows) r.was = r.boxes.map((b) => b.checked);
      drag.el = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'lasso' }));
      root.classList.add('dragging'); getSelection().removeAllRanges(); drag.raf = requestAnimationFrame(roll);
    }
    paint();
  });
  document.addEventListener('mouseup', () => {
    if (drag?.el) {
      // Der Klick am Ende des Ziehens darf keinen Link oeffnen und kein Kaestchen umschalten
      const eat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
      window.addEventListener('click', eat, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', eat, true), 0);
    }
    stop(false);
  });
  document.addEventListener('dragstart', (e) => { if (drag) e.preventDefault(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag?.el) stop(true); });
  window.addEventListener('blur', () => stop(false));
}
