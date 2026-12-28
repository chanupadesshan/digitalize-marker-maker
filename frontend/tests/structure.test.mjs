// Rules about how the code is put together. Breaking one of them breaks the app only when a button is pressed,
// and neither the type check nor the build notices.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { root } from './app.mjs';

const src = join(root, 'src');
const jobFiles = readdirSync(join(src, 'job')).map((f) => join(src, 'job', f));
const program = ts.createProgram([...readdirSync(src).filter((f) => /\.ts$/.test(f)).map((f) => join(src, f)), ...jobFiles],
  { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, noEmit: true, types: [] });
const checker = program.getTypeChecker();
const file = (name) => program.getSourceFile(join(src, name).replace(/\\/g, '/'));
const each = (node, fn) => { fn(node); ts.forEachChild(node, (child) => each(child, fn)); };

// The files in job/ import each other in circles. That is safe only while none of them runs anything when loaded.
test('the files in job/ only declare things; what runs when the page opens is in main.ts', () => {
  const allowed = (s) => ts.isImportDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isVariableStatement(s)
    || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s);
  for (const path of jobFiles) {
    const running = program.getSourceFile(path.replace(/\\/g, '/')).statements.filter((s) => !allowed(s)).map((s) => s.getText().slice(0, 60));
    assert.deepEqual(running, [], path);
  }
});

// These two are copied into a sheet tab as text (toString), so they cannot use anything written outside of them.
for (const [name, path, given] of [['markerGrid', 'sheet-grid.ts', ['askBox']], ['askBox', 'askbox.ts', []]]) {
  test(`${name} uses nothing outside itself, as it is copied into the sheet tab`, () => {
    const fn = file(path).statements.find((s) => ts.isFunctionDeclaration(s) && s.name.text === name);
    const outside = new Set();
    each(fn, (node) => {
      if (!ts.isIdentifier(node)) return;
      const p = node.parent;
      if ((ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node) || ts.isTypeReferenceNode(p)) return;
      const symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
      for (const d of symbol?.declarations || []) {
        const from = d.getSourceFile();
        const inside = from === fn.getSourceFile() && d.pos >= fn.pos && d.end <= fn.end;
        const browser = program.isSourceFileDefaultLibrary(from);
        if (!inside && !browser && !given.includes(node.text)) outside.add(node.text);
      }
    });
    assert.deepEqual([...outside], []);
  });
}

// The page calls functions on a sheet tab (tab.askBox(...)). Each one must really be there: a `const` in the tab's
// script is not on its window, so the Done button once stopped working without any error at build time.
test('everything the page uses on a sheet tab is put there by the page or by the tab', () => {
  const dom = program.getSourceFiles().find((f) => f.fileName.endsWith('lib.dom.d.ts'));
  const windowVar = dom.statements.filter(ts.isVariableStatement).flatMap((s) => s.declarationList.declarations).find((d) => d.name.getText() === 'window');
  const builtIn = new Set(checker.getTypeAtLocation(windowVar).getProperties()
    .filter((s) => s.declarations?.some((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()))).map((s) => s.name));
  const used = new Set(), setByPage = new Set();
  for (const path of [...jobFiles, join(src, 'main.ts'), join(src, 'guide.ts'), join(src, 'hints.ts')]) {
    each(program.getSourceFile(path.replace(/\\/g, '/')), (node) => {
      if (!ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'tab') return;
      if (builtIn.has(node.name.text)) return;
      if (ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) setByPage.add(node.name.text);
      else used.add(node.name.text);
    });
  }
  const tabScripts = ['sheet-tab.js', 'sheet-grid.ts', 'job/sheet-window.ts'].map((f) => readFileSync(join(src, f), 'utf8'));
  const setByTab = (name) => tabScripts.some((code) => new RegExp(`window\\.${name}\\s*=[^=]`).test(code))
    || new RegExp(`^(async )?function ${name}\\b`, 'm').test(tabScripts[0]);
  assert.ok(used.has('askBox'), 'this test no longer sees what the page uses on a tab');
  assert.deepEqual([...used].filter((name) => !setByPage.has(name) && !setByTab(name)), []);
});
