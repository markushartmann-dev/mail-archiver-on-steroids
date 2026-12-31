import { CATS, CAT, CAT_JOIN, CAT_ORDER, SENDER } from './categories.js';
import { LEVELS } from './suspicion.js';
// Baut aus den URL-Parametern eine parametrisierte Abfrage. Benutzereingaben landen nie im SQL-Text.
const ext = (list) => `(a."FileName" ~* '\\.(${list})$')`;
export const TYPES = {
  pdf: ['PDF', `(${ext('pdf')} OR a."ContentType" ILIKE 'application/pdf%')`],
  word: ['Word / Text', ext('docx?|docm|dotx?|odt|rtf|txt')],
  excel: ['Excel / CSV', ext('xlsx?|xlsm|xlsb|ods|csv')],
  ppt: ['PowerPoint', ext('pptx?|ppsx?|pptm|odp')],
  image: ['Bilder', `(a."ContentType" ILIKE 'image/%' OR ${ext('jpe?g|png|gif|bmp|tiff?|webp|heic|svg')})`],
  archive: ['Archive (ZIP, …)', ext('zip|rar|7z|tar|gz|tgz|bz2|xz')],
  media: ['Audio / Video', `(a."ContentType" ~* '^(audio|video)/' OR ${ext('mp3|m4a|wav|ogg|mp4|mov|avi|mkv|wmv')})`],
  calendar: ['Kalender / Kontakte', `(a."ContentType" ILIKE 'text/calendar%' OR ${ext('ics|vcf')})`],
  mail: ['Angehängte Mails', `(a."ContentType" ILIKE 'message/rfc822%' OR ${ext('eml|msg')})`],
};
const known = Object.values(TYPES).map((t) => t[1]).join(' OR ');
TYPES.other = ['Sonstige', `NOT (${known})`];

export const SORTS = {
  size: 'coalesce(sum(a."Size"), 0)', date: 'e."SentDate"', name: 'min(lower(a."FileName"))',
  from: 'lower(e."From")', subject: 'lower(e."Subject")', category: `min(CASE WHEN a."Id" IS NOT NULL THEN ${CAT_ORDER} END)`,
};
export const PAGE = 200;
export const SMALL = 50 * 1024;
const MB = 1048576;

// * ist Platzhalter, alles andere wird woertlich gesucht
const like = (s) => '%' + s.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '%') + '%';
const num = (s) => { const n = Number(String(s ?? '').trim().replace(',', '.')); return s && Number.isFinite(n) && n >= 0 && n < 1e6 ? n : null; };
const int = (s) => (/^\d{1,9}$/.test(s ?? '') ? Number(s) : null);
const date = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s) ? s : null);

// Empfangene Mails je Absenderadresse, ueber das ganze Archiv gezaehlt (Zahl unter dem Absender in der Mailliste)
export const SENDER_COUNTS = `SELECT ${SENDER} AS addr, count(*)::int AS n FROM mail_archiver."ArchivedEmails" e WHERE NOT e."IsOutgoing" AND ${SENDER} = ANY($1::text[]) GROUP BY 1`;
// Hauptdomain des Absenders: mail.etsy.com und etsy.com zaehlen zusammen, bei co.uk und aehnlichen gehoert ein Teil mehr dazu
const HOST = `substring(${SENDER} from '@([^@]+)$')`;
const DOMAIN = `coalesce(substring(${HOST} from '([^.]+\\.((co|com|net|org|gov|gv|ac|edu|or|ne)\\.[a-z]{2}|[^.]+))$'), ${HOST})`;
// Sortierung der Absenderliste
export const BY = { mails: 'mails', from: 'addr', date: 'max(e."SentDate")', files: 'files', size: 'size' };
// Eine vollstaendige Adresse meint genau diesen Absender, alles andere ist eine Teilsuche
const FULL = /^[^\s@*<>]+@[^\s@*<>]+\.[^\s@*<>.]{2,}$/;

const words = (s) => s.split(/\s+/).filter(Boolean);
// Cc und Mailtext: je Suchwort einmal durchsuchen und nur die Mail-IDs weitergeben, sonst liefe die Textsuche in jeder Teilabfrage erneut
export async function deepHits(pool, f) {
  if (!f.deep || !f.s) return null;
  const hits = [];
  for (const w of words(f.s)) hits.push((await pool.query('SELECT "Id" AS id FROM mail_archiver."ArchivedEmails" WHERE "Cc" ILIKE $1 OR "Bcc" ILIKE $1 OR "Body" ILIKE $1', [like(w)])).rows.map((r) => r.id));
  return hits;
}

export function parse(p) {
  const text = (k) => (p.get(k) ?? '').replace(/\0/g, '').trim().slice(0, 200);
  const sort = Object.hasOwn(SORTS, p.get('sort') ?? '') ? p.get('sort') : 'size';
  return {
    s: text('s'), q: text('q'), subject: text('subject'), from: text('from'), folder: (p.get('folder') ?? '').replace(/\0/g, '').slice(0, 1000),
    type: Object.hasOwn(TYPES, p.get('type') ?? '') ? p.get('type') : '',
    category: Object.hasOwn(CATS, p.get('category') ?? '') ? p.get('category') : '',
    min: num(p.get('min')), max: num(p.get('max')),
    since: date(p.get('since')), until: date(p.get('until')),
    account: int(p.get('account')), many: int(p.get('many')) || null, suspect: Object.hasOwn(LEVELS, p.get('suspect') ?? '') ? p.get('suspect') : '', small: p.get('small') === '1', deep: p.get('deep') === '1',
    group: p.get('group') === 'domain' ? 'domain' : '', domain: text('domain').toLowerCase(),
    by: Object.hasOwn(BY, p.get('by') ?? '') ? p.get('by') : 'mails', bydir: p.get('bydir') === 'asc' ? 'asc' : 'desc',
    sort, dir: p.get('dir') === 'asc' ? 'asc' : 'desc', page: Math.max(1, Math.min(int(p.get('page')) ?? 1, 100000)),
  };
}

// suspects = IDs der verdaechtigen Mails, nur bei gesetztem Filter; hits = Treffer in Cc und Mailtext je Suchwort
export function build(f, suspects, hits = null) {
  const where = [], args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replaceAll('?', '$' + args.length)); };
  // Freie Suche: jedes Wort muss in Betreff, Absender, Empfaenger oder Dateiname vorkommen
  words(f.s).forEach((w, i) => {
    let also = '';
    if (hits) { args.push(hits[i]); also = ` OR e."Id" = ANY($${args.length}::int[])`; }
    add(`(e."Subject" ILIKE ? OR e."From" ILIKE ? OR e."To" ILIKE ? OR a."FileName" ILIKE ?${also})`, like(w));
  });
  for (const w of f.q.split(/\s+/).filter(Boolean)) add('a."FileName" ILIKE ?', like(w));
  for (const w of f.subject.split(/\s+/).filter(Boolean)) add('e."Subject" ILIKE ?', like(w));
  if (FULL.test(f.from)) add(`${SENDER} = ?`, f.from.toLowerCase());
  else if (f.from) add('e."From" ILIKE ?', like(f.from));
  if (f.suspect) add('e."Id" = ANY(?::int[])', suspects);
  if (f.domain) add(`NOT e."IsOutgoing" AND ${DOMAIN} = ?`, f.domain);
  if (f.folder) add('e."FolderName" = ?', f.folder);
  if (f.account !== null) add('e."MailAccountId" = ?', f.account);
  if (f.min !== null) add('a."Size" >= ?::bigint', Math.round(f.min * MB));
  if (f.max !== null) add('a."Size" <= ?::bigint', Math.round(f.max * MB));
  if (f.since) add('e."SentDate" >= ?::date', f.since);
  if (f.until) add('e."SentDate" < ?::date + 1', f.until);
  if (f.type) where.push(TYPES[f.type][1]);
  // Steht in der Verknuepfung statt in WHERE: Mails ohne (sichtbaren) Anhang bleiben so als Zeile mit leerem a erhalten.
  // Filter auf Dateiname, Typ oder Groesse schliessen sie von selbst aus, weil der Vergleich dann NULL ergibt.
  const visible = f.small ? 'true' : `NOT (a."ContentType" ILIKE 'image/%' AND a."Size" < ${SMALL})`;
  const from = () => `FROM mail_archiver."ArchivedEmails" e
    LEFT JOIN mail_archiver."EmailAttachments" a ON a."ArchivedEmailId" = e."Id" AND ${visible}
    ${CAT_JOIN}
    ${where.length ? 'WHERE ' + where.join('\n AND ') : ''}`;
  const cats = `SELECT CASE WHEN a."Id" IS NULL THEN 'ohne' ELSE ${CAT} END AS category, count(DISTINCT e."Id")::int AS n ${from()} GROUP BY GROUPING SETS ((1), ())`, catArgs = [...args];
  // Nicht ueber add(): die Regeln enthalten selbst Fragezeichen
  if (f.category) { args.push(f.category); where.push(`a."Id" IS NOT NULL AND ${CAT} = $${args.length}`); }
  const base = from(), key = f.group === 'domain' ? DOMAIN : SENDER;
  return {
    args, cats, catArgs,
    // Mails der angekreuzten Absender oder Domains, mit denselben Filtern wie in der Liste
    senderMails: `SELECT DISTINCT e."Id" AS mail, ${key} AS addr, e."Subject" AS subject, e."From" AS sender, e."SentDate" AS at, to_char(e."SentDate", 'DD.MM.YYYY') AS sent
      ${base}${where.length ? ' AND' : 'WHERE'} NOT e."IsOutgoing" AND ${key} = ANY($${args.length + 1}::text[]) ORDER BY e."SentDate" DESC, e."Id" DESC`,
    // Absenderliste: gezaehlt werden die Mails, die zu den uebrigen Filtern passen
    senders: `SELECT g.*, count(*) OVER ()::int AS total, sum(g.mails) OVER ()::int AS total_mails FROM (
      SELECT ${key} AS addr, count(DISTINCT ${SENDER})::int AS senders, count(DISTINCT e."Id")::int AS mails, count(a."Id")::int AS files, coalesce(sum(a."Size"), 0)::float8 AS size,
      to_char(max(e."SentDate"), 'DD.MM.YYYY') AS last, row_number() OVER (ORDER BY ${{ mails: 'count(DISTINCT e."Id")', from: key, date: BY.date, files: 'count(a."Id")', size: 'coalesce(sum(a."Size"), 0)' }[f.by]} ${f.bydir} NULLS LAST, ${key}) AS pos
      ${base}${where.length ? ' AND' : 'WHERE'} NOT e."IsOutgoing" AND ${key} <> '' GROUP BY 1 HAVING count(DISTINCT e."Id") >= $${args.length + 1}::int) g
      ORDER BY g.pos LIMIT ${PAGE} OFFSET ${(f.page - 1) * PAGE}`,
    count: `SELECT count(a."Id")::int AS n, coalesce(sum(a."Size"), 0)::float8 AS bytes, count(DISTINCT e."Id")::int AS mails ${base}`,
    // Eine Zeile je Mail; Groesse und Sortierung beziehen sich auf die gefundenen Anhaenge
    list: `SELECT e."Id" AS mail, e."Subject" AS subject, e."From" AS sender, e."To" AS recipient, e."FolderName" AS folder,
      e."IsOutgoing" AS outgoing, ${SENDER} AS addr, to_char(e."SentDate", 'DD.MM.YYYY HH24:MI') AS sent, coalesce(sum(a."Size"), 0)::float8 AS size
      ${base} GROUP BY e."Id" ORDER BY ${SORTS[f.sort]} ${f.dir} NULLS LAST, ${f.sort === 'category' ? 'e."SentDate" DESC, ' : ''}e."Id" DESC LIMIT ${PAGE} OFFSET ${(f.page - 1) * PAGE}`,
    // Alle Anhaenge dieser Mails; hit = passt zu den Filtern
    files: `SELECT a."Id" AS id, e."Id" AS mail, a."FileName" AS name, a."ContentType" AS ctype, a."Size"::float8 AS size,
      ${CAT} AS category, CASE WHEN ac.category IS NOT NULL THEN 'hand' WHEN sc.category IS NOT NULL THEN 'absender' END AS cat_source,
      pl.status AS pl_status, pl.document_id AS pl_doc, pl.message AS pl_message, pl.task_id AS pl_task,
      coalesce((${[visible, ...where].join('\n AND ')}), false) AS hit
      FROM mail_archiver."EmailAttachments" a JOIN mail_archiver."ArchivedEmails" e ON e."Id" = a."ArchivedEmailId"
      ${CAT_JOIN}
      LEFT JOIN anhangsuche.paperless pl ON pl.attachment_id = a."Id"
      WHERE e."Id" = ANY($${args.length + 1}::int[]) ORDER BY ${f.sort === 'category' ? `${CAT_ORDER} ${f.dir}, ` : ''}a."Size" DESC, a."Id"`,
  };
}
