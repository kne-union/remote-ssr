// jsdom 不提供 DOMMatrix，但 pdfjs-dist 等依赖会在模块顶层直接 new DOMMatrix()
const createDOMMatrixShim = () => {
  class DOMMatrix {
    constructor(init) {
      this.a = 1;
      this.b = 0;
      this.c = 0;
      this.d = 1;
      this.e = 0;
      this.f = 0;
      if (init instanceof DOMMatrix) {
        Object.assign(this, { a: init.a, b: init.b, c: init.c, d: init.d, e: init.e, f: init.f });
      } else if (Array.isArray(init) && init.length >= 6) {
        [this.a, this.b, this.c, this.d, this.e, this.f] = init;
      }
    }
    multiply(other) {
      return new DOMMatrix([
        this.a * other.a + this.c * other.b,
        this.b * other.a + this.d * other.b,
        this.a * other.c + this.c * other.d,
        this.b * other.c + this.d * other.d,
        this.a * other.e + this.c * other.f + this.e,
        this.b * other.e + this.d * other.f + this.f
      ]);
    }
    multiplySelf(other) {
      return Object.assign(this, this.multiply(other));
    }
    preMultiplySelf(other) {
      return Object.assign(this, other.multiply(this));
    }
    translate(tx = 0, ty = 0) {
      return new DOMMatrix([this.a, this.b, this.c, this.d, this.e + this.a * tx + this.c * ty, this.f + this.b * tx + this.d * ty]);
    }
    translateSelf(tx = 0, ty = 0) {
      return Object.assign(this, this.translate(tx, ty));
    }
    scale(scaleX = 1, scaleY = scaleX) {
      return new DOMMatrix([this.a * scaleX, this.b * scaleX, this.c * scaleY, this.d * scaleY, this.e, this.f]);
    }
    scaleSelf(scaleX = 1, scaleY = scaleX) {
      return Object.assign(this, this.scale(scaleX, scaleY));
    }
    invertSelf() {
      const det = this.a * this.d - this.b * this.c;
      if (!det) return this;
      const [a, b, c, d, e, f] = [this.a, this.b, this.c, this.d, this.e, this.f];
      this.a = d / det;
      this.b = -b / det;
      this.c = -c / det;
      this.d = a / det;
      this.e = (c * f - d * e) / det;
      this.f = (b * e - a * f) / det;
      return this;
    }
    static fromMatrix(other) {
      return new DOMMatrix(other);
    }
  }
  return DOMMatrix;
};

// 将 jsdom 的全局对象挂到 Node 主上下文；
// 注意：@kne/remote-loader 的 getOrLoadRemote 直接读 window[remote]，必须在 loadModule 之前安装
const { installLayoutShim } = require('./layout');

const installGlobals = (win, { shareScope, viewportWidth, viewportHeight } = {}) => {
  const restoreLayout = installLayoutShim(win, { viewportWidth, viewportHeight });
  // jsdom 的 getComputedStyle 不支持第二参 pseudoElt，antd Table 等组件会传伪元素查询滚动条宽度，
  // 直接抛 "Not implemented: window.computedStyle" 并中断 effect 渲染；忽略伪元素即可。
  const originalWinGetComputedStyle = win.getComputedStyle;
  if (typeof originalWinGetComputedStyle === 'function') {
    win.getComputedStyle = (elt, pseudoElt) => {
      try {
        return originalWinGetComputedStyle.call(win, elt);
      } catch (e) {
        return { getPropertyValue: () => '', width: '0px', height: '0px' };
      }
    };
  }
  const keys = [
    'window',
    'self',
    'document',
    'navigator',
    'location',
    'Element',
    'HTMLElement',
    'SVGElement',
    'SVGSVGElement',
    'Node',
    'DocumentFragment',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLCanvasElement',
    'HTMLFormElement',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'getComputedStyle',
    'DOMParser',
    'XMLSerializer',
    'requestAnimationFrame',
    'cancelAnimationFrame'
  ];
  const backup = new Map();
  for (const key of keys) {
    backup.set(key, Object.prototype.hasOwnProperty.call(global, key) ? global[key] : undefined);
    const value = key === 'getComputedStyle' ? win.getComputedStyle.bind(win) : win[key];
    if (value !== undefined) {
      try {
        global[key] = value;
      } catch (e) {
        // 部分属性在 Node 22 上只读，忽略即可
      }
    }
  }
  if (win && win.window) {
    try {
      global.window = win;
      global.self = win;
    } catch (e) {}
  }
  if (typeof win.DOMMatrix === 'undefined') {
    backup.set('DOMMatrix', Object.prototype.hasOwnProperty.call(global, 'DOMMatrix') ? global.DOMMatrix : undefined);
    const DOMMatrix = createDOMMatrixShim();
    win.DOMMatrix = DOMMatrix;
    global.DOMMatrix = DOMMatrix;
  }
  if (typeof win.MessageChannel === 'undefined') {
    const { MessageChannel } = require('worker_threads');
    backup.set('MessageChannel', Object.prototype.hasOwnProperty.call(global, 'MessageChannel') ? global.MessageChannel : undefined);
    win.MessageChannel = MessageChannel;
    global.MessageChannel = MessageChannel;
  }
  // jsdom 不提供 ResizeObserver / IntersectionObserver，antd 与 @kne/use-resize 在 effect 里会用到
  for (const name of ['ResizeObserver', 'IntersectionObserver']) {
    if (typeof win[name] === 'undefined') {
      const Observer = class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      };
      backup.set(name, Object.prototype.hasOwnProperty.call(global, name) ? global[name] : undefined);
      win[name] = Observer;
      global[name] = Observer;
    }
  }
  if (typeof win.matchMedia !== 'function') {
    win.matchMedia = query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false
    });
  }
  if (shareScope) {
    // @kne/remote-loader 动态注入嵌套 remote 时读取全局 __webpack_share_scopes__ 初始化容器，
    // 不挂上去会导致嵌套 remote 加载自己的 React 副本，触发 useContext 为 null
    backup.set('__webpack_share_scopes__', global.__webpack_share_scopes__);
    global.__webpack_share_scopes__ = { default: shareScope.default };
    win.__webpack_share_scopes__ = global.__webpack_share_scopes__;
  }
  return () => {
    restoreLayout();
    if (typeof originalWinGetComputedStyle === 'function') {
      win.getComputedStyle = originalWinGetComputedStyle;
    }
    for (const [key, value] of backup.entries()) {
      if (value === undefined) {
        delete global[key];
      } else {
        try {
          global[key] = value;
        } catch (e) {}
      }
    }
  };
};

module.exports = { installGlobals };
