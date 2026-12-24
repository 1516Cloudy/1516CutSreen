const win = window.__TAURI__.window.getCurrentWindow();
document.querySelector('button').onclick = () => win.close();
window.addEventListener('keydown', e => { if (e.key === 'Escape') win.close(); });
window.addEventListener('contextmenu', e => e.preventDefault());
const image = document.querySelector('img');
try {
  const png = new Uint8Array(await window.__TAURI__.core.invoke('pin_image'));
  image.src = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
  await image.decode();
  URL.revokeObjectURL(image.src);
} catch {
  document.querySelector('span').textContent = '请关闭后重新置顶';
}
