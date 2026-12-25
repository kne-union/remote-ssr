// 线上 ai-interview 基准：直接用 apply-v3 线上 CDN 暴露的 ai-interview-flowup 远程组件
// （InterviewReport / InventoryReport）+ 真实报告数据输出静态 HTML。
// 运行：env -u NODE_OPTIONS node test/benchmark/reports.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRuntime, renderRemote, resetRuntime, createDocument } = require('../..');

const HOST_ROOT = '/Users/linzhipeng/Documents/Github/ai-interview-flowup';
const MOCK_DIR = path.join(HOST_ROOT, 'src/mockPreset');
const OUT_DIR = path.join(__dirname, '../output');
const ENTRY_PAGE = 'https://apply-v3.leapin-ai.com/';
const THEME_TOKEN = { colorPrimary: '#0A47C2' };

const CASES = [
  {
    name: 'ai-interview-report',
    title: 'AI 面试报告',
    token: 'ai-interview-flowup:InterviewReport',
    mockFile: 'new-report.json'
  },
  {
    name: 'talent-review-report',
    title: '人才盘点报告',
    token: 'ai-interview-flowup:InventoryReport',
    mockFile: 'inventory-report.json'
  }
];

// 线上入口页注入 window.runtimePublicUrl（即 ai-interview-flowup 的 CDN 静态资源根）
const resolveOnlineConfig = async () => {
  const html = await (await fetch(ENTRY_PAGE)).text();
  const publicUrl = (html.match(/window\.runtimePublicUrl\s*=\s*'([^']+)'/) || [])[1];
  const cdnHost = (html.match(/window\.runtimeEnv\["cdnHost"\]\s*=\s*"([^"]+)"/) || [])[1];
  if (!publicUrl || !cdnHost) {
    throw new Error('无法从线上入口页解析 runtimePublicUrl / cdnHost');
  }
  const entryCode = await (await fetch(`${publicUrl}/remoteEntry.js`)).text();
  // 容器名即线上构建版本，如 ai_interview_flowup_0_1_341
  const containerName = (entryCode.match(/^var\s+([a-zA-Z0-9_]+);/) || [])[1] || '';
  const version = (containerName.match(/_(\d+)_(\d+)_(\d+)$/) || []).slice(1).join('.');
  if (!version) {
    throw new Error(`无法从线上 remoteEntry 容器名解析版本: ${containerName}`);
  }
  return { publicUrl, cdnHost, version, containerName };
};

const buildPreset = ({ publicUrl, cdnHost }) => {
  const registry = { url: cdnHost, tpl: '{{url}}/components/@kne-components/{{remote}}/{{version}}/build' };
  return {
    remotes: {
      // 主 remote 必须排第一，createRuntime 由它推导 jsdom baseUrl 与 remoteEntry
      'ai-interview-flowup': {
        remote: 'ai-interview-flowup',
        url: publicUrl,
        tpl: '{{url}}',
        defaultVersion: registry.version
      },
      'components-core': { ...registry, remote: 'components-core', defaultVersion: '0.7.20' },
      'components-thirdparty': { ...registry, remote: 'components-thirdparty', defaultVersion: '0.1.82' },
      'components-iconfont': { ...registry, remote: 'components-iconfont', defaultVersion: '0.3.3' },
      'components-admin': { ...registry, remote: 'components-admin', defaultVersion: '1.1.184' },
      'components-file-manager': { ...registry, remote: 'components-file-manager', defaultVersion: '0.1.21' }
    }
  };
};

const renderCase = async (item, online) => {
  const preset = buildPreset(online);
  preset.remotes['ai-interview-flowup'].defaultVersion = online.version;
  const data = JSON.parse(fs.readFileSync(path.join(MOCK_DIR, item.mockFile), 'utf8'));
  const t0 = Date.now();
  const runtime = await createRuntime({ hostRoot: HOST_ROOT, preset, themeToken: THEME_TOKEN, locale: 'zh_CN' });
  try {
    const result = await renderRemote({
      runtime,
      token: item.token,
      props: { data, language: process.env.REPORT_LANGUAGE || 'zh-CN', hiddenTab: false },
      renderMode: 'effects'
    });
    const html = createDocument(result, { title: item.title });
    const file = path.join(OUT_DIR, `${item.name}.html`);
    fs.writeFileSync(file, html);
    return {
      name: item.name,
      token: item.token,
      containerName: online.containerName,
      htmlKB: Math.round(Buffer.byteLength(html) / 1024),
      cssKB: Math.round(Buffer.byteLength(result.css) / 1024),
      durationMs: Date.now() - t0,
      chartImages: result.stats.chartImages,
      chunksLoaded: result.stats.chunksLoaded,
      remoteCssCount: result.stats.remoteCssCount
    };
  } finally {
    resetRuntime();
  }
};

const main = async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const online = await resolveOnlineConfig();
  console.log('online:', JSON.stringify(online));

  // 单进程只能持有一个 Runtime 单例，每个报告用独立子进程渲染
  const only = process.argv.find(arg => arg.startsWith('--case='));
  if (only) {
    const item = CASES.find(c => c.name === only.split('=')[1]);
    if (!item) throw new Error(`未知 case: ${only}`);
    const info = await renderCase(item, online);
    console.log(JSON.stringify(info));
    // 远程 ECharts chunk 可能注册常驻定时器，单 case 子进程渲染完主动退出
    process.exit(0);
  }

  const summary = [];
  for (const item of CASES) {
    const output = execFileSync(process.execPath, [__filename, `--case=${item.name}`], {
      env: { ...process.env, NODE_OPTIONS: '' },
      encoding: 'utf8'
    });
    const line = output.trim().split('\n').pop();
    summary.push(JSON.parse(line));
  }
  fs.writeFileSync(path.join(OUT_DIR, 'reports-benchmark.json'), JSON.stringify({ online, cases: summary }, null, 2));
  console.log(JSON.stringify({ online, cases: summary }, null, 2));
};

main().catch(e => {
  console.error(e);
  process.exit(1);
});
