const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const { ERROR_CODES, RemoteSsrError } = require('../errors');
const { ensureSlash } = require('../utils');
const { installCanvasShim, installEchartsSvgRenderer, normalizeCanvasFormat } = require('./canvas');

// 用 jsdom 提供 DOM API，只劫持 script.src / link.href 两个 setter，
// 避免手写假 DOM 时 components-core 的 querySelectorAll / 'WebkitAnimation' in style 等初始化失败
const createSandbox = ({ baseUrl, fetchImpl, cacheDir, timeoutMs = 15000, pixelRatio, canvasFormat } = {}) => {
  if (!baseUrl) throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'createSandbox 需要 baseUrl');
  const rootUrl = ensureSlash(baseUrl);
  const fetchTextImpl = fetchImpl || global.fetch;
  if (typeof fetchTextImpl !== 'function') {
    throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, '当前 Node 版本无 fetch，请通过 fetchImpl 注入');
  }

  const memCache = new Map();
  const cssLinks = new Set();
  const loadedChunks = new Set();
  const pending = new Set();
  const errors = [];

  const readDisk = key => {
    if (!cacheDir) return null;
    const file = path.join(cacheDir, `${key}.txt`);
    try {
      return fs.readFileSync(file, 'utf8');
    } catch (e) {
      return null;
    }
  };
  const writeDisk = (key, text) => {
    if (!cacheDir) return;
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(path.join(cacheDir, `${key}.txt`), text);
    } catch (e) {
      // 磁盘缓存失败不影响渲染
    }
  };

  const fetchText = url => {
    if (!memCache.has(url)) {
      const cacheKey = crypto.createHash('sha1').update(url).digest('hex');
      const task = Promise.resolve()
        .then(() => {
          const cached = readDisk(cacheKey);
          if (cached != null) return cached;
          return Promise.resolve(fetchTextImpl(url, { signal: AbortSignal.timeout(timeoutMs) })).then(async res => {
            if (!res || !res.ok) {
              throw new RemoteSsrError(ERROR_CODES.REMOTE_ENTRY_FETCH_FAILED, `下载资源失败 ${res && res.status ? res.status : ''} ${url}`, { url });
            }
            const text = await res.text();
            writeDisk(cacheKey, text);
            return text;
          });
        })
        .catch(e => {
          memCache.delete(url);
          const code = e && e.name === 'TimeoutError' ? ERROR_CODES.CHUNK_LOAD_TIMEOUT : ERROR_CODES.REMOTE_ENTRY_FETCH_FAILED;
          throw new RemoteSsrError(code, `下载资源失败: ${url} (${e.message})`, { url, cause: e });
        });
      memCache.set(url, task);
    }
    return memCache.get(url);
  };

  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: rootUrl,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const win = dom.window;
  const restoreCanvas = installCanvasShim(win, { pixelRatio, canvasFormat });
  const restoreEcharts = normalizeCanvasFormat(canvasFormat) === 'svg' ? installEchartsSvgRenderer(win) : () => {};
  const ctx = dom.getInternalVMContext();
  // Webpack 5 的 remoteEntry 用 document.currentScript.src 推导自身 publicPath；
  // 多 remote 时必须指向当前正在 eval 的 entry，否则嵌套 remote 的 chunk 会拼到错误目录
  let currentEntry = `${rootUrl}remoteEntry.js`;

  for (const [key, value] of Object.entries({
    fetch: fetchTextImpl,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    console
  })) {
    try {
      ctx[key] = value;
    } catch (e) {}
  }

  Object.defineProperty(win.Document.prototype, 'currentScript', {
    configurable: true,
    get: () => ({ tagName: 'SCRIPT', src: currentEntry })
  });

  const origScriptSrc = Object.getOwnPropertyDescriptor(win.HTMLScriptElement.prototype, 'src');
  Object.defineProperty(win.HTMLScriptElement.prototype, 'src', {
    configurable: true,
    get() {
      return origScriptSrc.get.call(this);
    },
    set(value) {
      const url = new URL(value, currentEntry).href;
      origScriptSrc.set.call(this, url);
      const task = fetchText(url)
        .then(code => {
          loadedChunks.add(url);
          if (/remoteEntry\.js(\?|$)/.test(url)) {
            // 动态插入的嵌套远程 remoteEntry 同样需要用自身 URL 推导 publicPath
            const previousEntry = currentEntry;
            currentEntry = url;
            try {
              vm.runInContext(code, ctx, { filename: url });
            } finally {
              currentEntry = previousEntry;
            }
          } else {
            vm.runInContext(code, ctx, { filename: url });
          }
          this.dispatchEvent(new win.Event('load'));
        })
        .catch(e => {
          errors.push(e);
          this.dispatchEvent(new win.Event('error'));
        });
      pending.add(task);
      task.finally(() => pending.delete(task));
    }
  });

  const origLinkHref = Object.getOwnPropertyDescriptor(win.HTMLLinkElement.prototype, 'href');
  Object.defineProperty(win.HTMLLinkElement.prototype, 'href', {
    configurable: true,
    get() {
      return origLinkHref.get.call(this);
    },
    set(value) {
      const url = new URL(value, currentEntry).href;
      origLinkHref.set.call(this, url);
      cssLinks.add(url);
      setImmediate(() => this.dispatchEvent(new win.Event('load')));
    }
  });

  const runInContext = (code, filename) => vm.runInContext(code, ctx, { filename });

  const waitForPending = async () => {
    for (let i = 0; i < 10; i++) {
      if (!pending.size) break;
      await Promise.allSettled([...pending]);
    }
  };

  const close = () => {
    restoreEcharts();
    restoreCanvas();
    dom.window.close();
  };

  return {
    dom,
    win,
    ctx,
    baseUrl: rootUrl,
    cssLinks,
    loadedChunks,
    errors,
    fetchImpl: fetchTextImpl,
    fetchText,
    runInContext,
    setCurrentEntry: entry => {
      currentEntry = entry;
    },
    waitForPending,
    close
  };
};

module.exports = { createSandbox };
