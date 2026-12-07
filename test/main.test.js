'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

// The plugin requires 'obsidian' and CodeMirror which only Obsidian provides so it's given stubs instead.
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'obsidian') return path.join(__dirname, 'obsidian.js');
  if (request.startsWith('@codemirror/')) return path.join(__dirname, 'codemirror.js');
  return resolve.call(this, request, ...rest);
};
// Timers wait until a test runs them.
const timers = [];
globalThis.window = { setTimeout: (fn, ms) => timers.push({ fn, ms }) };
const runTimers = (ms) => timers.splice(0).forEach((timer) => (timer.ms <= ms ? timer.fn() : timers.push(timer)));

const DustyTasks = require('../main');
const { dustLevel, parseTask, dailyNoteDay } = DustyTasks;
const { FuzzySuggestModal, Notice, editorInfoField } = require('./obsidian');

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const day = (daysAgo) => {
  const date = new Date(NOW - daysAgo * DAY);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
};

// A vault of notes by path with their text and the days since each was made.
async function fakePlugin(notes, data, { unread = [] } = {}) {
  const files = Object.entries(notes).map(([file, { made = 0 }]) => ({
    path: file, basename: path.basename(file, '.md'), extension: 'md', stat: { ctime: NOW - made * DAY }
  }));
  const textOf = (file) => notes[file.path].text;
  const opened = [];
  const rerendered = [];
  let ready;
  const app = {
    vault: {
      getMarkdownFiles: () => files,
      cachedRead: async (file) => textOf(file),
      getAbstractFileByPath: (file) => files.find((f) => f.path === file) ?? null
    },
    metadataCache: {
      on() {},
      getFileCache: (file) => (unread.includes(file.path) ? null : { listItems: textOf(file).split('\n').map(parseTask).filter(Boolean).map((task) => ({ task: task.status })) })
    },
    workspace: {
      onLayoutReady: (fn) => { ready = fn; },
      getLeavesOfType: () => [{ view: { previewMode: { rerender: () => rerendered.push(true) } } }],
      getLeaf: () => ({ openFile: (file, state) => opened.push([file.path, state.state.mode, state.eState.line]) })
    }
  };
  const plugin = new DustyTasks(app);
  plugin.data = data;
  await plugin.onload();
  await ready();
  return { plugin, files, notes, opened, rerendered };
}

// An editor showing the note, with every line visible, whose dust is its lines' levels and blowing.
function fakeEditor(plugin, file, text) {
  const Extension = plugin.extensions[0];
  let lines;
  const view = {
    visibleRanges: [],
    state: {
      field: (field) => (field === editorInfoField ? { file } : null),
      doc: { lineAt: (at) => lines.find((line) => at >= line.from && at <= line.to) }
    },
    dispatch: ({ effects }) => editor.update({ transactions: [{ effects: [effects] }] })
  };
  const setText = (next) => {
    let from = 0;
    lines = next.split('\n').map((line) => {
      const range = { from, to: from + line.length, text: line };
      from = range.to + 1;
      return range;
    });
    view.visibleRanges = [{ from: 0, to: next.length }];
  };
  setText(text);
  const editor = new Extension(view);
  return {
    editor,
    type(next) {
      setText(next);
      editor.update({ docChanged: true, transactions: [] });
    },
    dust: () => Object.fromEntries(editor.decorations.map(({ from, value }) => [
      lines.findIndex((line) => line.from === from), value.attributes['data-dust'] + (value.class.includes('blowing') ? ' blowing' : '')
    ]))
  };
}

test('reads a task from its line with its status, and a key without its dates and priorities and ids', () => {
  assert.equal(parseTask('Just text'), null);
  assert.equal(parseTask('- [ ] Buy milk').key, 'buy milk');
  assert.equal(parseTask('  * [/] Draft the post').open, true);
  assert.equal(parseTask('1. [x] Ship it').open, false);
  assert.equal(parseTask('> - [ ] Quoted').key, 'quoted');

  const task = parseTask('- [ ] Call  Mum 📅 2026-12-10 ⏫ ➕ 2026-11-01 [due:: 2026-12-01] ^call');
  assert.equal(task.key, 'call mum');
  assert.equal(task.created, new Date(2026, 10, 1).getTime());
  assert.equal(parseTask('- [ ] Water the plants 🔁 every week 📅 2026-12-10').key, 'water the plants');
  assert.equal(parseTask('- [ ] Write it [created:: 2026-10-01]').created, new Date(2026, 9, 1).getTime());
  assert.equal(dailyNoteDay('Daily/2026-03-01.md'), new Date(2026, 2, 1).getTime());
  assert.equal(dailyNoteDay('Projects/House.md'), null);
});

test('dust thickens at one three and six times the days', () => {
  assert.deepEqual([13, 14, 42, 84].map((days) => dustLevel(NOW - days * DAY, NOW, 14)), [0, 1, 2, 3]);
});

test("first counts from a task's created date, then its daily note's day, then when its note was made", async () => {
  const { plugin, files } = await fakePlugin({
    [`Daily/${day(50)}.md`]: { text: '- [ ] Book the dentist\n- [x] Pay rent' },
    'House.md': { made: 20, text: '- [ ] Fix the gate\n- [ ] Paint the fence ➕ ' + day(90) }
  });
  assert.deepEqual(fakeEditor(plugin, files[0], '- [ ] Book the dentist\n- [x] Pay rent').dust(), { 0: '2' });
  assert.deepEqual(fakeEditor(plugin, files[1], '- [ ] Fix the gate\n- [ ] Paint the fence ➕ ' + day(90)).dust(), { 0: '1', 1: '3' });
  assert.equal(plugin.saved.seeded, true);
});

test('a task new since the vault was first read is clean, and one no note has open is forgotten', async () => {
  const { plugin, files, notes } = await fakePlugin({ 'Old.md': { made: 30, text: '- [ ] Old one\n- [ ] Gone soon' } }, { seeded: true, seen: {} });
  assert.deepEqual(fakeEditor(plugin, files[0], notes['Old.md'].text).dust(), {});

  const { plugin: later } = await fakePlugin({ 'Old.md': { text: '- [ ] Old one' } }, { seeded: true, seen: { 'old one': NOW - 30 * DAY, 'gone soon': NOW - 30 * DAY } });
  assert.deepEqual(Object.keys(later.saved.seen), ['old one']);
  assert.equal(later.saved.seen['old one'], NOW - 30 * DAY);
});

test("reads a note Obsidian hasn't read yet rather than forgetting its tasks", async () => {
  const { plugin } = await fakePlugin({ 'New.md': { text: '- [ ] Renew passport' } }, { seeded: true, seen: { 'renew passport': NOW - 45 * DAY } }, { unread: ['New.md'] });
  assert.equal(plugin.saved.seen['renew passport'], NOW - 45 * DAY);
});

test('a task keeps its dust when it rolls over to another note', async () => {
  const { plugin, files } = await fakePlugin({ [`${day(0)}.md`]: { text: '- [ ] Renew passport' } }, { seeded: true, seen: { 'renew passport': NOW - 45 * DAY } });
  assert.deepEqual(fakeEditor(plugin, files[0], '- [ ] Renew passport').dust(), { 0: '2' });
});

test('ticking a dusty task in the editor blows its dust off, then it and a recurring copy are clean', async () => {
  const text = '- [ ] Water the plants 🔁 every week\n- [ ] Clean the oven';
  const { plugin, files } = await fakePlugin({ 'Home.md': { text } }, { seeded: true, seen: { 'water the plants': NOW - 20 * DAY, 'clean the oven': NOW - 20 * DAY } });
  const editor = fakeEditor(plugin, files[0], text);
  assert.deepEqual(editor.dust(), { 0: '1', 1: '1' });

  editor.type('- [ ] Water the plants 🔁 every week\n- [x] Water the plants 🔁 every week ✅ ' + day(0) + '\n- [ ] Clean the oven');
  assert.deepEqual(editor.dust(), { 1: '1 blowing', 2: '1' });
  runTimers(0);
  runTimers(900);
  assert.deepEqual(editor.dust(), { 2: '1' });

  await plugin.noteChanged(files[0], '- [ ] Water the plants 🔁 every week\n- [x] Water the plants\n- [ ] Clean the oven');
  assert.deepEqual(editor.dust(), { 2: '1' });
});

test('ticking a dusty task in reading view blows its dust off there', async () => {
  const { plugin, files, rerendered } = await fakePlugin({ 'Home.md': { text: '- [ ] Clean the oven' } }, { seeded: true, seen: { 'clean the oven': NOW - 50 * DAY } });
  await plugin.noteChanged(files[0], '- [x] Clean the oven');
  assert.equal(plugin.blowing.get('clean the oven'), 2);
  runTimers(0);
  assert.ok(rerendered.length);

  const item = { dataset: { line: '0' }, classList: new Set() };
  item.classList.add = item.classList.add.bind(item.classList);
  plugin.dustReadingView({ querySelectorAll: () => [item] }, { sourcePath: 'Home.md', getSectionInfo: () => ({ text: '- [x] Clean the oven', lineStart: 0 }) });
  assert.equal(item.dataset.dust, '2');
  assert.ok(item.classList.has('dusty-tasks-blowing'));
  runTimers(900);
  assert.equal(plugin.blowing.size, 0);
});

test("dusts reading view's tasks by their lines in the note", async () => {
  const text = '# Home\n\n- [ ] Fix the gate\n  - [ ] Buy a hinge\n- [x] Done';
  const { plugin } = await fakePlugin({ 'Home.md': { text } }, { seeded: true, seen: { 'fix the gate': NOW - 90 * DAY } });
  const items = ['0', '1', '2'].map((line) => ({ dataset: { line }, classList: new Set() }));
  plugin.dustReadingView({ querySelectorAll: () => items }, { sourcePath: 'Home.md', getSectionInfo: () => ({ text, lineStart: 2 }) });
  assert.deepEqual(items.map((item) => item.dataset.dust), ['3', undefined, undefined]);
});

test('lists dusty tasks the dustiest first and opens one at its line', async () => {
  const { plugin, opened } = await fakePlugin({
    'Home.md': { text: '# Home\n- [ ] Fix the gate\n- [ ] Clean the oven' },
    'Work.md': { text: '- [ ] Send the invoice' }
  }, { seeded: true, seen: { 'fix the gate': NOW - 20 * DAY, 'clean the oven': NOW - 2 * DAY, 'send the invoice': NOW - 60 * DAY } });
  await plugin.commands.find((command) => command.id === 'list-dusty-tasks').callback();
  const modal = FuzzySuggestModal.opened.at(-1);
  assert.deepEqual(modal.getItems().map((item) => modal.getItemText(item)), ['Send the invoice · Work · 60 days', 'Fix the gate · Home · 20 days']);
  modal.onChooseItem(modal.getItems()[1]);
  assert.deepEqual(opened, [['Home.md', 'source', 1]]);
});

test('a longer wait before dust leaves more tasks clean', async () => {
  const { plugin, files } = await fakePlugin({ 'Home.md': { text: '- [ ] Fix the gate' } }, { seeded: true, seen: { 'fix the gate': NOW - 20 * DAY } });
  const editor = fakeEditor(plugin, files[0], '- [ ] Fix the gate');
  await plugin.setDustAfterDays(30);
  assert.deepEqual(editor.dust(), {});
  assert.equal(plugin.saved.settings.dustAfterDays, 30);
});

test('stays off while Dusty is on, which does all it does, but runs inside Dusty', async () => {
  const app = { plugins: { enabledPlugins: new Set(['dusty']) } };
  const off = new DustyTasks(app);
  await off.onload();
  assert.equal(off.settings, undefined);
  assert.match(Notice.messages.at(-1), /Dusty Tasks is off because Dusty is on/);

  const { plugin } = await fakePlugin({ 'Home.md': { text: '- [ ] Fix the gate' } }, { seeded: true, seen: { 'fix the gate': NOW - 20 * DAY } });
  assert.equal(plugin.levelOf(parseTask('- [ ] Fix the gate')), 1);
  plugin.stepAside();
  assert.equal(plugin.unloaded, true);
});
