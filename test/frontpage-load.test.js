import { test } from 'node:test';
import assert from 'node:assert';

// Shim a minimal browser DOM/environment so the frontend module can load.
// loadGame() runs at module scope and must not throw (e.g. a missing
// shellMounted ReferenceError would break the page on load).
function makeElement() {
  const listeners = {};
  return {
    innerHTML: '',
    textContent: '',
    style: {},
    disabled: false,
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    removeEventListener() {},
    focus() {},
    get files() {
      return null;
    },
    set files(_) {},
    get value() {
      return '';
    },
    set value(_) {},
  };
}
global.document = {
  getElementById: () => makeElement(),
};
global.window = global;
global.location = { origin: 'http://localhost' };
global.HTMLElement = class {};

global.fetch = async (path, opts = {}) => {
  const url = new URL(path, 'http://localhost');
  if (url.pathname === '/api/game') {
    return { ok: false, status: 409, json: async () => ({ error: 'No game in progress. Start a new game.' }) };
  }
  return { ok: true, status: 200, json: async () => ({ status: 'ok' }) };
};

// Give loadGame()'s async chain time to settle so we catch errors thrown by
// render() after import (e.g. ReferenceError on missing globals).
const settled = new Promise((r) => setTimeout(r, 250));

test('frontend module loads without throwing (no ReferenceError on page load)', async (t) => {
  await import('../public/js/app.js');
  await settled;
  assert.ok(true, 'module imported and settled cleanly');
});
