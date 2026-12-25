// jsdom 没有真实 2D 画布，ECharts 等基于 canvas 的远程组件在 SSR 下只能得到空容器。
// 用 @napi-rs/canvas 给 HTMLCanvasElement.prototype.getContext 打垫片，
// 使远程组件在 Node 侧真实绘制，渲染结束后把 canvas 异步导出为 base64 PNG <img> 嵌入 HTML。
// 这样输出仍是纯静态 HTML，Prince 等排版引擎无需处理 canvas，彻底规避打印重叠/空白问题。

const parsePx = value => {
  if (typeof value === 'number') return value;
  const matched = /^([\d.]+)px$/.exec(String(value || '').trim());
  return matched ? Math.round(Number(matched[1])) : 0;
};

const getSizeFromStyle = (elt, fallbackWidth = 0, fallbackHeight = 0) => {
  let node = elt;
  while (node && node.nodeType === 1) {
    const width = parsePx(node.style && node.style.width);
    const height = parsePx(node.style && node.style.height);
    if (width && height) return { width, height };
    node = node.parentElement;
  }
  return { width: fallbackWidth || 300, height: fallbackHeight || 150 };
};

let cachedNapiCanvas;
const loadNapiCanvas = () => {
  if (cachedNapiCanvas !== undefined) return cachedNapiCanvas;
  try {
    cachedNapiCanvas = require('@napi-rs/canvas');
  } catch (e) {
    cachedNapiCanvas = null;
  }
  return cachedNapiCanvas;
};

const DEFAULT_PIXEL_RATIO = 2;

const readCanvasSize = canvas => {
  const styleSize = getSizeFromStyle(canvas, canvas.width, canvas.height);
  return {
    width: Math.max(1, canvas.width || styleSize.width),
    height: Math.max(1, canvas.height || styleSize.height)
  };
};

const syncNapiCanvas = (canvas, createCanvas) => {
  const { width, height } = readCanvasSize(canvas);
  if (!canvas.__remoteSsrCanvas || canvas.__remoteSsrCanvas.width !== width || canvas.__remoteSsrCanvas.height !== height) {
    canvas.__remoteSsrCanvas = createCanvas(width, height);
  }
  return canvas.__remoteSsrCanvas;
};

const installCanvasShim = (win, { pixelRatio = DEFAULT_PIXEL_RATIO } = {}) => {
  const napi = loadNapiCanvas();
  if (!napi || !win || !win.HTMLCanvasElement) return () => {};
  const { createCanvas } = napi;
  const canvasProto = win.HTMLCanvasElement.prototype;
  const elementProto = win.HTMLElement.prototype;
  const originalGetContext = canvasProto.getContext;
  const originalDpr = win.devicePixelRatio;
  const descriptors = new Map();
  const ratio = Number(pixelRatio) > 0 ? Number(pixelRatio) : DEFAULT_PIXEL_RATIO;

  // jsdom 默认 devicePixelRatio=1，ECharts 会按 CSS 像素 1:1 出图，静态快照在视网膜屏和打印里发糊。
  // 默认按 2x 绘制：画布像素是显示尺寸的两倍，导出 PNG 后仍用原来的 CSS 宽高展示。
  try {
    Object.defineProperty(win, 'devicePixelRatio', { configurable: true, enumerable: true, writable: true, value: ratio });
  } catch (e) {
    win.devicePixelRatio = ratio;
  }

  canvasProto.getContext = function (type, ...args) {
    if (type !== '2d' && type !== 'bitmaprenderer') {
      return originalGetContext ? originalGetContext.call(this, type, ...args) : null;
    }
    return syncNapiCanvas(this, createCanvas).getContext('2d', ...args);
  };

  // jsdom 的 clientWidth/clientHeight 恒为 0，ECharts 会据此拒绝初始化；
  // 从内联样式（自身或最近祖先）推导尺寸，保持与浏览器布局一致的显式宽高场景。
  for (const prop of ['clientWidth', 'clientHeight']) {
    const key = prop === 'clientWidth' ? 'width' : 'height';
    descriptors.set(prop, Object.getOwnPropertyDescriptor(elementProto, prop));
    Object.defineProperty(elementProto, prop, {
      configurable: true,
      get() {
        const styleVal = parsePx(this.style && this.style[key]);
        if (styleVal) return styleVal;
        const size = getSizeFromStyle(this.parentElement, 0, 0);
        return size[key] || 0;
      }
    });
  }

  return () => {
    canvasProto.getContext = originalGetContext;
    try {
      Object.defineProperty(win, 'devicePixelRatio', { configurable: true, enumerable: true, writable: true, value: originalDpr });
    } catch (e) {
      win.devicePixelRatio = originalDpr;
    }
    for (const [prop, descriptor] of descriptors.entries()) {
      if (descriptor) {
        Object.defineProperty(elementProto, prop, descriptor);
      } else {
        delete elementProto[prop];
      }
    }
  };
};

// 把渲染后的 canvas 节点替换为 base64 PNG <img>，返回替换数量。
const inlineCanvasAsImages = doc => {
  if (!doc || !doc.querySelectorAll) return 0;
  const canvases = Array.from(doc.querySelectorAll('canvas'));
  let count = 0;
  for (const canvas of canvases) {
    const napiCanvas = canvas.__remoteSsrCanvas;
    if (!napiCanvas || typeof napiCanvas.toDataURL !== 'function') continue;
    let dataUrl;
    try {
      dataUrl = napiCanvas.toDataURL('image/png');
    } catch (e) {
      continue;
    }
    const img = doc.createElement('img');
    img.setAttribute('src', dataUrl);
    img.setAttribute('alt', 'chart');
    if (canvas.getAttribute('style')) img.setAttribute('style', canvas.getAttribute('style'));
    if (canvas.getAttribute('class')) img.setAttribute('class', canvas.getAttribute('class'));
    if (canvas.parentNode) {
      canvas.parentNode.replaceChild(img, canvas);
      count++;
    }
  }
  return count;
};

module.exports = { installCanvasShim, inlineCanvasAsImages, loadNapiCanvas, DEFAULT_PIXEL_RATIO };
