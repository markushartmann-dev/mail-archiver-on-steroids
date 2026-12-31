import { CATS } from './categories.js';
import { PAPERLESS_LINK } from './paperless.js';
import { TYPES, PAGE } from './query.js';
import { LEVELS } from './suspicion.js';
import { NAME, banner } from './banner.js';
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toLocaleString('de-DE', { maximumFractionDigits: i > 1 ? 1 : 0 }) + ' ' + u[i];
}
const nf = (n) => n.toLocaleString('de-DE');
export const layout = (body) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${NAME}</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head><body>${body}</body></html>`;

export const login = (msg = '') => layout(`<main class="login"><form method="post" action="/login" class="panel">
${banner('', 'h1')}${msg ? `<p class="error" role="alert">${esc(msg)}</p>` : ''}
<label>Passwort<input type="password" name="password" autocomplete="current-password" required autofocus></label>
<button>Anmelden</button></form></main>`);

export const failure = (msg) => layout(`<main class="login"><div class="panel">${banner('', 'h1')}<p class="error" role="alert">${esc(msg)}</p><a href="/">Neu laden</a></div></main>`);

export function qs(f, change = {}) {
  const v = { ...f, small: f.small ? '1' : '', deep: f.deep ? '1' : '', ...change }; const p = new URLSearchParams();
  for (const [k, x] of Object.entries(v)) {
    if (x === null || x === '' || (k === 'page' && x === 1) || (k === 'sort' && x === 'size') || (k === 'dir' && x === 'desc') || (k === 'by' && x === 'mails') || (k === 'bydir' && x === 'desc')) continue;
    p.set(k, x);
  }
  return '/?' + p;
}

export const viewable = (r) => /^(application\/pdf|image\/(png|jpe?g|gif|webp))/i.test(r.ctype) || /\.(pdf|png|jpe?g|gif|webp)$/i.test(r.name);

export const isPdf = (r) => /\.pdf$/i.test(r.name) || /^application\/pdf/i.test(r.ctype);

export function confirm(what, rows, back, csrf) {
  const m = what === 'mails', n = rows.length;
  const label = m ? (n === 1 ? '1 Mail' : `${nf(n)} Mails`) : (n === 1 ? '1 Anhang' : `${nf(n)} Anhänge`);
  const items = m ? rows.map((r) => `<li>${esc(r.subject || '(kein Betreff)')}<small>${esc(r.sender)}, ${esc(r.sent)}, ${r.attachments} ${r.attachments === 1 ? 'Anhang' : 'Anhänge'}</small></li>`)
    : rows.map((r) => `<li>${esc(r.name || '(ohne Namen)')} (${bytes(r.size)})<small>${esc(r.subject || '(kein Betreff)')}, ${esc(r.sent)}</small></li>`);
  return layout(`<header>${banner()}</header><main class="narrow"><form method="post" action="/delete/confirm" class="panel">
<h1>${label} endgültig löschen?</h1>
<p>${m ? 'Die Mails werden mit Text, allen Anhängen und der gespeicherten Originalmail aus dem Archiv gelöscht.' : 'Die Mails bleiben erhalten. Ihre gespeicherte Originalmail wird mit entfernt, weil sie den Anhang ebenfalls enthält. Ein EML-Export wird danach aus den übrigen Daten neu erzeugt.'} Das lässt sich nicht rückgängig machen.</p>
<ul>${items.join('')}</ul>${rows.map((r) => `<input type="hidden" name="${m ? 'mail' : 'id'}" value="${m ? r.mail : r.id}">`).join('')}
<input type="hidden" name="what" value="${what}"><input type="hidden" name="back" value="${esc(back)}"><input type="hidden" name="csrf" value="${csrf}">
<div class="actions"><button class="danger">${label} löschen</button><a class="button" href="${esc(back)}">Abbrechen</a></div></form></main>`);
}

export function confirmSenders(f, rows, back, csrf, token) {
  const MAX = 300, n = rows.length, label = n === 1 ? '1 Mail' : `${nf(n)} Mails`, groups = new Map();
  for (const r of rows) groups.set(r.addr, (groups.get(r.addr) ?? 0) + 1);
  const first = rows.at(-1).sent, last = rows[0].sent;
  return layout(`<header>${banner()}</header><main class="narrow"><form method="post" action="/delete-senders/confirm" class="panel">
<h1>${label} endgültig löschen?</h1>
<p>Betroffen sind nur die Mails, die zu den gesetzten Filtern passen${first && last ? `, ${first === last ? `vom ${esc(first)}` : `vom ${esc(first)} bis ${esc(last)}`}` : ''}. Sie werden mit Text, allen Anhängen und der gespeicherten Originalmail aus dem Archiv gelöscht. Das lässt sich nicht rückgängig machen.</p>
<ul class="groups">${[...groups].sort((a, b) => b[1] - a[1]).map(([a, c]) => `<li><strong>${esc(a)}</strong> ${nf(c)} ${c === 1 ? 'Mail' : 'Mails'}</li>`).join('')}</ul>
<details><summary>${n > MAX ? `Die neuesten ${MAX} von ${nf(n)} Mails ansehen` : 'Einzelne Mails ansehen'}</summary><ul>${rows.slice(0, MAX).map((r) => `<li>${esc(r.subject || '(kein Betreff)')}<small>${esc(r.sender)}, ${esc(r.sent)}</small></li>`).join('')}</ul></details>
<input type="hidden" name="token" value="${token}"><input type="hidden" name="csrf" value="${csrf}">
<div class="actions"><button class="danger">${label} löschen</button><a class="button" href="${esc(back)}">Abbrechen</a></div></form></main>`);
}

const deDate = (s) => s.split('-').reverse().join('.');
const iso = (d) => d.toISOString().slice(0, 10);

// senders = Absenderliste (Reiter "Absender"), sonst null; lastMany = zuletzt benutzte Mindestzahl
export function results({ f, total, rows, accounts, folders, cats, paperless, archiver, csrf, flash, senders = null, lastMany = 10, lastGroup = '' }) {
  const opt = (v, label, cur) => `<option value="${esc(v)}"${String(v) === String(cur ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
  const to = (change) => esc(qs(f, { page: 1, ...change }));
  const pages = Math.max(1, Math.ceil(total.mails / PAGE)), domains = f.group === 'domain', tab = senders ? 'senders' : f.suspect ? 'suspect' : 'mails';

  // Reiter
  const tabs = [['mails', 'Mails', { many: null, suspect: '' }], ['senders', 'Absender', senders ? {} : { many: lastMany, group: lastGroup, suspect: '', from: '', domain: '' }], ['suspect', 'Verdächtig', { many: null, suspect: f.suspect || 'auffaellig' }]]
    .map(([k, label, change]) => `<a href="${to(change)}"${k === tab ? ' aria-current="page"' : ''}>${label}</a>`).join('');

  // Zeitraeume per Klick
  const now = new Date(), y = now.getUTCFullYear(), ago = (n) => iso(new Date(Date.UTC(y - n, now.getUTCMonth(), now.getUTCDate())));
  const spans = [['Dieses Jahr', `${y}-01-01`, null], ['Letztes Jahr', `${y - 1}-01-01`, `${y - 1}-12-31`], ['Älter als 2 Jahre', null, ago(2)], ['Älter als 5 Jahre', null, ago(5)]]
    .map(([l, since, until]) => `<a href="${to({ since, until })}"${f.since === since && f.until === until ? ' aria-current="true"' : ''}>${l}</a>`).join('');
  const sizes = [1, 5, 10, 25].map((n) => `<a href="${to({ min: n, max: null })}"${f.min === n && f.max === null ? ' aria-current="true"' : ''}>ab ${n} MB</a>`).join('');
  const suspect = `<select name="suspect">${opt('', 'Alle Mails', f.suspect)}${Object.entries(LEVELS).map(([k, l]) => opt(k, l[0], f.suspect)).join('')}</select>`;

  // Aktive Filter als Etiketten; Klick entfernt den Filter
  const tags = [
    f.s && [`„${f.s}“`, { s: '', deep: '' }], f.s && f.deep && ['auch in Cc und Mailtext', { deep: '' }], f.from && [`Absender: ${f.from}`, { from: '' }], f.domain && [`Domain: ${f.domain}`, { domain: '' }], f.subject && [`Betreff: ${f.subject}`, { subject: '' }], f.q && [`Datei: ${f.q}`, { q: '' }],
    f.type && [TYPES[f.type][0], { type: '' }], f.category && [`Kategorie: ${CATS[f.category]}`, { category: '' }],
    f.min !== null && [`ab ${nf(f.min)} MB`, { min: null }], f.max !== null && [`bis ${nf(f.max)} MB`, { max: null }],
    f.since && [`ab ${deDate(f.since)}`, { since: null }], f.until && [`bis ${deDate(f.until)}`, { until: null }],
    f.account !== null && [`Konto: ${accounts.find((a) => a.id === f.account)?.name ?? f.account}`, { account: null }], f.folder && [`Ordner: ${f.folder}`, { folder: '' }],
    f.small && ['mit kleinen Bildern', { small: '' }], f.many && [`${domains ? 'Domains' : 'Absender'} ab ${nf(f.many)} Mails`, { many: null, group: '' }], f.suspect && [LEVELS[f.suspect][0], { suspect: '' }],
  ].filter(Boolean);
  const extra = [f.subject, f.from, f.q, f.type, f.min !== null, f.max !== null, f.account !== null, f.small, tab !== 'suspect' && f.suspect].filter(Boolean).length;

  // Mailliste
  const th = (cls, ...keys) => `<th class="${cls}"${keys.some(([k]) => k === f.sort) ? ` aria-sort="${f.dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${keys.map(([key, label]) => {
    const on = f.sort === key, dir = on ? (f.dir === 'asc' ? 'desc' : 'asc') : key === 'size' || key === 'date' ? 'desc' : 'asc';
    return `<a href="${to({ sort: key, dir })}">${label}${on ? (f.dir === 'asc' ? ' ↑' : ' ↓') : ''}</a>`;
  }).join(' ')}</th>`;
  const plState = (r) => !r.pl_status ? '' : r.pl_status === 'ok' ? `<small class="ok">${r.pl_doc ? `<a href="${esc(PAPERLESS_LINK)}/documents/${r.pl_doc}/details" target="_blank" rel="noopener noreferrer">in Paperless</a>` : 'in Paperless'}</small>`
    : r.pl_status === 'pending' ? '<small>Paperless verarbeitet noch</small>' : `<small class="error">Paperless-Fehler: ${esc(r.pl_message || 'unbekannt')}</small>`;
  let group = '';
  const heading = (r) => { const c = r.files[0]?.category ?? 'ohne'; return f.sort !== 'category' || c === group ? '' : `<tr class="group"><th colspan="6" scope="rowgroup">${esc((group = c) === 'ohne' ? 'Ohne Anhang' : CATS[c] ?? c)}</th></tr>`; };
  // Bei nur einem Anhang reicht das Kreuz an der Mail, das eigene Feld wird ausgeblendet
  const file = (x, single) => `<li><input type="checkbox" name="id" value="${x.id}" form="bulk" aria-label="${esc(x.name || 'Anhang')} auswählen"${single ? ' class="single"' : ''}>
<div class="file"><a href="/${viewable(x) ? 'view' : 'download'}/${x.id}"${viewable(x) ? ` class="preview" target="_blank" data-kind="${isPdf(x) ? 'pdf' : 'image'}"` : ' title="Herunterladen"'}>${esc(x.name || '(ohne Namen)')}</a>${single ? '' : `<small>${bytes(x.size)}</small>`}${plState(x)}</div>
<div class="cat"><a href="${to({ category: x.category })}">${esc(CATS[x.category] ?? x.category)}</a>${x.cat_source ? `<small>${x.cat_source === 'hand' ? 'von Hand' : 'Absenderregel'}</small>` : ''}</div></li>`;
  const rest = (r) => { const n = r.rest.length, names = r.rest.map((x) => x.name || '(ohne Namen)').join(', '); return n ? `<small class="rest" title="${esc(names)}">+ ${n} ${n === 1 ? 'weiterer Anhang' : 'weitere Anhänge'} außerhalb der Filter: ${esc(names)}</small>` : ''; };
  // Klick auf den Absender zeigt alle seine Mails, die uebrigen Filter fallen dabei weg
  const from = (r) => r.addr ? `<a href="${esc(`/?${new URLSearchParams({ from: r.addr, sort: 'date' })}`)}" title="Alle Mails von ${esc(r.sender)} zeigen"><span>${esc(r.sender)}</span>${r.many > 1 ? `<small>${nf(r.many)} Mails</small>` : ''}</a>` : esc(r.sender);
  const body = rows.map((r) => `${heading(r)}<tr>
<td class="sel"><input type="checkbox" class="mail"${r.files.length ? '' : ` name="mail" value="${r.mail}" form="bulk"`} aria-label="Mail ${esc(r.subject || '(kein Betreff)')} auswählen"></td>
<td class="subj"><a class="openmail" href="/mail/${r.mail}" target="_blank" data-archive="${esc(`${archiver}/Emails/Details/${r.mail}`)}" title="${esc(r.subject)}">${esc(r.subject || '(kein Betreff)')}</a><a class="folder" href="${to({ folder: r.folder })}" title="Nur Ordner ${esc(r.folder)} zeigen">${esc(r.folder)}</a>${r.why.length ? `<small class="why">${esc(r.why.join(', '))}</small>` : ''}</td>
<td class="who">${r.outgoing ? `an ${esc(r.recipient)}` : from(r)}</td><td class="date">${esc(r.sent)}</td>
<td>${r.files.length ? `<ul class="files">${r.files.map((x) => file(x, r.files.length === 1)).join('')}</ul>` : ''}${rest(r)}</td>
<td class="num">${r.files.length ? bytes(r.size) : ''}</td></tr>`).join('');
  const list = () => rows.length ? `<div class="scroll"><table class="mails"><thead><tr><th class="sel"><input type="checkbox" id="all" aria-label="Alle auf dieser Seite auswählen"></th>${th('', ['subject', 'Betreff'])}${th('', ['from', 'Von / An'])}${th('', ['date', 'Datum'])}${th('both', ['name', 'Anhänge'], ['category', 'Kategorie'])}${th('num', ['size', 'Größe'])}</tr></thead><tbody>${body}</tbody></table></div>`
    : '<p class="panel empty">Keine Mails gefunden. Oben einen Filter entfernen oder kleine Bilder einblenden.</p>';

  // Absenderliste: Klick zeigt die Mails des Absenders, die uebrigen Filter bleiben gesetzt
  const by = (key, label, cls = '') => {
    const on = f.by === key, dir = on ? (f.bydir === 'asc' ? 'desc' : 'asc') : key === 'from' ? 'asc' : 'desc';
    return `<th class="${cls}"${on ? ` aria-sort="${f.bydir === 'asc' ? 'ascending' : 'descending'}"` : ''}><a href="${to({ by: key, bydir: dir })}">${label}${on ? (f.bydir === 'asc' ? ' ↑' : ' ↓') : ''}</a></th>`;
  };
  const overview = () => senders.length ? `<div class="scroll"><table class="senders"><thead><tr><th class="sel"><input type="checkbox" id="all" aria-label="Alle auf dieser Seite auswählen"></th>${by('from', domains ? 'Domain' : 'Absender')}${domains ? '<th class="num">Adressen</th>' : ''}${by('mails', 'Mails', 'num')}${by('files', 'Anhänge', 'num')}${by('size', 'Größe', 'num')}${by('date', 'Letzte Mail', 'num')}</tr></thead><tbody>${senders.map((r) => `<tr>
<td class="sel"><input type="checkbox" class="pickaddr" name="addr" value="${esc(r.addr)}" data-n="${r.mails}" form="sbulk" aria-label="${esc(r.addr)} auswählen"></td><td><a href="${to({ many: null, by: 'mails', bydir: 'desc', group: '', ...(domains ? { domain: r.addr } : { from: r.addr }), sort: 'date', dir: 'desc' })}">${esc(r.addr)}</a></td>${domains ? `<td class="num">${r.senders > 1 ? `<a href="${to({ group: '', domain: r.addr, many: 1 })}" title="Adressen dieser Domain zeigen">${nf(r.senders)}</a>` : nf(r.senders)}</td>` : ''}<td class="num"><strong>${nf(r.mails)}</strong></td><td class="num">${nf(r.files)}</td><td class="num">${r.files ? bytes(r.size) : '–'}</td><td class="num">${esc(r.last)}</td></tr>`).join('')}</tbody></table></div>`
    : `<p class="panel empty">${domains ? 'Keine Domain' : 'Kein Absender'} hat so viele Mails. Kleinere Zahl eingeben oder oben einen Filter entfernen.</p>`;

  const summary = senders ? `<strong>${nf(total.mails)}</strong> ${domains ? (total.mails === 1 ? 'Domain' : 'Domains') : 'Absender'} mit mindestens ${nf(f.many)} ${f.many === 1 ? 'Mail' : 'Mails'}, zusammen <strong>${nf(total.senderMails)}</strong> Mails`
    : `<strong>${nf(total.mails)}</strong> ${total.mails === 1 ? 'Mail' : 'Mails'} mit ${nf(total.n)} ${total.n === 1 ? 'Anhang' : 'Anhängen'}, zusammen <strong>${bytes(total.bytes)}</strong>`;
  return layout(`<header>${banner(`${esc(archiver)}/`)}<nav><form method="post" action="/logout"><button class="link">Abmelden</button></form></nav></header>
<nav class="tabs" aria-label="Ansicht">${tabs}</nav>
<main>${flash ? `<p class="panel flash" role="status">${esc(flash)}</p>` : ''}<form method="get" action="/" class="tools" id="filters">
<input class="find" type="search" name="s" value="${esc(f.s)}" placeholder="Betreff, Absender, Empfänger oder Dateiname" aria-label="Betreff, Absender, Empfänger oder Dateiname" autofocus><button>Suchen</button>
<label class="many"><input type="checkbox" name="deep" value="1"${f.deep ? ' checked' : ''}> auch in Cc und Mailtext</label>
<span class="many"><select name="group" aria-label="Zählen nach">${opt('sender', 'Absender', (f.many ? f.group : lastGroup) || 'sender')}${opt('domain', 'Domains', f.many ? f.group : lastGroup)}</select><label class="many">mit mindestens <input name="many" type="number" min="1" max="999999999" step="1" list="manylist" placeholder="${lastMany}" value="${esc(f.many)}"> Mails</label></span><datalist id="manylist"><option value="10"><option value="30"><option value="50"><option value="100"></datalist>
${tab === 'suspect' ? `<label class="many">Stufe ${suspect}</label>` : ''}<select name="folder" aria-label="Ordner" class="pick">${opt('', 'Alle Ordner', f.folder)}${folders.map((x) => opt(x.folder, `${x.folder} (${nf(x.n)})`, f.folder)).join('')}</select>
<select name="category" aria-label="Kategorie" class="pick">${opt('', 'Alle Kategorien', f.category)}${Object.entries(CATS).map(([k, l]) => opt(k, senders ? l : `${l} (${nf(cats[k] ?? 0)})`, f.category)).join('')}</select>
<details class="pop"><summary class="button">Zeitraum${f.since || f.until ? ' <span class="dot">1</span>' : ''}</summary><div class="panel sheet"><div class="chips">${spans}</div>
<label>Von<input type="date" name="since" value="${esc(f.since)}"></label><label>Bis<input type="date" name="until" value="${esc(f.until)}"></label><button>Anwenden</button></div></details>
<details class="pop"><summary class="button">Weitere Filter${extra ? ` <span class="dot">${extra}</span>` : ''}</summary><div class="panel sheet two">
<label>Betreff<input name="subject" value="${esc(f.subject)}"></label><label>Absender<input name="from" value="${esc(f.from)}"></label>
<label>Dateiname<input name="q" value="${esc(f.q)}" placeholder="z. B. rechnung 2025 oder *.pdf"></label><label>Dateityp<select name="type">${opt('', 'Alle Typen', f.type)}${Object.entries(TYPES).map(([k, t]) => opt(k, t[0], f.type)).join('')}</select></label>
<label>Größe von (MB)<input name="min" inputmode="decimal" value="${esc(f.min)}"></label><label>bis (MB)<input name="max" inputmode="decimal" value="${esc(f.max)}"></label><div class="chips full">${sizes}</div>
<label>Konto<select name="account">${opt('', 'Alle Konten', f.account)}${accounts.map((a) => opt(a.id, a.name, f.account)).join('')}</select></label>
${tab === 'suspect' ? '' : `<label>Spam / Phishing${suspect}</label>`}<label class="check"><input type="checkbox" name="small" value="1"${f.small ? ' checked' : ''}> Kleine Bilder unter 50 KB anzeigen</label><button class="full">Anwenden</button></div></details>
<input type="hidden" name="sort" value="${f.sort}"><input type="hidden" name="dir" value="${f.dir}">${senders ? `<input type="hidden" name="by" value="${f.by}"><input type="hidden" name="bydir" value="${f.bydir}">` : ''}</form>
<div class="bar"><div class="tags">${tags.map(([l, change]) => `<a href="${to(change)}" title="Filter entfernen">${esc(l)} <span aria-hidden="true">✕</span></a>`).join('')}${tags.length > 1 ? '<a class="clear" href="/">Alle entfernen</a>' : ''}</div><p>${summary}</p></div>
${tab === 'senders' ? `<div class="chips counts"><a href="${to({ group: '' })}"${domains ? '' : ' aria-current="true"'}>Adressen</a><a href="${to({ group: 'domain' })}"${domains ? ' aria-current="true"' : ''}>Domains</a><span class="sep"></span>${[10, 30, 50, 100].map((n) => `<a href="${to({ many: n })}"${f.many === n ? ' aria-current="true"' : ''}>ab ${n} Mails</a>`).join('')}</div>` : ''}${f.suspect ? '<p class="hint">Hinweise aus Absender, Betreff und Anhangsnamen, kein sicheres Urteil. Bitte vor dem Löschen durchsehen.</p>' : ''}
${senders ? overview() : list()}
${pages > 1 ? `<nav class="pager" aria-label="Seiten">${f.page > 1 ? `<a class="button" href="${esc(qs(f, { page: f.page - 1 }))}">Zurück</a>` : ''}<span>Seite ${nf(f.page)} von ${nf(pages)}</span>${f.page < pages ? `<a class="button" href="${esc(qs(f, { page: f.page + 1 }))}">Weiter</a>` : ''}</nav>` : ''}
${senders?.length ? `<form method="post" action="/delete-senders" id="sbulk" class="bulk" hidden><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="back" value="${esc(qs(f))}"><span id="count" role="status"></span><button type="button" class="link" id="none">Auswahl aufheben</button><span class="gap"></span><button class="danger">Mails löschen …</button></form>` : ''}
${rows.length ? `<form method="post" action="/delete" id="bulk" class="bulk" hidden><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="back" value="${esc(qs(f))}"><span id="count" role="status"></span><button type="button" class="link" id="none">Auswahl aufheben</button><span class="gap"></span>
<span class="group"><select name="category" aria-label="Kategorie für die Auswahl"><option value="">Kategorie …</option>${Object.entries(CATS).map(([k, l]) => opt(k, l)).join('')}<option value="auto">Automatisch (zurücksetzen)</option></select><label class="inline"><input type="checkbox" name="sender" value="1"> für alle Anhänge des Absenders</label><button formaction="/category" class="button">Zuordnen</button></span>
${paperless ? '<button formaction="/paperless" class="button">PDFs an Paperless senden</button>' : ''}<button name="what" value="attachments" class="button">Nur Anhänge löschen …</button><button name="what" value="mails" class="danger">Mails löschen …</button></form>` : ''}</main>
<dialog id="viewer" aria-labelledby="vname"><div class="vhead"><strong id="vname"></strong><span id="vpos"></span><button type="button" id="vprev" class="button" aria-label="Zurück blättern">←</button><button type="button" id="vnext" class="button" aria-label="Weiter blättern">→</button><a id="vtab" target="_blank">In neuem Tab</a><a id="vdown">Herunterladen</a><a id="varch" target="_blank" rel="noopener noreferrer" hidden>In mail-archiver</a><button type="button" id="vdel" class="danger" title="Taste Entf: sofort und endgültig löschen" hidden>Löschen</button><button type="button" id="vclose">Schließen</button></div><img id="vimg" alt="" hidden><iframe id="vframe" title="Vorschau" hidden></iframe></dialog>`);
}
