const { tryRequire } = require('../utils');

// 宿主必须注入的共享依赖白名单，保证远程 chunk 与宿主共用同一份 React / antd
const DEFAULT_SHARED_PACKAGES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'react-router-dom',
  'antd',
  '@ant-design/icons',
  'dayjs',
  'axios',
  '@kne/react-fetch',
  '@kne/react-intl',
  '@kne/remote-loader',
  '@kne/global-context',
  '@kne/responsive-utils',
  '@kne/local-storage',
  '@kne/use-ref-callback',
  '@kne/use-resize',
  '@kne/ensure-slash',
  'react-compiler-runtime'
];

// 远程 shared 模块按 ES 模块读取 default 导出；宿主若为 CJS 函数导出（如 @kne/use-ref-callback@0.1.x），
// 补一个 default 自引用即可兼容，且不改 __esModule，避免影响 r.n() 的 CJS interop
const ensureDefaultExport = mod => {
  if (mod && (typeof mod === 'function' || typeof mod === 'object') && mod.default === undefined) {
    try {
      mod.default = mod;
    } catch (e) {}
  }
  return mod;
};

// shared 支持数组（在默认白名单上追加）或对象（{ 包名: 版本号 } 覆盖）
const createShareScope = (hostRequire, { shared } = {}) => {
  const packages = new Set(DEFAULT_SHARED_PACKAGES);
  const overrides = {};
  if (Array.isArray(shared)) {
    shared.forEach(pkg => packages.add(pkg));
  } else if (shared && typeof shared === 'object') {
    Object.keys(shared).forEach(pkg => {
      packages.add(pkg);
      if (typeof shared[pkg] === 'string') overrides[pkg] = shared[pkg];
    });
  }

  const shareScope = { default: {} };
  const loaded = [];
  const missing = [];

  for (const pkg of packages) {
    const mod = ensureDefaultExport(tryRequire(hostRequire, pkg));
    let version = overrides[pkg];
    if (!version) {
      const pkgJson = tryRequire(hostRequire, `${pkg}/package.json`) || tryRequire(hostRequire, `${pkg.split('/')[0]}/package.json`);
      version = pkgJson && pkgJson.version;
    }
    if (!mod || !version) {
      missing.push(pkg);
      continue;
    }
    shareScope.default[pkg] = {
      [version]: {
        get: () => () => mod,
        loaded: 1,
        from: 'host_ssr'
      }
    };
    loaded.push(pkg);
  }

  return { shareScope, loaded, missing };
};

module.exports = { DEFAULT_SHARED_PACKAGES, createShareScope };
