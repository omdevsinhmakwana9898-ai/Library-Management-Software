/** Enquiry poster copy and A4 layout. Editing these fields never includes the QR URL. */

export const POSTER_THEMES = {
  classic: { name: 'Classic', bg: '#f8f4ec', ink: '#1e293b', accent: '#1d4ed8', band: '#1e3a8a' },
  forest: { name: 'Forest', bg: '#f3f7f2', ink: '#14532d', accent: '#15803d', band: '#166534' },
  sunset: { name: 'Sunset', bg: '#fff7ed', ink: '#7c2d12', accent: '#c2410c', band: '#9a3412' },
  ink: { name: 'Ink', bg: '#f8fafc', ink: '#0f172a', accent: '#0f172a', band: '#0f172a' },
};

export const DEFAULT_POSTER = {
  heading: 'Join our library',
  message: 'Scan the code to send an enquiry. We will contact you.',
  phone: '',
  address: '',
  facilities: '',
  showPhone: false,
  showAddress: false,
  showLogo: true,
  theme: 'classic',
};

/** Pill badge shown under the QR code. */
export const POSTER_SCAN_LABEL = 'SCAN WITH PHONE CAMERA TO ENQUIRE';

const clip = (value, max) => String(value || '').trim().slice(0, max);

export function normalizePoster(input = {}, library = {}) {
  const theme = POSTER_THEMES[input.theme] ? input.theme : 'classic';
  const phone = clip(input.phone ?? library.phone, 40);
  const address = clip(input.address ?? library.address, 180);
  return {
    heading: clip(input.heading, 80) || library.name || DEFAULT_POSTER.heading,
    message: clip(input.message, 280) || DEFAULT_POSTER.message,
    phone,
    address,
    facilities: clip(input.facilities, 180),
    showPhone: Boolean(input.showPhone) && Boolean(phone),
    showAddress: Boolean(input.showAddress) && Boolean(address),
    showLogo: input.showLogo !== false,
    theme,
  };
}

/** A saved poster draft must not carry or rewrite the enquiry link. */
export function posterDraftOmitsUrl(draft) {
  return draft == null || draft.url == null && draft.token == null;
}

export function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function posterFacilities(poster) {
  return String(poster?.facilities || '').split(/[,•\n]/).map(s => s.trim()).filter(Boolean).slice(0, 8);
}

function headingClass(heading) {
  const n = String(heading || '').length;
  return n > 48 ? 'xlong' : n > 28 ? 'long' : '';
}

/** Inline SVG icons for the contact row (phone + map pin). */
export const POSTER_ICONS = {
  phone: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.5-1.2a2 2 0 0 1 2.1-.4c.8.3 1.7.5 2.6.6a2 2 0 0 1 2 1.7z"/></svg>',
  pin: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>',
};

/** Print-ready single-page A4 document. The QR image is embedded; the URL string is not rewritten. */
export function posterDocumentHtml({ poster, libraryName, logoUrl, qrDataUrl }) {
  const theme = POSTER_THEMES[poster?.theme] || POSTER_THEMES.classic;
  const facilities = posterFacilities(poster).map(item => `<li>${escapeHtml(item)}</li>`).join('');
  const initial = escapeHtml(String(libraryName || poster?.heading || 'L').trim().slice(0, 1).toUpperCase() || 'L');
  const logo = !poster?.showLogo ? ''
    : logoUrl
      ? `<div class="logo-box"><img class="logo" src="${escapeHtml(logoUrl)}" alt="" /></div>`
      : `<div class="logo-box"><div class="mark">${initial}</div></div>`;
  const contacts = [
    poster?.showPhone && poster.phone ? `<span class="contact">${POSTER_ICONS.phone}<span>${escapeHtml(poster.phone)}</span></span>` : '',
    poster?.showAddress && poster.address ? `<span class="contact">${POSTER_ICONS.pin}<span>${escapeHtml(poster.address)}</span></span>` : '',
  ].filter(Boolean).join('');
  const qr = String(qrDataUrl || '').startsWith('data:image/')
    ? `<img class="qr" src="${qrDataUrl}" alt="Enquiry QR code" />`
    : '<div class="qr qr-empty" aria-hidden="true"></div>';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(poster?.heading || libraryName || 'Enquiry poster')}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 210mm; height: 297mm; overflow: hidden; background: ${theme.bg}; color: ${theme.ink}; font-family: Georgia, "Times New Roman", serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: 210mm; height: 297mm; max-height: 297mm; overflow: hidden; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; padding: 14mm; page-break-after: avoid; break-after: avoid; background: ${theme.bg}; }
  .band { flex: 0 0 auto; display: flex; align-items: center; gap: 7mm; background: ${theme.band}; color: #fff; padding: 6mm 7mm; border-radius: 6mm; text-align: left; }
  .band.no-logo { justify-content: center; text-align: center; }
  .logo-box { flex: 0 0 auto; width: 28mm; height: 28mm; background: #fff; border-radius: 4mm; padding: 1.5mm; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 0.6mm rgba(255,255,255,.35); }
  .logo { width: 100%; height: 100%; object-fit: contain; display: block; border-radius: 2.5mm; }
  .mark { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-size: 15mm; font-weight: 700; color: ${theme.band}; line-height: 1; }
  .band-text { flex: 1 1 auto; min-width: 0; }
  h1 { font-size: 26pt; line-height: 1.12; margin: 0 0 2.5mm; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  h1.long { font-size: 22pt; }
  h1.xlong { font-size: 19pt; }
  .message { font-size: 12.5pt; line-height: 1.35; margin: 0; opacity: .95; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
  .middle { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7mm; padding: 6mm 0; }
  .qr-card { background: #fff; border: 0.7mm solid ${theme.accent}; border-radius: 6mm; padding: 6mm 6mm 5mm; display: flex; flex-direction: column; align-items: center; gap: 4mm; box-shadow: 0 1.5mm 4mm rgba(15,23,42,.08); }
  .qr { width: 86mm; height: 86mm; display: block; background: #fff; }
  .scan-badge { font-family: sans-serif; font-size: 9.5pt; font-weight: 700; letter-spacing: .6pt; color: #fff; background: ${theme.accent}; border-radius: 99px; padding: 2mm 6mm; white-space: nowrap; }
  ul.facilities { display: flex; flex-wrap: wrap; gap: 3mm; justify-content: center; list-style: none; padding: 0; margin: 0; max-width: 170mm; }
  ul.facilities li { border: 0.4mm solid ${theme.accent}; color: ${theme.accent}; background: rgba(255,255,255,.55); border-radius: 99px; padding: 1.5mm 4.5mm; font-family: sans-serif; font-size: 11pt; }
  .bottom { flex: 0 0 auto; }
  .contacts { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 3mm 8mm; font-family: sans-serif; font-size: 12pt; margin: 0 0 4mm; }
  .contact { display: inline-flex; align-items: center; gap: 2mm; max-width: 170mm; overflow-wrap: anywhere; }
  .contact .ico { width: 4.6mm; height: 4.6mm; flex: 0 0 auto; color: ${theme.accent}; }
  .rule { border: 0; border-top: 0.3mm solid ${theme.accent}; opacity: .35; margin: 0 0 3mm; }
  .foot { text-align: center; font-family: sans-serif; font-size: 10pt; margin: 0; opacity: .7; }
</style></head><body><article class="sheet">
  <header class="band${logo ? '' : ' no-logo'}">${logo}<div class="band-text"><h1 class="${headingClass(poster?.heading)}">${escapeHtml(poster?.heading || '')}</h1><p class="message">${escapeHtml(poster?.message || '')}</p></div></header>
  <section class="middle">
    <div class="qr-card">${qr}<span class="scan-badge">${POSTER_SCAN_LABEL}</span></div>
    ${facilities ? `<ul class="facilities">${facilities}</ul>` : ''}
  </section>
  <footer class="bottom">
    ${contacts ? `<div class="contacts">${contacts}</div>` : ''}
    <hr class="rule" />
    <p class="foot">${escapeHtml(libraryName || '')} · Scan to enquire</p>
  </footer>
</article></body></html>`;
}
