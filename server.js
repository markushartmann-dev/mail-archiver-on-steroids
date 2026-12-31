import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { PAGE, SENDER_COUNTS, build, deepHits, parse } from './query.js';
import { CATS, IS_STALE, REFILL, SENDER } from './categories.js';
import { enabled, outcome, upload } from './paperless.js';
import { mailFailure, mailHtml, mailPage } from './mail.js';
import { suspicious } from './suspicion.js';
import { confirm, confirmSenders, failure, login, qs, results } from './view.js';

const need = (k) => { const v = process.env[k]; if (!v) { console.error(`${k} fehlt`); process.exit(1); } return v; };
const PASSWORD = need('SEARCH_PASSWORD');
const LAN = need('ARCHIVER_URL_LAN').replace(/\/+$/, '');
const PUBLIC = (process.env.ARCHIVER_URL_PUBLIC || LAN).replace(/\/+$/, '');
const pool = new pg.Pool({ host: need('DB_HOST'), port: Number(process.env.DB_PORT || 5432), database: 'MailArchiver', user: 'mailsearch', password: need('SEARCH_DB_PASSWORD'), max: Number(process.env.DB_POOL || 4), connectionTimeoutMillis: 5000 });
pool.on('error', (e) => console.error('Datenbank:', e.message));

const assets = Object.fromEntries([['/style.css', 'text/css'], ['/app.js', 'text/javascript'], ['/favicon.svg', 'image/svg+xml']].map(([p, t]) => [p, [readFileSync(new URL('./public' + p, import.meta.url)), t]]));
const HOURS = 12, sessions = new Map();
let fails = [];
const sha = (s) => createHash('sha256').update(s).digest();
const cookie = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
const valid = (req) => { const t = sessions.get(cookie(req)); return t !== undefined && t.until > Date.now(); };
const https = (req) => req.headers['x-forwarded-proto'] === 'https';

function send(res, code, body, headers = {}) {
  res.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; frame-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", ...headers,
  });
  res.end(body);
}
const go = (res, to, headers) => send(res, 303, '', { Location: to, ...headers });
async function form(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 65536) throw Object.assign(new Error('zu gross'), { code: 413 }); }
  return new URLSearchParams(s);
}

// Die Rolle mailsearch liest standardmaessig nur; Schreiben braucht eine ausdruecklich beschreibbare Transaktion.
async function write(fn) {
  const db = await pool.connect();
  try { await db.query('BEGIN READ WRITE'); const r = await fn(db); await db.query('COMMIT'); return r; }
  catch (e) { await db.query('ROLLBACK').catch(() => {}); throw e; } finally { db.release(); }
}

async function refresh(rows) {
  const open = rows.filter((r) => r.pl_status === 'pending');
  if (!enabled || !open.length) return;
  const done = (await Promise.all(open.map(async (r) => ({ r, o: await outcome(r.pl_task) })))).filter((x) => x.o);
  if (!done.length) return;
  await write(async (db) => { for (const { r, o } of done) await db.query('UPDATE anhangsuche.paperless SET status = $2, document_id = $3, message = $4 WHERE attachment_id = $1 AND task_id = $5', [r.id, o.status, o.doc, o.message, r.pl_task]); });
  for (const { r, o } of done) Object.assign(r, { pl_status: o.status, pl_doc: o.doc, pl_message: o.message });
}

async function search(req, res, params) {
  const f = parse(params), suspects = f.suspect ? await suspicious(pool, f.suspect) : null; let hits;
  try { hits = await deepHits(pool, f); } catch (e) {
    if (e.code !== '42501') throw e; // 42501 = Leserecht fehlt, init.sql lief noch nicht in der neuen Fassung
    sessions.get(cookie(req)).flash = 'Cc und Mailtext sind noch nicht freigegeben. Bitte in Portainer zuerst MailArchiver-Anhangsuche-Init starten.';
    return go(res, qs(f, { deep: '' }));
  }
  const q = build(f, suspects && [...suspects.keys()], hits);
  if ((await pool.query(IS_STALE)).rows[0].stale) await write((db) => db.query(REFILL));
  const folderSql = `SELECT e."FolderName" AS folder, count(*)::int AS n FROM mail_archiver."ArchivedEmails" e
    ${f.account !== null ? 'WHERE e."MailAccountId" = $1' : ''} GROUP BY 1 ORDER BY lower(e."FolderName")`;
  if (f.many) {
    const [list, accounts, folders] = await Promise.all([
      pool.query(q.senders, [...q.args, f.many]),
      pool.query('SELECT "Id" AS id, "Name" AS name FROM mail_archiver."MailAccounts" ORDER BY lower("Name")'),
      pool.query(folderSql, f.account !== null ? [f.account] : []),
    ]);
    if (!list.rows.length && f.page > 1) return go(res, qs(f, { page: 1 }));
    const s = sessions.get(cookie(req)), flash = s.flash; s.flash = ''; if (!f.domain) { s.many = f.many; s.group = f.group; } // Blick in eine einzelne Domain nicht merken
    const n = list.rows[0]?.total ?? 0;
    return send(res, 200, results({ f, total: { mails: n, n: 0, bytes: 0, senderMails: list.rows[0]?.total_mails ?? 0 }, rows: [], accounts: accounts.rows, folders: folders.rows, cats: {}, paperless: enabled, archiver: https(req) ? PUBLIC : LAN, csrf: s.csrf, flash, senders: list.rows, lastMany: s.many, lastGroup: s.group }));
  }
  const [total, rows, accounts, folders, cats] = await Promise.all([
    pool.query(q.count, q.args), pool.query(q.list, q.args),
    pool.query('SELECT "Id" AS id, "Name" AS name FROM mail_archiver."MailAccounts" ORDER BY lower("Name")'),
    pool.query(folderSql, f.account !== null ? [f.account] : []),
    pool.query(q.cats, q.catArgs),
  ]);
  const last = Math.max(1, Math.ceil(total.rows[0].mails / PAGE));
  if (f.page > last) return go(res, qs(f, { page: last }));
  const mails = new Map(rows.rows.map((r) => [r.mail, Object.assign(r, { files: [], rest: [] })]));
  const files = (await pool.query(q.files, [...q.args, [...mails.keys()]])).rows;
  await refresh(files);
  const counts = new Map((await pool.query(SENDER_COUNTS, [[...new Set(rows.rows.filter((r) => !r.outgoing && r.addr).map((r) => r.addr))]])).rows.map((r) => [r.addr, r.n]));
  for (const r of rows.rows) r.why = suspects?.get(r.mail) ?? [];
  for (const r of rows.rows) r.many = r.outgoing ? 0 : counts.get(r.addr) ?? 0;
  for (const x of files) mails.get(x.mail)[x.hit ? 'files' : 'rest'].push(x);
  const s = sessions.get(cookie(req)), flash = s.flash; s.flash = '';
  send(res, 200, results({ f, total: total.rows[0], rows: rows.rows, accounts: accounts.rows, folders: folders.rows, cats: Object.fromEntries(cats.rows.map((c) => [c.category ?? 'all', c.n])), paperless: enabled, archiver: https(req) ? PUBLIC : LAN, csrf: s.csrf, flash, lastMany: s.many, lastGroup: s.group }));
}

// Nur Formate, die am Inhalt erkannt werden, duerfen im Browser geoeffnet werden. Alles andere wird heruntergeladen.
function inlineType(b) {
  if (b.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const load = async (id) => (await pool.query(`SELECT a."FileName" AS name, coalesce(c."Content", a."Content") AS data FROM mail_archiver."EmailAttachments" a
    LEFT JOIN mail_archiver."AttachmentContents" c ON c."Id" = a."AttachmentContentId" WHERE a."Id" = $1`, [id])).rows[0];
async function file(res, id, inline) {
  const r = await load(id);
  if (!r?.data) return send(res, 404, failure('Dieser Anhang ist nicht mehr vorhanden.'));
  const type = inline ? inlineType(r.data) : null;
  const name = encodeURIComponent((r.name || 'anhang').toWellFormed()).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16));
  send(res, 200, r.data, { 'Content-Type': type ?? 'application/octet-stream', 'Content-Length': r.data.length, 'Content-Disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
    'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "frame-ancestors 'self'" });
}

async function posted(req, res) {
  const p = await form(req), s = sessions.get(cookie(req));
  if (p.get('csrf') !== s.csrf) { send(res, 403, failure('Die Sitzung ist abgelaufen. Bitte neu laden.')); return null; }
  const back = qs(parse(new URLSearchParams((p.get('back') ?? '').replace(/^\/\?/, ''))));
  const list = (k) => [...new Set(p.getAll(k).filter((x) => /^\d{1,9}$/.test(x)).map(Number))].slice(0, 2000);
  // mail = Mails ohne sichtbaren Anhang; damit geht nur "Mails loeschen"
  const ids = list('id'), mails = p.get('what') === 'mails' ? list('mail') : [];
  if (!ids.length && !mails.length) { s.flash = 'Es war kein Anhang ausgewählt.'; go(res, back); return null; }
  return { p, s, back, ids, mails };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
async function categorize(req, res) {
  const f = await posted(req, res); if (!f) return;
  const { p, s, back, ids } = f, cat = p.get('category') ?? '', auto = cat === 'auto';
  if (!auto && !Object.hasOwn(CATS, cat)) { s.flash = 'Bitte zuerst eine Kategorie wählen.'; return go(res, back); }
  // Absenderregeln gelten nur fuer empfangene Mails, sonst traefe die Regel alles selbst Verschickte
  const { rows } = await pool.query(`SELECT a."Id" AS id, CASE WHEN e."IsOutgoing" THEN '' ELSE coalesce(${SENDER}, '') END AS sender
    FROM mail_archiver."EmailAttachments" a JOIN mail_archiver."ArchivedEmails" e ON e."Id" = a."ArchivedEmailId" WHERE a."Id" = ANY($1::int[])`, [ids]);
  const bySender = p.get('sender') === '1', senders = bySender ? [...new Set(rows.map((r) => r.sender).filter(Boolean))] : [];
  const single = rows.filter((r) => !bySender || !r.sender).map((r) => r.id), reset = auto ? rows.map((r) => r.id) : rows.filter((r) => bySender && r.sender).map((r) => r.id);
  await write(async (db) => {
    await db.query('DELETE FROM anhangsuche.attachment_category WHERE attachment_id = ANY($1::int[])', [reset]);
    if (auto) await db.query('DELETE FROM anhangsuche.sender_category WHERE sender = ANY($1::text[])', [senders]);
    else {
      await db.query('INSERT INTO anhangsuche.sender_category SELECT unnest($1::text[]), $2 ON CONFLICT (sender) DO UPDATE SET category = excluded.category', [senders, cat]);
      await db.query('INSERT INTO anhangsuche.attachment_category SELECT unnest($1::int[]), $2 ON CONFLICT (attachment_id) DO UPDATE SET category = excluded.category', [single, cat]);
    }
  });
  const label = auto ? 'wieder automatisch zugeordnet' : `der Kategorie „${CATS[cat]}“ zugeordnet`, parts = [];
  if (senders.length) parts.push(`Alle Anhänge von ${senders.length === 1 ? senders[0] : `${senders.length} Absendern`} ${label}.`);
  if (single.length) parts.push(`${plural(single.length, 'Anhang', 'Anhänge')} ${label}.${bySender ? ' Selbst verschickte Mails bekommen keine Absenderregel.' : ''}`);
  s.flash = parts.join(' ') || 'Die ausgewählten Anhänge sind nicht mehr vorhanden.';
  go(res, back);
}

const sending = new Set();
async function toPaperless(req, res) {
  const f = await posted(req, res); if (!f) return;
  const { s, back, ids } = f, count = { sent: 0, known: 0, other: 0 }; let error = '';
  if (!enabled) { s.flash = 'Paperless ist nicht eingerichtet: PAPERLESS_URL und PAPERLESS_TOKEN fehlen.'; return go(res, back); }
  const known = new Set((await pool.query(`SELECT attachment_id AS id FROM anhangsuche.paperless WHERE status <> 'failed' AND attachment_id = ANY($1::int[])`, [ids])).rows.map((r) => r.id));
  for (const id of ids) {
    if (known.has(id) || sending.has(id)) { count.known++; continue; }
    sending.add(id);
    try {
      const r = await load(id);
      if (!r?.data || inlineType(r.data) !== 'application/pdf') { count.other++; continue; }
      const task = await upload((r.name || '').toWellFormed(), r.data);
      await write((db) => db.query(`INSERT INTO anhangsuche.paperless (attachment_id, task_id) VALUES ($1, $2)
        ON CONFLICT (attachment_id) DO UPDATE SET task_id = excluded.task_id, status = 'pending', document_id = NULL, message = NULL, sent_at = now()`, [id, task]));
      count.sent++;
    } catch (e) {
      console.error(`Paperless, Anhang ${id}:`, e.message, e.cause?.message ?? '');
      error = e.message; if (e.stop) break;
    } finally { sending.delete(id); }
  }
  s.flash = [`${plural(count.sent, 'PDF', 'PDFs')} an Paperless gesendet.`, count.known && `${count.known} schon früher gesendet und übersprungen.`,
    count.other && `${count.other} übersprungen, weil kein PDF.`, error && `Nicht alles hat geklappt: ${error}.`].filter(Boolean).join(' ');
  go(res, back);
}

async function remove(req, res, final) {
  const f = await posted(req, res); if (!f) return;
  const { p, s, back, ids, mails } = f;
  const what = p.get('what') === 'mails' ? 'mails' : p.get('what') === 'attachments' ? 'attachments' : null;
  if (!what) { s.flash = 'Es war nichts ausgewählt.'; return go(res, back); }
  const { rows } = what === 'mails' ? await pool.query(`SELECT e."Id" AS mail, e."Subject" AS subject, e."From" AS sender, to_char(e."SentDate", 'DD.MM.YYYY') AS sent,
    (SELECT count(*)::int FROM mail_archiver."EmailAttachments" x WHERE x."ArchivedEmailId" = e."Id") AS attachments
    FROM mail_archiver."ArchivedEmails" e WHERE e."Id" = ANY($2::int[]) OR e."Id" IN (SELECT "ArchivedEmailId" FROM mail_archiver."EmailAttachments" WHERE "Id" = ANY($1::int[]))
    ORDER BY e."SentDate" DESC, e."Id" DESC`, [ids, mails]) : await pool.query(`SELECT a."Id" AS id, a."FileName" AS name, a."Size"::float8 AS size, e."Subject" AS subject, to_char(e."SentDate", 'DD.MM.YYYY') AS sent
    FROM mail_archiver."EmailAttachments" a JOIN mail_archiver."ArchivedEmails" e ON e."Id" = a."ArchivedEmailId" WHERE a."Id" = ANY($1::int[]) ORDER BY a."Size" DESC`, [ids]);
  if (!rows.length) { s.flash = `Die ausgewählten ${what === 'mails' ? 'Mails' : 'Anhänge'} sind nicht mehr vorhanden.`; return go(res, back); }
  if (!final) return send(res, 200, confirm(what, rows, back, s.csrf));
  const target = what === 'mails' ? rows.map((r) => r.mail) : rows.map((r) => r.id);
  const db = await pool.connect();
  try {
    await db.query('BEGIN READ WRITE');
    const { rows: [r] } = await db.query(`SELECT anhangsuche.delete_${what}($1::int[]) AS n`, [target]);
    await db.query('COMMIT');
    console.log(`Geloescht: ${r.n} ${what}, IDs ${target.join(',')}`);
    s.flash = what === 'mails' ? `${r.n} ${r.n === 1 ? 'Mail' : 'Mails'} gelöscht.` : `${r.n} ${r.n === 1 ? 'Anhang' : 'Anhänge'} gelöscht.`;
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {});
    if (!/locked/.test(e.message)) throw e;
    s.flash = 'Nichts gelöscht: Mindestens eine Mail ist in mail-archiver gegen Löschen gesperrt.';
  } finally { db.release(); }
  go(res, await relaxed(s, back));
}

// Entf in der Mailansicht: eine Mail sofort loeschen, ohne Rueckfrage. Antwort als Text fuer die Statuszeile.
async function removeOne(req, res, id) {
  const say = (code, msg) => send(res, code, msg, { 'Content-Type': 'text/plain; charset=utf-8' });
  if (!valid(req)) return say(401, 'Nicht gelöscht: Anmeldung abgelaufen');
  if ((await form(req)).get('csrf') !== sessions.get(cookie(req)).csrf) return say(403, 'Nicht gelöscht: Bitte Seite neu laden');
  try {
    const n = await write(async (db) => (await db.query('SELECT anhangsuche.delete_mails($1::int[]) AS n', [[id]])).rows[0].n);
    console.log(`Geloescht: ${n} mails (Mailansicht), IDs ${id}`);
    say(200, n ? 'Gelöscht' : 'War schon gelöscht');
  } catch (e) {
    if (!/locked/.test(e.message)) throw e;
    say(409, 'Nicht gelöscht: Mail ist in mail-archiver gesperrt');
  }
}

// Loeschen aus der Absenderliste. Was die Rueckfrage zeigt, wird in der Sitzung gemerkt; geloescht werden genau diese Mails.
async function removeSenders(req, res) {
  const p = await form(req), s = sessions.get(cookie(req));
  if (p.get('csrf') !== s.csrf) return send(res, 403, failure('Die Sitzung ist abgelaufen. Bitte neu laden.'));
  const f = parse(new URLSearchParams((p.get('back') ?? '').replace(/^\/\?/, ''))), back = qs(f);
  const addrs = [...new Set(p.getAll('addr').filter((x) => x && !x.includes('\0')))].slice(0, PAGE);
  if (!addrs.length) { s.flash = 'Es war kein Absender ausgewählt.'; return go(res, back); }
  const suspects = f.suspect ? await suspicious(pool, f.suspect) : null, q = build(f, suspects && [...suspects.keys()], await deepHits(pool, f));
  const { rows } = await pool.query(q.senderMails, [...q.args, addrs]);
  if (!rows.length) { s.flash = 'Die ausgewählten Mails sind nicht mehr vorhanden.'; return go(res, back); }
  s.pending = { token: randomBytes(16).toString('hex'), ids: rows.map((r) => r.mail), back };
  send(res, 200, confirmSenders(f, rows, back, s.csrf, s.pending.token));
}
async function removePending(req, res) {
  const p = await form(req), s = sessions.get(cookie(req)), job = s.pending;
  if (p.get('csrf') !== s.csrf) return send(res, 403, failure('Die Sitzung ist abgelaufen. Bitte neu laden.'));
  if (!job || p.get('token') !== job.token) { s.flash = 'Nichts gelöscht: Diese Rückfrage ist nicht mehr gültig. Bitte neu auswählen.'; return go(res, '/'); }
  s.pending = null;
  try {
    // In Bloecken wegen der Zeitgrenze je Abfrage, aber in einer Transaktion: alles oder nichts
    const n = await write(async (db) => { let sum = 0; for (let i = 0; i < job.ids.length; i += 500) sum += (await db.query('SELECT anhangsuche.delete_mails($1::int[]) AS n', [job.ids.slice(i, i + 500)])).rows[0].n; return sum; });
    console.log(`Geloescht: ${n} mails (Absenderliste), IDs ${job.ids.join(',')}`);
    s.flash = `${plural(n, 'Mail', 'Mails')} gelöscht.`;
  } catch (e) {
    if (!/locked/.test(e.message)) throw e;
    s.flash = 'Nichts gelöscht: Mindestens eine Mail ist in mail-archiver gegen Löschen gesperrt.';
  }
  go(res, await relaxed(s, job.back));
}

// Nach dem Loeschen: Passt keine Mail mehr zu den Filtern, werden sie gelockert, bis wieder etwas zu sehen ist.
// Zuerst faellt der Absender, dann die uebrige Suche, zuletzt Ordner und Konto. "Verdaechtig" bleibt, das ist ein eigener Reiter.
const STEPS = [{ from: '', domain: '' }, { s: '', q: '', subject: '', type: '', category: '', min: null, max: null, since: null, until: null }, { folder: '', account: null }];
async function relaxed(s, back) {
  try {
    const start = parse(new URLSearchParams(back.slice(2))), suspects = start.suspect ? [...(await suspicious(pool, start.suspect)).keys()] : null;
    const empty = async (f) => { const q = build(f, suspects, await deepHits(pool, f)); return !(await pool.query(q.count, q.args)).rows[0].mails; };
    if (!await empty(start)) return back;
    let f = start;
    for (const step of STEPS) {
      if (Object.keys(step).every((k) => (f[k] || null) === (step[k] || null) && f[k] !== 0)) continue;
      // Aus dem Blick in eine einzelne Domain zurueck zur gemerkten Uebersicht
      f = { ...f, ...step, page: 1, ...(f.many && f.domain && s.many ? { many: s.many, group: s.group } : {}) };
      if (!await empty(f)) break;
    }
    if (f === start) return back;
    s.flash = `${s.flash ?? ''} Filter zurückgesetzt, weil keine passende Mail mehr da ist.`.trim();
    return qs(f);
  } catch (e) { console.error('Filter zuruecksetzen:', e.message); return back; } // Das Loeschen selbst hat schon geklappt
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    if (path === '/health') { await pool.query('SELECT 1'); return send(res, 200, 'ok', { 'Content-Type': 'text/plain' }); }
    if (req.method === 'GET' && Object.hasOwn(assets, path)) return send(res, 200, assets[path][0], { 'Content-Type': assets[path][1] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    if (path === '/login' && req.method === 'POST') {
      const now = Date.now(); fails = fails.filter((t) => t > now - 15 * 60e3);
      if (fails.length >= 20) return send(res, 429, login('Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.'));
      const given = (await form(req)).get('password') ?? '';
      if (!timingSafeEqual(sha(given), sha(PASSWORD))) { fails.push(now); console.warn('Fehlgeschlagene Anmeldung'); return send(res, 401, login('Das Passwort ist falsch.')); }
      for (const [k, t] of sessions) if (t.until <= now) sessions.delete(k);
      const id = randomBytes(32).toString('hex'); sessions.set(id, { until: now + HOURS * 3600e3, csrf: randomBytes(24).toString('hex'), flash: '' });
      return go(res, '/', { 'Set-Cookie': `sid=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${HOURS * 3600}${https(req) ? '; Secure' : ''}` });
    }
    if (path === '/logout' && req.method === 'POST') { sessions.delete(cookie(req)); return go(res, '/', { 'Set-Cookie': 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }); }
    const m = /^\/(view|download)\/(\d{1,9})$/.exec(path);
    if (m && req.method === 'GET') return valid(req) ? await file(res, Number(m[2]), m[1] === 'view') : go(res, '/');
    const mm = /^\/mail\/(\d{1,9})(\/html)?$/.exec(path);
    if (mm && req.method === 'GET') {
      if (!valid(req)) return mailFailure(send, res, 401, 'Die Anmeldung ist abgelaufen. Bitte die Seite neu laden und wieder anmelden.');
      const images = url.searchParams.get('bilder') === '1';
      try { return mm[2] ? await mailHtml(pool, send, res, Number(mm[1]), images, inlineType) : await mailPage(pool, send, res, Number(mm[1]), images); }
      catch (e) { if (e.code !== '42501') throw e; return mailFailure(send, res, 503, 'Die Mailansicht ist noch nicht freigegeben. Bitte in Portainer zuerst MailArchiver-Anhangsuche-Init starten.'); }
    }
    const md = /^\/mail\/(\d{1,9})\/delete$/.exec(path);
    if (md && req.method === 'POST') return await removeOne(req, res, Number(md[1]));
    if ((path === '/delete' || path === '/delete/confirm') && req.method === 'POST') return valid(req) ? await remove(req, res, path !== '/delete') : go(res, '/');
    if (path === '/delete-senders' && req.method === 'POST') return valid(req) ? await removeSenders(req, res) : go(res, '/');
    if (path === '/delete-senders/confirm' && req.method === 'POST') return valid(req) ? await removePending(req, res) : go(res, '/');
    if (path === '/after-delete' && req.method === 'GET') return go(res, valid(req) ? await relaxed(sessions.get(cookie(req)), qs(parse(url.searchParams))) : '/');
    if (path === '/category' && req.method === 'POST') return valid(req) ? await categorize(req, res) : go(res, '/');
    if (path === '/paperless' && req.method === 'POST') return valid(req) ? await toPaperless(req, res) : go(res, '/');
    if (path !== '/' || req.method !== 'GET') return send(res, 404, failure('Seite nicht gefunden.'));
    if (!valid(req)) return send(res, 200, login());
    await search(req, res, url.searchParams);
  } catch (e) {
    console.error('Fehler:', e.message);
    if (!res.headersSent) send(res, e.code === 413 ? 413 : 500, failure('Die Abfrage ist fehlgeschlagen. Details stehen im Container-Log.'));
  }
});
server.listen(Number(process.env.PORT || 8080), () => console.log('Mail-Archiver on Steroids (Anhangsuche) bereit'));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => pool.end().then(() => process.exit(0))); server.closeAllConnections(); });
