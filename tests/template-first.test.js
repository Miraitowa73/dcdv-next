'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('../app/practice-core');
const source = fs.readFileSync(require.resolve('../app/practice'), 'utf8');

async function openExercise(storage) {
  const events = [], controls = new Map();
  const noop = () => {};
  const node = id => {
    if (!controls.has(id)) controls.set(id, {
      value: '', classList: { toggle: noop }, addEventListener: noop, insertAdjacentHTML: noop, setSelectionRange: noop,
      close() { this.open = false; }, showModal() { this.open = true; }, focus: noop
    });
    return controls.get(id);
  };
  const context = vm.createContext({
    document: { getElementById: node }, window: { addEventListener: noop, DcdvAuth: { request: async () => ({ classes: [] }) } },
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    PracticeLog: { status: noop, start: noop, connect: noop, context: () => ({}), record: (...args) => events.push(args) },
    PracticeCore: core, PracticeLesson: {
      source: () => ({ type: '逻辑表达式', expression: node('logic-input').value }),
      build: def => core.logic(def.expression, 'Y')
    },
    getVerilogEditorCode: () => node('verilog-editor').value, getSelectedHdlModeName: () => '数据流',
    findHdlModeButton: noop, setCompiledSummary: noop, setCompileConsoleEntries: noop, invalidateCompiledDesign: noop,
    GateExamples: { identify: noop }, restoreSchematicDraft: noop, cloneSchematicDraft: noop, activateDefineMode: noop,
    renderSch: noop, renderFsm: noop, renderLogicFormula: noop, updateFsmEditPanel: noop, switchTab: noop,
    fsmData: {}, activeTopTabId: 'tab-define', activeDefineModeName: '逻辑表达式', aiGeneratedHdlState: null,
    acceptedCurrentHdlCode: null, escapeHtml: String, waveData: {}, showToast: noop, structuredClone,
    clearTimeout: noop, setTimeout: noop, getComputedStyle: () => ({ lineHeight: '24px' })
  });
  const app = vm.runInContext(source + '\nPracticeWorkspace', context);
  app.init();
  await app.login({ id: 'test', role: 'student' });
  return { app, node, events, editor: node('verilog-editor'), context };
}

test('copy uses the exact reference once without changing the draft or counting another view', async () => {
  const {node, editor, events, context} = await openExercise(new Map());
  const copied = [];
  context.navigator = {clipboard: {writeText: async text => copied.push(text)}};
  const draft = editor.value;
  node('show-code').onclick();
  const copy = node('copy-reference');
  assert.equal(copy.hidden, false);
  await copy.onclick();
  assert.deepEqual(copied, [core.logic('(~A & B) | C','Y').code('数据流')]);
  assert.equal(node('copy-reference-label').textContent, '已复制');
  assert.equal(editor.value, draft);
  assert.equal(events.filter(e => e[1] === 'reference').length, 1);
  node('practice-info').onclick();
  assert.equal(copy.hidden, true);
  assert.equal(copy.onclick, null);
});

test('when clipboard access is denied only the code block is selected for manual copying', async () => {
  const {node, context} = await openExercise(new Map());
  const pre = {};
  let selected;
  context.navigator = {clipboard: {writeText: async () => { throw Error('denied'); }}};
  context.document.getSelection = () => ({selectAllChildren: el => { selected = el; }});
  node('practice-detail-body').querySelector = selector => selector === 'pre[data-verilog]' ? pre : null;
  node('show-code').onclick();
  await node('copy-reference').onclick();
  assert.equal(selected, pre);
  assert.equal(node('copy-reference-label').textContent, '请手动复制');
});

test('returning to a completed exercise shows blanks until explicitly continuing the local draft', async () => {
  const storage = new Map();
  const first = await openExercise(storage);
  const starter = first.editor.value;
  assert.match(starter, /assign Y = \/\* TODO \*\//);
  const answer = starter.replace(core.blank, '(~A & B) | C');
  first.editor.value = answer;
  first.app.codeChanged();
  first.app.refresh();
  assert.equal(first.editor.value, answer);

  const second = await openExercise(storage);
  assert.equal(second.editor.value, starter);
  assert.equal(second.node('starter-undo').textContent, '继续上次草稿');
  assert.equal(second.app.readyForCheck(), false);
  second.app.styleChanged();
  assert.deepEqual(second.events, []);
  const third = await openExercise(storage);
  assert.equal(third.editor.value, starter);
  third.node('starter-undo').onclick();
  assert.equal(third.editor.value, answer);
  assert.equal(third.app.readyForCheck(), true);
  assert.deepEqual(third.events, []);
  third.node('show-code').onclick();
  assert.equal(third.events.filter(event => event[1] === 'reference').length, 1);
  assert.equal(third.editor.value, answer);
});
