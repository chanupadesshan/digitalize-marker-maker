// The marker plan's figures. The rules are the team's: knowledge/marker-plan.md and knowledge/marker-making-process.md.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { bom, close, freshJob, load, po } from './app.mjs';

after(close);

// One PO of 40 pieces C50 and 80 pieces C52, and a shell fabric 1811-9900 that takes 0.50 m a garment.
const fc = '1811_9900';
let S;
beforeEach(async () => {
  S = await freshJob({
    pos: [po('355800', '8699', { 50: 40, 52: 80 })],
    boms: [bom(['8699'], [['1811', 'Shell 1', '0.50 m', ['9900']]])],
  });
});
const type = (values) => { S.sheetValues = values; };
const calc = async () => (await load('job/marker-plan.ts')).markerCalc();

test('the shell fabric-color and its order come from the BOM and the POs', async () => {
  const { fabricColors, sheetSizes } = await load('job/fabrics.ts');
  assert.deepEqual(fabricColors(), [{ d: fc, name: '1811-9900', type: 'SH', qty: 0.5, order: { 50: 40, 52: 80 }, contracts: ['355800'], colors: ['8699'] }]);
  assert.deepEqual(sheetSizes(), [50, 52]);
});

test('a BOM quantity is read in meters', async () => {
  const { qtyMeters } = await load('job/fabrics.ts');
  assert.deepEqual(['0.55 m', '55 cm', '0,55', '550 mm', ''].map(qtyMeters), [0.55, 0.55, 0.55, 0.55, 0]);
});

test('PCS, cut quantity, layer length, maker and used fabric of a marker', async () => {
  type({ 'mk|0|s50': '1', 'mk|0|s52': '2', 'mk|0|length': '400', [`mk|0|pl:${fc}`]: '40', [`tl|${fc}`]: '8' });
  const out = await calc();
  assert.equal(out['mk|0|pcs'], '3');             // 1 + 2
  assert.equal(out[`mk|0|cq:${fc}`], '120');      // 3 pieces x 40 plies
  assert.equal(out['mk|0|layer'], '401');         // marker length + 1
  assert.equal(out[`mk|0|mf:${fc}`], '160');      // 40 plies x 400 / 100
  assert.equal(out[`mk|0|uf:${fc}`], '160.4');    // 40 plies x 401 / 100
  assert.equal(out[`sh|mpc:${fc}`], '1.33');      // 160 / 120 pieces
  assert.equal(out[`sh|upc:${fc}`], '1.34');      // 160.4 / 120 pieces
});

test('a layer length that was typed is used instead of marker length + 1', async () => {
  type({ 'mk|0|s50': '1', 'mk|0|length': '400', 'mk|0|layer': '410', [`mk|0|pl:${fc}`]: '10' });
  assert.equal((await calc())[`mk|0|uf:${fc}`], '41');
});

test('the balance is the order minus what the markers cut, per size', async () => {
  type({ 'mk|0|s50': '1', 'mk|0|s52': '2', [`mk|0|pl:${fc}`]: '30' });
  const out = await calc();
  assert.equal(out[`mk|bal:${fc}|s50`], '10');    // 40 ordered - 30
  assert.equal(out[`mk|bal:${fc}|s52`], '20');    // 80 ordered - 60
  assert.equal(out[`mk|bal:${fc}|pcs`], '30');
});

test('a marker may not be longer than the table: PCS x Qty <= table length', async () => {
  type({ 'mk|0|s50': '16', [`mk|0|pl:${fc}`]: '1', [`tl|${fc}`]: '8' });
  let out = await calc();                          // 16 x 0.50 = 8 m: it just fits
  assert.equal(out['lim|0'], undefined);
  assert.equal(out['mk|limits'], '✓ At most 16 PCS per marker');
  type({ 'mk|0|s50': '17', [`mk|0|pl:${fc}`]: '1', [`tl|${fc}`]: '8' });
  out = await calc();                              // 17 x 0.50 = 8.5 m
  assert.equal(out['lim|0'], '17 pcs × 0.5 m = 8.5 m, longer than the 8 m table');
  assert.match(out['mk|limits'], /^⚠ Too long for the table/);
});

test('without a table length the plan asks for it', async () => {
  type({ 'mk|0|s50': '1' });
  assert.match((await calc())['mk|limits'], /^Type the table length/);
});
