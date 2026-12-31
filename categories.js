import { createHash } from 'node:crypto';
// Feste Regeln fuer die Kategorien. Reihenfolge = Vorrang: Handzuordnung, Absenderregel, Dateiname, Bild, Betreff, Absender.
// Verglichen wird in Kleinschreibung, _ - . , / und Ziffern zaehlen als Leerzeichen. \\m und \\M sind Wortanfang und Wortende.
// Postgres merkt sich 32 uebersetzte Muster je Verbindung, deshalb wenige, zusammengefasste Muster.
export const CATS = {
  rechnung: 'Rechnung', vertrag: 'Vertrag', versicherung: 'Versicherung', bank: 'Bank / Steuer', behoerde: 'Behörde / Recht',
  reise: 'Reise / Tickets', versand: 'Versand / Bestellung', foto: 'Fotos', signatur: 'Signatur / Logo', sonstiges: 'Sonstiges',
};
const TEXT = [
  ['bank', 'konto ?ausz(u|ü)g|kreditkarten?(ab)?rechnung|(gehalts|lohn|entgelt) ?(ab)?rechnung|gehaltszettel|lohnsteuer|steuer ?(bescheid|erkl|bescheinigung|berat|unterlagen)|\\m(einkommen|umsatz|gewerbe)?steuern?\\M|finanzamt|wertpapier|\\mdepot|darlehen|dividende|freistellungsauftrag|sepa'],
  ['versicherung', 'versicherung|\\mpolice\\M|krankenkasse|haftpflicht|beitragsrechnung|schaden(s|meldung|nummer|fall)|\\mevb\\M'],
  ['rechnung', 'rechnung|invoice|gutschrift|quittung|\\m(zahlungs|kauf|kassen)?belege?\\M|receipt|mahnung|zahlungserinnerung'],
  ['vertrag', 'vertrag|vertr(ä|ae)ge|contract\\M|\\magb\\M|gesch(ä|ae)ftsbedingungen|k(ü|ue)ndigung|widerruf'],
  ['behoerde', 'bescheid\\M|gericht\\M|anwalt|\\mkanzlei|beh(ö|oe)rde|bu(ß|ss)geld|vollmacht|\\mklage|standesamt|b(ü|ue)rgeramt|landratsamt|kindergeld|elterngeld|\\murkunde'],
  ['reise', '(online|bahn|flug|handy|eintritts|konzert|print|\\me) ?tickets?\\M|\\mtickets\\M|eintrittskarte|fahrkarte|boarding|bordkarte|\\mfl(u|ü)ge?\\M|flight|\\mhotel|buchungsbest|reservierung|itinerary|\\mreise|mietwagen'],
  ['versand', 'lieferschein|retoure|r(ü|ue)cksende|versand|paket ?(schein|marke)|\\msendung|bestellung|bestellbest|auftragsbest|\\morder\\M|shipping|sendungsverfolgung|delivery note'],
];
const FROM = [
  ['bank', 'sparkasse|volksbank|raiffeisen|\\mbank\\M|[a-z]{3}bank\\M|comdirect|\\mdkb\\M|\\ming\\M|finanzamt|\\melster\\M|steuerberat'],
  ['versicherung', 'versicherung|allianz|\\mhuk\\M|\\mergo\\M|\\maxa\\M|\\mdevk\\M|\\mtk\\M|barmer|\\maok\\M|\\mdak\\M'],
  ['behoerde', 'gericht|anwalt|\\mkanzlei|landratsamt|stadtverwaltung|\\mbund de\\M'],
  ['reise', '\\mbahn\\M|lufthansa|booking com|airbnb|ryanair|eurowings|eventim|\\mhotel'],
  ['versand', '\\mdhl\\M|hermes|\\mdpd\\M|\\mups\\M|\\mgls\\M|amazon|\\mebay\\M'],
];
const flat = (x) => `translate(lower(normalize(coalesce(${x}, ''), NFC)), '_-.,/@0123456789', '${' '.repeat(16)}')`;
const when = (list, x) => list.map(([k, re]) => `WHEN ${flat(x)} ~ '${re}' THEN '${k}'`).join('\n ');
const IMAGE = `(a."ContentType" ILIKE 'image/%' OR a."FileName" ~* '\\.(jpe?g|png|gif|bmp|tiff?|webp|heic|svg)$')`;

export const SENDER = `lower(btrim(coalesce(substring(e."From" from '<([^<>]+)>'), e."From")))`;
export const CAT_JOIN = `LEFT JOIN anhangsuche.attachment_category ac ON ac.attachment_id = a."Id"
    LEFT JOIN anhangsuche.sender_category sc ON NOT e."IsOutgoing" AND sc.sender = ${SENDER}
    LEFT JOIN anhangsuche.auto_category au ON au.attachment_id = a."Id"`;
export const CAT = `coalesce(ac.category, sc.category, au.category, 'sonstiges')`;
const AUTO = `CASE
 WHEN a."FileName" ~* '(\\.(p7s|p7m|asc|vcf|sig)|^winmail\\.dat)$' THEN 'signatur'
 WHEN ${IMAGE} AND (a."Size" < 15360 OR (a."Size" < 153600 AND a."FileName" ~* '^(image|logo|signatur|icon|banner|facebook|instagram|linkedin|twitter|xing|youtube|outlook-)')) THEN 'signatur'
 ${when(TEXT, 'a."FileName"')}
 WHEN ${IMAGE} AND a."FileName" !~* 'scan' THEN 'foto'
 ${when(TEXT, 'e."Subject"')}
 ${when(FROM, `CASE WHEN e."IsOutgoing" THEN '' ELSE e."From" END`)}
 ELSE 'sonstiges' END`;
// Die Regeln sind zu teuer fuer jeden Seitenaufruf: Ergebnis einmal je Anhang speichern, bei geaenderten Regeln neu berechnen.
const VERSION = createHash('sha256').update(AUTO).digest('hex').slice(0, 16);
const STALE = `FROM mail_archiver."EmailAttachments" a JOIN mail_archiver."ArchivedEmails" e ON e."Id" = a."ArchivedEmailId"
  LEFT JOIN anhangsuche.auto_category au ON au.attachment_id = a."Id" WHERE au.rules IS DISTINCT FROM '${VERSION}'`;
export const IS_STALE = `SELECT EXISTS (SELECT 1 ${STALE}) AS stale`;
export const REFILL = `INSERT INTO anhangsuche.auto_category SELECT a."Id", ${AUTO}, '${VERSION}' ${STALE}
  ON CONFLICT (attachment_id) DO UPDATE SET category = excluded.category, rules = excluded.rules`;
export const CAT_ORDER = `array_position(ARRAY[${Object.keys(CATS).map((k) => `'${k}'`).join(',')}], ${CAT})`;
