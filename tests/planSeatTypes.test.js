import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPlanSeatTypeIds,
  withPlanSeatTypeIds,
  planMatchesSeatType,
  getSeatTypesForPlan,
  getPlanSeatTypeNames,
  seatTypeAfterPlanPick,
} from '../src/utils/planSeatTypes.js';

const seatTypes = [
  { id: 'st-fixed', name: 'Fixed', allocationMode: 'Fixed' },
  { id: 'st-flex', name: 'Non-Fixed', allocationMode: 'Non-Fixed' },
  { id: 'st-cabin', name: 'Cabin', allocationMode: 'Fixed' },
  { id: 'st-fixed-b2', name: 'fixed', allocationMode: 'Fixed', branchId: 'b2' },
];

test('legacy plan with only seatTypeId returns [seatTypeId]', () => {
  assert.deepEqual(getPlanSeatTypeIds({ id: 'p', seatTypeId: 'st-fixed' }), ['st-fixed']);
});

test('plan with no seat type returns []', () => {
  assert.deepEqual(getPlanSeatTypeIds({ id: 'p' }), []);
  assert.deepEqual(getPlanSeatTypeIds({ id: 'p', seatTypeId: '' }), []);
  assert.deepEqual(getPlanSeatTypeIds(null), []);
});

test('multi seatTypeIds are returned, de-duplicated, and win over legacy seatTypeId', () => {
  assert.deepEqual(getPlanSeatTypeIds({ seatTypeId: 'st-fixed', seatTypeIds: ['st-fixed', 'st-flex', 'st-fixed'] }), ['st-fixed', 'st-flex']);
  assert.deepEqual(getPlanSeatTypeIds({ seatTypeId: 'st-cabin', seatTypeIds: [] }), ['st-cabin']);
});

test('withPlanSeatTypeIds keeps seatTypeId = first id (backward compatible)', () => {
  const p = withPlanSeatTypeIds({ id: 'p', name: 'Monthly' }, ['st-flex', 'st-cabin']);
  assert.deepEqual(p.seatTypeIds, ['st-flex', 'st-cabin']);
  assert.equal(p.seatTypeId, 'st-flex');
  assert.equal(p.name, 'Monthly');
  const empty = withPlanSeatTypeIds({ id: 'p' }, []);
  assert.equal(empty.seatTypeId, '');
});

test('legacy single seat type matching is unchanged', () => {
  const legacy = { seatTypeId: 'st-fixed' };
  assert.equal(planMatchesSeatType(legacy, 'st-fixed', seatTypes), true);
  assert.equal(planMatchesSeatType(legacy, 'st-flex', seatTypes), false);
  assert.equal(planMatchesSeatType(legacy, '', seatTypes), true);
});

test('multi seat type plan matches when ANY linked seat type matches', () => {
  const multi = { seatTypeId: 'st-fixed', seatTypeIds: ['st-fixed', 'st-flex'] };
  assert.equal(planMatchesSeatType(multi, 'st-fixed', seatTypes), true);
  assert.equal(planMatchesSeatType(multi, 'st-flex', seatTypes), true);
  assert.equal(planMatchesSeatType(multi, 'st-cabin', seatTypes), false);
});

test('matching respects areSeatTypesEquivalent across branches', () => {
  const multi = { seatTypeId: 'st-flex', seatTypeIds: ['st-flex', 'st-fixed'] };
  assert.equal(planMatchesSeatType(multi, 'st-fixed-b2', seatTypes), true);
  assert.equal(planMatchesSeatType({ seatTypeId: 'st-cabin' }, 'st-fixed-b2', seatTypes), false);
});

test('unlinked plans: strict by default, allowed with allowUnlinked', () => {
  assert.equal(planMatchesSeatType({ id: 'p' }, 'st-fixed', seatTypes), false);
  assert.equal(planMatchesSeatType({ id: 'p' }, 'st-fixed', seatTypes, { allowUnlinked: true }), true);
});

test('getSeatTypesForPlan / names list all linked seat types', () => {
  const multi = { seatTypeId: 'st-fixed', seatTypeIds: ['st-fixed', 'st-cabin'] };
  assert.deepEqual(getSeatTypesForPlan(multi, seatTypes).map(s => s.id), ['st-fixed', 'st-cabin', 'st-fixed-b2']);
  assert.deepEqual(getPlanSeatTypeNames(multi, seatTypes), ['Fixed', 'Cabin']);
  assert.deepEqual(getPlanSeatTypeNames({ seatTypeId: 'st-flex' }, seatTypes), ['Non-Fixed']);
});

test('plan-first pick keeps current seat type if allowed, else first valid plan seat type', () => {
  const multi = { seatTypeId: 'st-fixed', seatTypeIds: ['st-fixed', 'st-flex'] };
  assert.equal(seatTypeAfterPlanPick(multi, 'st-flex', seatTypes), 'st-flex');
  assert.equal(seatTypeAfterPlanPick(multi, 'st-fixed-b2', seatTypes), 'st-fixed-b2');
  assert.equal(seatTypeAfterPlanPick(multi, 'st-cabin', seatTypes), 'st-fixed');
  assert.equal(seatTypeAfterPlanPick(multi, '', seatTypes), 'st-fixed');
  // first plan seat type not available in scope -> next available one
  assert.equal(seatTypeAfterPlanPick(multi, 'st-cabin', seatTypes, [seatTypes[1], seatTypes[2]]), 'st-flex');
  // legacy single plan behaves like before
  assert.equal(seatTypeAfterPlanPick({ seatTypeId: 'st-cabin' }, 'st-fixed', seatTypes), 'st-cabin');
  assert.equal(seatTypeAfterPlanPick({ id: 'x' }, 'st-fixed', seatTypes), 'st-fixed');
});
