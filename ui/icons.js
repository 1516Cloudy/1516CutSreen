// The same 24 px stroke grid is used for all toolbar actions.
const paths = {
  region: 'M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m8 0h3a1 1 0 0 0 1-1v-3M8 12h8m-4-4v8',
  window: 'M4 4h16q1 0 1 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 1-2ZM3 9h18M7 6.5h.1m3 0h.1',
  open: 'M3 18V6q0-2 2-2h5l2 3h7q2 0 2 2v1M3 19l2.5-8H22l-2 7q-.4 2-2 2H5q-2 0-2-1Z',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9.4 9a2.7 2.7 0 1 1 4.2 2.4c-1.2.7-1.6 1.1-1.6 2.2m0 3h.01',
  lock: 'M6 10h12q1 0 1 1v9H5v-9q0-1 1-1ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v2',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-2 5 5.5 5.5',
  pencil: 'M4 20l4-1L20 7l-3-3L5 16l-1 4Zm10-13 3 3',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  copy: 'M9 8h10q2 0 2 2v9q0 2-2 2H10q-2 0-2-2V9q0-1 1-1ZM5 16q-2 0-2-2V5q0-2 2-2h9q2 0 2 2',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 1 1 1h14q1 0 1-1v-4',
  pin: 'M14 3l7 7-2 1h-2l-4 5-1 4-8-8 4-1 5-4V5l1-2ZM8 16l-5 5',
  arrow: 'M4 20 20 4M9 4h11v11', text: 'M4 8V5h16v3m-8-3v15m-4 0h8',
  mask: 'M4 4h16v16H4ZM4 10h16M4 15h16M10 4v16M15 4v16M7 6v2m5 3v3m5 2v2',
  undo: 'M9 5 3 11l6 6M3 11h11q7 0 7 7', redo: 'M15 5l6 6-6 6m6-6H10q-7 0-7 7',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  fit: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M8 9h8v6H8Z',
};
export function icons() {
  for (const host of document.querySelectorAll('[data-icon]')) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',paths[host.dataset.icon]);
    svg.append(path);
    if (host.title && !host.textContent) host.setAttribute('aria-label',host.title);
    host.prepend(svg);
  }
}
