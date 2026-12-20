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
