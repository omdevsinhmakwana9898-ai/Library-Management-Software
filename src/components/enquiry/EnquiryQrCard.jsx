import React, { useEffect, useMemo, useState } from 'react';
import { withAbsoluteUrl } from '../../utils/enquiry';
import { DEFAULT_POSTER, POSTER_SCAN_LABEL, POSTER_THEMES, normalizePoster, posterDocumentHtml, posterFacilities } from '../../utils/enquiryPoster';
import { buildPosterPdf } from '../../utils/posterPdf';
import QRCode from 'qrcode';
import { Copy, Download, MapPin, Pencil, Phone, Printer, RefreshCw, Share2 } from 'lucide-react';
import { api } from '../../utils/api';
import { useAuth } from '../../auth/AuthContext';
import { useLibrary } from '../../context/LibraryContext';

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement('textarea');
  input.value = value;
  document.body.appendChild(input);
  input.select();
  document.execCommand('copy');
  input.remove();
}

function libraryLogoUrl(logo) {
  const value = typeof logo === 'string' ? logo.trim() : '';
  if (/^(https?:\/\/|data:image\/|blob:)/i.test(value)) return value;
  if (value.startsWith('/') && /\.(png|jpe?g|gif|webp|svg)(\?|#|$)/i.test(value)) return value;
  return '';
}

async function toDataUrl(src) {
  if (!src) return '';
  if (src.startsWith('data:image/')) return src;
  try {
    const res = await fetch(src);
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PosterPreview({ poster, libraryName, logoUrl, qr }) {
  const theme = POSTER_THEMES[poster.theme] || POSTER_THEMES.classic;
  const facilities = posterFacilities(poster);
  const showLogo = poster.showLogo !== false;
  const clamp = { display: '-webkit-box', WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' };
  const contacts = [
    poster.showPhone && poster.phone ? { icon: Phone, text: poster.phone } : null,
    poster.showAddress && poster.address ? { icon: MapPin, text: poster.address } : null,
  ].filter(Boolean);
  return (
    <div aria-label="Poster preview" style={{ background: theme.bg, color: theme.ink, borderRadius: 12, padding: 'clamp(10px, 3.5vw, 18px)', border: '1px solid var(--border, #e5e7eb)', aspectRatio: '210 / 297', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', overflow: 'hidden', boxSizing: 'border-box', maxWidth: 420, margin: '0 auto', width: '100%', containerType: 'inline-size' }}>
      <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: '4%', background: theme.band, color: '#fff', borderRadius: 10, padding: '4% 4.5%', textAlign: showLogo ? 'left' : 'center', justifyContent: showLogo ? 'flex-start' : 'center', minWidth: 0 }}>
        {showLogo && (
          <div style={{ flex: '0 0 auto', width: '17%', aspectRatio: '1 / 1', background: '#fff', borderRadius: '14%', padding: '1.2%', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 0 2px rgba(255,255,255,.35)', boxSizing: 'border-box' }}>
            {logoUrl
              ? <img src={logoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', borderRadius: '10%' }} />
              : <span style={{ fontWeight: 700, fontSize: '9cqw', lineHeight: 1, color: theme.band, fontFamily: 'Georgia, "Times New Roman", serif' }}>{String(libraryName || poster.heading || 'L').trim().slice(0, 1).toUpperCase() || 'L'}</span>}
          </div>
        )}
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 'clamp(14px, 6.2cqw, 24px)', lineHeight: 1.12, fontFamily: 'Georgia, "Times New Roman", serif', ...clamp, WebkitLineClamp: 2 }}>{poster.heading}</div>
          <div style={{ fontSize: 'clamp(10px, 3.1cqw, 13px)', lineHeight: 1.35, marginTop: 3, opacity: 0.95, ...clamp, WebkitLineClamp: 4 }}>{poster.message}</div>
        </div>
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4%', padding: '4% 0' }}>
        <div style={{ background: '#fff', border: `2px solid ${theme.accent}`, borderRadius: 12, padding: '4% 4% 3.5%', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: '78%', boxSizing: 'border-box', boxShadow: '0 3px 10px rgba(15,23,42,.08)' }}>
          {qr && <img src={qr} alt="Enquiry QR code" style={{ display: 'block', width: '100%', aspectRatio: '1 / 1', background: '#fff' }} />}
          <span style={{ fontSize: 'clamp(6px, 2cqw, 8.5px)', fontWeight: 700, letterSpacing: 0.4, color: '#fff', background: theme.accent, borderRadius: 99, padding: '3px 8px', whiteSpace: 'nowrap', maxWidth: '100%', textAlign: 'center' }}>{POSTER_SCAN_LABEL}</span>
        </div>
        {facilities.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', maxWidth: '94%' }}>
            {facilities.map(item => <span key={item} style={{ fontSize: 'clamp(9px, 2.7cqw, 11px)', border: `1px solid ${theme.accent}`, color: theme.accent, background: 'rgba(255,255,255,.55)', borderRadius: 99, padding: '2px 8px' }}>{item}</span>)}
          </div>
        )}
      </div>
      <div style={{ flex: '0 0 auto' }}>
        {contacts.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: '4px 14px', fontSize: 'clamp(10px, 3cqw, 12px)', marginBottom: 6 }}>
            {contacts.map(({ icon: Icon, text }) => (
              <span key={text} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%', overflowWrap: 'anywhere' }}>
                <Icon size={13} color={theme.accent} style={{ flex: '0 0 auto' }} aria-hidden="true" />
                <span>{text}</span>
              </span>
            ))}
          </div>
        )}
        <div style={{ borderTop: `1px solid ${theme.accent}`, opacity: 0.35, marginBottom: 5 }} />
        <div style={{ textAlign: 'center', fontSize: 'clamp(9px, 2.5cqw, 11px)', opacity: 0.7 }}>{libraryName} · Scan to enquire</div>
      </div>
    </div>
  );
}

export function EnquiryQrCard() {
  const { user, library: authLibrary } = useAuth() || {};
  const library = useLibrary() || {};
  const settings = library.settings || {};
  const libraryName = settings.name || authLibrary?.name || 'Library';
  const logoUrl = libraryLogoUrl(settings.logo);
  const canRegenerate = user?.role === 'client_admin' || user?.role === 'superadmin';
  const [link, setLink] = useState(null);
  const [qr, setQr] = useState('');
  const [poster, setPoster] = useState(DEFAULT_POSTER);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setError('');
    setBusy(true);
    api.enquiryLink()
      .then((data) => {
        const next = withAbsoluteUrl(data);
        setLink(next);
        setPoster(normalizePoster(data.poster || {}, { name: libraryName, phone: settings.phone, address: settings.address }));
      })
      .catch((err) => setError(err.status === 403 ? 'Only the library owner can manage the enquiry QR.' : (err.message || 'Could not load the enquiry link.')))
      .finally(() => setBusy(false));
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!link?.url) { setQr(''); return; }
    let cancel = false;
    QRCode.toDataURL(link.url, { width: 480, margin: 1 }).then((url) => { if (!cancel) setQr(url); }).catch(() => { if (!cancel) setError('Could not draw the QR code.'); });
    return () => { cancel = true; };
  }, [link?.url]);

  const previewPoster = useMemo(() => normalizePoster(draft || poster, { name: libraryName }), [draft, poster, libraryName]);

  const copy = async () => {
    if (!link?.url) return;
    await copyText(link.url);
    setNotice('Link copied');
  };

  const share = async () => {
    if (!link?.url) return;
    const payload = { title: `${libraryName} enquiry`, text: previewPoster.heading, url: link.url };
    if (navigator.share) {
      try { await navigator.share(payload); return; } catch (err) { if (err?.name === 'AbortError') return; }
    }
    await copy();
  };

  const fullPosterBlob = async () => {
    const logoDataUrl = poster.showLogo ? await toDataUrl(logoUrl) : '';
    return buildPosterPdf({ poster: previewPoster, libraryName, logoDataUrl, qrDataUrl: qr });
  };

  const download = async () => {
    if (!qr || !link?.url) return;
    downloadBlob(await fullPosterBlob(), 'enquiry-poster.pdf');
    setNotice('Full poster downloaded');
  };

  const print = async () => {
    if (!qr || !link?.url) return;
    const logoDataUrl = poster.showLogo ? await toDataUrl(logoUrl) : '';
    const html = posterDocumentHtml({ poster: previewPoster, libraryName, logoUrl: logoDataUrl || logoUrl, qrDataUrl: qr });
    const popup = window.open('', '_blank', 'noopener,noreferrer');
    if (!popup) {
      downloadBlob(await fullPosterBlob(), 'enquiry-poster.pdf');
      setNotice('The print window was blocked. The full poster was downloaded instead.');
      return;
    }
    popup.document.write(html);
    popup.document.close();
    popup.focus();
    popup.print();
  };

  const regenerate = async () => {
    if (!window.confirm('Regenerate this link? The old QR code will stop working.')) return;
    setBusy(true);
    setError('');
    try {
      const data = await api.regenerateEnquiryLink();
      setLink(withAbsoluteUrl(data));
      setNotice('New link ready. The previous QR no longer works.');
    } catch (err) {
      setError(err.message || 'Could not regenerate the link.');
    } finally {
      setBusy(false);
    }
  };

  const savePoster = async () => {
    const next = normalizePoster(draft, { name: libraryName, phone: settings.phone, address: settings.address });
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveEnquiryPoster(next);
      setPoster(normalizePoster(saved.poster || next, { name: libraryName }));
      setDraft(null);
      setNotice('Poster saved');
    } catch (err) {
      setError(err.message || 'Could not save the poster.');
    } finally {
      setBusy(false);
    }
  };

  const field = (key, label, extra = {}) => (
    <label className="form-group" style={{ display: 'block', marginBottom: 8 }}>
      <span className="form-label">{label}</span>
      {extra.area ? (
        <textarea className="form-textarea" value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
      ) : (
        <input className="form-input" value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
      )}
    </label>
  );

  return (
    <section className="premium-card" style={{ padding: 20 }} aria-label="Enquiry QR">
      <h3 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 6px' }}>Enquiry QR</h3>
      <p style={{ margin: '0 0 14px', color: 'var(--text-secondary)', fontSize: 13 }}>Students scan this code to send an enquiry. It keeps working even if the plan is locked.</p>
      {busy && !link && <p style={{ margin: 0, color: 'var(--text-secondary)' }}>Loading link…</p>}
      {error && <p role="alert" style={{ color: '#dc2626', fontSize: 13 }}>{error}</p>}
      {link?.url && (
        <>
          <PosterPreview poster={previewPoster} libraryName={libraryName} logoUrl={logoUrl} qr={qr} />
          <p style={{ fontSize: 13, wordBreak: 'break-all', margin: '12px 0' }}>{link.url}</p>
          {notice && <p style={{ fontSize: 13, color: '#15803d', margin: '0 0 10px' }}>{notice}</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={copy}><Copy size={14} /> Copy</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={share}><Share2 size={14} /> Share</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={download} disabled={!qr}><Download size={14} /> Download full poster</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={print} disabled={!qr}><Printer size={14} /> Print full poster</button>
            {canRegenerate && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={regenerate} disabled={busy}><RefreshCw size={14} /> Regenerate Link</button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDraft(draft || { ...poster })}><Pencil size={14} /> Edit Poster</button>
          </div>
          {draft && (
            <form style={{ marginTop: 14 }} onSubmit={(event) => { event.preventDefault(); savePoster(); }}>
              {field('heading', 'Heading')}
              {field('message', 'Message', { area: true })}
              {field('facilities', 'Facilities (comma separated)')}
              {field('phone', 'Phone')}
              <label style={{ display: 'flex', gap: 8, fontSize: 13, marginBottom: 8 }}>
                <input type="checkbox" checked={Boolean(draft.showPhone)} onChange={e => setDraft({ ...draft, showPhone: e.target.checked })} /> Show phone on the poster
              </label>
              {field('address', 'Address')}
              <label style={{ display: 'flex', gap: 8, fontSize: 13, marginBottom: 8 }}>
                <input type="checkbox" checked={Boolean(draft.showAddress)} onChange={e => setDraft({ ...draft, showAddress: e.target.checked })} /> Show address on the poster
              </label>
              <label style={{ display: 'flex', gap: 8, fontSize: 13, marginBottom: 8 }}>
                <input type="checkbox" checked={draft.showLogo !== false} onChange={e => setDraft({ ...draft, showLogo: e.target.checked })} /> Show library logo
              </label>
              <label className="form-group" style={{ display: 'block', marginBottom: 8 }}>
                <span className="form-label">Theme</span>
                <select className="form-select" value={draft.theme} onChange={e => setDraft({ ...draft, theme: e.target.value })}>
                  {Object.entries(POSTER_THEMES).map(([id, theme]) => <option key={id} value={id}>{theme.name}</option>)}
                </select>
              </label>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>The enquiry link stays the same while you edit the poster.</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>Save poster</button>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => setDraft(null)}>Cancel</button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
