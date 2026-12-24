const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createRuntime, renderRemote, createDocument, resetRuntime, createHostRequire } = require('../index');
const { definition, scopedDefinition, tablePageFormInfoDefinition } = require('./fixtures/live-component');

const HOST_ROOT = process.env.REMOTE_SSR_HOST_ROOT || '/Users/linzhipeng/Documents/Github/ai-interview-flowup';
const CDN = process.env.REMOTE_SSR_CDN || 'https://cdn.leapin-ai.com';
const registry = {
  url: CDN,
  tpl: '{{url}}/components/@kne-components/{{remote}}/{{version}}/build'
};
const preset = {
  remotes: {
    'components-thirdparty': { ...registry, remote: 'components-thirdparty', defaultVersion: '0.1.82' },
    'components-core': { ...registry, remote: 'components-core', defaultVersion: '0.7.20' },
    'components-iconfont': { ...registry, remote: 'components-iconfont', defaultVersion: '0.3.3' }
  }
};

const encodeDefinition = def => {
  const { encode } = createHostRequire(HOST_ROOT)('plantuml-encoder');
  return encode(JSON.stringify(def));
};

describe('LiveComponent 格式组件 SSR 集成（components-thirdparty，纯 Node）', () => {
  let runtime;

  before(async () => {
    runtime = await createRuntime({ hostRoot: HOST_ROOT, preset });
  });

  after(() => {
    resetRuntime();
  });

  it('手写 LiveComponent 组件渲染为完整 HTML 与 CSS', async () => {
    const content = encodeDefinition(definition);
    const result = await renderRemote({
      runtime,
      token: 'components-thirdparty:LiveComponentView',
      props: { content },
      renderMode: 'effects'
    });

    assert.ok(result.html.includes('招聘进展汇总'), 'HTML 应包含组件 title');
    assert.ok(result.html.includes('LiveComponent 格式组件已在纯 Node 环境渲染'), 'HTML 应包含 Alert message');
    assert.ok(result.html.includes('无需浏览器进程，输出静态 HTML 与 CSS'), 'HTML 应包含 Alert description');
    assert.ok(result.html.includes('128'), 'HTML 应包含 number 类型 props 默认值');
    assert.ok(result.html.includes('>76<') && result.html.includes('>.5<'), 'HTML 应包含 number 类型 props 默认值（antd Statistic 拆分整数与小数）');
    assert.ok(result.html.includes('简历筛选') && result.html.includes('待安排'), 'HTML 应包含 array 类型 props 渲染的表格行');
    assert.ok(result.css.length > 1000, '应提取到样式');

    const doc = createDocument(result, { title: 'LiveComponent SSR' });
    const out = path.join(__dirname, 'output', 'live-component.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, doc);
    console.log(`    HTML 已输出: ${out} (${Buffer.byteLength(doc)} bytes)`);
  });

  it('scope 引用远程模块的 LiveComponent 正常渲染', async () => {
    const content = encodeDefinition(scopedDefinition);
    const result = await renderRemote({
      runtime,
      token: 'components-thirdparty:LiveComponentView',
      props: { content },
      renderMode: 'effects'
    });

    assert.ok(result.html.includes('LiveComponent scope 远程模块渲染验证'), 'HTML 应包含组件 headline');
    assert.ok(result.html.includes('components-core:Content 由 scope 注入'), 'HTML 应包含 scope 远程模块渲染的内容');
  });

  it('TablePage + FormInfo 组件渲染为完整 HTML', async () => {
    const content = encodeDefinition(tablePageFormInfoDefinition);
    const result = await renderRemote({
      runtime,
      token: 'components-thirdparty:LiveComponentView',
      props: { content },
      renderMode: 'effects'
    });

    // FormInfo：分组标题、字段标签与表单默认值
    assert.ok(result.html.includes('员工信息'), 'HTML 应包含 FormInfo 分组标题');
    assert.ok(result.html.includes('姓名') && result.html.includes('部门'), 'HTML 应包含 FormInfo 字段标签');
    assert.ok(result.html.includes('value="张伟"'), 'HTML 应包含 FormInfo 字段默认值');
    assert.ok(result.html.includes('技术研发部'), 'HTML 应包含 Select 回显值');

    // TablePage：搜索框
    assert.ok(result.html.includes('placeholder="搜索姓名/岗位"'), 'HTML 应包含 TablePage search 搜索框');

    // TablePage：筛选栏（SuperSelectFilterItem 由 components-core:Filter 注入）
    assert.ok(result.html.includes('react-filter'), 'HTML 应包含 TablePage filter 筛选栏');
    assert.ok(result.html.includes('>部门<') && result.html.includes('>状态<') && result.html.includes('>学历<'), 'HTML 应包含筛选字段标签');

    // TablePage：Tabs 分类切换
    assert.ok(result.html.includes('ant-tabs') && result.html.includes('role="tab"'), 'HTML 应包含 TablePage tab 分类切换');
    assert.ok(result.html.includes('>全部<') && result.html.includes('>工程师<') && result.html.includes('>高级工程师<'), 'HTML 应包含 Tab 选项');
    assert.ok(result.html.includes('新增岗位'), 'HTML 应包含 tabProps.tabBarExtraContent');

    // TablePage：分页器（18 条数据，每页 5 条；默认 antd 中文 locale）
    assert.ok(result.html.includes('ant-pagination') && result.html.includes('共 18 条'), 'HTML 应包含 TablePage 分页器及总数');
    assert.ok(result.html.includes('ant-pagination-item-2'), 'HTML 应包含分页页码');
    assert.ok(result.html.includes('aria-label="上一页"') && result.html.includes('aria-label="下一页"'), '分页器应显示中文文案');
    assert.ok(result.html.includes('5 条/页') && result.html.includes('跳至') && result.html.includes('页'), '分页器条数与跳转应为中文');
    assert.ok(!result.html.includes('Previous Page') && !result.html.includes('5 / page'), '分页器不应出现 antd 默认英文文案');

    // TablePage：loader 异步返回的首页数据
    assert.ok(result.html.includes('张伟') && result.html.includes('陈静'), 'HTML 应包含 TablePage loader 返回的表格行');
    assert.ok(result.html.includes('岗位') && result.html.includes('学历'), 'HTML 应包含 TablePage 列标题');
    assert.ok(/style_container__/.test(result.bodyClassName), '应保留 components-core 注入的 body 设计 token 作用域类');
    assert.ok(result.css.includes('--bg-color-grey-1'), 'CSS 应包含表头背景色等设计 token');
    assert.ok(result.css.includes('--primary-color:#4096ff'), 'CSS 应包含默认主色变量');
    assert.ok(result.css.includes('--primary-color-10:rgb(64, 150, 255)'), 'CSS 应包含主色色阶变量');

    const doc = createDocument(result, { title: 'TablePage + FormInfo SSR' });
    assert.ok(doc.includes(`<body class="${result.bodyClassName}">`), '输出 HTML 的 body 应携带设计 token 作用域类');
    const out = path.join(__dirname, 'output', 'table-page-form-info.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, doc);
    console.log(`    HTML 已输出: ${out} (${Buffer.byteLength(doc)} bytes)`);
  });
});
