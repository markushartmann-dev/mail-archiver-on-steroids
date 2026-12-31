// Schickt PDFs an Paperless-ngx und fragt den Stand der Verarbeitung ab.
const URL_ = (process.env.PAPERLESS_URL || '').trim().replace(/\/+$/, ''), TOKEN = (process.env.PAPERLESS_TOKEN || '').trim();
export const enabled = Boolean(URL_ && TOKEN);
export const PAPERLESS_LINK = (process.env.PAPERLESS_URL_PUBLIC || URL_).trim().replace(/\/+$/, '');
const call = (path, ms, o = {}) => fetch(URL_ + path, { ...o, redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { Authorization: `Token ${TOKEN}` } });

export async function upload(name, data) {
  const body = new FormData();
  body.append('document', new Blob([data], { type: 'application/pdf' }), /\.pdf$/i.test(name) ? name : `${name || 'anhang'}.pdf`);
  let r;
  try { r = await call('/api/documents/post_document/', 60000, { method: 'POST', body }); } catch (e) { throw Object.assign(new Error('Paperless ist nicht erreichbar'), { stop: true, cause: e }); }
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Paperless lehnt den API-Token ab'), { stop: true });
  if (!r.ok) throw new Error(`Paperless antwortet mit Fehler ${r.status}`);
  const id = String(await r.json());
  if (!/^[\w-]{8,64}$/.test(id)) throw new Error('Unerwartete Antwort von Paperless');
  return id;
}

// null = noch in Arbeit oder gerade nicht feststellbar. API 9 und 10 benennen die Felder unterschiedlich.
export async function outcome(task) {
  try {
    const r = await call(`/api/tasks/?task_id=${encodeURIComponent(task)}`, 3000);
    if (!r.ok) return null;
    const j = await r.json(), t = (Array.isArray(j) ? j : j.results ?? [])[0];
    const status = String(t?.status ?? '').toUpperCase();
    if (status !== 'SUCCESS' && status !== 'FAILURE' && status !== 'REVOKED') return null;
    const d = t.result_data ?? {}, doc = Number(t.related_document_ids?.[0] ?? t.related_document ?? d.document_id);
    return { status: status === 'SUCCESS' ? 'ok' : 'failed', doc: Number.isInteger(doc) && doc > 0 ? doc : null,
      message: String(t.result ?? d.reason ?? d.error_message ?? (d.duplicate_of ? `Duplikat von Dokument ${d.duplicate_of}` : '')).slice(0, 500) };
  } catch { return null; }
}
