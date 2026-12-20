// Plan.sectionIds (Setup Wizard Step 7 assignments) must persist through the sync API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';

before(() => setup('plan-section-ids'));
after(() => teardown());

test('plans keep sectionIds on save and read back; legacy plans stay without it', async () => {
  const put = await call('PUT', '/api/plans', {
    token: ctx.tokens.a,
    body: [
      { id: 'pl-assigned', name: 'Morning AC', seatTypeId: 'st-1', shiftIds: ['sh-1'], sectionIds: ['sec-1', 'sec-3'] },
      { id: 'pl-legacy', name: 'Legacy Plan', seatTypeId: 'st-1', shiftIds: ['sh-1'], sectionId: 'sec-2' },
      { id: 'pl-empty', name: 'Nowhere', seatTypeId: 'st-1', shiftIds: ['sh-1'], sectionIds: [] },
    ],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const got = await call('GET', '/api/plans', { token: ctx.tokens.a });
  assert.equal(got.status, 200);
  const list = Array.isArray(got.body) ? got.body : (got.body?.items || got.body?.data);
  const byId = Object.fromEntries(list.map(p => [p.id, p]));
  assert.deepEqual(byId['pl-assigned'].sectionIds, ['sec-1', 'sec-3']);
  assert.equal(byId['pl-legacy'].sectionIds, undefined);
  assert.equal(byId['pl-legacy'].sectionId, 'sec-2');
  assert.deepEqual(byId['pl-empty'].sectionIds, []);
});
