const { ERROR_CODES, RemoteSsrError } = require('../errors');
const { normalizeContainerName } = require('../utils');

// 在 vm 沙箱里 eval 浏览器版 remoteEntry.js，并按 Webpack 5 container 协议 init
const loadContainer = async ({ sandbox, remote, version, entryUrl, shareScope }) => {
  const { win, runInContext, fetchText } = sandbox;
  const name = normalizeContainerName(remote, version);
  const before = new Set(Object.keys(win));

  const code = await fetchText(entryUrl);
  sandbox.setCurrentEntry(entryUrl);
  runInContext(code, entryUrl);

  let container = win[name];
  if (!container || typeof container.init !== 'function') {
    // 命名规则不一致时，从 eval 前后 window 新增键里找 container 兜底
    const added = Object.keys(win).filter(key => !before.has(key));
    container = added.map(key => win[key]).find(item => item && typeof item.init === 'function' && typeof item.get === 'function');
  }
  if (!container) {
    throw new RemoteSsrError(ERROR_CODES.REMOTE_ENTRY_FETCH_FAILED, `remoteEntry 未注册容器: ${name}`, { entryUrl });
  }

  if (!container.__initialized) {
    try {
      // 关键：webpack 5 的 init 直接把入参作为 shareScope.default，不能传 shareScope 外层对象
      await container.init(shareScope.default);
      container.__initialized = true;
    } catch (e) {
      throw new RemoteSsrError(ERROR_CODES.CONTAINER_INIT_FAILED, `容器初始化失败: ${name} (${e.message})`, {
        entryUrl,
        cause: e
      });
    }
  }

  // 让 @kne/remote-loader 的 getOrLoadRemote 直接命中已初始化容器
  win[name] = container;
  return { container, containerName: name, entryUrl };
};

module.exports = { loadContainer };
