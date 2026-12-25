const assert = require('assert');
const { createRuntime, renderRemote, createDocument, getCacheKey, getRuntime, resetRuntime } = require('../index');

const HOST_ROOT = '/Users/linzhipeng/Documents/Github/ai-interview-flowup';
const CDN = process.env.REMOTE_SSR_CDN || 'https://cdn.leapin-ai.com';
const VERSION = process.env.REMOTE_SSR_VERSION || '0.7.20';

const preset = {
  remotes: {
    'components-core': {
      url: CDN,
      tpl: '{{url}}/components/@kne-components/{{remote}}/{{version}}/build',
      remote: 'components-core',
      defaultVersion: VERSION
    }
  }
};

describe('纯 Node SSR 集成（真实 CDN，无浏览器进程）', () => {
  let runtime;

  before(async () => {
    runtime = await createRuntime({ hostRoot: HOST_ROOT, preset });
  });

  after(() => {
    resetRuntime();
  });

  it('loadModule 命中 @kne/remote-loader 并预热 cache', async () => {
    const mod = await runtime.load('components-core:Content');
    assert.ok(mod);
    assert.strictEqual(runtime.RL.cache.has(getCacheKey('components-core:Content', {})), true);
  });

  it('renderRemote 输出真实 HTML、远程 CSS 与 cssinjs 样式', async () => {
    const result = await renderRemote({
      runtime,
      token: 'components-core:Content',
      props: { list: [{ label: '标题', content: 'SSR 静态内容' }] }
    });
    assert.ok(result.html.includes('标题'), 'HTML 应包含 props 中的标题');
    assert.ok(result.html.includes('SSR 静态内容'), 'HTML 应包含 props 中的正文');
    assert.ok(result.remoteCssLinks.length >= 1, '应收集到远程 CSS link');
    assert.ok(result.cssinjsCss.length > 1000, '应提取 antd cssinjs 样式');
    assert.ok(result.css.length >= result.cssinjsCss.length, '合并 CSS 应包含 cssinjs 样式');
    const cssinjsIdx = result.css.lastIndexOf(result.cssinjsCss);
    const remoteCssIdx = result.css.indexOf(result.remoteCssText);
    assert.ok(cssinjsIdx >= 0 && remoteCssIdx >= 0, '合并 CSS 应同时包含 cssinjs 与远程 CSS');
    assert.ok(cssinjsIdx < remoteCssIdx, '远程 CSS Modules 应排在 cssinjs 之后，避免 antd reset 覆盖模块 padding');

    const doc = createDocument(result, { title: '报告' });
    assert.ok(doc.startsWith('<!doctype html>'));
    assert.ok(doc.includes('<title>报告</title>'));
    assert.ok(doc.includes('<style>'));
    assert.ok(doc.includes('SSR 静态内容'));

    // 二次渲染为热路径，应远快于冷启动
    const t0 = Date.now();
    await renderRemote({
      runtime,
      token: 'components-core:Content',
      props: { list: [{ label: '标题', content: 'SSR 静态内容' }] }
    });
    console.log(`    热渲染耗时: ${Date.now() - t0}ms`);
    assert.ok(Date.now() - t0 < 1000, '热渲染应低于 1s');
  });

  it('createRuntime 幂等且 dispose 后恢复全局对象', () => {
    assert.strictEqual(getRuntime(), runtime);
    const savedWindow = global.window;
    runtime.dispose();
    assert.strictEqual(getRuntime(), null);
    assert.notStrictEqual(global.window, savedWindow);
  });
});
