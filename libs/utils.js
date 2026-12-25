const os = require('os');
const path = require('path');
const { createRequire } = require('module');

// 与 @kne/remote-loader 内部 getCacheKey 保持一致：key 为 `${token}::${stableStringify(options || {})}`
const stableStringify = value => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => stableStringify(item === undefined ? null : item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter(key => value[key] !== undefined)
    .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
};

const getCacheKey = (token, options) => `${token}::${stableStringify(options || {})}`;

// Webpack 5 container 全局名：连字符与点号替换为下划线
const normalizeContainerName = (remote, version) => `${remote}_${version}`.replace(/[^a-zA-Z0-9_]/g, '_');

const createHostRequire = hostRoot => createRequire(path.join(hostRoot, 'package.json'));

const tryRequire = (hostRequire, pkg) => {
  try {
    return hostRequire(pkg);
  } catch (e) {
    return null;
  }
};

const ensureSlash = url => (url.endsWith('/') ? url : `${url}/`);

// 从 preset 推导 remoteEntry 所在目录，作为 jsdom 的 baseUrl
const resolveBaseUrl = (preset, explicitBaseUrl) => {
  if (explicitBaseUrl) return ensureSlash(explicitBaseUrl);
  const remotes = (preset && preset.remotes) || {};
  const config = Object.values(remotes).find(item => item && item.url && item.tpl);
  if (!config) return null;
  const url = config.tpl
    .replace(/\{\{url\}\}/g, config.url.replace(/\/$/, ''))
    .replace(/\{\{remote\}\}/g, config.remote || '')
    .replace(/\{\{version\}\}/g, config.defaultVersion || '');
  return ensureSlash(url);
};

// 磁盘缓存默认写入系统临时目录；cache === false 关闭。传入 cacheDir 时覆盖默认目录
const resolveCacheDir = (options = {}) => {
  if (options.cache === false) return null;
  if (typeof options.cacheDir === 'string' && options.cacheDir) return options.cacheDir;
  return path.join(os.tmpdir(), 'kne-remote-ssr');
};

const escapeHtml = value =>
  String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

module.exports = {
  stableStringify,
  getCacheKey,
  normalizeContainerName,
  createHostRequire,
  tryRequire,
  ensureSlash,
  resolveBaseUrl,
  resolveCacheDir,
  escapeHtml
};
