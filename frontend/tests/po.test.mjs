// Step 1, the PO table: size order, totals, and what is reported as wrong.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { close, freshJob, load, po } from './app.mjs';

after(close);

test('sizes are in the order the POs print them: C, then D, then the C sizes from 100 up, then letter sizes', async () => {
  const { sortSizes } = await load('pocheck.ts');
  const names = ['XL', 'C152', 'D92', 'C58', 'S', 'C48', 'D108', 'M'];
  const sizes = names.map((n, i) => (/\d/.test(n) ? Number(n.slice(1)) : 900000 + ['S', 'M', 'L', 'XL'].indexOf(n)));
  const name = (size) => names[sizes.indexOf(size)];
  assert.deepEqual(sortSizes([...sizes], name).map(name), ['C48', 'C58', 'D92', 'D108', 'C152', 'S', 'M', 'XL']);
});

test('all POs go into one table, by contract number, with a column only for the sizes they have', async () => {
  await freshJob({ pos: [po('355900', '5300', { 52: 10 }), po('355800', '8699', { 50: 40, 52: 80 })] });
  const { groups } = await load('job/po-table.ts');
  const [table, ...more] = groups();
  assert.equal(more.length, 0);
  assert.deepEqual(table.rows.map((r) => r.contract), ['355800', '355900']);
  assert.deepEqual(table.sizes, [50, 52]);
});

test('sizes that do not add up to the total of the PO are reported', async () => {
  const wrong = po('355800', '8699', { 50: 40, 52: 80 }, { statedTotal: 125 });
  await freshJob({ pos: [wrong] });
  const { problems } = await load('job/po-table.ts');
  assert.deepEqual(problems(wrong), ['Sizes add up to 120 but the PO says 125.']);
});

test('a contract uploaded twice is reported', async () => {
  const one = po('355800', '8699', { 50: 1 });
  await freshJob({ pos: [one, po('355800', '5300', { 50: 1 })] });
  const { problems } = await load('job/po-table.ts');
  assert.deepEqual(problems(one), ['This contract number was uploaded more than once.']);
});

test('a "not found" warning goes away once the value is typed in', async () => {
  const read = po('355800', '8699', { 50: 1 }, { warnings: ['Color ID not found.', 'Tech pack not found.'] });
  await freshJob({ pos: [read] });
  const { problems } = await load('job/po-table.ts');
  assert.deepEqual(problems(read), []);
});

test('the second reading is compared size by size and with the total', async () => {
  const table = po('355800', '8699', { 50: 40, 52: 80 });
  table.second = { inPicture: 1, contract: '355800', color: '8699', sizes: { 50: 40, 52: 88 }, statedTotal: 128 };
  const { differences } = await load('pocheck.ts');
  assert.deepEqual(differences(table, [table]).map((d) => d.text), ['size C52: 88', 'PO total 128']);
});
