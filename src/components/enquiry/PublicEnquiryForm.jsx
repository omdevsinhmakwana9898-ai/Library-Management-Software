import React, { useEffect, useState } from 'react';
import { API_BASE } from '../../utils/api';
import { indianMobileError } from '../../utils/enquiry';
import { branchSectionState, genderError } from '../../utils/enquiryForm';
import { formatHoldDuration, formatHoldDurationLabel, normalizeEnquiryForm, planChoiceOptions } from '../../utils/enquiryFormConfig';
import { SEAT_COLORS } from '../../utils/seatMapViews';

// Same colour classes as the main Seat Map occupancy view.
const ENQUIRY_SEAT_TONE_CLASS = {
  vacant: 'seat-available',
  male: 'seat-occupied-male',
  female: 'seat-occupied-female',
  maintenance: 'seat-maintenance',
  held: 'seat-enquiry-held',
  blocked: 'seat-disabled',
};
function seatTone(seat) {
  if (seat && seat.tone && ENQUIRY_SEAT_TONE_CLASS[seat.tone]) return seat.tone;
  return seat && seat.status === 'vacant' ? 'vacant' : 'male';
}
function enquirySeatToneClass(tone) {
  return ENQUIRY_SEAT_TONE_CLASS[tone] || 'seat-available';
}
import { compressEnquiryImage } from '../../utils/compressEnquiryImage';

async function publicEnquiry(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    const error = new Error('Could not reach the library. Check your connection and try again.');
    error.network = true;
    throw error;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data?.error || 'Something went wrong. Please try again.');
    error.status = res.status;
    error.code = data?.code;
    throw error;
  }
  return data;
}

function logoNode(logo) {
  const value = typeof logo === 'string' ? logo.trim() : '';
  if (!value) return null;
  if (/^(https?:|data:image\/)/i.test(value)) {
    return <img src={value} alt="" style={{ width: 64, height: 64, objectFit: 'contain', borderRadius: 12 }} />;
  }
  return <div style={{ fontSize: 40, lineHeight: 1 }} aria-hidden="true">{value}</div>;
}

export function PublicEnquiryForm({ token }) {
  const [info, setInfo] = useState(null);
  const [phase, setPhase] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [gender, setGender] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [branchId, setBranchId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [aadhaar, setAadhaar] = useState('');
  const [photo, setPhoto] = useState('');
  const [preferredPlan, setPreferredPlan] = useState('');
  const [seatSectionId, setSeatSectionId] = useState('');
  const [preferredSeatId, setPreferredSeatId] = useState('');
  const [preferredSeatNo, setPreferredSeatNo] = useState('');
  const [mobileTouched, setMobileTouched] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => {
    setPhase('loading');
    setLoadError('');
    publicEnquiry(`/public/enquiry/${encodeURIComponent(token)}`)
      .then((data) => {
        setInfo(data);
        const state = branchSectionState(data, '', '');
        setBranchId(state.branch.value);
        setSectionId(state.section.value);
        const initialSeatSec = state.section.value && Array.isArray(data?.seatSections) && data.seatSections.some(s => s.id === state.section.value)
          ? state.section.value
          : '';
        setSeatSectionId(initialSeatSec);
        setPreferredSeatId('');
        setPreferredSeatNo('');
        setPhase('form');
      })
      .catch((error) => {
        if (error.status === 404) setPhase('missing');
        else if (error.status === 429 || error.code === 'rate_limited') {
          setPhase('limited');
          setLoadError(error.message);
        } else {
          setPhase('error');
          setLoadError(error.message || 'Could not reach the library. Check your connection and try again.');
        }
      });
  };

  useEffect(() => { load(); }, [token]);

  const place = info ? branchSectionState(info, branchId, sectionId) : null;
  const formCfg = normalizeEnquiryForm(info?.enquiryForm);
  const plans = formCfg.plan.show ? planChoiceOptions(info?.plans) : [];
  const mobileMessage = mobileTouched || mobile ? indianMobileError(mobile) : '';

  const rawSeatSections = Array.isArray(info?.seatSections) ? info.seatSections : [];
  const activeBranchId = place?.branch?.value || branchId;
  const branchFilteredSeatSections = activeBranchId
    ? rawSeatSections.filter(s => !s.branchId || s.branchId === 'all' || s.branchId === activeBranchId)
    : rawSeatSections;
  const availableSeatSections = branchFilteredSeatSections.length > 0 ? branchFilteredSeatSections : rawSeatSections;
  const selectedSeatSection = availableSeatSections.find(s => s.id === seatSectionId) || null;
  const showSeatPicker = Boolean(formCfg.showVacantSeats && availableSeatSections.length > 0);

  const onBranch = (id) => {
    setBranchId(id);
    const next = branchSectionState(info, id, '');
    setSectionId(next.section.value);
    const nextSeatSec = next.section.value && rawSeatSections.some(s => s.id === next.section.value)
      ? next.section.value
      : '';
    setSeatSectionId(nextSeatSec);
    setPreferredSeatId('');
    setPreferredSeatNo('');
  };

  const onSection = (id) => {
    setSectionId(id);
    if (id && availableSeatSections.some(s => s.id === id)) {
      if (id !== seatSectionId) {
        setSeatSectionId(id);
        setPreferredSeatId('');
        setPreferredSeatNo('');
      }
    }
  };

  const onPickSeatSection = (id) => {
    if (seatSectionId === id) {
      setSeatSectionId('');
      setPreferredSeatId('');
      setPreferredSeatNo('');
      return;
    }
    setSeatSectionId(id);
    setPreferredSeatId('');
    setPreferredSeatNo('');
    if (formCfg.fields.section.show && place?.section?.options?.some(o => o.id === id)) {
      setSectionId(id);
    }
  };

  const onToggleSeat = (seat) => {
    if (seat.status !== 'vacant') return;
    if (preferredSeatId === seat.id) {
      setPreferredSeatId('');
      setPreferredSeatNo('');
    } else {
      setPreferredSeatId(seat.id);
      setPreferredSeatNo(seat.name);
    }
  };

  const onFile = async (file, setter) => {
    setSubmitError('');
    if (!file) { setter(''); return; }
    try {
      setter(await compressEnquiryImage(file));
    } catch (error) {
      setter('');
      setSubmitError(error.message || 'Could not use that image');
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setMobileTouched(true);
    setSubmitError('');
    if (!name.trim()) { setSubmitError('Name is required'); return; }
    const mobileProblem = indianMobileError(mobile);
    if (mobileProblem) { setSubmitError(mobileProblem); return; }
    if (formCfg.fields.email.show && formCfg.fields.email.required && !email.trim()) { setSubmitError('Email is required'); return; }
    if (formCfg.fields.gender.show) {
      const genderProblem = genderError(gender);
      if (formCfg.fields.gender.required && genderProblem) { setSubmitError(genderProblem); return; }
      if (gender && genderProblem) { setSubmitError(genderProblem); return; }
    }
    if (formCfg.fields.message.show && formCfg.fields.message.required && !message.trim()) { setSubmitError('Message is required'); return; }
    if (message.length > 500) { setSubmitError('Message must be 500 characters or less'); return; }
    if (formCfg.fields.branch.show && formCfg.fields.branch.required && place && !place.branch.hidden && !place.branch.value) { setSubmitError('Choose a branch'); return; }
    if (formCfg.fields.section.show && formCfg.fields.section.required && place && !place.section.hidden && !place.section.value) { setSubmitError('Choose a section'); return; }
    if (formCfg.documents.show && formCfg.documents.required && (!aadhaar || !photo)) { setSubmitError('Please attach the required documents'); return; }
    if (formCfg.plan.show && formCfg.plan.required && plans.length > 0 && !preferredPlan) { setSubmitError('Choose a membership plan'); return; }
    setBusy(true);
    try {
      await publicEnquiry(`/public/enquiry/${encodeURIComponent(token)}`, {
        method: 'POST',
        body: {
          name: name.trim(),
          mobile,
          gender: formCfg.fields.gender.show ? gender : '',
          email: formCfg.fields.email.show ? email.trim() : '',
          message: formCfg.fields.message.show ? message.trim() : '',
          website,
          branchId: formCfg.fields.branch.show ? (place?.branch.value || '') : '',
          sectionId: formCfg.fields.section.show ? (place?.section.value || '') : '',
          ...(formCfg.documents.show && aadhaar ? { aadhaar } : {}),
          ...(formCfg.documents.show && photo ? { photo } : {}),
          ...(formCfg.plan.show && preferredPlan ? { preferredPlan } : {}),
          ...(showSeatPicker && selectedSeatSection ? {
            preferredSectionId: selectedSeatSection.id,
            preferredSectionName: selectedSeatSection.name,
            ...(preferredSeatId ? { preferredSeatId, preferredSeatNo } : {}),
          } : {}),
        },
      });
      setPhase('done');
    } catch (error) {
      if (error.status === 404) setPhase('missing');
      else if (error.status === 429 || error.code === 'rate_limited') setSubmitError('Too many enquiries right now. Please try again later.');
      else setSubmitError(error.network ? error.message : (error.message || 'Could not send your enquiry. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const choiceField = (id, label, control, onChange, required = true) => {
    if (!control || control.hidden) return null;
    if (control.locked) {
      return (
        <div className="form-group">
          <span className="form-label">{label}{required ? ' *' : ''}</span>
          <input className="form-input" style={{ borderRadius: 10, minHeight: 44 }} value={control.options[0]?.name || ''} readOnly aria-readonly="true" />
        </div>
      );
    }
    return (
      <div className="form-group">
        <label className="form-label" htmlFor={id}>{label}{required ? ' *' : ''}</label>
        <select id={id} className="form-select" style={{ borderRadius: 10, minHeight: 44 }} value={control.value} onChange={e => onChange(e.target.value)} required={required}>
          <option value="">Select</option>
          {control.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </div>
    );
  };

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', display: 'flex', justifyContent: 'center', padding: '24px 16px 40px' }}>
      <div style={{ width: '100%', maxWidth: 440 }}>
        <article className="premium-card" style={{ padding: 24, borderRadius: 20 }}>
          {phase === 'loading' && <p style={{ margin: 0, color: 'var(--text-secondary)' }}>Loading enquiry form…</p>}

          {phase === 'missing' && (
            <>
              <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Link not found</h1>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 15 }}>This enquiry link is not valid. Ask the library for a new QR code.</p>
            </>
          )}

          {phase === 'limited' && (
            <>
              <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Please try later</h1>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 15 }}>{loadError || 'Too many enquiries right now. Please try again later.'}</p>
            </>
          )}

          {phase === 'error' && (
            <>
              <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Could not open the form</h1>
              <p style={{ margin: '0 0 16px', color: 'var(--text-secondary)', fontSize: 15 }}>{loadError}</p>
              <button type="button" className="btn btn-primary" onClick={load} style={{ width: '100%', justifyContent: 'center' }}>Try again</button>
            </>
          )}

          {phase === 'done' && (
            <>
              <h1 style={{ fontSize: 24, margin: '0 0 8px' }}>Thank you! The library will contact you soon.</h1>
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 15 }}>{info?.libraryName ? `${info.libraryName} has your enquiry.` : 'Your enquiry has been sent.'}</p>
              {preferredSeatNo && selectedSeatSection && (
                <div data-testid="enquiry-done-preferred-seat" style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', fontSize: 13 }}>
                  <div style={{ fontWeight: 600 }}>
                    Preferred seat: {selectedSeatSection.name} · {/^seat\b/i.test(preferredSeatNo) ? preferredSeatNo : `Seat ${preferredSeatNo}`}
                  </div>
                  <div style={{ marginTop: 4, fontSize: 12, color: '#3b82f6' }}>
                    Preference saved — your seat is not booked yet. The library will confirm your seat during admission.
                  </div>
                </div>
              )}
            </>
          )}

          {phase === 'form' && info && (
            <form onSubmit={submit}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, marginBottom: 16 }}>
                {logoNode(info.logo)}
                <h1 style={{ fontSize: 24, lineHeight: 1.2, margin: 0 }}>{info.libraryName || 'Library enquiry'}</h1>
                <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 14 }}>Tell the library you are interested. They will contact you.</p>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="enquiry-name">Name *</label>
                <input id="enquiry-name" className="form-input" style={{ borderRadius: 10, minHeight: 44 }} autoComplete="name" value={name} onChange={e => setName(e.target.value)} required maxLength={80} />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="enquiry-mobile">Mobile number *</label>
                <input id="enquiry-mobile" className="form-input" style={{ borderRadius: 10, minHeight: 44 }} type="tel" inputMode="tel" autoComplete="tel" placeholder="10-digit mobile" value={mobile} onBlur={() => setMobileTouched(true)} onChange={e => setMobile(e.target.value)} required aria-invalid={Boolean(mobileMessage)} />
                {mobileMessage && <span role="alert" style={{ color: '#dc2626', fontSize: 12 }}>{mobileMessage}</span>}
              </div>
              {formCfg.fields.email.show && (
                <div className="form-group">
                  <label className="form-label" htmlFor="enquiry-email">Email{formCfg.fields.email.required ? ' *' : ''}</label>
                  <input id="enquiry-email" className="form-input" style={{ borderRadius: 10, minHeight: 44 }} type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required={formCfg.fields.email.required} />
                </div>
              )}
              {formCfg.fields.gender.show && (
                <fieldset className="form-group" style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend className="form-label">Gender{formCfg.fields.gender.required ? ' *' : ''}</legend>
                  {['male', 'female', 'other'].map(value => (
                    <label key={value} style={{ display: 'inline-flex', gap: 6, marginRight: 12, minHeight: 44, alignItems: 'center' }}>
                      <input type="radio" name="gender" value={value} checked={gender === value} onChange={() => setGender(value)} required={formCfg.fields.gender.required} />
                      {value[0].toUpperCase() + value.slice(1)}
                    </label>
                  ))}
                </fieldset>
              )}
              {formCfg.fields.branch.show && choiceField('enquiry-branch', 'Branch', place?.branch, onBranch, formCfg.fields.branch.required)}
              {formCfg.fields.section.show && choiceField('enquiry-section', 'Section', place?.section, onSection, formCfg.fields.section.required)}
              {showSeatPicker && (
                <section aria-label="Preferred vacant seat" data-testid="enquiry-seat-picker" style={{ margin: '10px 0 18px', padding: 14, border: '1px solid #e2e8f0', borderRadius: 14, background: '#ffffff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
                    <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: '#0f172a' }}>Preferred seat <span style={{ fontWeight: 400, fontSize: 12, color: '#64748b' }}>(optional)</span></h2>
                    {preferredSeatNo && (
                      <button
                        type="button"
                        onClick={() => { setPreferredSeatId(''); setPreferredSeatNo(''); }}
                        style={{ background: 'none', border: 0, padding: 0, fontSize: 12, fontWeight: 600, color: '#2563eb', cursor: 'pointer' }}
                      >
                        Clear seat
                      </button>
                    )}
                  </div>
                  <p style={{ margin: '0 0 10px', fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                    Choose a section first to view its vacant seats.{formCfg.seatHoldMinutes > 0 ? ` Selected seats are held for ${formatHoldDurationLabel(formCfg.seatHoldMinutes)} (${formatHoldDuration(formCfg.seatHoldMinutes)}).` : ''}
                  </p>
                  <div data-testid="enquiry-seat-section-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: selectedSeatSection ? 12 : 10 }}>
                    {availableSeatSections.map((sec) => {
                      const vacantCount = sec.seats.filter(s => s.status === 'vacant').length;
                      const active = sec.id === seatSectionId;
                      return (
                        <button
                          key={sec.id}
                          type="button"
                          data-testid={`enquiry-seat-section-${sec.id}`}
                          aria-pressed={active}
                          onClick={() => onPickSeatSection(sec.id)}
                          style={{
                            padding: '8px 12px',
                            borderRadius: 999,
                            border: active ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                            background: active ? '#eff6ff' : '#f8fafc',
                            color: active ? '#1d4ed8' : '#0f172a',
                            fontSize: 13,
                            fontWeight: 600,
                            cursor: 'pointer',
                            minHeight: 38,
                            maxWidth: '100%',
                          }}
                        >
                          {sec.name} <span style={{ fontWeight: 500, fontSize: 12, color: active ? '#2563eb' : '#64748b' }}>({vacantCount} vacant)</span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedSeatSection && (
                    <div data-testid="enquiry-section-seat-map" style={{ paddingTop: 10, borderTop: '1px solid #f1f5f9' }}>
                      <div className="seat-legend enquiry-seat-legend" data-testid="enquiry-seat-legend" aria-label="Seat legend" style={{ marginTop: 0, marginBottom: 10, gap: 12 }}>
                        {[
                          { tone: 'vacant', label: 'Vacant', color: SEAT_COLORS.occupancy.vacant, border: '1px solid #cbd5e1' },
                          { tone: 'male', label: 'Occupied (Male)', color: SEAT_COLORS.occupancy.male },
                          { tone: 'female', label: 'Occupied (Female)', color: SEAT_COLORS.occupancy.female },
                          { tone: 'held', label: 'Held (Enquiry)', color: SEAT_COLORS.occupancy.held },
                          { tone: 'maintenance', label: 'Maintenance', color: SEAT_COLORS.occupancy.maintenance },
                        ].filter(item => item.tone === 'vacant' || selectedSeatSection.seats.some(seat => seatTone(seat) === item.tone)).map(item => (
                          <div key={item.tone} className="seat-legend-item">
                            <div style={{ width: 12, height: 12, borderRadius: 3, background: item.color, border: item.border || '1px solid transparent' }} />
                            <span>{item.label}</span>
                          </div>
                        ))}
                        <div className="seat-legend-item">
                          <div style={{ width: 12, height: 12, borderRadius: 3, background: SEAT_COLORS.occupancy.vacant, border: '1px solid #cbd5e1', outline: '2px solid #16a34a', outlineOffset: 1 }} />
                          <span>Selected</span>
                        </div>
                      </div>

                      <div className="enquiry-seat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(58px, 1fr))', gap: 8 }}>
                        {selectedSeatSection.seats.map((seat) => {
                          const tone = seatTone(seat);
                          const isVacant = seat.status === 'vacant';
                          const isSelected = isVacant && preferredSeatId === seat.id;
                          return (
                            <button
                              key={seat.id}
                              type="button"
                              data-testid={`enquiry-seat-tile-${seat.name}`}
                              data-tone={tone}
                              disabled={!isVacant}
                              aria-disabled={!isVacant}
                              aria-pressed={isSelected}
                              onClick={() => onToggleSeat(seat)}
                              className={`seat-3d enquiry-seat-tile ${enquirySeatToneClass(tone)}` + `${isSelected ? ' seat-selected-outline' : ''}`}
                            >
                              <div className="seat-surface">
                                <span className="seat-number">{seat.name}</span>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {preferredSeatNo && (
                        <div data-testid="enquiry-selected-seat-summary" style={{ marginTop: 10, fontSize: 13, fontWeight: 600, color: '#1d4ed8' }}>
                          Selected preference: {selectedSeatSection.name} · {/^seat\b/i.test(preferredSeatNo) ? preferredSeatNo : `Seat ${preferredSeatNo}`}
                        </div>
                      )}
                    </div>
                  )}

                  <p data-testid="enquiry-seat-preference-notice" style={{ margin: '10px 0 0', padding: '8px 10px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12, color: '#475569', lineHeight: 1.45 }}>
                    Seat selection is a preference only — your seat is not booked yet. The library will confirm your seat during admission.
                  </p>
                </section>
              )}
              {formCfg.documents.show && (
                <section aria-label="Documents" data-testid="enquiry-documents" style={{ margin: '8px 0 16px', padding: 12, border: '1px solid #e5e7eb', borderRadius: 12 }}>
                  <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Documents{formCfg.documents.required ? ' *' : ''}</h2>
                  <div className="form-group">
                    <label className="form-label" htmlFor="enquiry-aadhaar">Aadhaar{formCfg.documents.required ? ' *' : ''}</label>
                    <input id="enquiry-aadhaar" className="form-input" style={{ borderRadius: 10 }} type="file" accept="image/jpeg,image/webp" required={formCfg.documents.required} onChange={e => onFile(e.target.files?.[0], setAadhaar)} />
                  </div>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label className="form-label" htmlFor="enquiry-photo">Student photo{formCfg.documents.required ? ' *' : ''}</label>
                    <input id="enquiry-photo" className="form-input" style={{ borderRadius: 10 }} type="file" accept="image/jpeg,image/webp" required={formCfg.documents.required} onChange={e => onFile(e.target.files?.[0], setPhoto)} />
                  </div>
                </section>
              )}
              {formCfg.plan.show && plans.length > 0 && (
                <div className="form-group" data-testid="enquiry-plan">
                  <label className="form-label" htmlFor="enquiry-plan">Plan{formCfg.plan.required ? ' *' : ''}</label>
                  <select id="enquiry-plan" className="form-select" style={{ borderRadius: 10, minHeight: 44 }} value={preferredPlan} required={formCfg.plan.required} onChange={e => setPreferredPlan(e.target.value)}>
                    <option value="">Select a plan</option>
                    {plans.map(plan => (
                      <option key={plan.id} value={plan.id}>{plan.name}{plan.price != null ? ` · ₹${plan.price}` : ''}</option>
                    ))}
                  </select>
                </div>
              )}
              {formCfg.fields.message.show && (
                <div className="form-group">
                  <label className="form-label" htmlFor="enquiry-message">Message{formCfg.fields.message.required ? ' *' : ''}</label>
                  <textarea id="enquiry-message" className="form-textarea" style={{ borderRadius: 10, minHeight: 96 }} maxLength={500} value={message} required={formCfg.fields.message.required} onChange={e => setMessage(e.target.value)} />
                  <span style={{ fontSize: 12, color: 'var(--text-tertiary)', textAlign: 'right' }}>{message.length}/500</span>
                </div>
              )}
              <input name="website" value={website} onChange={e => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, opacity: 0 }} />
              {submitError && <div role="alert" style={{ color: '#dc2626', fontSize: 13, marginBottom: 12 }}>{submitError}</div>}
              <button className="btn btn-primary" type="submit" disabled={busy} style={{ width: '100%', justifyContent: 'center', minHeight: 46, borderRadius: 10 }}>
                {busy ? 'Sending…' : 'Send enquiry'}
              </button>
            </form>
          )}
        </article>
        <p style={{ textAlign: 'center', margin: '16px 0 0', fontSize: 12, color: 'var(--text-tertiary)' }}>Powered by My Library OS</p>
      </div>
    </div>
  );
}
