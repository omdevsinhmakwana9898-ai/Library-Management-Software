import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesScope, planAppliesToSection, planEffectiveSectionIds } from '../src/utils/scopeResolver.js';
import { planValidForSection } from '../src/utils/admissionHierarchy.js';

const branches = [{ id: 'b1', name: 'North' }, { id: 'b2', name: 'South' }];
const sections = [
  { id: 's1', name: 'AC', branchId: 'b1' },
  { id: 's2', name: 'Non-AC', branchId: 'b1' },
  { id: 's3', name: 'Girls', branchId: 'b2' },
];

test('legacy plans without sectionIds keep existing matchesScope behaviour', () => {
  const legacySection = { id: 'p', branchId: 'b1', sectionId: 's1' };
  assert.equal(matchesScope(legacySection, 'b1', 's1'), true);
  assert.equal(matchesScope(legacySection, 'b1', 's2'), false);
  assert.equal(matchesScope(legacySection, 'b2', 's3'), false);
  const legacyAll = { id: 'q' };
  assert.equal(matchesScope(legacyAll, 'b1', 's1'), true);
  assert.equal(matchesScope(legacyAll, 'b2', 's3'), true);
  const nullList = { id: 'r', sectionId: 's2', sectionIds: null };
  assert.equal(matchesScope(nullList, 'b1', 's2', sections), true);
  assert.equal(matchesScope(nullList, 'b1', 's1', sections), false);
});

test('explicit sectionIds decide section membership in matchesScope', () => {
  const plan = { id: 'p', sectionIds: ['s1', 's3'] };
  assert.equal(matchesScope(plan, 'b1', 's1', sections), true);
  assert.equal(matchesScope(plan, 'b1', 's2', sections), false);
  assert.equal(matchesScope(plan, 'b2', 's3', sections), true);
  assert.equal(matchesScope({ id: 'e', sectionIds: [] }, 'b1', 's1', sections), false);
});

test('explicit sectionIds with branch only: matches if any section of that branch is assigned', () => {
  const plan = { id: 'p', sectionIds: ['s3'] };
  assert.equal(matchesScope(plan, 'b1', null, sections), false);
  assert.equal(matchesScope(plan, 'b2', null, sections), true);
  // Without the sections list, branch-only checks cannot narrow further.
  assert.equal(matchesScope(plan, 'b1', null), true);
});

test('planAppliesToSection: explicit list vs legacy sectionId fallback', () => {
  assert.equal(planAppliesToSection({ sectionIds: ['s2'] }, 's2'), true);
  assert.equal(planAppliesToSection({ sectionIds: ['s2'] }, 's1'), false);
  assert.equal(planAppliesToSection({ sectionIds: ['s2'], sectionId: 's1' }, 's2'), true);
  assert.equal(planAppliesToSection({ sectionId: 's1' }, 's1'), true);
  assert.equal(planAppliesToSection({ sectionId: 's1' }, 's2'), false);
  assert.equal(planAppliesToSection({}, 's2'), true);
  assert.equal(planAppliesToSection({ sectionId: 'all' }, 's2'), true);
  assert.equal(planAppliesToSection({ sectionIds: [] }, 'all'), true);
  assert.equal(planAppliesToSection({ sectionIds: [] }, undefined), true);
});

test('planValidForSection (admission parent-wins) honours sectionIds and legacy', () => {
  assert.equal(planValidForSection({ sectionIds: ['s1'] }, 's1'), true);
  assert.equal(planValidForSection({ sectionIds: ['s1'] }, 's2'), false);
  assert.equal(planValidForSection({ sectionId: 's2' }, 's1'), false);
  assert.equal(planValidForSection({}, 's1'), true);
});

test('planEffectiveSectionIds lists where a plan is available', () => {
  assert.deepEqual(planEffectiveSectionIds({ sectionIds: ['s3', 's1'] }, sections, branches), ['s1', 's3']);
  assert.deepEqual(planEffectiveSectionIds({ branchId: 'b1', sectionId: 's2' }, sections, branches), ['s2']);
  assert.deepEqual(planEffectiveSectionIds({ branchId: 'b2' }, sections, branches), ['s3']);
  assert.deepEqual(planEffectiveSectionIds({}, sections, branches), ['s1', 's2', 's3']);
});
