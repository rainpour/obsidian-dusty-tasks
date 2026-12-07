'use strict';

// Tasks left undone gather dust where they sit in notes and ticking one blows it off. A task is its text so it keeps
// its dust when it rolls over to another note.
const { FuzzySuggestModal, Notice, Plugin, PluginSettingTab, Setting, debounce, editorInfoField } = require('obsidian');

// Dusty does all Dusty Tasks does so with it on Dusty Tasks stays off rather than both dusting each task.
const STEPPED_ASIDE = 'Dusty Tasks is off because Dusty is on and does all it does';
const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_SETTINGS = { dustAfterDays: 14 };
// Dust thickens at these multiples of dustAfterDays.
const LEVELS = [1, 3, 6];
// As long as styles.css takes to blow the dust off.
const BLOW_MS = 900;

// A task's line as its list marker then its status in brackets then its text.
const TASK = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/;
// Statuses of a task still to do: not started and in progress.
const OPEN = new Set([' ', '/']);
// When the Tasks plugin's ➕ or a Dataview created field says a task was made.
const CREATED = /(?:➕️?\s*|\[created::\s*)(\d{4}-\d{2}-\d{2})/u;
// Tasks' dates and priorities and ids and Dataview's fields and block ids which don't change which task it is.
const FIELDS = new RegExp([
  String.raw`[📅⏳🛫➕✅❌]️?\s*\d{4}-\d{2}-\d{2}`,
  String.raw`🔁️?[^📅⏳🛫➕✅❌🔺⏫🔼🔽⏬🆔⛔[]*`,
  String.raw`[🔺⏫🔼🔽⏬]️?`,
  String.raw`[🆔⛔]️?\s*\S+`,
  String.raw`\[[^[\]]+::[^\]]*\]`,
  String.raw`\s\^[\w-]+$`
].join('|'), 'gu');

// How dusty a task last touched then is now: 0 for clean up to 3.
function dustLevel(touched, now, dustAfterDays) {
  const days = (now - touched) / DAY;

  return LEVELS.filter((times) => days >= times * dustAfterDays).length;
}

// The task on the line with its status and text and key and when it says it was made or null if it's not one.
function parseTask(line) {
  const match = TASK.exec(line);
  if (!match) return null;

  const [, status, text] = match;
  const created = CREATED.exec(text);
  return {
    status, text, open: OPEN.has(status),
    key: text.replace(FIELDS, '').replace(/\s+/g, ' ').trim().toLowerCase(),
    created: created ? localDay(created[1]) : null
  };
}

// Midnight in local time on the YYYY-MM-DD day.
function localDay(date) {
  const [year, month, day] = date.split('-').map(Number);

  return new Date(year, month - 1, day).getTime();
}

// The day a daily note's name says like 2026-03-01 or null.
function dailyNoteDay(path) {
  const date = /(\d{4}-\d{2}-\d{2})[^/]*$/.exec(path)?.[1];

  return date ? localDay(date) : null;
}

class DustyTasksPlugin extends Plugin {
  async onload() {
    if (this.manifest?.id !== 'dusty' && this.app.plugins?.enabledPlugins?.has('dusty')) return void new Notice(STEPPED_ASIDE);
    const data = (await this.loadData()) ?? {};
    this.settings = { ...DEFAULT_SETTINGS, ...data.settings };
    // When each open task was first seen in milliseconds by its key.
    this.seen = data.seen ?? {};
    // Whether the vault's been read once so tasks seen since are new.
    this.seeded = data.seeded ?? false;
    // Each note's open tasks' keys by its path so ticking one is noticed.
    this.openByNote = new Map();
    // Tasks blowing their dust off by key with the level they had.
    this.blowing = new Map();
    // Editors showing dust which refresh() tells to draw it again.
    this.editors = new Set();
    this.save = debounce(() => this.saveData({ settings: this.settings, seen: this.seen, seeded: this.seeded }), 1000, true);

    this.addSettingTab(new DustyTasksSettingTab(this.app, this));
    this.addCommand({ id: 'list-dusty-tasks', name: 'List dusty tasks', callback: () => this.listDustyTasks() });
    this.registerEditorExtension(dustyTasksExtension(this));
    this.registerMarkdownPostProcessor((el, ctx) => this.dustReadingView(el, ctx));
    this.registerEvent(this.app.metadataCache.on('changed', (file, text) => this.noteChanged(file, text)));
    this.app.workspace.onLayoutReady(() => this.readVault());
  }

  // Dusty turned on while Dusty Tasks runs, which it does all of. Unloading takes its editor dust away.
  stepAside() {
    new Notice(STEPPED_ASIDE);
    this.unload();
  }

  // When the task in the note was made or first seen. Before the vault's first read it's the note's day or creation.
  touchedAt(task, file) {
    if (task.created) return task.created;
    if (this.seen[task.key]) return this.seen[task.key];
    if (this.seeded || !file) return Date.now();

    return dailyNoteDay(file.path) ?? file.stat.ctime;
  }

  levelOf(task, file) {
    if (!task.open) return 0;

    return dustLevel(this.touchedAt(task, file), Date.now(), this.settings.dustAfterDays);
  }

  // Each note's open tasks with when they were first seen. Tasks no note has open any more are forgotten.
  async readVault() {
    const seen = {};
    for (const file of this.app.vault.getMarkdownFiles()) {
      const tasks = await this.openTasks(file);
      for (const task of tasks) seen[task.key] = this.touchedAt(task, file);
      this.openByNote.set(file.path, new Set(tasks.map((task) => task.key)));
    }
    Object.assign(this, { seen, seeded: true });
    this.save();
    this.refresh();
  }

  // The note's open tasks with their line numbers, skipping notes Obsidian has read and says have none.
  async openTasks(file, text) {
    const cache = this.app.metadataCache.getFileCache(file);
    if (cache && !cache.listItems?.some((item) => item.task !== undefined)) return [];

    const lines = (text ?? await this.app.vault.cachedRead(file)).split('\n');
    return lines.map((line, number) => ({ ...parseTask(line), number })).filter((task) => task.open);
  }

  // New tasks are seen now. A task no longer open in the note was ticked so it starts again and blows its dust off.
  async noteChanged(file, text) {
    const tasks = await this.openTasks(file, text);
    const open = new Set(tasks.map((task) => task.key));
    for (const key of this.openByNote.get(file.path) ?? []) if (!open.has(key)) this.taskTicked(key, file);
    for (const task of tasks) this.seen[task.key] ??= Date.now();
    this.openByNote.set(file.path, open);
    this.save();
  }

  // A task ticked in the note: its dust blows off and a task with its text after is new like a recurring one.
  taskTicked(key, file) {
    if (this.blowing.has(key) || !this.seen[key]) return;

    const level = dustLevel(this.seen[key], Date.now(), this.settings.dustAfterDays);
    this.seen[key] = Date.now();
    this.save();
    if (!level) return;

    this.blowing.set(key, level);
    window.setTimeout(() => {
      this.blowing.delete(key);
      this.refresh();
    }, BLOW_MS);
    // After the editor drawing it now as it can't be told to draw again while it draws.
    window.setTimeout(() => this.refresh(), 0);
  }

  refresh() {
    this.editors.forEach((editor) => editor.redraw());
    this.app.workspace.getLeavesOfType('markdown').forEach((leaf) => leaf.view.previewMode?.rerender(true));
  }

  // Dust on the tasks in a section of reading view by their lines in the note.
  dustReadingView(el, ctx) {
    const section = ctx.getSectionInfo(el);
    if (!section) return;

    const lines = section.text.split('\n');
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    for (const item of el.querySelectorAll('li.task-list-item[data-line]')) {
      const task = parseTask(lines[section.lineStart + Number(item.dataset.line)] ?? '');
      const blowing = task && !task.open && this.blowing.get(task.key);
      const level = task && (this.levelOf(task, file) || blowing);
      if (level) item.dataset.dust = String(level);
      if (blowing) item.classList.add('dusty-tasks-blowing');
    }
  }

  // Every dusty task in the vault, the dustiest first, as { file, task, days }.
  async dustyTasks() {
    const dusty = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      for (const task of await this.openTasks(file)) {
        if (this.levelOf(task, file)) dusty.push({ file, task, days: Math.floor((Date.now() - this.touchedAt(task, file)) / DAY) });
      }
    }
    return dusty.sort((a, b) => b.days - a.days);
  }

  async listDustyTasks() {
    new DustyTasksModal(this.app, await this.dustyTasks()).open();
  }

  async setDustAfterDays(days) {
    this.settings.dustAfterDays = days;
    this.save();
    this.refresh();
  }
}

// Dust on the open tasks in an editor's visible lines, and on a ticked one while it blows off.
function dustyTasksExtension(plugin) {
  const { Decoration, ViewPlugin } = require('@codemirror/view');
  const { RangeSetBuilder, StateEffect } = require('@codemirror/state');
  const redraw = StateEffect.define();
  const decorations = {};
  const dust = (level, blowing) => (decorations[`${level}${blowing}`] ??= Decoration.line({
    class: blowing ? 'dusty-tasks-line dusty-tasks-blowing' : 'dusty-tasks-line',
    attributes: { 'data-dust': String(level) }
  }));

  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.decorations = this.dust();
      plugin.editors.add(this);
    }

    update(update) {
      if (update.docChanged || update.viewportChanged || update.transactions.some((tr) => tr.effects.some((effect) => effect.is(redraw)))) {
        this.decorations = this.dust();
      }
    }

    destroy() {
      plugin.editors.delete(this);
    }

    redraw() {
      this.view.dispatch({ effects: redraw.of(null) });
    }

    // A task that's no longer open but was in the note when it was last read was just ticked, before any copy of it
    // like a recurring task's next one is dusted.
    dust() {
      const file = this.view.state.field(editorInfoField, false)?.file;
      const open = plugin.openByNote.get(file?.path);
      const tasks = this.visibleTasks();
      tasks.filter(({ task }) => !task.open && open?.has(task.key)).forEach(({ task }) => plugin.taskTicked(task.key, file));
      const builder = new RangeSetBuilder();
      for (const { line, task } of tasks) {
        const blowing = !task.open && plugin.blowing.get(task.key);
        const level = plugin.levelOf(task, file) || blowing;
        if (level) builder.add(line.from, line.from, dust(level, Boolean(blowing)));
      }
      return builder.finish();
    }

    visibleTasks() {
      const tasks = [];
      for (const { from, to } of this.view.visibleRanges) {
        for (let at = from; at <= to;) {
          const line = this.view.state.doc.lineAt(at);
          const task = parseTask(line.text);
          if (task) tasks.push({ line, task });
          at = line.to + 1;
        }
      }
      return tasks;
    }
  }, { decorations: (editor) => editor.decorations });
}

class DustyTasksModal extends FuzzySuggestModal {
  constructor(app, dusty) {
    super(app);
    this.dusty = dusty;
    this.setPlaceholder(dusty.length ? 'Dusty tasks, the dustiest first' : 'No dusty tasks');
  }

  getItems() {
    return this.dusty;
  }

  getItemText({ file, task, days }) {
    return `${task.text} · ${file.basename} · ${days} days`;
  }

  // In the editor with the cursor on the task, ready to tick or change it.
  onChooseItem({ file, task }) {
    this.app.workspace.getLeaf(false).openFile(file, { state: { mode: 'source' }, eState: { line: task.number } });
  }
}

class DustyTasksSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName('Days before dust')
      .setDesc(`Days an undone task waits before it gets dusty. It gets dustier at ${LEVELS.slice(1).join(' and ')} times as long.`)
      .addText((text) => text.setValue(String(this.plugin.settings.dustAfterDays)).onChange((value) => {
        const days = Number(value);
        if (days > 0) this.plugin.setDustAfterDays(days);
      }));
  }
}

module.exports = DustyTasksPlugin;
Object.assign(module.exports, { dustLevel, parseTask, dailyNoteDay });
