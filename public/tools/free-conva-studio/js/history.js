/**
 * Undo / redo over the whole multi-page document.
 *
 * Snapshots are JSON of every page, which is only affordable because raster
 * layers carry blob: URLs rather than inline data URLs — a snapshot of a
 * 20-page document is a few KB of text, and the pixels are shared between
 * states rather than copied into each one.
 *
 * History does not know about Fabric; the editor supplies serialize/restore.
 */
(function () {
  'use strict';

  const EXTRA_PROPS = [
    'extrude', 'extrudeColor', 'extrudeAngle', 'stylePreset',
    'layerName', 'selectable', 'evented', 'excludeFromExport', 'objectCaching',
  ];

  class History {
    constructor({ serialize, restore, limit = 40, onChange = () => {} }) {
      this.serialize = serialize;
      this.restore = restore;
      this.limit = limit;
      this.onChange = onChange;
      this.stack = [];
      this.index = -1;
      this.suspended = false;
    }

    reset(label = 'open') {
      this.stack = [];
      this.index = -1;
      this.push(label);
    }

    push(label = '') {
      if (this.suspended) return;
      const snap = JSON.stringify(this.serialize());
      // Skip no-op pushes (a click that changed nothing).
      if (this.index >= 0 && this.stack[this.index]?.snap === snap) return;

      this.stack.length = this.index + 1;
      this.stack.push({ snap, label });
      if (this.stack.length > this.limit) this.stack.shift();
      this.index = this.stack.length - 1;
      this.onChange(this.state());
    }

    state() {
      return {
        canUndo: this.index > 0,
        canRedo: this.index < this.stack.length - 1,
        label: this.stack[this.index]?.label ?? '',
        depth: this.stack.length,
      };
    }

    async undo() {
      if (this.index <= 0) return false;
      this.index--;
      await this._apply(this.stack[this.index].snap);
      return true;
    }

    async redo() {
      if (this.index >= this.stack.length - 1) return false;
      this.index++;
      await this._apply(this.stack[this.index].snap);
      return true;
    }

    async _apply(snapStr) {
      this.suspended = true;
      try {
        await this.restore(JSON.parse(snapStr));
      } finally {
        this.suspended = false;
      }
      this.onChange(this.state());
    }
  }

  window.History = History;
  window.HISTORY_PROPS = EXTRA_PROPS;
})();
