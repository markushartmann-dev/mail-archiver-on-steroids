// Name und Banner. Bewegung und Farben der Schrift stehen in public/style.css, weil die CSP keine Inline-Styles erlaubt.
export const NAME = 'Mail-Archiver on Steroids';

// Rechter Arm; der linke ist gespiegelt. Erst dunkle Kontur, dann Haut, dann Muskelschatten.
const limb = (color, extra) => `<g fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">
<path d="M0 6 34 8" stroke-width="${19 + extra}"/><path d="M36 7 31-27" stroke-width="${15 + extra}"/></g>
<g fill="${color}" stroke="${color}" stroke-width="${extra}"><ellipse cx="15" cy="-4" rx="14" ry="12"/><circle cx="2" cy="4" r="12"/><rect x="20" y="-46" width="21" height="19" rx="7"/></g>`;
const arm = `${limb('#0b1a2a', 5)}${limb('url(#skin)', 0)}
<g fill="none" stroke="#a34a1c" stroke-width="1.8" stroke-linecap="round"><path d="M4-7Q15-17 26-5M8 9Q17 14 27 10M12-9Q17-12 21-8M25-46v7M30.500-46v7M36-46v7M22-36h12"/></g>`;

const mascot = `<svg class="mascot" viewBox="0 0 200 120" aria-hidden="true" focusable="false">
<defs><linearGradient id="skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc48a"/><stop offset="1" stop-color="#ee8a4a"/></linearGradient>
<linearGradient id="mail" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#b9dcf7"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="#6cf08a" stop-opacity=".6"/><stop offset="1" stop-color="#6cf08a" stop-opacity="0"/></radialGradient></defs>
<ellipse class="aura" cx="100" cy="64" rx="98" ry="56" fill="url(#glow)"/>
<g class="armr"><g transform="translate(138 64)">${arm}</g></g><g class="arml"><g transform="translate(62 64) scale(-1 1)">${arm}</g></g>
<g stroke="#0b1a2a" stroke-width="3" stroke-linejoin="round"><rect x="56" y="36" width="88" height="62" rx="8" fill="url(#mail)"/><path d="M58 95 88 70M142 95 112 70" fill="none" stroke="#7fa9c9" stroke-width="2.500"/><path d="M57 40 95 70q5 4 10 0l38-30q-2-4-7-4H64q-5 0-7 4Z" fill="#e4f2fd"/></g>
<path d="M57 42h86v7l-22 1-5 5H105l-3-5h-4l-3 5H84l-5-5-22-1Z" fill="#e23b3b" stroke="#0b1a2a" stroke-width="2"/>
<g fill="#fff"><path d="M76 45h15l-3 7h-8ZM109 45h15l-4 7h-8Z"/></g><circle cx="86" cy="48" r="2.400" fill="#0b1a2a"/><circle cx="114" cy="48" r="2.400" fill="#0b1a2a"/>
<path d="M88 82q12 9 25-2" fill="none" stroke="#0b1a2a" stroke-width="3" stroke-linecap="round"/></svg>`;

const bolt = '<svg class="bolt" viewBox="0 0 24 40" aria-hidden="true" focusable="false"><path d="M15 1 2 23h8L7 39 22 15h-9Z" fill="#ffe14d" stroke="#0b1a2a" stroke-width="1.500" stroke-linejoin="round"/></svg>';

// href = Adresse von mail-archiver, schon maskiert; ohne href nur Text
export const banner = (href, tag = 'strong') => `<div class="banner">${mascot}<${tag} class="brand">${href ? `<a href="${href}" title="Mail-Archiver öffnen">Mail-Archiver</a>` : '<span>Mail-Archiver</span>'} <em>on Steroids</em></${tag}>${bolt}</div>`;
