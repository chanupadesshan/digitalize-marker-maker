// Loads the app's TypeScript files in Node, with a stand-in for the browser, so that their rules can be tested.
// Vite (which the app is built with already) does the loading; nothing else is needed.
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

export const root = fileURLToPath(new URL('..', import.meta.url));

// A browser where everything exists and does nothing. Only code that runs while a file is loaded touches it: the
// rules under test work on plain data.
const nothing = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* () {} : key === 'then' ? undefined : nothing),
  set: () => true,
  apply: () => nothing,
  construct: () => nothing,
});
const emptyStorage = { getItem: () => null, setItem() {}, removeItem() {} };
for (const [name, value] of Object.entries({ window: nothing, document: nothing, location: nothing, history: nothing, indexedDB: nothing,
  sessionStorage: emptyStorage, localStorage: emptyStorage })) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

let server;
export async function load(file) {
  server ??= await createServer({ root, configFile: false, logLevel: 'error', appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  return server.ssrLoadModule(`/src/${file}`);
}
export const close = async () => { await server?.close(); server = undefined; };

// The shared data of the job page as it is when nothing has been uploaded, filled with what a test needs.
export async function freshJob(data = {}) {
  const { S } = await load('job/state.ts');
  Object.assign(S, { pos: [], boms: [], pats: [], patMerge: '', cordMerge: '', sheetValues: {}, sheetCtx: null }, data);
  return S;
}

// ---- made-up data ---------------------------------------------------------
export const po = (contract, color, sizes, more = {}) => ({
  id: Number(contract), contract, color, model: '1541', quality: '1', warnings: [], sizes,
  statedTotal: Object.values(sizes).reduce((a, b) => a + b, 0),
  sizeNames: Object.fromEntries(Object.keys(sizes).map((s) => [s, `C${s}`])), ...more,
});
// rows: [article number, placement, quantity per garment, one fabric-color code for each PO color]
export const bom = (colors, rows) => ({
  id: 1, colors: colors.map((code) => ({ code, name: '' })),
  sections: [{ rows: rows.map(([devNo, placement, qty, codes]) => ({ devNo, placement, qty, cells: codes.map((code) => ({ code })) })) }],
});
// rows: [article, fabric, pattern code]
export const pattern = (rows) => ({ id: 1, headers: ['Article', 'Fabric', 'Fabric'], rows });
