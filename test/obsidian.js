'use strict';

// Just enough of Obsidian's API for the plugin to load and run outside Obsidian.
class Plugin {
  constructor(app) {
    this.app = app;
    this.commands = [];
    this.extensions = [];
    this.postProcessors = [];
    this.saved = null;
  }

  async loadData() { return this.data ?? null; }
  async saveData(data) { this.saved = structuredClone(data); }
  addSettingTab() {}
  addCommand(command) { this.commands.push(command); }
  registerEvent() {}
  registerEditorExtension(extension) { this.extensions.push(extension); }
  registerMarkdownPostProcessor(processor) { this.postProcessors.push(processor); }
  unload() { this.onunload?.(); this.unloaded = true; }
}

class Notice {
  static messages = [];

  constructor(message) { Notice.messages.push(message); }
}

class PluginSettingTab {}
class Setting {}

class FuzzySuggestModal {
  static opened = [];

  constructor(app) { this.app = app; }
  setPlaceholder(text) { this.placeholder = text; }
  open() { FuzzySuggestModal.opened.push(this); }
}

const editorInfoField = Symbol('editorInfoField');

// Runs at once as tests needn't wait.
const debounce = (fn) => fn;

module.exports = { FuzzySuggestModal, Notice, Plugin, PluginSettingTab, Setting, debounce, editorInfoField };
