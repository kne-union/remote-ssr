const { ERROR_CODES, RemoteSsrError } = require('./errors');
const { createHostRequire, normalizeContainerName, resolveBaseUrl } = require('./utils');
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

// jsdom / global.window 是进程级资源，单进程只持有一个 Runtime 单例
const createRuntime = async (options = {}) => {
  if (currentRuntime) return currentRuntime;
  const { hostRoot = process.cwd(), preset, shared, fetchImpl, cacheDir, timeoutMs, maxPrewarmRounds = 3 } = options;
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

    const runtime = {
      options,
      preset,
      React,
      RL,
      sandbox,
      shareScope,
      missingShared: missing,
      containers,
      load: (token, loadOptions) => prewarmToken(RL, token, loadOptions),
      render: (element, renderOptions = {}) =>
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
        }),
      collectCss: async () => {
        await sandbox.waitForPending();
        const links = [...sandbox.cssLinks];
        return { links, text: await inlineCss(links, fetchImpl || sandbox.fetchImpl) };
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
