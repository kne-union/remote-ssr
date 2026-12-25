// 两种报告 × 不同 mock，批量输出静态 HTML，统计耗时 / 内存 / CPU。
// 运行：
//   env -u NODE_OPTIONS node test/benchmark/batch-reports.js --count=100 --label=baseline
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRuntime, createPool, renderRemote, resetRuntime, createDocument } = require('../..');

const HOST_ROOT = process.env.REMOTE_SSR_HOST_ROOT || '/Users/linzhipeng/Documents/Github/ai-interview-flowup';
const MOCK_DIR = path.join(HOST_ROOT, 'src/mockPreset');
const OUT_ROOT = path.join(__dirname, '../output');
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

const argValue = (name, fallback) => {
  const hit = process.argv.find(arg => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const COUNT = Math.max(1, Number(argValue('count', '100')) || 100);
const LABEL = argValue('label', 'baseline');
const CONCURRENCY = Math.max(1, Number(argValue('concurrency', '1')) || 1);
const POOL_SIZE = Math.max(0, Number(argValue('pool', '0')) || 0);
const WRITE_HTML = argValue('write', '1') !== '0';
const SAMPLE_MS = 500;

const percentile = (values, p) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
};

const varyMock = (source, index, caseName) => {
  const data = structuredClone(source);
  const seq = String(index + 1).padStart(4, '0');
  data.name = `${data.name || 'candidate'}-${seq}`;
  data.application_id = `${data.application_id || 'app'}-${seq}`;
  data.project_name = `${data.project_name || caseName}-${seq}`;
  if (data.clientUser && typeof data.clientUser === 'object') {
    data.clientUser = { ...data.clientUser, name: `${data.clientUser.name || data.name}-${seq}` };
  }
  if (typeof data.total_score === 'number') {
    data.total_score = Math.max(0, Math.min(100, data.total_score + ((index % 7) - 3)));
  }
  if (typeof data.match_rate === 'number') {
    data.match_rate = Math.max(0, Math.min(100, data.match_rate + ((index % 5) - 2)));
  }
  return data;
};

const resolveOnlineConfig = async () => {
  const html = await (await fetch(ENTRY_PAGE)).text();
  const publicUrl = (html.match(/window\.runtimePublicUrl\s*=\s*'([^']+)'/) || [])[1];
  const cdnHost = (html.match(/window\.runtimeEnv\["cdnHost"\]\s*=\s*"([^"]+)"/) || [])[1];
  if (!publicUrl || !cdnHost) {
    throw new Error('无法从线上入口页解析 runtimePublicUrl / cdnHost');
  }
  const entryCode = await (await fetch(`${publicUrl}/remoteEntry.js`)).text();
  const containerName = (entryCode.match(/^var\s+([a-zA-Z0-9_]+);/) || [])[1] || '';
  const version = (containerName.match(/_(\d+)_(\d+)_(\d+)$/) || []).slice(1).join('.');
  if (!version) {
    throw new Error(`无法从线上 remoteEntry 容器名解析版本: ${containerName}`);
  }
  return { publicUrl, cdnHost, version, containerName };
};

const buildPreset = ({ publicUrl, cdnHost, version }) => {
  const registry = { url: cdnHost, tpl: '{{url}}/components/@kne-components/{{remote}}/{{version}}/build' };
  return {
    remotes: {
      'ai-interview-flowup': {
        remote: 'ai-interview-flowup',
        url: publicUrl,
        tpl: '{{url}}',
        defaultVersion: version
      },
      'components-core': { ...registry, remote: 'components-core', defaultVersion: '0.7.20' },
      'components-thirdparty': { ...registry, remote: 'components-thirdparty', defaultVersion: '0.1.82' },
      'components-iconfont': { ...registry, remote: 'components-iconfont', defaultVersion: '0.3.3' },
      'components-admin': { ...registry, remote: 'components-admin', defaultVersion: '1.1.184' },
      'components-file-manager': { ...registry, remote: 'components-file-manager', defaultVersion: '0.1.21' }
    }
  };
};

const readProcessTree = pids => {
  const ids = pids.filter(Boolean);
  if (!ids.length) return { rssMB: 0, cpuPercent: 0 };
  try {
    const out = execFileSync('ps', ['-o', 'rss=,pcpu=', '-p', ids.join(',')], { encoding: 'utf8' });
    return out
      .trim()
      .split('\n')
      .filter(Boolean)
      .reduce(
        (acc, line) => {
          const [rss, cpu] = line.trim().split(/\s+/);
          acc.rssMB += Number(rss) / 1024;
          acc.cpuPercent += Number(cpu);
          return acc;
        },
        { rssMB: 0, cpuPercent: 0 }
      );
  } catch (e) {
    const mem = process.memoryUsage();
    return { rssMB: mem.rss / 1024 / 1024, cpuPercent: 0 };
  }
};

const createSampler = getPids => {
  const samples = [];
  let lastCpu = process.cpuUsage();
  let lastAt = process.hrtime.bigint();
  const timer = setInterval(() => {
    const nowCpu = process.cpuUsage();
    const nowAt = process.hrtime.bigint();
    const elapsedMs = Number(nowAt - lastAt) / 1e6;
    const usedMs = (nowCpu.user - lastCpu.user + nowCpu.system - lastCpu.system) / 1000;
    const mem = process.memoryUsage();
    const tree = readProcessTree(getPids());
    samples.push({
      t: Date.now(),
      rssMB: tree.rssMB || mem.rss / 1024 / 1024,
      heapUsedMB: mem.heapUsed / 1024 / 1024,
      cpuPercent: tree.cpuPercent || (elapsedMs > 0 ? (usedMs / elapsedMs) * 100 : 0)
    });
    lastCpu = nowCpu;
    lastAt = nowAt;
  }, SAMPLE_MS);
  timer.unref();
  return {
    samples,
    stop() {
      clearInterval(timer);
    }
  };
};

const summarizeSamples = samples => {
  const rss = samples.map(item => item.rssMB);
  const heap = samples.map(item => item.heapUsedMB);
  const cpu = samples.map(item => item.cpuPercent);
  const avg = list => (list.length ? list.reduce((sum, n) => sum + n, 0) / list.length : 0);
  return {
    sampleCount: samples.length,
    peakRssMB: rss.length ? Math.max(...rss) : 0,
    avgRssMB: avg(rss),
    peakHeapUsedMB: heap.length ? Math.max(...heap) : 0,
    avgHeapUsedMB: avg(heap),
    peakCpuPercent: cpu.length ? Math.max(...cpu) : 0,
    avgCpuPercent: avg(cpu)
  };
};

const renderOne = async ({ runtime, pool, job, htmlDir }) => {
  const t0 = Date.now();
  const payload = {
    token: job.token,
    props: { data: job.data, language: 'zh-CN', hiddenTab: false },
    renderMode: 'effects'
  };
  const result = pool ? await pool.renderRemote(payload) : await renderRemote({ runtime, ...payload });
  const html = createDocument(result, { title: job.title });
  if (WRITE_HTML) {
    fs.writeFileSync(path.join(htmlDir, `${String(job.index + 1).padStart(4, '0')}-${job.caseName}.html`), html);
  }
  return {
    index: job.index,
    caseName: job.caseName,
    durationMs: Date.now() - t0,
    htmlBytes: Buffer.byteLength(html),
    cssBytes: Buffer.byteLength(result.css || ''),
    chartImages: result.stats.chartImages,
    chunksLoaded: result.stats.chunksLoaded,
    remoteCssCount: result.stats.remoteCssCount,
    renderDurationMs: result.stats.durationMs
  };
};

const main = async () => {
  const htmlDir = path.join(OUT_ROOT, `batch-${LABEL}`);
  fs.mkdirSync(htmlDir, { recursive: true });
  const online = await resolveOnlineConfig();
  const preset = buildPreset(online);
  const mocks = Object.fromEntries(CASES.map(item => [item.name, JSON.parse(fs.readFileSync(path.join(MOCK_DIR, item.mockFile), 'utf8'))]));

  const jobs = [];
  for (let i = 0; i < COUNT; i++) {
    const item = CASES[i % CASES.length];
    jobs.push({
      index: i,
      caseName: item.name,
      title: `${item.title} ${i + 1}`,
      token: item.token,
      data: varyMock(mocks[item.name], i, item.name)
    });
  }

  const runtimeOptions = {
    hostRoot: HOST_ROOT,
    preset,
    themeToken: THEME_TOKEN,
    locale: 'zh_CN',
    cache: process.env.REMOTE_SSR_CACHE === '0' ? false : undefined,
    cacheDir: process.env.REMOTE_SSR_CACHE_DIR || undefined
  };
  const childPids = [];
  const sampler = createSampler(() => [process.pid, ...childPids]);
  const started = Date.now();
  const cpuStart = process.cpuUsage();
  const runtimeStarted = Date.now();
  const pool = POOL_SIZE > 0 ? await createPool({ size: POOL_SIZE, runtimeOptions }) : null;
  const runtime = pool ? null : await createRuntime(runtimeOptions);
  if (pool) {
    // createPool 内部 worker pid 不对外暴露时，退回统计当前进程树
    try {
      const out = execFileSync('pgrep', ['-P', String(process.pid)], { encoding: 'utf8' });
      childPids.push(...out.trim().split('\n').filter(Boolean).map(Number));
    } catch (e) {}
  }
  const runtimeMs = Date.now() - runtimeStarted;

  const results = new Array(COUNT);
  let finished = 0;
  try {
    const workers = Array.from({ length: pool ? POOL_SIZE : CONCURRENCY }, async (_, workerIndex) => {
      for (let i = workerIndex; i < jobs.length; i += pool ? POOL_SIZE : CONCURRENCY) {
        const info = await renderOne({ runtime, pool, job: jobs[i], htmlDir });
        results[i] = info;
        finished += 1;
        if (finished % 10 === 0 || finished === 1 || finished === COUNT) {
          const tree = readProcessTree([process.pid, ...childPids]);
          console.log(
            JSON.stringify({
              progress: `${finished}/${COUNT}`,
              caseName: info.caseName,
              durationMs: info.durationMs,
              htmlKB: Math.round(info.htmlBytes / 1024),
              cssKB: Math.round(info.cssBytes / 1024),
              rssMB: Math.round(tree.rssMB),
              heapUsedMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
            })
          );
        }
      }
    });
    await Promise.all(workers);
  } finally {
    if (pool) await pool.close();
    else resetRuntime();
    sampler.stop();
  }

  const wallMs = Date.now() - started;
  const cpu = process.cpuUsage(cpuStart);
  const cpuMs = (cpu.user + cpu.system) / 1000;
  const durations = results.map(item => item.durationMs);
  const byCase = {};
  for (const item of CASES) {
    const rows = results.filter(row => row.caseName === item.name);
    const caseDurations = rows.map(row => row.durationMs);
    byCase[item.name] = {
      count: rows.length,
      totalMs: caseDurations.reduce((sum, n) => sum + n, 0),
      avgMs: caseDurations.length ? caseDurations.reduce((sum, n) => sum + n, 0) / caseDurations.length : 0,
      p50Ms: percentile(caseDurations, 50),
      p95Ms: percentile(caseDurations, 95),
      avgHtmlKB: rows.length ? rows.reduce((sum, row) => sum + row.htmlBytes, 0) / rows.length / 1024 : 0,
      avgCssKB: rows.length ? rows.reduce((sum, row) => sum + row.cssBytes, 0) / rows.length / 1024 : 0,
      firstCssKB: rows[0] ? rows[0].cssBytes / 1024 : 0,
      lastCssKB: rows.length ? rows[rows.length - 1].cssBytes / 1024 : 0
    };
  }

  const summary = {
    label: LABEL,
    version: require('../../package.json').version,
    count: COUNT,
    concurrency: pool ? POOL_SIZE : CONCURRENCY,
    poolSize: POOL_SIZE,
    writeHtml: WRITE_HTML,
    online,
    runtimeMs,
    wallMs,
    throughputPerMin: wallMs ? (COUNT / wallMs) * 60000 : 0,
    cpuMs,
    avgCpuPercent: wallMs ? (cpuMs / wallMs) * 100 : 0,
    cpuCount: os.cpus().length,
    memory: summarizeSamples(sampler.samples),
    latency: {
      avgMs: durations.reduce((sum, n) => sum + n, 0) / durations.length,
      p50Ms: percentile(durations, 50),
      p95Ms: percentile(durations, 95),
      minMs: Math.min(...durations),
      maxMs: Math.max(...durations)
    },
    byCase,
    first: results[0],
    last: results[results.length - 1]
  };

  const summaryFile = path.join(OUT_ROOT, `batch-${LABEL}.json`);
  fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
};

main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
