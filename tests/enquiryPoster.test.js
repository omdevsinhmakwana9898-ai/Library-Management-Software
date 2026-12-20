import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { POSTER_SCAN_LABEL, POSTER_THEMES, normalizePoster, posterDocumentHtml, posterDraftOmitsUrl } from '../src/utils/enquiryPoster.js';
import { buildPosterPdf } from '../src/utils/posterPdf.js';

const QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const LOGO = 'data:image/png;base64,logo';

function html(input = {}, extra = {}) {
  const poster = normalizePoster({ facilities: 'AC, Wi-Fi', showPhone: true, phone: '9876543210', showAddress: true, address: '12 MG Road', ...input }, { name: 'City Library' });
  return posterDocumentHtml({ poster, libraryName: 'City Library', logoUrl: LOGO, qrDataUrl: QR, ...extra });
}

test('poster print document is an exact single-page A4 sheet', () => {
  const out = html();
  assert.match(out, /@page \{ size: A4 portrait; margin: 0; \}/);
  assert.doesNotMatch(out, /@page \{ size: A4; margin: 12mm; \}/);
  assert.doesNotMatch(out, /min-height: 297mm/);
  assert.match(out, /\.sheet \{ width: 210mm; height: 297mm; max-height: 297mm; overflow: hidden; box-sizing: border-box; display: flex; flex-direction: column; justify-content: space-between; padding: 14mm; page-break-after: avoid;/);
  assert.match(out, /html, body \{[^}]*height: 297mm; overflow: hidden;/);
});

test('poster header is a compact horizontal banner with a large logo on the left', () => {
  const out = html();
  assert.match(out, /\.band \{[^}]*display: flex; align-items: center; gap: 7mm;[^}]*text-align: left;/);
  assert.match(out, /\.logo-box \{ flex: 0 0 auto; width: 28mm; height: 28mm; background: #fff; border-radius: 4mm;/);
  const header = out.slice(out.indexOf('<header'), out.indexOf('</header>'));
  assert.ok(header.indexOf('class="logo-box"') < header.indexOf('class="band-text"'), 'logo comes before the heading text');
  assert.match(header, /<img class="logo" src="data:image\/png;base64,logo"/);
  assert.doesNotMatch(header, /no-logo/);
});

test('poster shows a large initial mark when no logo is uploaded and centres text when logo is hidden', () => {
  const initial = html({}, { logoUrl: '' });
  assert.match(initial, /<div class="logo-box"><div class="mark">C<\/div><\/div>/);
  const hidden = html({ showLogo: false });
  assert.doesNotMatch(hidden, /class="logo-box"/);
  assert.match(hidden, /<header class="band no-logo">/);
});

test('poster has a framed QR card with the scan badge, facility pills and contact footer', () => {
  const out = html();
  assert.ok(out.includes('<div class="qr-card"><img class="qr" src="data:image/png;base64,iVBOR'));
  assert.ok(out.includes('<span class="scan-badge">' + POSTER_SCAN_LABEL + '</span>'));
  assert.equal(POSTER_SCAN_LABEL, 'SCAN WITH PHONE CAMERA TO ENQUIRE');
  assert.ok(out.includes('<ul class="facilities"><li>AC</li><li>Wi-Fi</li></ul>'));
  const contacts = out.slice(out.indexOf('<div class="contacts">'), out.indexOf('<hr class="rule"'));
  assert.ok(contacts.includes('9876543210') && contacts.includes('12 MG Road'));
  assert.equal((contacts.match(/<svg class="ico"/g) || []).length, 2);
  assert.match(out, /<hr class="rule" \/>\s*<p class="foot">City Library · Scan to enquire<\/p>/);
  const noContacts = html({ showPhone: false, showAddress: false, facilities: '' });
  assert.ok(!noContacts.includes('class="contacts"'));
  assert.ok(!noContacts.includes('class="facilities"'));
});

test('poster renders all 4 themes', () => {
  for (const [id, theme] of Object.entries(POSTER_THEMES)) {
    const out = html({ theme: id });
    assert.ok(out.includes('background: ' + theme.band + '; color: #fff;'), id + ' band');
    assert.ok(out.includes('border: 0.7mm solid ' + theme.accent + ';'), id + ' qr card border');
    assert.ok(out.includes('background: ' + theme.accent + '; border-radius: 99px;'), id + ' badge');
  }
  assert.deepEqual(Object.keys(POSTER_THEMES), ['classic', 'forest', 'sunset', 'ink']);
  assert.ok(html({ theme: 'unknown' }).includes('background: ' + POSTER_THEMES.classic.band + ';'));
});

test('poster escapes user text and never embeds the enquiry URL', () => {
  const out = html({ heading: '<script>alert(1)<\/script>', message: '"quoted" & <b>', facilities: '<i>AC</i>', phone: '<img src=x>', address: "O'Road" }, { logoUrl: '"><script>' });
  assert.ok(!out.includes('<script>alert'));
  assert.ok(out.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(out.includes('&quot;quoted&quot; &amp; &lt;b&gt;'));
  assert.ok(out.includes('&lt;i&gt;AC&lt;/i&gt;'));
  assert.ok(out.includes('&lt;img src=x&gt;'));
  assert.ok(out.includes('O&#39;Road'));
  assert.ok(out.includes('src="&quot;&gt;&lt;script&gt;"'));
  const poster = normalizePoster({ heading: 'Welcome' }, { name: 'City Library' });
  assert.equal(posterDraftOmitsUrl(poster), true);
  assert.equal(posterDraftOmitsUrl({ url: 'https://x' }), false);
  assert.equal(posterDraftOmitsUrl(null), true);
  assert.ok(!html().includes('https://app.example.com/enquiry'));
  assert.ok(!html({}, { qrDataUrl: 'javascript:alert(1)' }).includes('javascript:alert'));
});

test('downloaded poster PDF is a single A4 page for every theme and long content', () => {
  for (const theme of Object.keys(POSTER_THEMES)) {
    const poster = normalizePoster({ theme, facilities: 'AC, Wi-Fi, Silent Zone, RO Water, CCTV, Parking, Lockers, Power Backup', showPhone: true, phone: '9876543210', showAddress: true, address: 'Shop 12, Second Floor, Sunrise Complex, Near City Mall, SG Highway, Ahmedabad, Gujarat 380015', heading: 'Welcome to the Biggest and Best Study Library in Ahmedabad City', message: 'Scan the code to send an enquiry. '.repeat(9) }, { name: 'City Library' });
    const bytes = Buffer.from(buildPosterPdf({ poster, libraryName: 'City Library', logoDataUrl: '', qrDataUrl: QR, output: 'arraybuffer' }));
    const text = bytes.toString('latin1');
    assert.equal(text.slice(0, 5), '%PDF-');
    assert.equal((text.match(/\/Type \/Page\b/g) || []).length, 1, theme + ' single page');
    assert.match(text, /\/MediaBox \[0 0 595\.2[0-9]* 841\.8[0-9]*/);
  }
});

test('in-app poster preview uses the same left-logo banner and framed QR card', () => {
  const card = fs.readFileSync(new URL('../src/components/enquiry/EnquiryQrCard.jsx', import.meta.url), 'utf8');
  const preview = card.slice(card.indexOf('function PosterPreview('), card.indexOf('export function EnquiryQrCard()'));
  assert.ok(preview.includes("aspectRatio: '210 / 297'"));
  assert.ok(preview.includes('POSTER_SCAN_LABEL'));
  assert.ok(preview.includes('MapPin'));
  assert.ok(preview.includes('Icon, text'));
});
