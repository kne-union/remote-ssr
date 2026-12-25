const { ERROR_CODES, RemoteSsrError } = require('../errors');
const { instrumentCache, prewarmToken } = require('../loader/prewarm');
const { inlineCss } = require('./css');
const { createThemeCss, DEFAULT_THEME_TOKEN } = require('./theme');
const { inlineCanvasAsImages } = require('../runtime/canvas');

const DEFAULT_LOCALE = 'zh_CN';

// antd 5 直接导出 locale 对象，antd 6 为 ESM 默认导出 { default: localeObj }
const resolveAntdLocale = (hostRequire, locale) => {
  if (locale === null || locale === false) return null;
  if (locale && typeof locale === 'object') return locale;
  const name = typeof locale === 'string' ? locale : DEFAULT_LOCALE;
  const mod = hostRequire(`antd/locale/${name}`);
  if (!mod) return null;
  return mod.default && mod.default.locale ? mod.default : mod;
};

// @kne/global-context 的 useSelectorContext 调用 useSyncExternalStore 时未传第三参 getServerSnapshot，
// React 18+ 的 renderToString 会直接抛错；在 SSR 期间临时补一个服务端快照垫片，渲染结束即恢复。
const patchUseSyncExternalStore = React => {
  const original = React.useSyncExternalStore;
  if (typeof original !== 'function' || original.__remoteSsrPatched) return () => {};
  const patched = (subscribe, getSnapshot, getServerSnapshot) => original(subscribe, getSnapshot, getServerSnapshot || getSnapshot);
  patched.__remoteSsrPatched = true;
  React.useSyncExternalStore = patched;
  return () => {
    React.useSyncExternalStore = original;
  };
};

// 部分远程组件（如 LiveComponentView）把编译与渲染放在 useEffect 里，renderToString 只能得到空壳。
// 这条兜底路径在 jsdom 中用 createRoot 挂载组件、等待 effect 写入 DOM 后取 innerHTML，全程无浏览器进程。
const waitForDomQuiet = async ({ container, sandbox, timeoutMs = 4000, quietMs = 80, intervalMs = 16, minMs = 120 }) => {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const started = Date.now();
  let html = container.innerHTML;
  let quietSince = Date.now();
  const observer = new sandbox.win.MutationObserver(() => {
    quietSince = Date.now();
  });
  observer.observe(container, { childList: true, subtree: true, characterData: true, attributes: true });
  try {
    while (Date.now() - started < timeoutMs) {
      await sandbox.waitForPending();
      const current = container.innerHTML;
      if (current !== html) {
        html = current;
        quietSince = Date.now();
      }
      if (html && Date.now() - started >= minMs && Date.now() - quietSince >= quietMs) return html;
      await delay(intervalMs);
    }
    return container.innerHTML;
  } finally {
    observer.disconnect();
  }
};

const renderWithEffects = async ({ element, React, StyleProvider, hostRequire, sandbox, styleCache, extractStyle }) => {
  const { createRoot } = hostRequire('react-dom/client');
  if (!createRoot) {
    throw new RemoteSsrError(ERROR_CODES.SHARE_SCOPE_MISSING, 'effects 模式需要宿主提供 react-dom/client');
  }
  const doc = sandbox.win.document;
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const root = createRoot(container);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    root.render(React.createElement(StyleProvider, { cache: styleCache }, element));
    // 每个 Runtime 的首轮 effects 仍可能在等异步图表脚本；热渲染只等 DOM 安静。
    const warmed = Boolean(sandbox.effectsWarmed);
    let html = await waitForDomQuiet({
      container,
      sandbox,
      quietMs: warmed ? 40 : 200,
      minMs: warmed ? 48 : 240,
      intervalMs: warmed ? 16 : 40
    });
    // 远程 ECharts 核心库是异步 script 注入的，需等 chunk 落定并完成首帧绘制后再导出 canvas
    await sandbox.waitForPending();
    if (container.querySelector('[_echarts_instance_]')) {
      const chartStarted = Date.now();
      let previous = -1;
      let stable = 0;
      const chartInterval = warmed ? 16 : 40;
      const chartStable = warmed ? 2 : 3;
      while (Date.now() - chartStarted < 2000) {
        await delay(chartInterval);
        const count = container.querySelectorAll('canvas, [_echarts_instance_] svg').length;
        if (count && count === previous) stable++;
        else stable = 0;
        previous = count;
        if (stable >= chartStable) break;
      }
      html = container.innerHTML;
    } else {
      html = await waitForDomQuiet({
        container,
        sandbox,
        timeoutMs: 800,
        quietMs: warmed ? 32 : 120,
        minMs: warmed ? 32 : 240,
        intervalMs: warmed ? 16 : 40
      });
    }
    sandbox.effectsWarmed = true;
    // 把 jsdom 中真实绘制的 canvas（ECharts 等）异步导出为 base64 PNG <img>，
    // 这样最终 HTML 是纯静态图片，Prince 等排版引擎无需处理 canvas。
    const chartImages = inlineCanvasAsImages(doc) || container.querySelectorAll('[_echarts_instance_] svg').length;
    if (chartImages) html = container.innerHTML;
    // unmount 可能清理 StyleProvider 的缓存关联，需在卸载前提取 cssinjs
    const cssinjsCss = extractStyle(styleCache, true);
    return { html, cssinjsCss, chartImages };
  } finally {
    root.unmount();
    container.remove();
    // 等待 scheduler 排空，避免 dispose 恢复 global.window 后仍有调度回调访问 window
    await delay(30);
  }
};

const renderElement = async ({ element, RL, hostRequire, sandbox, hostCss = '', prewarm = [], maxPrewarmRounds = 3, inlineRemoteCss = true, fetchImpl, renderMode = 'string', themeToken = DEFAULT_THEME_TOKEN, locale = DEFAULT_LOCALE, viewportWidth = 1280, cssKey = '' }) => {
  const resolvedCssKey = cssKey || sandbox.activeCssKey || '';
  if (!sandbox.renderPrepared) {
    if (typeof sandbox.resetRender === 'function') sandbox.resetRender();
    if (typeof sandbox.restoreCssLinks === 'function') {
      sandbox.restoreCssLinks(sandbox.bootstrapCss);
      if (resolvedCssKey && sandbox.cssSnapshots) sandbox.restoreCssLinks(sandbox.cssSnapshots.get(resolvedCssKey));
    }
  }
  sandbox.renderPrepared = false;
  if (renderMode !== 'string' && renderMode !== 'effects') {
    throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, `不支持的 renderMode: ${renderMode}`);
  }
  const React = hostRequire('react');
  const { renderToString } = hostRequire('react-dom/server');
  const { StyleProvider, createCache, extractStyle } = hostRequire('@ant-design/cssinjs');
  if (!React || !renderToString || !StyleProvider) {
    throw new RemoteSsrError(ERROR_CODES.SHARE_SCOPE_MISSING, '宿主需提供 react / react-dom / @ant-design/cssinjs');
  }

  // --primary-color 变量供组件库自定义样式使用；antd 组件主色与文案语言通过 ConfigProvider 同步，
  // 与 components-core:Global 的行为保持一致。默认中文（zh_CN），避免 Pagination 等显示英文文案。
  const antd = hostRequire('antd');
  const ConfigProvider = antd && antd.ConfigProvider;
  const antdLocale = resolveAntdLocale(hostRequire, locale);
  const providerProps = {
    ...(antdLocale ? { locale: antdLocale } : {}),
    ...(themeToken && themeToken.colorPrimary ? { theme: { token: themeToken } } : {})
  };
  const targetElement = ConfigProvider && Object.keys(providerProps).length ? React.createElement(ConfigProvider, providerProps, element) : element;

  const discovered = new Set();
  const warnings = [];
  const restore = instrumentCache(RL, token => discovered.add(token));
  const restoreUseSyncExternalStore = renderMode === 'string' ? patchUseSyncExternalStore(React) : () => {};
  const t0 = Date.now();
  let html = '';
  let styleCache = null;
  let cssinjsCss = null;
  let chartImages = 0;
  let rounds = 0;

  try {
    for (const item of prewarm) {
      const token = typeof item === 'string' ? item : item.token;
      const options = typeof item === 'string' ? {} : item.options || {};
      await prewarmToken(RL, token, options);
    }

    if (renderMode === 'effects') {
      rounds = 1;
      styleCache = createCache();
      const effectResult = await renderWithEffects({
        element: targetElement,
        React,
        StyleProvider,
        hostRequire,
        sandbox,
        styleCache,
        extractStyle
      });
      html = effectResult.html;
      cssinjsCss = effectResult.cssinjsCss;
      chartImages = effectResult.chartImages || 0;
    } else {
      for (let round = 1; round <= maxPrewarmRounds; round++) {
        rounds = round;
        discovered.clear();
        styleCache = createCache();
        html = renderToString(React.createElement(StyleProvider, { cache: styleCache }, targetElement));
        if (!discovered.size) break;
        await Promise.all([...discovered].map(token => prewarmToken(RL, token).catch(() => null)));
        if (round === maxPrewarmRounds) {
          warnings.push(`${ERROR_CODES.PREWARM_ROUND_LIMIT}: 达到最大预热轮数，仍有未命中 token: ${[...discovered].join(', ')}`);
        }
      }
    }
  } catch (e) {
    if (e instanceof RemoteSsrError) throw e;
    const code = /document|window|navigator/i.test(e.message) ? ERROR_CODES.DOM_RENDER_REQUIRED : ERROR_CODES.DOM_RENDER_REQUIRED;
    throw new RemoteSsrError(code, `远程组件渲染失败: ${e.message}`, { cause: e });
  } finally {
    restore();
    restoreUseSyncExternalStore();
  }

  await sandbox.waitForPending();
  if (!cssinjsCss) cssinjsCss = extractStyle(styleCache, true);
  const remoteCssLinks = [...sandbox.cssLinks];
  if (resolvedCssKey && sandbox.cssSnapshots) sandbox.cssSnapshots.set(resolvedCssKey, remoteCssLinks);
  const cssLoader = sandbox.fetchText || fetchImpl || sandbox.fetchImpl;
  const remoteCssText = inlineRemoteCss ? await inlineCss(remoteCssLinks, cssLoader) : '';
  // components-core 初始化时给 document.body 加容器类，承载设计 token（--bg-color-grey-1 等），
  // 输出静态 HTML 时必须带回，否则远程 CSS 的作用域选择器全部失效。
  const bodyClassName = sandbox.win.document.body.className || '';
  // 补全 --primary-color 系列：与 components-core:Global 的 #component-core-theme 算法一致，
  // 若组件树内已渲染 Global，后面的 headCss 会覆盖这里的兜底值。
  const themeCss = createThemeCss({ bodyClassName, themeToken });
  // 远程组件可能在 head 中动态注入样式（如 #component-core-theme、.anticon 规则）
  const headCss = [...sandbox.win.document.head.querySelectorAll('style')]
    .map(node => node.textContent)
    .filter(Boolean)
    .join('\n');
  // 远程 CSS Modules 放在 cssinjs / head 动态样式之后：antd Flex 等 reset（`.ant-flex{padding:0}`）
  // 与模块类选择器特异性相同，后出现的模块 padding/margin 才能覆盖 reset，与浏览器级联一致。
  const css = [hostCss, themeCss, headCss, cssinjsCss, remoteCssText].filter(Boolean).join('\n');

  return {
    html,
    css,
    bodyClassName,
    hostCss: hostCss || '',
    remoteCssLinks,
    cssinjsCss,
    remoteCssText,
    inlineRemoteCss,
    renderMode,
    viewportWidth,
    stats: {
      durationMs: Date.now() - t0,
      chunksLoaded: sandbox.loadedChunks.size,
      prewarmRounds: rounds,
      remoteCssCount: remoteCssLinks.length,
      chartImages
    },
    warnings
  };
};

module.exports = { renderElement, DEFAULT_LOCALE };
