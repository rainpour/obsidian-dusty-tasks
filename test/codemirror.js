'use strict';

// Just enough of CodeMirror for the editor extension to draw decorations outside Obsidian.
const Decoration = { line: (spec) => spec };
const ViewPlugin = { fromClass: (cls) => cls };

class RangeSetBuilder {
  constructor() { this.ranges = []; }
  add(from, to, value) { this.ranges.push({ from, to, value }); }
  finish() { return this.ranges; }
}

const StateEffect = {
  define() {
    const type = { of: (value) => ({ value, is: (other) => other === type }) };
    return type;
  }
};

module.exports = { Decoration, ViewPlugin, RangeSetBuilder, StateEffect };
