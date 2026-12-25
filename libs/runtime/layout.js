// jsdom 没有真实布局引擎，Element.getBoundingClientRect() 恒返回 0 宽高。
// 远程组件（如 ai-interview-flowup 的 InterviewReport / InventoryReport）用测量外壳的
// getBoundingClientRect().width 与 MOBILE_BREAKPOINT(768) 比较来切换桌面/移动端布局，
// 宽度 0 会稳定误判为移动端，导致 padding 与图表尺寸全错。
// 这里按内联样式与可配置视口宽度给出合理的矩形，使桌面布局在 SSR 下正常生效。

const parsePx = value => {
  if (typeof value === 'number') return value;
  const matched = /^([\d.]+)px$/.exec(String(value || '').trim());
  return matched ? Math.round(Number(matched[1])) : null;
};

const installLayoutShim = (win, { viewportWidth = 1280, viewportHeight = 900 } = {}) => {
  if (!win || !win.Element || !win.Element.prototype) return () => {};
  const proto = win.Element.prototype;
  const originalGetBoundingClientRect = proto.getBoundingClientRect;

  proto.getBoundingClientRect = function () {
    const styleWidth = parsePx(this.style && this.style.width);
    const styleHeight = parsePx(this.style && this.style.height);
    const width = styleWidth != null ? styleWidth : viewportWidth;
    const height = styleHeight != null ? styleHeight : 0;
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON() {
        return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height };
      }
    };
  };

  const originalInnerWidth = win.innerWidth;
  const originalInnerHeight = win.innerHeight;
  try {
    Object.defineProperty(win, 'innerWidth', { configurable: true, writable: true, value: viewportWidth });
    Object.defineProperty(win, 'innerHeight', { configurable: true, writable: true, value: viewportHeight });
  } catch (e) {}

  return () => {
    proto.getBoundingClientRect = originalGetBoundingClientRect;
    try {
      Object.defineProperty(win, 'innerWidth', { configurable: true, writable: true, value: originalInnerWidth });
      Object.defineProperty(win, 'innerHeight', { configurable: true, writable: true, value: originalInnerHeight });
    } catch (e) {}
  };
};

module.exports = { installLayoutShim };
