// jsdom 没有真实 2D 画布，ECharts 等基于 canvas 的远程组件在 SSR 下只能得到空容器。
// 用 @napi-rs/canvas 给 HTMLCanvasElement.prototype.getContext 打垫片，
// 使远程组件在 Node 侧真实绘制，渲染结束后把 canvas 换成静态 PNG 或 SVG 嵌入 HTML。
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
const DEFAULT_SVG_PIXEL_RATIO = 1;
const DEFAULT_CANVAS_FORMAT = 'svg';

const normalizeCanvasFormat = format => {
  const value = String(format || '').toLowerCase();
  if (value === 'png' || value === 'svg') return value;
  return DEFAULT_CANVAS_FORMAT;
};

const resolvePixelRatio = (pixelRatio, format) => {
  if (Number(pixelRatio) > 0) return Number(pixelRatio);
  return format === 'svg' ? DEFAULT_SVG_PIXEL_RATIO : DEFAULT_PIXEL_RATIO;
};

// SvgExportFlag 在 native 侧是枚举，不能按位或。NoPrettyXML 保留文字，避免转路径后体积暴涨。
const SVG_EXPORT_FLAG = 2;

const readCanvasSize = canvas => {
  const styleSize = getSizeFromStyle(canvas, canvas.width, canvas.height);
  return {
    width: Math.max(1, canvas.width || styleSize.width),
    height: Math.max(1, canvas.height || styleSize.height)
  };
};

const createSurface = (napi, width, height, format) => {
  if (format === 'svg' && typeof napi.SVGCanvas === 'function') {
    const flag = napi.SvgExportFlag && napi.SvgExportFlag.NoPrettyXML != null ? napi.SvgExportFlag.NoPrettyXML : SVG_EXPORT_FLAG;
    return new napi.SVGCanvas(width, height, flag);
  }
  return napi.createCanvas(width, height);
};

const syncNapiCanvas = (canvas, napi, format) => {
  const { width, height } = readCanvasSize(canvas);
  if (!canvas.__remoteSsrCanvas || canvas.__remoteSsrCanvas.width !== width || canvas.__remoteSsrCanvas.height !== height) {
    canvas.__remoteSsrCanvas = createSurface(napi, width, height, format);
  }
  return canvas.__remoteSsrCanvas;
};

const patchChartAnimation = chart => {
  if (!chart || chart.__remoteSsrSvgPatched || typeof chart.setOption !== 'function') return chart;
  const originalSetOption = chart.setOption.bind(chart);
  chart.setOption = (option, ...args) => {
    if (option && typeof option === 'object' && !Array.isArray(option)) {
      option = { ...option, animation: false };
    }
    return originalSetOption(option, ...args);
  };
  chart.__remoteSsrSvgPatched = true;
  return chart;
};

const patchEchartsSvgRenderer = lib => {
  if (!lib || typeof lib.init !== 'function' || lib.__remoteSsrSvgPatched) return lib;
  const originalInit = lib.init.bind(lib);
  lib.init = (dom, theme, opts) => patchChartAnimation(originalInit(dom, theme, { ...(opts || {}), renderer: 'svg' }));
  lib.__remoteSsrSvgPatched = true;
  return lib;
};

// ECharts 默认 canvas。Skia 把 canvas 指令记成 SVG 会留下动画帧和很碎的 path，体积比 PNG 大一个数量级。
// svg 模式改为让 ECharts 直接走 SVG renderer，并关掉动画，只保留最终图形。
const installEchartsSvgRenderer = win => {
  if (!win) return () => {};
  let current = win.echarts;
  if (current) current = patchEchartsSvgRenderer(current);
  try {
    Object.defineProperty(win, 'echarts', {
      configurable: true,
      enumerable: true,
      get() {
        // echarts.js 可能先挂上全局对象，稍后再补 init；读取时再补丁一次。
        if (current) current = patchEchartsSvgRenderer(current);
        return current;
      },
      set(value) {
        current = patchEchartsSvgRenderer(value);
      }
    });
  } catch (e) {
    if (win.echarts) patchEchartsSvgRenderer(win.echarts);
  }
  return () => {
    try {
      Object.defineProperty(win, 'echarts', { configurable: true, enumerable: true, writable: true, value: current });
    } catch (e) {
      win.echarts = current;
    }
  };
};

const installCanvasShim = (win, { pixelRatio, canvasFormat } = {}) => {
  const napi = loadNapiCanvas();
  if (!napi || !win || !win.HTMLCanvasElement) return () => {};
  const canvasProto = win.HTMLCanvasElement.prototype;
  const elementProto = win.HTMLElement.prototype;
  const originalGetContext = canvasProto.getContext;
  const originalDpr = win.devicePixelRatio;
  const descriptors = new Map();
  const format = normalizeCanvasFormat(canvasFormat);
  const ratio = resolvePixelRatio(pixelRatio, format);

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
    return syncNapiCanvas(this, napi, format).getContext('2d', ...args);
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

const copyCanvasAttrs = (canvas, node) => {
  if (canvas.getAttribute('style')) node.setAttribute('style', canvas.getAttribute('style'));
  if (canvas.getAttribute('class')) node.setAttribute('class', canvas.getAttribute('class'));
};

const readSvgMarkup = napiCanvas => {
  if (!napiCanvas || typeof napiCanvas.getContent !== 'function') return '';
  const raw = napiCanvas.getContent();
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw || '');
  return text.replace(/^<\?xml[^>]*>\s*/i, '').trim();
};

const replaceCanvasWithSvg = (doc, canvas, napiCanvas) => {
  const markup = readSvgMarkup(napiCanvas);
  if (!markup || !doc.createElement) return false;
  const wrap = doc.createElement('div');
  wrap.innerHTML = markup;
  const svg = wrap.querySelector && wrap.querySelector('svg');
  if (!svg || !canvas.parentNode) return false;
  copyCanvasAttrs(canvas, svg);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'chart');
  canvas.parentNode.replaceChild(svg, canvas);
  return true;
};

// 把渲染后的 canvas 换成 base64 PNG <img> 或内联 SVG，返回替换数量。
const inlineCanvasAsImages = doc => {
  if (!doc || !doc.querySelectorAll) return 0;
  const canvases = Array.from(doc.querySelectorAll('canvas'));
  let count = 0;
  for (const canvas of canvases) {
    const napiCanvas = canvas.__remoteSsrCanvas;
    if (!napiCanvas) continue;
    if (typeof napiCanvas.getContent === 'function') {
      if (replaceCanvasWithSvg(doc, canvas, napiCanvas)) count++;
      continue;
    }
    if (typeof napiCanvas.toDataURL !== 'function') continue;
    let dataUrl;
    try {
      dataUrl = napiCanvas.toDataURL('image/png');
    } catch (e) {
      continue;
    }
    const img = doc.createElement('img');
    img.setAttribute('src', dataUrl);
    img.setAttribute('alt', 'chart');
    copyCanvasAttrs(canvas, img);
    if (canvas.parentNode) {
      canvas.parentNode.replaceChild(img, canvas);
      count++;
    }
  }
  return count;
};

module.exports = {
  installCanvasShim,
  inlineCanvasAsImages,
  loadNapiCanvas,
  DEFAULT_PIXEL_RATIO,
  DEFAULT_SVG_PIXEL_RATIO,
  DEFAULT_CANVAS_FORMAT,
  normalizeCanvasFormat,
  installEchartsSvgRenderer
};
