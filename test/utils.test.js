const assert = require('assert');
const { stableStringify, getCacheKey, normalizeContainerName, resolveBaseUrl, createHostRequire } = require('../index');
const { createShareScope } = require('../libs/runtime/shareScope');
const { ERROR_CODES, RemoteSsrError } = require('../libs/errors');
const { createThemeCss, parseColor } = require('../libs/render/theme');

const HOST_ROOT = '/Users/linzhipeng/Documents/Github/ai-interview-flowup';

describe('utils 与 shareScope', () => {
  it('stableStringify 对键排序，与 remote-loader 缓存 key 一致', () => {
    assert.strictEqual(stableStringify({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
    assert.strictEqual(getCacheKey('components-core:Content', {}), 'components-core:Content::{}');
    assert.strictEqual(getCacheKey('components-core:Content'), 'components-core:Content::{}');
  });

  it('normalizeContainerName 推导 Webpack 5 容器全局名', () => {
    assert.strictEqual(normalizeContainerName('components-core', '0.7.20'), 'components_core_0_7_20');
  });

  it('resolveBaseUrl 按 preset 模板解析 remoteEntry 目录', () => {
    const preset = {
      remotes: {
        'components-core': {
          url: 'https://cdn.leapin-ai.com',
          tpl: '{{url}}/components/@kne-components/{{remote}}/{{version}}/build',
          remote: 'components-core',
          defaultVersion: '0.7.20'
        }
      }
    };
    assert.strictEqual(resolveBaseUrl(preset), 'https://cdn.leapin-ai.com/components/@kne-components/components-core/0.7.20/build/');
    assert.strictEqual(resolveBaseUrl(preset, 'http://localhost:3000/build'), 'http://localhost:3000/build/');
  });

  it('createShareScope 注入宿主 React 与 remote-loader 单例', () => {
    const hostRequire = createHostRequire(HOST_ROOT);
    const { shareScope, loaded, missing } = createShareScope(hostRequire);
    assert.ok(loaded.includes('react'));
    assert.ok(loaded.includes('@kne/remote-loader'));
    assert.ok(shareScope.default.react);
    const version = Object.keys(shareScope.default.react)[0];
    assert.strictEqual(shareScope.default.react[version].get()(), hostRequire('react'));
    assert.strictEqual(shareScope.default.react[version].loaded, 1);
    assert.ok(!missing.includes('react') && !missing.includes('@kne/remote-loader'), '核心单例不应缺失');
  });

  it('RemoteSsrError 携带错误码', () => {
    const err = new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'bad');
    assert.strictEqual(err.code, 'INVALID_OPTIONS');
    assert.ok(err instanceof Error);
  });

  it('createThemeCss 生成与 components-core:Global 一致的主题变量', () => {
    const css = createThemeCss({ bodyClassName: 'style_container__k-uRt__7ERcT' });
    assert.ok(css.startsWith('.style_container__k-uRt__7ERcT{'));
    assert.ok(css.includes('--primary-color:#4096ff;'));
    assert.ok(css.includes('--primary-color-red:64;--primary-color-green:150;--primary-color-blue:255;'));
    assert.ok(css.includes('--primary-color-06:rgb(244, 249, 255);'));
    assert.ok(css.includes('--primary-color-1:rgb(236, 245, 255);'));
    assert.ok(css.includes('--primary-color-10:rgb(64, 150, 255)'));

    const custom = createThemeCss({ bodyClassName: 'container', themeToken: { colorPrimary: '#f00' } });
    assert.ok(custom.includes('--primary-color:#f00;'));
    assert.ok(custom.includes('--primary-color-10:rgb(255, 0, 0)'));
    assert.deepStrictEqual(parseColor('rgb(64, 150, 255)'), [64, 150, 255]);
    assert.strictEqual(createThemeCss({ bodyClassName: '' }), '');
    assert.strictEqual(createThemeCss({ bodyClassName: 'container', themeToken: null }), '');
  });
});
