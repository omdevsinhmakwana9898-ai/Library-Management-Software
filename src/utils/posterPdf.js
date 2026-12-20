import { jsPDF } from 'jspdf';
import { POSTER_THEMES, POSTER_SCAN_LABEL, posterFacilities } from './enquiryPoster.js';

function rgb(value) {
  const n = parseInt(String(value).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function fill(doc, value) { doc.setFillColor(...rgb(value)); }
function stroke(doc, value) { doc.setDrawColor(...rgb(value)); }
function ink(doc, value) { doc.setTextColor(...rgb(value)); }

function imageFormat(dataUrl) {
  const m = /^data:image\/(png|jpe?g|webp)/i.exec(String(dataUrl || ''));
  if (!m) return 'PNG';
  const t = m[1].toLowerCase();
  return t === 'jpg' || t === 'jpeg' ? 'JPEG' : t.toUpperCase();
}

/** Simple vector phone handset icon centred on (cx, cy), size s mm. */
function drawPhone(doc, cx, cy, s, color) {
  stroke(doc, color);
  doc.setLineWidth(s * 0.2);
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = Math.PI * (0.15 + 0.7 * (i / 12));
    pts.push([cx - Math.cos(t) * s * 0.42, cy - Math.sin(t) * s * 0.42 + s * 0.2]);
  }
  const rel = pts.slice(1).map((pt, i) => [pt[0] - pts[i][0], pt[1] - pts[i][1]]);
  doc.lines(rel, pts[0][0], pts[0][1], [1, 1], 'S');
  fill(doc, color);
  for (const [x, y] of [pts[0], pts[pts.length - 1]]) doc.circle(x, y + s * 0.06, s * 0.15, 'F');
}
/** Simple vector map-pin icon centred on (cx, cy), size s mm. */
function drawPin(doc, cx, cy, s, color) {
  stroke(doc, color);
  fill(doc, color);
  doc.setLineWidth(s * 0.11);
  doc.circle(cx, cy - s * 0.12, s * 0.3, 'S');
  doc.triangle(cx - s * 0.2, cy + s * 0.08, cx + s * 0.2, cy + s * 0.08, cx, cy + s * 0.45, 'F');
  fill(doc, '#ffffff');
  doc.circle(cx, cy - s * 0.12, s * 0.1, 'F');
}

/** Lay out outlined pills in centred rows; returns rows of {text, w}. */
function pillRows(doc, items, maxWidth, padX, gap) {
  const rows = [];
  let row = [], width = 0;
  for (const text of items) {
    const w = doc.getTextWidth(text) + padX * 2;
    const next = row.length ? width + gap + w : w;
    if (row.length && next > maxWidth) { rows.push(row); row = [{ text, w }]; width = w; }
    else { row.push({ text, w }); width = next; }
  }
  if (row.length) rows.push(row);
  return rows;
}

/** One A4 page matching the printed poster HTML. Returns a Blob (browser) or a Buffer-like output when asked. */
export function buildPosterPdf({ poster, libraryName, logoDataUrl, qrDataUrl, output = 'blob' }) {
  const theme = POSTER_THEMES[poster.theme] || POSTER_THEMES.classic;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const M = 14;
  const inner = 210 - M * 2;

  fill(doc, theme.bg);
  doc.rect(0, 0, 210, 297, 'F');

  // --- Header banner: compact horizontal band, large logo on the left ---
  const showLogo = poster.showLogo !== false;
  const pad = 6;
  const logoSize = 28;
  const textX = showLogo ? M + pad + logoSize + 7 : M + pad;
  const textW = showLogo ? 210 - M - pad - textX : inner - pad * 2;
  const align = showLogo ? 'left' : 'center';
  const anchorX = showLogo ? textX : 105;

  const heading = String(poster.heading || libraryName || 'Enquiry');
  doc.setFont('times', 'bold');
  const headSize = heading.length > 48 ? 20 : heading.length > 28 ? 23 : 26;
  doc.setFontSize(headSize);
  const headLines = doc.splitTextToSize(heading, textW).slice(0, 3);
  doc.setFont('times', 'normal');
  doc.setFontSize(12.5);
  const msgLines = doc.splitTextToSize(String(poster.message || ''), textW).slice(0, 6);
  const headLH = headSize * 0.392, msgLH = 5.8;
  const textH = headLines.length * headLH + 2 + msgLines.length * msgLH;
  const bandH = Math.max(showLogo ? logoSize + pad * 2 : 0, textH + pad * 2, 34);
  const bandY = M;

  fill(doc, theme.band);
  doc.roundedRect(M, bandY, inner, bandH, 6, 6, 'F');

  if (showLogo) {
    const lx = M + pad, ly = bandY + (bandH - logoSize) / 2;
    fill(doc, '#ffffff');
    doc.roundedRect(lx, ly, logoSize, logoSize, 4, 4, 'F');
    let drew = false;
    if (String(logoDataUrl || '').startsWith('data:image/')) {
      try {
        const props = doc.getImageProperties(logoDataUrl);
        const box = logoSize - 3;
        const ratio = props.width && props.height ? props.width / props.height : 1;
        const w = ratio >= 1 ? box : box * ratio;
        const h = ratio >= 1 ? box / ratio : box;
        doc.addImage(logoDataUrl, imageFormat(logoDataUrl), lx + (logoSize - w) / 2, ly + (logoSize - h) / 2, w, h);
        drew = true;
      } catch { /* fall back to the initial mark */ }
    }
    if (!drew) {
      ink(doc, theme.band);
      doc.setFont('times', 'bold');
      doc.setFontSize(42);
      const initial = String(libraryName || heading || 'L').trim().slice(0, 1).toUpperCase() || 'L';
      doc.text(initial, lx + logoSize / 2, ly + logoSize / 2, { align: 'center', baseline: 'middle' });
    }
  }

  let ty = bandY + (bandH - textH) / 2;
  doc.setTextColor(255, 255, 255);
  doc.setFont('times', 'bold');
  doc.setFontSize(headSize);
  for (const line of headLines) { ty += headLH * 0.78; doc.text(line, anchorX, ty, { align }); ty += headLH * 0.22; }
  ty += 2;
  doc.setFont('times', 'normal');
  doc.setFontSize(12.5);
  for (const line of msgLines) { ty += msgLH * 0.78; doc.text(line, anchorX, ty, { align }); ty += msgLH * 0.22; }

  // --- Bottom block: contacts, divider, caption (measured from the bottom) ---
  const footY = 297 - M - 1;
  const ruleY = footY - 6;
  const contacts = [];
  if (poster.showPhone && poster.phone) contacts.push({ icon: 'phone', text: String(poster.phone) });
  if (poster.showAddress && poster.address) contacts.push({ icon: 'pin', text: String(poster.address) });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  let contactRows = [];
  if (contacts.length) {
    // Wrap into rows of items that fit the inner width.
    let row = [], width = 0;
    for (const c of contacts) {
      const lines = doc.splitTextToSize(c.text, inner - 8);
      const item = { ...c, lines, w: Math.max(...lines.map(l => doc.getTextWidth(l))) + 7 };
      const next = row.length ? width + 8 + item.w : item.w;
      if (row.length && next > inner) { contactRows.push(row); row = [item]; width = item.w; }
      else { row.push(item); width = next; }
    }
    if (row.length) contactRows.push(row);
  }
  const contactLineH = 6;
  const contactsH = contactRows.reduce((sum, row) => sum + Math.max(...row.map(i => i.lines.length)) * contactLineH + 1.5, 0);
  const contactsTop = ruleY - 4 - contactsH;
  if (contactRows.length) {
    let y = contactsTop;
    for (const row of contactRows) {
      const rowW = row.reduce((s, i) => s + i.w, 0) + (row.length - 1) * 8;
      let x = 105 - rowW / 2;
      const rowLines = Math.max(...row.map(i => i.lines.length));
      for (const item of row) {
        const iconY = y + contactLineH * 0.5;
        if (item.icon === 'phone') drawPhone(doc, x + 2.3, iconY, 4.6, theme.accent);
        else drawPin(doc, x + 2.3, iconY, 4.6, theme.accent);
        ink(doc, theme.ink);
        item.lines.forEach((line, i) => doc.text(line, x + 7, y + contactLineH * (i + 0.72)));
        x += item.w + 8;
      }
      y += rowLines * contactLineH + 1.5;
    }
  }
  stroke(doc, theme.accent);
  doc.setLineWidth(0.3);
  doc.setGState && doc.setGState(new doc.GState({ opacity: 0.35 }));
  doc.line(M, ruleY, 210 - M, ruleY);
  doc.setGState && doc.setGState(new doc.GState({ opacity: 1 }));
  ink(doc, theme.ink);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`${libraryName || ''} · Scan to enquire`, 105, footY, { align: 'center' });

  // --- Middle: framed QR card + facility pills, vertically centred ---
  const facilities = posterFacilities(poster);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  const rows = facilities.length ? pillRows(doc, facilities, 170, 4.5, 3) : [];
  const pillH = 7.5, pillGap = 3;
  const pillsH = rows.length ? rows.length * pillH + (rows.length - 1) * pillGap : 0;

  const midTop = bandY + bandH + 6;
  const midBottom = (contactRows.length ? contactsTop : ruleY) - 6;
  const avail = midBottom - midTop;
  const cardPad = 6, badgeH = 7, badgeGap = 4;
  let qrSize = 86;
  const cardHFor = (q) => cardPad + q + badgeGap + badgeH + cardPad - 1;
  const need = cardHFor(qrSize) + (pillsH ? 7 + pillsH : 0);
  if (need > avail) qrSize = Math.max(50, qrSize - (need - avail));
  const cardW = qrSize + cardPad * 2;
  const cardH = cardHFor(qrSize);
  const blockH = cardH + (pillsH ? 7 + pillsH : 0);
  const cardY = midTop + Math.max(0, (avail - blockH) / 2);
  const cardX = 105 - cardW / 2;

  fill(doc, '#ffffff');
  stroke(doc, theme.accent);
  doc.setLineWidth(0.7);
  doc.roundedRect(cardX, cardY, cardW, cardH, 6, 6, 'FD');
  if (String(qrDataUrl || '').startsWith('data:image/')) {
    try { doc.addImage(qrDataUrl, imageFormat(qrDataUrl), cardX + cardPad, cardY + cardPad, qrSize, qrSize); } catch { /* QR missing */ }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  const badgeW = doc.getTextWidth(POSTER_SCAN_LABEL) + 12;
  const badgeY = cardY + cardPad + qrSize + badgeGap;
  fill(doc, theme.accent);
  doc.roundedRect(105 - badgeW / 2, badgeY, badgeW, badgeH, badgeH / 2, badgeH / 2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.text(POSTER_SCAN_LABEL, 105, badgeY + badgeH / 2, { align: 'center', baseline: 'middle' });

  if (rows.length) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    let y = cardY + cardH + 7;
    for (const row of rows) {
      const rowW = row.reduce((s, i) => s + i.w, 0) + (row.length - 1) * pillGap;
      let x = 105 - rowW / 2;
      for (const item of row) {
        stroke(doc, theme.accent);
        doc.setLineWidth(0.4);
        doc.roundedRect(x, y, item.w, pillH, pillH / 2, pillH / 2, 'S');
        ink(doc, theme.accent);
        doc.text(item.text, x + item.w / 2, y + pillH / 2, { align: 'center', baseline: 'middle' });
        x += item.w + pillGap;
      }
      y += pillH + pillGap;
    }
  }

  if (output === 'arraybuffer') return doc.output('arraybuffer');
  return doc.output('blob');
}
