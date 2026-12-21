// Multi-select seat types on fee plans.
// A plan may store seatTypeIds: string[]. seatTypeId is always kept equal to seatTypeIds[0]
// so legacy code, saved plans and the backend stay backward-compatible (no migration).
import { areSeatTypesEquivalent } from './seatTypeUtils.js';

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Normalized list of seat type ids linked to a plan (falls back to legacy seatTypeId). */
export const getPlanSeatTypeIds = (plan) => {
  if (!plan) return [];
  const list = Array.isArray(plan.seatTypeIds) ? plan.seatTypeIds.map(clean).filter(Boolean) : [];
  const out = [...new Set(list)];
  if (out.length > 0) return out;
  const single = clean(plan.seatTypeId);
  return single ? [single] : [];
};

/** Returns a copy of plan with seatTypeIds + legacy seatTypeId (= first) kept in sync. */
export const withPlanSeatTypeIds = (plan, ids) => {
  const seatTypeIds = [...new Set((ids || []).map(clean).filter(Boolean))];
  return { ...(plan || {}), seatTypeIds, seatTypeId: seatTypeIds[0] || '' };
};

/**
 * True when the plan is linked to seatTypeId (any of its seat types), honouring
 * areSeatTypesEquivalent. When seatTypeId is empty the plan matches (caller has no filter).
 * Plans with no seat type at all: match only when allowUnlinked is true.
 */
export const planMatchesSeatType = (plan, seatTypeId, seatTypes = [], { allowUnlinked = false } = {}) => {
  const ids = getPlanSeatTypeIds(plan);
  if (ids.length === 0) return allowUnlinked;
  if (!seatTypeId) return true;
  return ids.some(id => id === seatTypeId || areSeatTypesEquivalent(seatTypes, id, seatTypeId));
};

/** Seat types (from the given list) that a plan allows. */
export const getSeatTypesForPlan = (plan, seatTypes = []) => {
  const ids = getPlanSeatTypeIds(plan);
  if (ids.length === 0) return [];
  return (seatTypes || []).filter(st => st && ids.some(id => id === st.id || areSeatTypesEquivalent(seatTypes, id, st.id)));
};

/** Display names of all seat types linked to a plan. */
export const getPlanSeatTypeNames = (plan, seatTypes = []) => {
  const names = getPlanSeatTypeIds(plan)
    .map(id => (seatTypes || []).find(st => st && st.id === id) || (seatTypes || []).find(st => st && areSeatTypesEquivalent(seatTypes, st.id, id)))
    .map(st => st?.name)
    .filter(Boolean);
  return [...new Set(names)];
};

/**
 * Plan-first admission: seat type to use after picking a plan.
 * Keeps currentSeatTypeId if it is one of the plan's seat types, otherwise the first
 * plan seat type that exists among availableSeatTypes (else the plan's first id).
 */
export const seatTypeAfterPlanPick = (plan, currentSeatTypeId, seatTypes = [], availableSeatTypes = null) => {
  const ids = getPlanSeatTypeIds(plan);
  if (ids.length === 0) return currentSeatTypeId || '';
  if (currentSeatTypeId && ids.some(id => id === currentSeatTypeId || areSeatTypesEquivalent(seatTypes, id, currentSeatTypeId))) {
    return currentSeatTypeId;
  }
  const pool = Array.isArray(availableSeatTypes) && availableSeatTypes.length > 0 ? availableSeatTypes : seatTypes;
  for (const id of ids) {
    const hit = (pool || []).find(st => st && (st.id === id || areSeatTypesEquivalent(seatTypes, st.id, id)));
    if (hit) return hit.id;
  }
  return ids[0];
};

/**
 * Resolves the exact seat type id to store on a new admission.
 * The admission form shows canonical (de-duplicated by name) seat types, so seatTypeId can be
 * another room's same-named seat type (e.g. st1 "Fixed" of Premium Room while admitting in
 * Deluxe Room whose "Fixed" is st-...). When seatTypeId is only equivalent (not exact) to the
 * room/plan's seat type, return that exact id. An exact, in-scope seatTypeId is kept as is.
 */
export const resolveExactSeatTypeId = (seatTypeId, { plan = null, sectionId = '', branchId = '', seatNo = '', seats = [], seatTypes = [] } = {}) => {
  if (!seatTypeId) return seatTypeId;
  const inScope = (st) => {
    if (!st || st.active === false) return false;
    if (branchId && branchId !== 'all' && st.branchId && st.branchId !== 'all' && st.branchId !== branchId) return false;
    if (sectionId && sectionId !== 'all' && st.sectionId && st.sectionId !== sectionId) return false;
    return true;
  };
  const byId = (id) => (seatTypes || []).find(st => st && st.id === id);
  const current = byId(seatTypeId);
  if (current && inScope(current) && current.sectionId && sectionId && current.sectionId === sectionId) return seatTypeId;

  // 1. The physical desk's own seat type is the most accurate source.
  if (seatNo && seatNo !== 'Non-Fixed Seat' && seatNo !== 'None') {
    const desk = (seats || []).find(s =>
      (s.name === seatNo || s.seatNumber === seatNo) &&
      (!sectionId || sectionId === 'all' || !s.sectionId || s.sectionId === 'all' || s.sectionId === sectionId) &&
      (!branchId || branchId === 'all' || !s.branchId || s.branchId === 'all' || s.branchId === branchId)
    );
    const deskType = desk && byId(desk.seatTypeId);
    if (deskType && (deskType.id === seatTypeId || areSeatTypesEquivalent(seatTypes, deskType.id, seatTypeId))) return deskType.id;
  }

  const planIds = getPlanSeatTypeIds(plan);
  if (current && inScope(current) && (planIds.length === 0 || planIds.includes(seatTypeId))) return seatTypeId;

  // 2. The plan's exact seat type, preferring one that belongs to the selected section.
  const planHits = planIds
    .map(byId)
    .filter(st => st && inScope(st) && (st.id === seatTypeId || areSeatTypesEquivalent(seatTypes, st.id, seatTypeId)));
  if (planHits.length > 0) {
    const inSection = sectionId && sectionId !== 'all' ? planHits.find(st => st.sectionId === sectionId) : null;
    return (inSection || planHits[0]).id;
  }

  // 3. A same-named equivalent seat type that belongs to the selected section.
  if (sectionId && sectionId !== 'all') {
    const sectionHit = (seatTypes || []).find(st => st && st.sectionId === sectionId && inScope(st) && areSeatTypesEquivalent(seatTypes, st.id, seatTypeId));
    if (sectionHit) return sectionHit.id;
  }
  return seatTypeId;
};
