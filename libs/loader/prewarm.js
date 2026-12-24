const { ERROR_CODES, RemoteSsrError } = require('../errors');
const { getCacheKey } = require('../utils');

// renderToString 不执行 useEffect，所以必须在渲染前把模块写进 useLoader 读取的 cache
const prewarmToken = async (RL, token, options = {}) => {
  const key = getCacheKey(token, options);
  if (RL.cache.has(key)) return RL.cache.get(key);

  let mod;
  try {
    const result = await RL.loadModule(token, options);
    mod = result && result.default;
  } catch (e) {
    throw new RemoteSsrError(ERROR_CODES.MODULE_NOT_FOUND, `加载远程模块失败: ${token} (${e.message})`, {
      token,
      cause: e
    });
  }
  if (!mod) {
    throw new RemoteSsrError(ERROR_CODES.MODULE_NOT_FOUND, `远程模块导出为空: ${token}`, { token });
  }
  // 与 useLoader 内部行为保持一致：先执行 moduleMounted 再写 cache
  if (typeof mod.moduleMounted === 'function') {
    await mod.moduleMounted({ token, module: mod });
  }
  RL.cache.set(key, mod);
  return mod;
};

// 包装 cache.has / cache.get，收集渲染期间 useLoader 请求的 token（用于多轮发现嵌套远程组件）
const instrumentCache = (RL, onMiss) => {
  const cache = RL.cache;
  const origHas = cache.has.bind(cache);
  const origGet = cache.get.bind(cache);
  const report = key => {
    const token = String(key).split('::')[0];
    if (token) onMiss(token);
  };
  cache.has = key => {
    const hit = origHas(key);
    if (!hit) report(key);
    return hit;
  };
  cache.get = key => {
    const value = origGet(key);
    if (value === undefined) report(key);
    return value;
  };
  return () => {
    cache.has = origHas;
    cache.get = origGet;
  };
};

module.exports = { prewarmToken, instrumentCache };
