// Hinweise auf Spam und Phishing, nur aus Absender, Empfaenger, Betreff, Ordner und Anhangsnamen. Mailtexte liest die Anhangsuche nicht.
// Jedes Merkmal gibt Punkte. Das Ergebnis ist ein Hinweis zum Durchsehen, kein Urteil.
export const LEVELS = { auffaellig: ['Auffällig', 2], stark: ['Stark verdächtig', 4] };

const FREEMAIL = /^(gmail|googlemail|yahoo|ymail|rocketmail|hotmail|outlook|live|msn|aol|mail|inbox|gmx|protonmail|proton|zoho|yandex|qq|163|126|sina|naver|hanmail|daum)\.(com|net|org|me|ru|co\.\w\w|com\.\w\w|fr|es|it|us|in)$/;
// Private Postfaecher auslaendischer Internetanbieter werden oft gekapert und fuer Betrugsmails benutzt
const PROVIDER = /(^|\.)(breezeline|metrocast|cablespeed|comcast|verizon|cox|charter|att|sbcglobal|bellsouth|windstream|centurylink|optonline|earthlink|frontier|suddenlink|roadrunner|juno|netzero|shaw|rogers|telus|sympatico|bigpond|optusnet|btinternet|talktalk|virginmedia|libero|virgilio|tiscali|orange|wanadoo|laposte|uol|terra|eonet|nifty|biglobe|ocn|docomo|plala|so-net)\.(com|net|ca|com\.au|net\.au|co\.uk|it|fr|com\.br|ne\.jp|co\.jp)$/;
const USUAL_TLD = /\.(de|com|net|org|eu|at|ch|info|io|app|dev|blog|shop|cloud|gmbh|berlin|koeln|cologne|hamburg|bayern|tv|me|biz|lu|li|nl|be|fr|it|es|uk|ie|dk|se|no|fi|pl|cz|us|ai|co|email|online|gov|edu|int|travel|events|games|tech|digital|academy|news|media|center|berlin|saarland|ruhr|nrw)$/;
const SCAM = /\b(barrister|beneficiary|inheritance|next of kin|lottery|jackpot winner|you(r email)? (have |has )?won|donation|grant award|compensation|unclaimed|atm card|western union|moneygram|million (dollars?|euros?|usd)|(usd|us\$|\$|€) ?\d[\d.,]* ?(m|million)\b|investment (proposal|opportunity)|business (proposal|proposition)|loan offer|bitcoin|crypto|wallet|urgent (reply|response|attention)|confidential|dear (friend|beneficiary|winner|customer)|account (has been |is |was )?(suspended|locked|limited)|verify your|unusual (sign|activity)|password (expire|reset required)|final (notice|warning)|viagra|cialis|casino|sexy?|dating)\b|erbschaft|spende von|gewinnbenachrichtigung|sie haben gewonnen|(konto|zugang|karte) (wurde |ist |wird )?(gesperrt|eingeschränkt|deaktiviert)|bestätigen sie ihre? (daten|konto|identität)|ungewöhnliche (aktivität|anmeldung)|letzte (mahnung|warnung)|potenz/;
const TITLE = /barrister|attorney|lawyer|diplomat|lottery|loan|funds?\b|donation|foundation|winner|western\.?union|unitednations|(^|[._-])(fbi|imf|dr|mrs?|rev|sgt|gen|capt)[._-]/;
const GREETING = /^((re|fw|fwd|aw|wg): *)*(hello|hi|hey|hallo|dear|greetings?|good (day|morning|evening)|attention|attn|important|urgent|reply|please|proposal|help)?[\s!.,?:-]*$/;
// Marke im Namen oder Betreff, aber andere Absenderdomain
const BRAND = /\b(paypal|amazon|ebay|klarna|sparkasse|volksbank|commerzbank|postbank|comdirect|dkb|dhl|hermes|dpd|netflix|spotify|apple|icloud|microsoft|office ?365|google|telekom|vodafone|1&1|ionos|strato|elster|finanzamt|zoll|visa|mastercard)\b/;
const DANGER = '\\.(exe|scr|pif|com|bat|cmd|vbs|vbe|jse?|wsf|hta|lnk|jar|iso|img|ace|docm|xlsm|html?|shtml|one)$';

const MAILS = `SELECT e."Id" AS id, e."Subject" AS subject, e."From" AS sender, e."To" AS recipient, e."FolderName" AS folder, e."IsOutgoing" AS outgoing,
  EXISTS (SELECT 1 FROM mail_archiver."EmailAttachments" a WHERE a."ArchivedEmailId" = e."Id" AND a."FileName" ~* '${DANGER}') AS danger
  FROM mail_archiver."ArchivedEmails" e`;

const plain = (s) => (s ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').toLowerCase().trim();
const addresses = (s) => plain(s).match(/[^\s<>,;"'()]+@[^\s<>,;"'()]+/g) ?? [];
const address = (s) => plain(/<([^<>]+)>/.exec(s ?? '')?.[1] ?? s);

export function rate(m, count) {
  const addr = address(m.sender), at = addr.lastIndexOf('@'), local = addr.slice(0, at), domain = addr.slice(at + 1);
  const name = /</.test(m.sender ?? '') ? plain(m.sender.replace(/<[^<>]*>/g, '')) : '', subject = plain(m.subject), why = [];
  let points = 0;
  const hit = (n, text) => { points += n; why.push(text); };
  const free = FREEMAIL.test(domain), foreign = PROVIDER.test(domain), odd = !USUAL_TLD.test(domain);
  if (/(^|[^a-z])(spam|junk|bulk)/.test(plain(m.folder))) hit(4, 'lag im Spam-Ordner');
  if (at < 1) hit(2, 'keine gültige Absenderadresse');
  else {
    if (free) hit(1, 'Freemail-Adresse');
    else if (foreign) hit(1, 'ausländischer Internetanbieter');
    else if (odd) hit(1, `ungewöhnliche Domain .${domain.split('.').pop()}`);
    if ((free || foreign || odd) && /\d{3,}/.test(local)) hit(1, 'Zahlen in der Adresse');
    if (domain.includes('xn--')) hit(2, 'Domain mit Sonderzeichen');
    if (TITLE.test(local) || TITLE.test(name)) hit(2, 'typischer Betrugsname');
    const claimed = BRAND.exec(name)?.[1] ?? (free || foreign || odd ? BRAND.exec(subject)?.[1] : null);
    if (claimed && !domain.replace(/[^a-z0-9]/g, '').includes(claimed.replace(/[^a-z0-9]/g, '')) && !(claimed === 'icloud' && domain.endsWith('apple.com'))) hit(3, `nennt „${claimed}“, kommt aber von ${domain}`);
  }
  if (SCAM.test(subject)) hit(2, 'typische Betreffwörter');
  else if (points && GREETING.test(subject)) hit(1, subject ? 'nichtssagender Betreff' : 'leerer Betreff');
  if (/[\u{1d400}-\u{1d7ff}\u200b-\u200d\u2060]/u.test(m.subject ?? '')) hit(2, 'getarnte Schriftzeichen im Betreff');
  const to = addresses(m.recipient);
  if (!to.length || (to.length === 1 && to[0] === addr)) hit(1, 'kein echter Empfänger');
  if (m.danger) hit(2, 'riskanter Anhang');
  // Seltenheit allein ist normal und zaehlt nur zusammen mit einem anderen Merkmal
  if (points && count <= 2) hit(1, count === 1 ? 'nur 1 Mail vom Absender' : 'nur 2 Mails vom Absender');
  if (count >= 10) points -= 2;
  return { points, why };
}

// Liefert Mail-ID -> Gruende. Wem man selbst schon geschrieben hat, der gilt als bekannt.
export async function suspicious(pool, level) {
  const { rows } = await pool.query(MAILS), known = new Set(), counts = new Map(), found = new Map();
  for (const m of rows) {
    if (m.outgoing) for (const a of addresses(m.recipient)) known.add(a);
    else { const a = address(m.sender); counts.set(a, (counts.get(a) ?? 0) + 1); }
  }
  for (const m of rows) {
    const a = address(m.sender);
    if (m.outgoing || known.has(a)) continue;
    const r = rate(m, counts.get(a));
    if (r.points >= LEVELS[level][1]) found.set(m.id, r.why);
  }
  return found;
}
