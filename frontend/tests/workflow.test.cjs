const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Lightweight DOM boundary for testing data workflows without browser dependencies.
function setup(storage = null) {
  const elements = new Map();
  const stored = new Map(storage ? [['minuteboard.prototype.v1', storage]] : []);
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', hidden: false, innerHTML: '', textContent: '', dataset: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(type, callback) { this[type] = callback; },
      setAttribute() {}, closest() { return this; }, focus() {},
      replaceChildren() { this.innerHTML = ''; },
      querySelectorAll() { return []; }
    });
    return elements.get(selector);
  }
  const context = vm.createContext({
    document: { querySelector: element, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: key => stored.get(key) || null, setItem: (key, value) => stored.set(key, value) },
    structuredClone, setTimeout: () => 1, clearTimeout() {}, console
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
  return {
    run: code => vm.runInContext(code, context),
    element,
    snapshot: () => JSON.parse(vm.runInContext('JSON.stringify(state)', context)),
    submitSample() {
      element('#load-sample').click();
      element('#analysis-form').submit({ preventDefault() {} });
    },
    select(indices) { element('#proposals').querySelectorAll = () => indices.map(value => ({ value: String(value) })); }
  };
}

test('analysis proposes changes without changing tasks; approval applies all with meeting-linked history', () => {
  const app = setup();
  const initial = app.snapshot();
  app.submitSample();
  assert.deepEqual(app.snapshot().tasks, initial.tasks);
  assert.equal(app.run('proposals.length'), 3);
  assert.equal(app.snapshot().meetings.length, 1);
  app.select([0, 1, 2]);
  app.run('applyProposals()');
  const result = app.snapshot();
  assert.equal(result.tasks.find(task => task.id === 'task-1').dueDate, '2026-11-16');
  assert.equal(result.tasks.find(task => task.id === 'task-4').status, 'done');
  assert.equal(result.tasks.find(task => task.title === '회원가입 API 개발').dueDate, '');
  assert.equal(result.history.length, 3);
  assert.ok(result.history.every(entry => entry.meetingId === result.meetings[0].id));
  app.submitSample();
  assert.equal(app.run('proposals.length'), 0);
  assert.equal(app.snapshot().tasks.length, 7);
  assert.equal(app.snapshot().meetings.length, 1);
});

test('rejection and empty selection leave task data unchanged', () => {
  const app = setup();
  const initial = app.snapshot().tasks;
  app.submitSample();
  app.select([]);
  app.run('applyProposals()');
  assert.deepEqual(app.snapshot().tasks, initial);
  app.element('#reject-proposals').click();
  assert.deepEqual(app.snapshot().tasks, initial);
  assert.equal(app.snapshot().history.length, 0);
});

test('partial approval only applies selected proposal', () => {
  const app = setup();
  app.submitSample(); app.select([0]); app.run('applyProposals()');
  assert.equal(app.snapshot().tasks.length, 6);
  assert.equal(app.snapshot().tasks.find(task => task.id === 'task-4').status, 'doing');
  assert.equal(app.snapshot().history.length, 1);
});

test('stale proposal blocks the entire selected batch', () => {
  const app = setup(); app.submitSample();
  app.run("state.tasks.find(task => task.id === 'task-1').dueDate = '2026-11-20'");
  const before = app.snapshot();
  app.select([0, 1, 2]); app.run('applyProposals()');
  assert.deepEqual(app.snapshot(), before);
});

test('custom input cannot produce fake analysis results', () => {
  const app = setup();
  app.element('#meeting-title').value = '회의';
  app.element('#meeting-text').value = '임의의 회의 내용';
  app.element('#analysis-form').submit({ preventDefault() {} });
  assert.equal(app.run('proposals.length'), 0);
  assert.equal(app.snapshot().meetings.length, 0);
});

test('status transitions persist and reload; user content is escaped', () => {
  const app = setup();
  app.run("moveTask('task-1', 'doing')");
  const snapshot = app.snapshot();
  assert.equal(snapshot.tasks[0].status, 'doing');
  assert.equal(snapshot.history.length, 1);
  assert.deepEqual(setup(JSON.stringify(snapshot)).snapshot(), snapshot);
  assert.equal(app.run(`escapeHTML('<img src=x onerror="alert(1)">')`), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});
