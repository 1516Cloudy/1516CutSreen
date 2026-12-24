import assert from 'node:assert/strict';
import test from 'node:test';
import { Editor } from '../ui/editor.js';

// Record draw calls in source pixels, with a half-scale viewport offset from the page.
function setup() {
  const calls = [];
  const listeners = new Map();
  let captured = null;
  const canvas = {
    style: {},
    focus() {},
    addEventListener: (name, callback) => listeners.set(name, callback),
    getBoundingClientRect: () => ({ left: 20, top: 10, width: 200, height: 100 }),
    setPointerCapture: id => { captured = id; },
    hasPointerCapture: id => captured === id,
    releasePointerCapture: () => { captured = null; },
    getContext: () => ctx,
    toDataURL: mime => `data:${mime};base64,test`,
  };
  const ctx = {
    canvas,
    measureText: text => ({ width: text.length * 12 }),
    clearRect: () => { calls.length = 0; },
  };
  for (const name of ['save', 'restore', 'drawImage', 'fillRect', 'translate', 'rotate', 'scale',
    'beginPath', 'moveTo', 'lineTo', 'arc', 'closePath', 'stroke', 'fill', 'strokeText', 'fillText']) {
    ctx[name] = (...args) => calls.push([name, ...args]);
  }
  const inputs = [], changes = [];
  const editor = new Editor(canvas, {
    onChange: () => changes.push(editor.dirty),
    onText: point => inputs.push(point),
  });
  editor.load({ naturalWidth: 400, naturalHeight: 200 });
  const fire = (type, clientX, clientY, extra = {}) => listeners.get(type)({
    pointerId: 1, button: 0, isPrimary: true, preventDefault() {}, clientX, clientY, ...extra,
  });
  return { editor, canvas, ctx, calls, fire, inputs, changes };
}

test('reverse masks round out to opaque integer pixels and clamp to image bounds', () => {
  const { editor, canvas, ctx, fire, calls } = setup();
  editor.setTool('mask');
  editor.setColor('#f00');
  fire('pointerdown', 120.4, 150);
  assert.equal(canvas.hasPointerCapture(1), true);
  assert.throws(() => editor.toDataURL(), /完成/);
  fire('pointerup', 19, 30.2);
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.deepEqual(calls.at(-1), ['fillRect', 0, 40, 201, 160]);
  assert.equal(ctx.fillStyle, '#171b24');
  assert.match(editor.toDataURL(), /^data:image\/png;/);
});

test('text clicks are mapped once, Chinese multiline text is outlined and kept in bounds', () => {
  const { editor, fire, calls, inputs } = setup();
  editor.setTool('text');
  fire('pointerdown', 218, 109);
  fire('pointerup', 218, 109);
  assert.deepEqual(inputs, [{ x: 396, y: 198, clientX: 218, clientY: 109 }]);
  editor.addText(396, 198, '   ');
  assert.ok(!editor.dirty);
  editor.addText(396, 198, '核对金额\r\n第 3 页');
  const [, left, top] = calls.find(([op]) => op === 'translate');
  assert.ok(left >= 0 && left < 350 && top >= 0 && top < 155);
  for (const name of ['strokeText', 'fillText']) {
    const lines = calls.filter(([op]) => op === name);
    assert.deepEqual(lines.map(line => line[1]), ['核对金额', '第 3 页']);
    assert.ok(lines[0][3] < lines[1][3]);
  }
});

test('undo, redo and branching preserve history without extra undo steps', () => {
  const { editor, fire, calls, changes } = setup();
  fire('pointerdown', 20, 10);
  fire('pointerup', 120, 85);
  assert.ok(calls.some(call => call[0] === 'lineTo' && call[1] === 250 && call[2] === 0));
  editor.addText(0, 0, ' A ');
  editor.undo();
  assert.ok(editor.canRedo && editor.canUndo);
  assert.ok(!calls.some(([op]) => op === 'fillText'));
  editor.undo();
  editor.undo();
  assert.ok(!editor.dirty && editor.canRedo);
  editor.redo();
  editor.addText(0, 0, ' B ');
  assert.ok(!editor.canRedo);
  editor.redo();
  assert.deepEqual(changes, [false, true, true, true, false, true, true]);
  editor.load(null);
  assert.ok(!editor.dirty && !editor.canUndo && !editor.canRedo);
  assert.throws(() => editor.toDataURL(), /截图/);
});

test('other pointers, empty drags and cancelled previews never commit', t => {
  const { editor, fire, calls } = setup();
  let paint;
  t.after(() => { delete globalThis.requestAnimationFrame; });
  globalThis.requestAnimationFrame = callback => { paint = callback; return 1; };
  editor.setTool('mask');
  fire('pointerdown', 20, 10, { button: 2 });
  fire('pointerup', 120, 85);
  fire('pointerdown', 30, 20);
  fire('pointerup', 50, 40, { pointerId: 2 });
  fire('pointermove', 100, 80);
  paint();
  assert.equal(calls.at(-1)[0], 'fillRect');
  fire('pointercancel', 100, 80);
  assert.deepEqual(calls.map(([op]) => op), ['drawImage']);
  fire('pointerdown', 30, 20);
  fire('pointerup', 30, 20);
  assert.ok(!editor.canUndo);
});

test('suspend releases pixels, cancels a drag and preserves undo/redo across resume', () => {
  const { editor, canvas, fire, calls, changes } = setup();
  editor.setTool('mask');
  fire('pointerdown', 30, 20);
  fire('pointerup', 40, 30);
  editor.addText(0, 0, '备注');
  editor.undo();
  const committed = [...calls];
  const before = [...changes];
  fire('pointerdown', 40, 30);
  editor.suspend();
  assert.equal(canvas.hasPointerCapture(1), false);
  assert.deepEqual([canvas.width, canvas.height], [0, 0]);
  assert.throws(() => editor.toDataURL(), /切换/);
  assert.ok(editor.dirty && editor.canUndo && editor.canRedo);
  editor.resume();
  assert.deepEqual([canvas.width, canvas.height], [400, 200]);
  assert.deepEqual(calls, committed);
  assert.deepEqual(changes, before);
  editor.redo();
  assert.ok(calls.some(([op]) => op === 'fillText'));
  editor.undo();
  assert.deepEqual(calls, committed);
});

test('a fresh capture stays unsaved until a successful save, even after undo', () => {
  const { editor } = setup();
  editor.load({ width: 600, height: 400 }, { unsaved: true });
  assert.ok(editor.dirty && !editor.canUndo);
  editor.addText(5, 10, '待核对');
  editor.undo();
  assert.ok(editor.dirty);
  editor.markSaved();
  assert.ok(!editor.dirty);
  editor.redo();
  assert.ok(editor.dirty);
  editor.undo();
  assert.ok(!editor.dirty);
});

test('undo and redo track the saved revision until another branch replaces it', () => {
  const { editor } = setup();
  editor.addText(5, 10, '已核对');
  editor.markSaved();
  editor.undo();
  assert.ok(editor.dirty);
  editor.redo();
  assert.ok(!editor.dirty);
  editor.undo();
  editor.addText(5, 10, '待复核');
  assert.ok(editor.dirty && !editor.canRedo);
  editor.undo();
  editor.redo();
  assert.ok(editor.dirty);
  editor.markSaved();
  editor.suspend();
  editor.resume();
  assert.ok(!editor.dirty);
});
