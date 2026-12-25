# remote-ssr

### 描述

纯 Node 环境加载浏览器版远程组件并输出静态 HTML 与 CSS 的 SSR 渲染器

### 关键词

ssr, module-federation, remote-loader

### 安装

```shell
npm i --save @kne/remote-ssr
```

### 概述

#### @kne/remote-ssr

纯 Node 环境加载浏览器版远程组件并输出静态 HTML 与 CSS 的 SSR 渲染器。基于 jsdom + vm 执行 CDN 上的 `remoteEntry.js`，复用 `@kne/remote-loader` 原包完成 token 解析与缓存预热，宿主注入 React / antd 单例，无需修改远程组件、无需启动无头浏览器。

单进程复用一个 Runtime。远程 JS / CSS 默认写入系统临时目录，跨进程可继续命中。需要并发时用 `createPool` 拉起常驻子进程，每个 worker 持有自己的热 Runtime。


### 示例

### API

#### @kne/remote-ssr API

在纯 Node 进程里加载浏览器版 Webpack 5 Module Federation 远程组件，复用 `@kne/remote-loader` 预热 token，并输出静态 HTML 与 CSS。渲染过程不改远程组件，也不启动浏览器。

jsdom 和 `global.window` 是进程级资源，所以一个进程只保留一个 Runtime。同一进程里重复调用 `createRuntime` 会返回已有实例；preset、缓存目录等配置不一致时会抛错。并发渲染请用 `createPool`。

###### 快速开始

```js
const { createRuntime, renderRemote, createDocument } = require('@kne/remote-ssr');

const runtime = await createRuntime({
  hostRoot: process.cwd(),
  preset: {
    remotes: {
      'components-core': {
        url: 'https://cdn.leapin-ai.com',
        tpl: '{{url}}/components/@kne-components/{{remote}}/{{version}}/build',
        remote: 'components-core',
        defaultVersion: '0.7.20'
      }
    }
  }
});

const result = await renderRemote({
  runtime,
  token: 'components-core:Content',
  props: { list: [{ label: '标题', content: 'SSR 静态内容' }] }
});
const html = createDocument(result, { title: '报告' });
runtime.dispose();
```

报告类组件如果在 `useEffect` 里才写出正文或图表，需要 `renderMode: 'effects'`。

###### 远程资源缓存

`createRuntime` 默认开启磁盘缓存。下载远程 JS / CSS 前先查本地文件，命中则直接读取；未命中才请求网络，成功后再写入缓存。同一进程内还有一份内存缓存，热渲染不会重复读盘或重新下载。

| 行为 | 规则 |
|-----|----|
| 默认目录 | `path.join(os.tmpdir(), 'kne-remote-ssr')` |
| 关闭缓存 | `cache: false` |
| 自定义目录 | 传入 `cacheDir`；`cache: false` 时忽略 |
| 缓存键 | URL 的 sha1，文件名为 `{hash}.txt` |
| 失效 | CDN 文件名带内容 hash 时，URL 变化会重新下载 |

`createPool` 的各个 worker 不共享内存，但可以共用同一个 `cacheDir`。

###### createRuntime(options)

初始化 jsdom + vm 沙箱、shareScope 与 preset，加载并初始化 remoteEntry。进程内配置相同则返回同一实例。

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| preset | 与 `@kne/remote-loader.preset` 同结构，至少一个 remote 含 url 与 tpl | object | 必填 |
| hostRoot | 宿主项目根，用于解析 react / antd / `@kne/remote-loader` 等 peer 单例 | string | process.cwd() |
| shared | 注入 shareScope 的额外包名数组，或 `{ 包名: 版本号 }` 覆盖 | string[] \| object | 内置白名单 |
| fetchImpl | 自定义资源下载器，便于代理、延迟模拟或离线测试 | function | global.fetch |
| cache | 是否把远程 JS / CSS 写入磁盘缓存 | boolean | true |
| cacheDir | 磁盘缓存目录；`cache: false` 时忽略 | string | `os.tmpdir()/kne-remote-ssr` |
| timeoutMs | 单个 chunk 下载超时（毫秒） | number | 15000 |
| maxPrewarmRounds | 嵌套 token 发现的最大预热轮数 | number | 3 |
| baseUrl | 覆盖由 preset 推导的 remoteEntry 所在目录 | string | 由 preset 推导 |
| entryUrl | 覆盖 remoteEntry 完整地址 | string | `${baseUrl}remoteEntry.js` |
| entryFileName | 覆盖 remoteEntry 文件名 | string | remoteEntry.js |
| themeToken | 主题变量：按 `bodyClassName` 作用域生成 `--primary-color` 及 1–10 阶色，同时透传给 antd `ConfigProvider` 的 `theme.token`；传 `null` 关闭 | object \| null | `{ colorPrimary: '#4096ff' }` |
| locale | antd 语言包：语言包名、locale 对象或 `null` 关闭；透传给 antd `ConfigProvider.locale` | string \| object \| null | `'zh_CN'` |
| viewportWidth | 沙箱视口宽度。低于 768 会触发报告类组件的移动端紧凑 padding。`createDocument` 会据此锁定 CSS `@container` 窄屏断点 | number | `1280` |
| viewportHeight | 沙箱视口高度，用于 `window.innerHeight` | number | `900` |
| pixelRatio | 写入 `window.devicePixelRatio`。PNG 模式下 ECharts 按该倍率绘制；SVG 模式默认 `1` | number | PNG 为 `2`，SVG 为 `1` |
| canvasFormat | `svg` 在检测到 `window.echarts` 时改用 SVG renderer 并关闭动画；`png` 输出 base64 PNG `<img>` | `'png' \| 'svg'` | `'svg'` |

关闭磁盘缓存：

```js
const runtime = await createRuntime({ hostRoot, preset, cache: false });
```

###### createPool({ size, runtimeOptions })

启动常驻子进程池。每个 worker 调用一次 `createRuntime(runtimeOptions)`，之后复用该 Runtime 渲染。适合批量导出报告。

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| size | worker 数量 | number | `Math.min(4, CPU 数)`，至少 1 |
| runtimeOptions | 传给每个 worker 的 `createRuntime` 参数，必须包含 `preset` | object | 必填 |

返回值：

| 属性名 | 说明 | 类型 |
|-----|----|-----|
| size | 实际 worker 数量 | number |
| renderRemote(options) | 把渲染任务派给 worker。参数与单进程 `renderRemote` 相同，但不传 `runtime` | function |
| close() | 关闭全部 worker | function |

调度规则：优先把任务交给空闲且已渲染过同一 token 的 worker；没有这样的 worker 时，占用一个尚未绑定 token 的空闲 worker。已经绑定其他 token 的 worker 不会热切换，避免丢掉已执行模块的 CSS。

```js
const { createPool, createDocument } = require('@kne/remote-ssr');

const pool = await createPool({
  size: 4,
  runtimeOptions: { hostRoot, preset, themeToken: { colorPrimary: '#0A47C2' } }
});

const result = await pool.renderRemote({
  token: 'ai-interview-flowup:InterviewReport',
  props: { data, language: 'zh-CN' },
  renderMode: 'effects'
});
const html = createDocument(result, { title: '面试报告' });
await pool.close();
```

###### Runtime 实例

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| load(token, options) | 加载并返回组件，自动执行 `moduleMounted` 并写入 remote-loader 的 cache | function | - |
| render(element, renderOptions) | 渲染 React 元素并汇总 CSS | function | - |
| collectCss() | 返回 `{ links, text }`，收集本次运行的远程 CSS | function | - |
| getContainer(remote, version) | 获取已初始化的 Webpack container | function | - |
| dispose() | 恢复 Node 全局对象、关闭 jsdom 并清空单例 | function | - |
| React / RL / sandbox / shareScope | 宿主 React、`@kne/remote-loader` 实例、沙箱、共享作用域 | object | - |
| missingShared / containers / preset / options | 缺失的可选共享包、容器缓存、配置快照 | object | - |

同一进程内的 `renderRemote` 会串行执行。热渲染会重置页面，并按 token 恢复该组件上次收集到的远程 CSS。

###### Runtime.render(element, renderOptions)

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| hostCss | 宿主 CSS Modules 文本，排在最前注入 | string | '' |
| prewarm | 额外预热的 token 列表，元素为 token 字符串或 `{ token, options }` | array | [] |
| maxPrewarmRounds | 覆盖创建 runtime 时的预热轮数 | number | 继承 runtime |
| inlineRemoteCss | 是否拉取并内联远程 `<link>` CSS | boolean | true |
| fetchImpl | 覆盖远程 CSS 下载器 | function | sandbox.fetchText |
| renderMode | `string` 走 `renderToString`；`effects` 在 jsdom 中用 `createRoot` 挂载，并等待 `useEffect`、异步脚本和图表写完 DOM | string | string |
| themeToken | 覆盖 `createRuntime` 的主题变量；传 `null` 关闭 | object \| null | 继承 runtime |
| locale | 覆盖 `createRuntime` 的 antd 语言包；传 `null` 关闭 | string \| object \| null | 继承 runtime |
| cssKey | 本次渲染的 CSS 快照键。`renderRemote` 默认使用 token | string | token |

`effects` 模式会等到远程脚本请求结束、DOM 稳定后再取 HTML。某个静态资源变慢时，渲染会继续等待该请求，而不是在页面暂时不再变化时提前结束。每个 Runtime 的第一轮 effects 渲染会保留更长的稳定等待，后续热渲染在 DOM 安静后结束。

###### renderRemote(options)

按 token 加载远程组件并渲染，等价于 `load` + `createElement` + `runtime.render`。

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| runtime | `createRuntime` 返回的实例。`createPool().renderRemote` 不需要传 | Runtime | 单进程必填 |
| token | 远程模块标记，如 `components-core:Content` | string | 必填 |
| props | 传给远程组件的 props；`string` 模式下 `useEffect` 不执行，副作用数据须由此传入 | object | {} |
| options | 传给 `loadModule` 的覆盖配置 | object | {} |
| 其他字段 | 透传给 `Runtime.render` 的 renderOptions | - | - |

###### RenderResult

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| html | 静态 HTML：`string` 模式来自 `renderToString`，`effects` 模式来自 jsdom 挂载后的 `innerHTML` | string | - |
| css | 按「宿主 CSS → 主题变量 → head 动态样式 → cssinjs → 远程 CSS」合并，保证远程 CSS Modules 能覆盖 antd reset | string | - |
| bodyClassName | 沙箱 `document.body.className`，`createDocument` 会自动带回 `<body>` | string | - |
| hostCss | 宿主 CSS Modules 文本 | string | - |
| remoteCssLinks | 沙箱收集到的远程 CSS URL | string[] | - |
| cssinjsCss | `@ant-design/cssinjs` `extractStyle(cache, true)` 结果 | string | - |
| remoteCssText | 已内联的远程 CSS 文本 | string | - |
| inlineRemoteCss | 本次是否内联远程 CSS | boolean | - |
| viewportWidth | 本次渲染使用的视口宽度 | number | `1280` |
| stats | `{ durationMs, chunksLoaded, prewarmRounds, remoteCssCount, chartImages }` | object | - |
| warnings | 预热轮数超限等非致命告警 | string[] | - |

###### createDocument(result, options)

把 `RenderResult` 拼成完整静态 HTML 文档。

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| title | 页面标题 | string | '' |
| lang | html lang 属性 | string | zh-CN |
| inlineCss | `false` 时不输出远程 CSS 的 `<link>` 标签 | boolean | true |
| meta | 额外 `<meta name content>` 键值对 | object | {} |
| bodyId | 包裹 HTML 的容器 id | string | root |
| bodyClass | 覆盖 `<body class>`，默认取 `result.bodyClassName` | string | result.bodyClassName |
| viewportWidth | 桌面布局基准宽度；≥768 时锁定 CSS 中小于该宽度的 `@container (max-width: Npx)` 断点 | number | result.viewportWidth |
| lockContainerQueries | 是否按 `viewportWidth` 锁定 CSS 容器断点 | boolean | true |
| reset | 是否注入 `html,body{margin:0;padding:0}` | boolean | true |

###### 辅助导出

| 属性名 | 说明 | 类型 | 默认值 |
|-----|----|----|-----|
| inlineCss(urls, fetchImpl) | 按 URL 顺序拉取并拼接远程 CSS。`fetchImpl` 也可以直接返回字符串 | function | - |
| collectHostCss({ buildDir }) | 读取 `build/static/css/*.css` 并合并 | function | - |
| getRuntime() / resetRuntime() | 获取当前单例 / 销毁并清空单例 | function | - |
| createPool({ size, runtimeOptions }) | 启动常驻子进程池 | function | size 默认最多 4 |
| stableStringify(value) | 与 remote-loader 一致的稳定序列化 | function | - |
| getCacheKey(token, options) | 生成 `${token}::${stableStringify(options \|\| {})}` | function | - |
| normalizeContainerName(remote, version) | 推导 Webpack 5 容器全局名 | function | - |
| createHostRequire(hostRoot) | 创建宿主根目录下的 require | function | - |
| resolveBaseUrl(preset, baseUrl?) | 从 preset 模板推导 remoteEntry 目录 | function | - |
| ERROR_CODES / RemoteSsrError | 错误码常量与带 `code` 属性的错误类 | object / class | - |

###### 错误码

| 错误码 | 触发条件 | 建议处理 |
|-----|----|----|
| INVALID_OPTIONS | 缺少 preset.remotes、无法推导 baseUrl、pool 缺少 runtimeOptions，或进程内 Runtime 配置冲突 | 补齐配置；换 preset 前先 `dispose`，或改用 `createPool` |
| REMOTE_ENTRY_FETCH_FAILED | remoteEntry 或 chunk 下载失败 | 检查 CDN 地址与版本，可回退无头浏览器 |
| CHUNK_LOAD_TIMEOUT | chunk 下载超过 timeoutMs | 调大 timeoutMs；确认磁盘缓存目录可写 |
| SHARE_SCOPE_MISSING | 宿主未提供 react / remote-loader 等必需依赖 | 在宿主安装 peer 依赖并通过 shared 补齐 |
| CONTAINER_INIT_FAILED | `container.init` 抛错 | 核对 shareScope.default 层级与 React 版本 |
| MODULE_NOT_FOUND | 远程模块加载失败或导出为空 | 核对 token 与远程发版内容 |
| PREWARM_ROUND_LIMIT | 达到最大预热轮数仍有未命中 token（仅告警） | 调大 maxPrewarmRounds 或显式传 prewarm |
| DOM_RENDER_REQUIRED | 渲染阶段依赖真实 DOM 或浏览器副作用 | 改用 `renderMode: 'effects'`，或该 token 回退无头浏览器 |
| CSS_COLLECT_FAILED | 远程 CSS 拉取失败 | 检查 CSS URL 可达性或改 `inlineRemoteCss: false` |

###### 完整示例：LiveComponent + TablePage

`components-thirdparty:LiveComponentView` 的内容在 `useEffect` 中编译渲染，需 `renderMode: 'effects'`。LiveComponent 运行环境只内置 `React` / `Antd` / `props` / `scope`，筛选项组件类须通过 `scope` 引入 `components-core:Filter`：

```js
const { createRuntime, renderRemote, createDocument, createHostRequire } = require('@kne/remote-ssr');
const { encode } = createHostRequire(hostRoot)('plantuml-encoder');

const definition = {
  content: `<TablePage
    renderType="TableView"
    search={{ name: 'keyword', label: '关键词' }}
    filter={{ list: [
      { type: ReactFilter.fields.SuperSelectFilterItem, props: { name: 'department', label: '部门', single: true, options: props.departments } }
    ] }}
    tab={{ name: 'position', label: '岗位', list: props.positions }}
    pagination={{ open: true, pageSize: 5, showSizeChanger: true, showQuickJumper: true }}
    loader={({ data }) => Promise.resolve({ pageData: props.rows, totalCount: props.rows.length })}
    columns={[{ name: 'name', title: '姓名' }, { name: 'department', title: '部门' }]}
  />`,
  props: {
    departments: { type: 'object', defaultValue: JSON.stringify([{ label: '技术研发部', value: '技术研发部' }]) },
    positions: { type: 'object', defaultValue: JSON.stringify([{ label: '工程师', value: '工程师' }]) },
    rows: { type: 'array', defaultValue: JSON.stringify([{ name: '张伟', department: '技术研发部' }]) }
  },
  scope: {
    TablePage: 'components-core:TablePage',
    ReactFilter: 'components-core:Filter'
  }
};

const runtime = await createRuntime({ hostRoot, preset });
const result = await renderRemote({
  runtime,
  token: 'components-thirdparty:LiveComponentView',
  props: { content: encode(JSON.stringify(definition)) },
  renderMode: 'effects'
});
const html = createDocument(result, { title: '员工列表' });
runtime.dispose();
```

可运行范例见 `test/fixtures/live-component.js` 与 `test/live-component.test.js`。

###### 限制

- 单进程只持有一个 Runtime。不同 preset 或缓存配置需要先 `dispose`，或改用 `createPool` 分进程。
- `string` 模式不执行 `useEffect`。`effects` 模式会执行 effect，但仍没有真实浏览器的交互事件和完整布局测量；依赖真实宽度的表格建议使用 `renderType="TableView"`。
- 宿主需安装 `react`、`react-dom`、`@kne/remote-loader`、`@ant-design/cssinjs`。本包从 `hostRoot` 解析这些依赖，避免 React 双份。
- 磁盘缓存按 URL 保存文本。如果 CDN 在同一 URL 上覆盖文件，需要更换 `cacheDir` 或删除对应缓存文件。
