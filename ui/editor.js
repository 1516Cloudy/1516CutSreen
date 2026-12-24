// Store annotations in source pixels, independent of the current display zoom.
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function drawMask(ctx, { start, end }) {
  // Round *outwards*. Fractional edges in a canvas can leak the pixels underneath.
  const x = Math.floor(Math.min(start.x, end.x));
  const y = Math.floor(Math.min(start.y, end.y));
  const right = Math.ceil(Math.max(start.x, end.x));
  const bottom = Math.ceil(Math.max(start.y, end.y));
  ctx.fillStyle = '#171b24';
  ctx.fillRect(x, y, right - x, bottom - y);
}

function drawArrow(ctx, { start, end, size, scale }) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  const width = Math.min([3, 5, 8][size - 1] * scale, length / 5);
  const neck = length - Math.min(length * 0.55, width * 4);
  const wing = Math.min(length * 0.28, width * 1.85);
  const radius = width / 2;
  ctx.translate(start.x, start.y);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.lineWidth = Math.max(1, width * 0.5);
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.lineTo(neck, -radius);
  ctx.lineTo(neck, -wing);
  ctx.lineTo(length, 0);
  ctx.lineTo(neck, wing);
  ctx.lineTo(neck, radius);
  ctx.lineTo(0, radius);
  ctx.arc(0, 0, radius, Math.PI / 2, 1.5 * Math.PI);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
}

function drawText(ctx, { start, text, size, scale }) {
  const { width, height } = ctx.canvas;
  const lines = text.split(/\r\n?|\n/);
  const font = [16, 24, 34][size - 1] * scale;
  ctx.font = `600 ${font}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = font * 0.16;
  const lineHeight = font * 1.35;
  const pad = font * 0.14;
  const blockWidth = lines.reduce((w, line) => Math.max(w, ctx.measureText(line).width), 0) + 2 * pad;
  const blockHeight = lineHeight * lines.length + 2 * pad;
  const fit = Math.min(1, width / blockWidth, height / blockHeight);
  // Move a label inwards at the right or bottom edge. Shrink only if it cannot fit.
  ctx.translate(Math.min(start.x, width - blockWidth * fit), Math.min(start.y, height - blockHeight * fit));
  ctx.scale(fit, fit);
  lines.forEach((line, index) => {
    const baseline = pad + lineHeight * (index + 0.5);
    ctx.strokeText(line, pad, baseline);
    ctx.fillText(line, pad, baseline);
  });
}

function draw(ctx, mark) {
  if (mark.tool === 'mask') return drawMask(ctx, mark);
  ctx.save();
  ctx.fillStyle = mark.color;
  // Contrast the outline against the selected ink, including yellow and white.
  const rgb = Number.parseInt(ctx.fillStyle.slice(1), 16);
  const lightness = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255);
  ctx.strokeStyle = lightness > 170 ? '#171b24' : '#ffffff';
  ctx.lineJoin = 'round';
  if (mark.tool === 'arrow') drawArrow(ctx, mark);
  else drawText(ctx, mark);
  ctx.restore();
}

export class Editor {
  #canvas;
  #ctx;
  #image;
  #marks = [];
  #cursor = 0;
  #savedCursor = 0;
  #drag = null;
  #frame = null;
  #onChange;
  #onText;
  #style = { tool: 'arrow', size: 2, color: '#ed463e', scale: 1 };

  constructor(canvas, { onChange, onText } = {}) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    this.#onChange = onChange;
    this.#onText = onText;
    canvas.tabIndex = -1;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', event => this.#start(event));
    canvas.addEventListener('pointermove', event => this.#move(event));
    canvas.addEventListener('pointerup', event => this.#end(event));
    for (const type of ['pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(type, event => {
        if (event.pointerId === this.#drag?.pointerId) this.cancel();
      });
    }
  }

  get canUndo() { return this.#cursor > 0; }
  get canRedo() { return this.#cursor < this.#marks.length; }
  get dirty() { return this.#cursor !== this.#savedCursor; }

  markSaved() { this.#savedCursor = this.#cursor; }

  load(image, { unsaved = false } = {}) {
    this.suspend();
    this.#image = image;
    this.#marks = [];
    this.#cursor = 0;
    this.#savedCursor = unsaved ? -1 : 0;
    this.resume();
    this.#onChange?.();
  }

  // Keep the source and annotation history, but release the backing store of hidden canvases.
  suspend() {
    if (this.#drag) this.#release();
    this.#canvas.width = 0;
    this.#canvas.height = 0;
  }

  resume() {
    const image = this.#image;
    if (!image || this.#canvas.width) return;
    this.#canvas.width = image?.naturalWidth ?? image?.width ?? 0;
    this.#canvas.height = image?.naturalHeight ?? image?.height ?? 0;
    this.#style.scale = clamp(Math.max(this.#canvas.width, this.#canvas.height) / 1300, 0.75, 3);
    this.#paint();
  }

  setTool(tool) {
    if (!['arrow', 'text', 'mask'].includes(tool)) throw new RangeError('未知的标注工具');
    this.cancel();
    this.#style.tool = tool;
  }

  setColor(hex) { this.#style.color = hex; }

  setSize(size) {
    if (![1, 2, 3].includes(size)) throw new RangeError('请选择细、中或粗');
    this.#style.size = size;
  }

  addText(x, y, text) {
    if (!this.#image || !text.trim()) return;
    this.#commit({ ...this.#style, tool: 'text', start: { x, y }, text });
  }

  undo() {
    this.cancel();
    if (this.canUndo) {
      this.#cursor--;
      this.#changed();
    }
  }

  redo() {
    this.cancel();
    if (this.canRedo) {
      this.#cursor++;
      this.#changed();
    }
  }

  cancel() {
    if (!this.#drag) return;
    this.#release();
    this.#paint();
  }

  toDataURL() {
    if (!this.#image) throw new Error('请先截图或打开图片');
    if (!this.#canvas.width) throw new Error('请先切换到要导出的图片');
    if (this.#drag) throw new Error('请先完成当前标注');
    const result = this.#canvas.toDataURL('image/png');
    if (result === 'data:,') throw new Error('图片尺寸超出画布限制，请缩小截图范围');
    return result;
  }

  #point(event) {
    const { left, top, width, height } = this.#canvas.getBoundingClientRect();
    return {
      x: clamp((event.clientX - left) / width, 0, 1) * this.#canvas.width,
      y: clamp((event.clientY - top) / height, 0, 1) * this.#canvas.height,
    };
  }

  #start(event) {
    if (!this.#image || !this.#canvas.width || this.#drag || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    this.#canvas.focus({ preventScroll: true });
    this.#canvas.setPointerCapture(event.pointerId);
    const start = this.#point(event);
    this.#drag = { ...this.#style, pointerId: event.pointerId, start, end: start };
  }

  #move(event) {
    if (this.#drag?.pointerId !== event.pointerId || this.#drag.tool === 'text') return;
    this.#drag.end = this.#point(event);
    if (this.#frame === null) {
      this.#frame = requestAnimationFrame(() => {
        this.#frame = null;
        this.#paint();
      });
    }
  }

  #release() {
    const { pointerId } = this.#drag;
    this.#drag = null;
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    this.#frame = null;
    if (this.#canvas.hasPointerCapture(pointerId)) this.#canvas.releasePointerCapture(pointerId);
  }

  #end(event) {
    if (this.#drag?.pointerId !== event.pointerId) return;
    const mark = this.#drag;
    this.#release();
    mark.end = this.#point(event);
    if (mark.tool === 'text') {
      this.#onText?.({ ...mark.end, clientX: event.clientX, clientY: event.clientY });
      return;
    }
    const dx = mark.end.x - mark.start.x;
    const dy = mark.end.y - mark.start.y;
    if (mark.tool === 'mask' ? dx && dy : Math.hypot(dx, dy) >= 2) this.#commit(mark);
    else this.#paint();
  }

  #commit(mark) {
    // A new branch after undo can discard the saved version, even at the same depth.
    if (this.#savedCursor > this.#cursor) this.#savedCursor = -1;
    this.#marks.length = this.#cursor;
    this.#marks.push(mark);
    this.#cursor++;
    this.#changed();
  }

  #changed() {
    this.#paint();
    this.#onChange?.();
  }

  #paint() {
    if (!this.#image || !this.#canvas.width) return;
    const { width, height } = this.#canvas;
    this.#ctx.clearRect(0, 0, width, height);
    this.#ctx.drawImage(this.#image, 0, 0, width, height);
    for (let i = 0; i < this.#cursor; i++) draw(this.#ctx, this.#marks[i]);
    if (this.#drag && this.#drag.tool !== 'text') draw(this.#ctx, this.#drag);
  }
}
