// Which marker sheets a job gets. The rules are the team's: knowledge/fabric-sheets.md.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { bom, close, freshJob, load, pattern, po } from './app.mjs';

after(close);

// Two PO colors. The shell fabric 1811, a contrast fabric 1800 whose color follows the PO color, and interlining.
let S;
beforeEach(async () => {
  S = await freshJob({
    pos: [po('355800', '8699', { 50: 40 }), po('355900', '5300', { 50: 20 })],
    boms: [bom(['8699', '5300'], [
      ['1811', 'Shell 1', '0.50 m', ['9900', '9900']],
      ['1800', 'Contrast', '0.20 m', ['8600', '5300']],
      ['7902', 'Interlining', '0.10 m', ['9900', '9900']],
    ])],
    pats: [pattern([['1811', 'SHELL', ''], ['1800', 'CON 2', ''], ['7902', 'INTERLINING', 'F']])],
  });
});
const names = async (...answers) => (await load('job/sheet-list.ts')).buildSheets(...answers).shown.map((s) => s.name);

test('one SHELL sheet, one sheet for a contrast fabric that changes color, one INTER sheet', async () => {
  assert.deepEqual(await names(), ['SHELL', 'CON-1800 (all colors)', 'INTER']);
});

test('interlining merged with the CON sheets leaves no INTER sheet', async () => {
  const shown = await names('con');
  assert.ok(!shown.includes('INTER'), shown.join(', '));
});

test('interlining left on its own CON sheet is named by its color, not "NO COLOR"', async () => {
  const shown = await names('con');
  assert.deepEqual(shown, ['SHELL', 'CON-9900 (interlining)', 'CON-1800 (all colors)']);
});

test('every way of writing interlining is recognized, and LINING alone is not interlining', async () => {
  const { isInterlining } = await load('job/patterns.ts');
  for (const word of ['INTERLINING', 'INTRLINING', 'INTER LINING', 'INTER-LINING', 'INT. LINING']) assert.ok(isInterlining([word]), word);
  assert.ok(!isInterlining(['LINING']));
});

test('a PO color taken off a sheet is reported as missing from that fabric', async () => {
  const { coverage, sheetList } = await load('job/sheet-list.ts');
  assert.deepEqual(coverage(sheetList()).filter((c) => !c.ok), []);
  S.sheetValues = { sheetedit: { shell: ['8699'] } };
  const gaps = coverage(sheetList()).filter((c) => !c.ok);
  assert.equal(gaps.length, 1);
  assert.match(JSON.stringify(gaps[0]), /5300/);
});

test('manual mode shows only the sheets the team made', async () => {
  S.sheetValues = { sheetmode: 'manual', mansheets: [{ id: 'm1', name: 'ALL', slots: ['shell'], colors: ['8699', '5300'] }] };
  const { sheetList } = await load('job/sheet-list.ts');
  assert.deepEqual(sheetList().map((s) => [s.name, s.kind, s.pos.length]), [['ALL', 'shell', 2]]);
});

// Pressing Edit on a finished job once showed fewer sheets than it was finished with: it was taken for an old job.
const idsWith = async (shared) => {
  S.sheetValues = { shared };
  const { buildSheets } = await load('job/sheet-list.ts');
  return buildSheets('con').shown.map((s) => s.id);
};
const settingFor = async (values) => {
  Object.assign(S, { patMerge: 'con', sheetValues: values });
  return (await load('job/sheet-list.ts')).sheetSetting();
};
const onlyIn = async (a, b) => { const [x, y] = [await idsWith(a), await idsWith(b)]; return x.find((id) => !y.includes(id)); };
const marker = { 'mk|0|s50': '2' };

test('a finished job opened again keeps the sheets it was finished with', async () => {
  S.patMerge = 'con';
  const id = await onlyIn('split', 'keep');
  assert.equal(await settingFor({ sheetsdone: { [id]: true } }), 'split');
  assert.equal(await settingFor({ plans: { [id]: marker } }), 'split');
  assert.equal(await settingFor({ plans: { [id]: marker }, shared: 'keep' }), 'split');   // saved wrongly before: put right
});

test('a job with work in the old sheets keeps the old sheets', async () => {
  S.patMerge = 'con';
  const id = await onlyIn('keep', 'split');
  assert.equal(await settingFor({ plans: { [id]: marker } }), 'keep');
});

test('a job with work only in the SHELL sheet gets the new sheets, as it had before it was opened again', async () => {
  assert.equal(await settingFor({ sheetsdone: { shell: true }, 'mk|0|s50': '2' }), 'split');
});
