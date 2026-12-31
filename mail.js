import { bytes, esc, failure, isPdf, layout, viewable } from './view.js';
// Mailansicht. Der HTML-Teil einer Mail ist fremder Inhalt: er laeuft in einem eigenen, abgeschotteten Rahmen
// (kein Skript, keine Formulare, keine Verbindung nach aussen). Externe Bilder gibt es nur auf Klick.
const SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';
const REMOTE = /\b(?:src|srcset|background)\s*=\s*["']?\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\//i;
const CID = /((?:\bsrc|\bbackground)\s*=\s*["']?\s*|url\(\s*["']?\s*)cid:([^"'\s)>]+)/gi;
const MAX_INLINE = 30 * 1048576;
const FRAME = { 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; frame-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'" };

const key = (s) => String(s ?? '').trim().replace(/^<|>$/g, '').toLowerCase();
const ref = (s) => { const t = s.replace(/&amp;/gi, '&'); try { return key(decodeURIComponent(t)); } catch { return key(t); } };
const HTML = `coalesce(nullif(e."BodyUntruncatedHtml", ''), e."HtmlBody", '')`;

export const mailFailure = (send, res, code, msg) => send(res, code, failure(msg), FRAME);

export async function mailPage(pool, send, res, id, images) {
  const m = (await pool.query(`SELECT e."Subject" AS subject, e."From" AS sender, e."To" AS recipient, e."Cc" AS cc, e."Bcc" AS bcc, e."FolderName" AS folder, m."Name" AS account,
    to_char(e."SentDate", 'DD.MM.YYYY HH24:MI') AS sent, ${HTML} AS html, coalesce(nullif(e."BodyUntruncatedText", ''), e."Body", '') AS text
    FROM mail_archiver."ArchivedEmails" e LEFT JOIN mail_archiver."MailAccounts" m ON m."Id" = e."MailAccountId" WHERE e."Id" = $1`, [id])).rows[0];
  if (!m) return mailFailure(send, res, 404, 'Diese Mail ist nicht mehr vorhanden.');
  const html = m.html.trim() !== '', used = new Set([...m.html.matchAll(CID)].map((x) => ref(x[2])));
  // Bilder, die schon im Mailtext stehen, nicht noch einmal als Anhang auffuehren
  const files = (await pool.query(`SELECT "Id" AS id, "FileName" AS name, "ContentType" AS ctype, "Size"::float8 AS size, "ContentId" AS cid FROM mail_archiver."EmailAttachments" WHERE "ArchivedEmailId" = $1 ORDER BY "Id"`, [id])).rows
    .filter((x) => !x.cid || !used.has(key(x.cid)));
  const line = (label, v) => v ? `<dt>${label}</dt><dd>${esc(v)}</dd>` : '';
  const hint = html && REMOTE.test(m.html) ? `<p class="remote">${images ? 'Externe Bilder werden geladen.' : 'Externe Bilder sind blockiert, damit der Absender nicht sieht, dass du die Mail öffnest.'} <a class="swap" href="/mail/${id}${images ? '' : '?bilder=1'}">${images ? 'Wieder blockieren' : 'Bilder laden'}</a></p>` : '';
  send(res, 200, layout(`<main class="mailview"><div class="mhead"><h1>${esc(m.subject || '(kein Betreff)')}</h1>
<dl>${line('Von', m.sender)}${line('An', m.recipient)}${line('Cc', m.cc)}${line('Bcc', m.bcc)}${line('Datum', m.sent)}${line('Ordner', [m.account, m.folder].filter(Boolean).join(' / '))}</dl>
${files.length ? `<ul class="matt" aria-label="Anhänge">${files.map((x) => `<li><a href="/${viewable(x) ? 'view' : 'download'}/${x.id}"${viewable(x) ? ' target="_blank"' : ''} title="${viewable(x) ? (isPdf(x) ? 'PDF' : 'Bild') + ' in neuem Tab öffnen' : 'Herunterladen'}">${esc(x.name || '(ohne Namen)')}</a> <small>${bytes(x.size)}</small></li>`).join('')}</ul>` : ''}${hint}</div>
${html ? `<iframe title="Mailtext" sandbox="${SANDBOX}" src="/mail/${id}/html${images ? '?bilder=1' : ''}"></iframe>` : `<div class="mtext" tabindex="0">${m.text.trim() ? esc(m.text) : 'Diese Mail hat keinen Text.'}</div>`}</main>`), FRAME);
}

export async function mailHtml(pool, send, res, id, images, inlineType) {
  const m = (await pool.query(`SELECT ${HTML} AS html FROM mail_archiver."ArchivedEmails" e WHERE e."Id" = $1`, [id])).rows[0];
  if (!m) return mailFailure(send, res, 404, 'Diese Mail ist nicht mehr vorhanden.');
  const used = new Set([...m.html.matchAll(CID)].map((x) => ref(x[2]))), data = new Map(); let room = MAX_INLINE;
  if (used.size) {
    const parts = (await pool.query('SELECT "Id" AS id, "ContentId" AS cid, "Size"::float8 AS size FROM mail_archiver."EmailAttachments" WHERE "ArchivedEmailId" = $1 AND "ContentId" IS NOT NULL', [id])).rows.filter((x) => used.has(key(x.cid)) && x.size < MAX_INLINE);
    for (const x of parts) {
      const b = (await pool.query(`SELECT coalesce(c."Content", a."Content") AS data FROM mail_archiver."EmailAttachments" a LEFT JOIN mail_archiver."AttachmentContents" c ON c."Id" = a."AttachmentContentId" WHERE a."Id" = $1`, [x.id])).rows[0]?.data;
      const type = b && inlineType(b);
      if (type?.startsWith('image/')) data.set(key(x.cid), `data:${type};base64,${b.toString('base64')}`);
    }
  }
  const body = m.html.replace(/^\s*<!doctype[^>]*>/i, '').replace(CID, (all, before, cid) => {
    const uri = data.get(ref(cid)); if (!uri || uri.length > room) return all;
    room -= uri.length; return before + uri;
  });
  send(res, 200, `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:14px;font-family:"Segoe UI",Arial,sans-serif;background:#fff;color:#111}img{max-width:100%}</style>${body}`, {
    'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `sandbox ${SANDBOX}; default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https: http:' : ''}; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
  });
}
