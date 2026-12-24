import { Editor } from './editor.js';
import { icons } from './icons.js';
import { example } from './example.js';

const $ = selector => document.querySelector(selector);
const all = selector => document.querySelectorAll(selector);
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const mac = /Mac/.test(navigator.platform);
const mod = mac ? '⌘' : 'Ctrl+';
const keys = { region: mac ? '⇧⌘1' : 'Ctrl+Shift+1', window: mac ? '⇧⌘2' : 'Ctrl+Shift+2' };
const messages = { arrow: '拖动绘制箭头', text: '点击图片添加文字', mask: '拖动打码，导出后无法撤销' };
const docs = [];
let current = null;
let tool = 'arrow', color = '#e93d32', size = 2;
let busy = false, timer, lastUnsaved = false;
icons();

function notice(text, ms = 2600) {
  clearTimeout(timer);
  $('#notice').textContent = text;
  $('#notice').hidden = false;
  timer = setTimeout(() => { $('#notice').hidden = true; }, ms);
}

async function task(fn) {
  if (busy || $('dialog[open]')) return;
  busy = true;
  document.body.inert = true;
  try { await fn(); }
  catch (error) { notice(error.message || String(error), 7200); }
  finally { busy = false; document.body.inert = false; }
}

function updateList() {
  const query = $('#search').value.trim().toLowerCase();
  const list = $('#list');
  list.replaceChildren();
  $('#count').textContent = docs.length;
  for (const doc of docs) {
    if (!doc.name.toLowerCase().includes(query)) continue;
    const item = document.createElement('button');
    item.className = 'item';
    item.setAttribute('aria-current', doc === current);
    item.title = doc.name;
    const info = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = doc.name;
    const detail = document.createElement('span');
    detail.textContent = doc.time + (doc.editor.dirty ? ' · 未保存' : '');
    info.append(title, detail);
    item.append(doc.thumb, info);
    item.onclick = () => select(doc);
    list.append(item);
  }
  if (!list.childElementCount && docs.length) {
    const empty = document.createElement('p');
    empty.textContent = '没有匹配的截图';
    list.append(empty);
  }
  const unsaved = docs.some(d => d.editor.dirty);
  if (unsaved !== lastUnsaved) {
    lastUnsaved = unsaved;
    invoke('set_unsaved', { value: unsaved }).catch(() => notice('无法更新保存状态'));
  }
}

function changed(doc) {
  const canvas = document.createElement('canvas');
  canvas.width = 124;
  canvas.height = 100;
  const scale = Math.min(canvas.width / doc.canvas.width, canvas.height / doc.canvas.height);
  const w = scale * doc.canvas.width, h = scale * doc.canvas.height;
  canvas.getContext('2d').drawImage(doc.canvas, (124 - w) / 2, (100 - h) / 2, w, h);
  doc.thumb.src = canvas.toDataURL();
  canvas.width = 0;
  $('#undo').disabled = !doc.editor.canUndo;
  $('#redo').disabled = !doc.editor.canRedo;
  updateList();
}

function select(doc) {
  if (current && current !== doc) current.editor.suspend();
  current = doc;
  $('#home').hidden = !!doc;
  $('#workspace').hidden = $('#new').hidden = !doc;
  $('#paper').replaceChildren();
  updateList();
  if (!doc) return;
  doc.editor.resume();
  $('#paper').append(doc.canvas);
  $('#name').value = doc.name;
  $('#dimensions').textContent = `${doc.canvas.width} × ${doc.canvas.height} px`;
  $('#undo').disabled = !doc.editor.canUndo;
  $('#redo').disabled = !doc.editor.canRedo;
  syncStyle();
  zoom(0);
}

function addDocument(source, name, unsaved) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  if (!width || !height || width * height > 32e6 || Math.max(width, height) > 16384) {
    throw Error('图片尺寸超出限制，请缩小截图范围');
  }
  const time = new Date().toTimeString().slice(0, 8);
  const doc = { name: name.slice(0,60), time, canvas: document.createElement('canvas'), thumb: new Image() };
  doc.thumb.alt = '';
  doc.editor = new Editor(doc.canvas, { onChange: () => changed(doc), onText: write });
  $('#search').value = '';
  doc.editor.load(source, { unsaved });
  docs.unshift(doc);
  select(doc);
  $('#list').scrollTop = 0;
}

async function openBlob(blob, name, unsaved) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) throw Error('请选择 PNG、JPEG 或 WebP 图片');
  const image = new Image();
  const url = URL.createObjectURL(blob);
  image.src = url;
  try {
    try { await image.decode(); } catch { throw Error('图片读取失败，请检查文件是否完整'); }
    addDocument(image, name, unsaved);
  } finally { URL.revokeObjectURL(url); }
}

function capture(mode) {
  return task(async () => {
    // Tauri's postMessage fallback returns a number array instead of an ArrayBuffer.
    const bytes = new Uint8Array(await invoke('take_screenshot', { mode }));
    if (!bytes.byteLength) return;
    const stamp = new Date().toTimeString().slice(0,8).replaceAll(':','');
    await openBlob(new Blob([bytes], { type: 'image/png' }), `${mode === 'region' ? '区域' : '窗口'}截图 ${stamp}`, true);
  });
}

function output(action) {
  if (!current) return;
  return task(async () => {
    const ok = await invoke('output', { action, data: current.editor.toDataURL(), name: current.name });
    if (!ok) return;
    if (action === 'save') { current.editor.markSaved(); updateList(); }
    notice({ copy:'已复制标注后的图片', save:'已保存为 PNG', pin:'已置顶，拖动贴图即可移动' }[action]);
  });
}

function zoom(factor) {
  if (!current) return;
  const { canvas } = current;
  const stage = $('#stage');
  const fit = Math.min((stage.clientWidth - 60) / canvas.width, (stage.clientHeight - 60) / canvas.height, 1);
  current.auto = !factor;
  current.scale = factor ? Math.min(5, Math.max(Math.min(0.1, fit), factor)) : fit;
  canvas.style.width = `${current.scale * canvas.width}px`;
  canvas.style.height = `${current.scale * canvas.height}px`;
  $('#zoom').textContent = `${Math.round(current.scale * 100)}%`;
}
new ResizeObserver(() => { if (current?.auto) zoom(0); }).observe($('#stage'));
$('#fit').onclick = () => zoom(0);
$('#zoom').onclick = () => zoom(1);
$('#smaller').onclick = () => zoom(current.scale / 1.25);
$('#larger').onclick = () => zoom(current.scale * 1.25);

function syncStyle() {
  if (!current) return;
  current.editor.setTool(tool);
  current.editor.setColor(color);
  current.editor.setSize(size);
  current.canvas.style.cursor = tool === 'text' ? 'text' : 'crosshair';
  $('#style').hidden = tool === 'mask';
  $('#maskNote').hidden = tool !== 'mask';
  $('#tip').textContent = messages[tool];
  for (const el of all('[data-tool]')) el.setAttribute('aria-pressed', el.dataset.tool === tool);
  for (const el of all('[data-color]')) el.setAttribute('aria-pressed', el.dataset.color === color);
  for (const el of all('[data-size]')) el.setAttribute('aria-pressed', +el.dataset.size === size);
}

for (const [label, hex] of Object.entries({ 朱红:color, 蓝色:'#2463e2', 绿色:'#138557', 金黄:'#ffca28', 墨黑:'#262522' })) {
  const btn = document.createElement('button');
  btn.className = 'color';
  btn.title = label;
  btn.setAttribute('aria-label',label);
  btn.dataset.color = hex;
  btn.style.setProperty('--swatch',hex);
  btn.onclick = () => { color = hex; syncStyle(); };
  $('#style').append(btn);
}
const sep = document.createElement('span');
sep.className = 'sep';
$('#style').append(sep);
['细', '中', '粗'].forEach((label, i) => {
  const btn = document.createElement('button');
  btn.className = 'weight';
  btn.title = label;
  btn.setAttribute('aria-label',label);
  btn.dataset.size = i + 1;
  btn.style.setProperty('--stroke',`${2 * i + 2}px`);
  btn.onclick = () => { size = i + 1; syncStyle(); };
  $('#style').append(btn);
});

function write({ x, y }) {
  const field = $('textarea');
  field.value = '';
  $('#write').showModal();
  field.focus();
  $('#commit').onclick = () => {
    if (!field.value.trim()) { field.focus(); return; }
    current.editor.addText(x,y,field.value);
    $('#write').close();
  };
}
$('textarea').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#commit').click(); }
};
for (const btn of all('[data-dismiss]')) btn.onclick = () => btn.closest('dialog').close();
function confirmAction(title, message, label, accept) {
  if ($('dialog[open]') || busy) return;
  $('#confirm h2').textContent = title;
  $('#confirm p').textContent = message;
  $('#proceed').textContent = label;
  $('#proceed').onclick = () => { $('#confirm').close(); accept(); };
  $('#confirm').showModal();
}
$('#remove').onclick = () => {
  const remove = () => {
    const i = docs.indexOf(current);
    docs.splice(i, 1);
    current.editor.suspend();
    $('#search').value = '';
    select(docs[i] || docs.at(-1));
  };
  if (!current.editor.dirty) return remove();
  confirmAction('移除这张截图？', '未保存的内容将丢失。已保存的文件和置顶贴图会保留。', '移除', remove);
};
// Refresh while typing. Replacing list buttons on blur would swallow the click on another image.
$('#name').onfocus = e => { e.target.defaultValue = current.name; };
$('#name').oninput = e => {
  current.name = e.target.value.trim() || e.target.defaultValue;
  updateList();
};
$('#name').onblur = e => { e.target.value = current.name; };
$('#name').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); };
$('#rename').onclick = () => { $('#name').focus(); $('#name').select(); };
$('#search').oninput = updateList;
$('#demo').onclick = () => task(() => addDocument(example(), '展览物料清单', false));
$('#open').onclick = () => $('#file').click();
function importFile(file) {
  if (file) task(() => openBlob(file, file.name.replace(/\.[^.]+$/, '') || '图片', false));
}
$('#file').onchange = e => { importFile(e.target.files[0]); e.target.value = ''; };
window.addEventListener('dragover', e => { e.preventDefault(); $('#drop').hidden = false; });
window.addEventListener('dragleave', e => { if (!e.relatedTarget) $('#drop').hidden = true; });
window.addEventListener('drop', e => { e.preventDefault(); $('#drop').hidden = true; importFile(e.dataTransfer.files[0]); });
for (const btn of all('[data-capture]')) {
  btn.title = keys[btn.dataset.capture];
  btn.onclick = () => capture(btn.dataset.capture);
}
for (const btn of all('[data-output]')) btn.onclick = () => output(btn.dataset.output);
for (const btn of all('[data-tool]')) btn.onclick = () => { tool = btn.dataset.tool; syncStyle(); };
$('#undo').onclick = () => current.editor.undo();
$('#redo').onclick = () => current.editor.redo();
$('#help').onclick = () => $('#guide').showModal();
$('#platform').textContent = mac ? '首次截图需允许屏幕录制。授权后请重启应用。选区时请松开 Control，避免系统将原图直接复制到剪贴板。' : 'Windows 按屏幕可见内容截图，请先把要截的窗口放在最前面。';
for (const el of all('[data-keys]')) el.textContent = el.dataset.keys.split(' / ').map(k => mod + k).join(' / ');
for (const el of all('[data-mode]')) el.textContent = keys[el.dataset.mode];
window.addEventListener('keydown', e => {
  if (busy || e.isComposing || $('dialog[open]') || e.target.matches('input,textarea')) return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && !e.altKey) {
    const actions = { o: () => $('#open').click(), s: () => output('save'), c: () => output('copy'), p: () => output('pin'),
      z: () => e.shiftKey ? current?.editor.redo() : current?.editor.undo(), y: () => current?.editor.redo() };
    if (Object.hasOwn(actions,key)) { e.preventDefault(); actions[key](); }
  } else if (current && !e.altKey) {
    if (key === 'escape') current.editor.cancel();
    const next = { a:'arrow', t:'text', m:'mask' }[key];
    if (next) { tool = next; syncStyle(); }
  }
});
listen('capture-request', e => capture(e.payload));
listen('confirm-quit', () => confirmAction('退出 1516截图？', '退出会清空本次截图和置顶贴图。还有图片未保存。', '放弃并退出', () => invoke('quit')));
invoke('shortcuts').then(unavailable => {
  for (const mode of unavailable) {
    for (const el of all(`[data-mode="${mode}"]`)) el.textContent = '按键被占用';
  }
  if (unavailable.length) notice('部分全局快捷键注册失败，仍可用截图按钮', 6000);
});
