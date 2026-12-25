const assert = require('assert');
const os = require('os');
const path = require('path');
const { stableStringify, getCacheKey, normalizeContainerName, resolveBaseUrl, createHostRequire } = require('../index');
const { resolveCacheDir } = require('../libs/utils');
const { createShareScope } = require('../libs/runtime/shareScope');
const { ERROR_CODES, RemoteSsrError } = require('../libs/errors');
const { createThemeCss, parseColor } = require('../libs/render/theme');
const { createDocument, normalizeCssForViewport } = require('../libs/render/document');
const { installLayoutShim } = require('../libs/runtime/layout');
const { installCanvasShim, inlineCanvasAsImages, installEchartsSvgRenderer, DEFAULT_PIXEL_RATIO, DEFAULT_SVG_PIXEL_RATIO } = require('../libs/runtime/canvas');
const { JSDOM } = require('jsdom');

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

  it('resolveCacheDir 默认写入临时目录，cache: false 关闭', () => {
    assert.strictEqual(resolveCacheDir(), path.join(os.tmpdir(), 'kne-remote-ssr'));
    assert.strictEqual(resolveCacheDir({ cache: true }), path.join(os.tmpdir(), 'kne-remote-ssr'));
    assert.strictEqual(resolveCacheDir({ cache: false, cacheDir: '/tmp/custom' }), null);
    assert.strictEqual(resolveCacheDir({ cacheDir: '/tmp/custom' }), '/tmp/custom');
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

  it('installLayoutShim 为 jsdom 提供桌面视口宽度，避免报告误判移动端', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="measure"></div></body></html>');
    const win = dom.window;
    const el = win.document.getElementById('measure');
    assert.strictEqual(el.getBoundingClientRect().width, 0, 'jsdom 默认宽度为 0');
    const restore = installLayoutShim(win, { viewportWidth: 1280 });
    assert.strictEqual(el.getBoundingClientRect().width, 1280);
    assert.strictEqual(win.innerWidth, 1280);
    el.style.width = '600px';
    el.style.height = '240px';
    assert.strictEqual(el.getBoundingClientRect().width, 600);
    assert.strictEqual(el.getBoundingClientRect().height, 240);
    restore();
    assert.strictEqual(el.getBoundingClientRect().width, 0);
    win.close();
  });

  it('canvasFormat=png 时把 devicePixelRatio 设为 2，并按 canvas 像素尺寸建 2x 画布', () => {
    const dom = new JSDOM('<!doctype html><html><body><canvas id="chart"></canvas></body></html>');
    const win = dom.window;
    assert.strictEqual(win.devicePixelRatio, 1, 'jsdom 默认像素比为 1');
    const restore = installCanvasShim(win, { canvasFormat: 'png' });
    assert.strictEqual(win.devicePixelRatio, DEFAULT_PIXEL_RATIO);
    const canvas = win.document.getElementById('chart');
    canvas.style.width = '200px';
    canvas.style.height = '100px';
    canvas.width = 400;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    assert.ok(ctx, '应返回 2d context');
    assert.strictEqual(canvas.__remoteSsrCanvas.width, 400);
    assert.strictEqual(canvas.__remoteSsrCanvas.height, 200);
    restore();
    assert.strictEqual(win.devicePixelRatio, 1);
    win.close();
  });

  it('默认 canvasFormat 为 svg，像素比为 1，并把 canvas 换成内联 SVG', () => {
    const dom = new JSDOM('<!doctype html><html><body><canvas id="chart"></canvas></body></html>');
    const win = dom.window;
    const restore = installCanvasShim(win);
    assert.strictEqual(win.devicePixelRatio, DEFAULT_SVG_PIXEL_RATIO);
    const canvas = win.document.getElementById('chart');
    canvas.style.width = '200px';
    canvas.style.height = '100px';
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d');
    assert.ok(ctx, '应返回 2d context');
    ctx.fillStyle = '#3366ff';
    ctx.fillRect(8, 8, 40, 20);
    assert.strictEqual(typeof canvas.__remoteSsrCanvas.getContent, 'function');
    const replaced = inlineCanvasAsImages(win.document);
    assert.strictEqual(replaced, 1);
    const svg = win.document.querySelector('svg');
    assert.ok(svg, '应替换为 svg');
    assert.strictEqual(win.document.querySelector('canvas'), null);
    assert.strictEqual(svg.getAttribute('style'), 'width: 200px; height: 100px;');
    assert.ok(svg.outerHTML.includes('<path') || svg.outerHTML.includes('<rect') || svg.outerHTML.includes('<text'), 'SVG 应包含绘制结果');
    assert.ok(!win.document.body.innerHTML.includes('data:image/png'), 'SVG 模式不应再写入 PNG base64');
    restore();
    win.close();
  });

  it('installEchartsSvgRenderer 把 init 切到 svg，并关闭动画', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const win = dom.window;
    const calls = [];
    win.echarts = {
      init(el, theme, opts) {
        calls.push(opts);
        return {
          setOption(option) {
            calls.push(option);
          }
        };
      }
    };
    const restore = installEchartsSvgRenderer(win);
    const chart = win.echarts.init({}, null, { renderer: 'canvas' });
    chart.setOption({ animation: true, series: [] });
    assert.strictEqual(calls[0].renderer, 'svg');
    assert.strictEqual(calls[1].animation, false);
    restore();
    win.close();
  });

  it('createDocument 在桌面视口下锁定窄屏 @container 断点并补 body reset', () => {
    const css = [
      '@container kne-responsive (max-width: 768px){.card{padding:16px}}',
      '@container kne-responsive (min-width: 1024px){.card{padding:32px}}'
    ].join('\n');
    const doc = createDocument({ html: '<p>hi</p>', css, bodyClassName: 'scope', viewportWidth: 1280 }, { title: 't' });
    assert.ok(doc.includes('html,body{margin:0;padding:0}'), '应补 body reset 消除默认 8px 白边');
    assert.ok(doc.includes('<body class="scope">'), '应带回 bodyClassName');
    assert.ok(doc.includes('@container kne-responsive (min-width: 99999px){.card{padding:16px}}'), '窄屏容器断点应被锁定');
    assert.ok(doc.includes('@container kne-responsive (min-width: 1024px){.card{padding:32px}}'), '桌面容器断点应保留');
    assert.strictEqual(normalizeCssForViewport(css, 600), css, '移动端视口保留原始断点');
    assert.strictEqual(normalizeCssForViewport(css, 1280, false), css, '关闭锁定时保留原始断点');
    assert.ok(!createDocument({ html: '<p>hi</p>' }, { reset: false }).includes('html,body{margin:0;padding:0}'));
  });

  it('createDocument 在未内联远程 CSS 时把 link 放在内联样式之后', () => {
    const doc = createDocument(
      {
        html: '<p>hi</p>',
        css: '.ant-flex{padding:0}',
        inlineRemoteCss: false,
        remoteCssLinks: ['https://cdn.example/remote.css']
      },
      { title: 't', reset: false }
    );
    const styleIdx = doc.indexOf('<style>');
    const linkIdx = doc.indexOf('<link rel="stylesheet"');
    assert.ok(styleIdx >= 0 && linkIdx > styleIdx, '远程 CSS link 应排在内联 cssinjs 之后');
  });
});
