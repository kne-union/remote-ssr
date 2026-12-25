const { ERROR_CODES, RemoteSsrError } = require('./errors');
const { createHostRequire, normalizeContainerName, resolveBaseUrl, resolveCacheDir, stableStringify } = require('./utils');
const { installGlobals } = require('./runtime/globals');
const { createShareScope } = require('./runtime/shareScope');
const { createSandbox } = require('./runtime/sandbox');
const { loadContainer } = require('./runtime/container');
const { applyPreset } = require('./loader/preset');
const { prewarmToken } = require('./loader/prewarm');
const { inlineCss } = require('./render/css');
const { renderElement, DEFAULT_LOCALE } = require('./render/render');
const { DEFAULT_THEME_TOKEN } = require('./render/theme');

let currentRuntime = null;

const runtimeFingerprint = (options = {}) =>
  stableStringify({
    hostRoot: options.hostRoot || process.cwd(),
    preset: options.preset || null,
    shared: options.shared || null,
    cacheDir: resolveCacheDir(options),
    timeoutMs: options.timeoutMs || null,
    maxPrewarmRounds: options.maxPrewarmRounds || 3,
    baseUrl: options.baseUrl || null,
    entryUrl: options.entryUrl || null,
    entryFileName: options.entryFileName || null,
    themeToken: options.themeToken === undefined ? null : options.themeToken,
    locale: options.locale === undefined ? null : options.locale,
    viewportWidth: options.viewportWidth || null,
    viewportHeight: options.viewportHeight || null,
    pixelRatio: options.pixelRatio || null,
    canvasFormat: options.canvasFormat || null
  });

// jsdom / global.window 是进程级资源，单进程只持有一个 Runtime 单例
const createRuntime = async (options = {}) => {
  if (currentRuntime) {
    if (currentRuntime.fingerprint !== runtimeFingerprint(options)) {
      throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, '当前进程已有不同配置的 Runtime，请先 dispose 或改用 createPool');
    }
    return currentRuntime;
  }
  const { hostRoot = process.cwd(), preset, shared, fetchImpl, timeoutMs, maxPrewarmRounds = 3 } = options;
  const cacheDir = resolveCacheDir(options);
  if (!preset || !preset.remotes || !Object.keys(preset.remotes).length) {
    throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'createRuntime 需要带 remotes 的 preset');
  }

  const baseUrl = resolveBaseUrl(preset, options.baseUrl);
  if (!baseUrl) {
    throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'preset 中至少一个 remote 需配置 url 与 tpl，或显式传入 baseUrl');
  }
  const remoteConfig = Object.values(preset.remotes).find(item => item && item.url && item.tpl);
  const remote = remoteConfig.remote || Object.keys(preset.remotes)[0];
  const version = remoteConfig.defaultVersion;
  const entryFileName = options.entryFileName || remoteConfig.remoteEntryFileName || 'remoteEntry.js';
  const entryUrl = options.entryUrl || `${baseUrl}${entryFileName}`;

  const hostRequire = createHostRequire(hostRoot);
  const { shareScope, missing } = createShareScope(hostRequire, { shared });
  const sandbox = createSandbox({ baseUrl, fetchImpl, cacheDir, timeoutMs, pixelRatio: options.pixelRatio, canvasFormat: options.canvasFormat });
  const restoreGlobals = installGlobals(sandbox.win, {
    shareScope,
    viewportWidth: options.viewportWidth,
    viewportHeight: options.viewportHeight
  });

  try {
    const RL = hostRequire('@kne/remote-loader');
    const React = hostRequire('react');
    if (!RL) {
      throw new RemoteSsrError(ERROR_CODES.SHARE_SCOPE_MISSING, `宿主未安装 @kne/remote-loader: ${hostRoot}`);
    }
    if (!React) {
      throw new RemoteSsrError(ERROR_CODES.SHARE_SCOPE_MISSING, `宿主未安装 react: ${hostRoot}`);
    }

    applyPreset(RL, preset);
    const containers = new Map();
    const loaded = await loadContainer({ sandbox, remote, version, entryUrl, shareScope });
    containers.set(loaded.containerName, loaded.container);
    sandbox.bootstrapCss = [...sandbox.cssLinks];

    let taskChain = Promise.resolve();
    let exclusiveDepth = 0;
    const enqueue = task => {
      const next = taskChain.then(task, task);
      taskChain = next.then(
        () => {},
        () => {}
      );
      return next;
    };
    const run = task => (exclusiveDepth ? Promise.resolve().then(task) : enqueue(task));

    const runtime = {
      options,
      fingerprint: runtimeFingerprint(options),
      preset,
      React,
      RL,
      sandbox,
      shareScope,
      missingShared: missing,
      containers,
      exclusive: fn =>
        enqueue(async () => {
          exclusiveDepth += 1;
          try {
            return await fn();
          } finally {
            exclusiveDepth -= 1;
          }
        }),
      beginRender: cssKey =>
        run(() => {
          sandbox.resetRender();
          sandbox.restoreCssLinks(sandbox.bootstrapCss);
          if (cssKey) sandbox.restoreCssLinks(sandbox.cssSnapshots.get(cssKey));
          sandbox.activeCssKey = cssKey || '';
          sandbox.renderPrepared = true;
        }),
      load: (token, loadOptions) =>
        run(async () => {
          const before = new Set(sandbox.loadedCss);
          const mod = await prewarmToken(RL, token, loadOptions);
          await sandbox.waitForPending();
          const urls = new Set(sandbox.cssSnapshots.get(token) || []);
          for (const url of sandbox.loadedCss) {
            if (!before.has(url)) urls.add(url);
          }
          if (urls.size) sandbox.cssSnapshots.set(token, [...urls]);
          return mod;
        }),
      render: (element, renderOptions = {}) =>
        run(() =>
          renderElement({
            element,
            RL,
            hostRequire,
            sandbox,
            maxPrewarmRounds,
            fetchImpl,
            themeToken: options.themeToken === undefined ? DEFAULT_THEME_TOKEN : options.themeToken,
            locale: options.locale === undefined ? DEFAULT_LOCALE : options.locale,
            viewportWidth: options.viewportWidth === undefined ? 1280 : options.viewportWidth,
            ...renderOptions
          })
        ),
      collectCss: async () => {
        await sandbox.waitForPending();
        const links = [...sandbox.cssLinks];
        return { links, text: await inlineCss(links, sandbox.fetchText) };
      },
      getContainer: (targetRemote, targetVersion) => containers.get(normalizeContainerName(targetRemote, targetVersion)),
      dispose: () => {
        restoreGlobals();
        sandbox.close();
        containers.clear();
        // @kne/remote-loader 的 cache 是进程级单例，销毁 runtime 时一并清理，避免跨 preset/版本命中旧组件
        if (RL && RL.cache && typeof RL.cache.clear === 'function') RL.cache.clear();
        if (currentRuntime === runtime) currentRuntime = null;
      }
    };
    currentRuntime = runtime;
    return runtime;
  } catch (e) {
    restoreGlobals();
    sandbox.close();
    throw e;
  }
};

const getRuntime = () => currentRuntime;
const resetRuntime = () => {
  if (currentRuntime) currentRuntime.dispose();
  currentRuntime = null;
};

module.exports = { createRuntime, getRuntime, resetRuntime };
