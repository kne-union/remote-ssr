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

const installCanvasShim = win => {
  const napi = loadNapiCanvas();
  if (!napi || !win || !win.HTMLCanvasElement) return () => {};
  const { createCanvas } = napi;
  const canvasProto = win.HTMLCanvasElement.prototype;
  const elementProto = win.HTMLElement.prototype;
  const originalGetContext = canvasProto.getContext;
  const descriptors = new Map();

  canvasProto.getContext = function (type, ...args) {
    if (type !== '2d' && type !== 'bitmaprenderer') {
      return originalGetContext ? originalGetContext.call(this, type, ...args) : null;
    }
    if (!this.__remoteSsrCanvas) {
      const styleSize = getSizeFromStyle(this, this.width, this.height);
      const width = Math.max(1, this.width || styleSize.width);
      const height = Math.max(1, this.height || styleSize.height);
      this.__remoteSsrCanvas = createCanvas(width, height);
    }
    return this.__remoteSsrCanvas.getContext('2d', ...args);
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

module.exports = { installCanvasShim, inlineCanvasAsImages, loadNapiCanvas };
