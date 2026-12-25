const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { ERROR_CODES, RemoteSsrError } = require('./errors');

const defaultSize = () => Math.max(1, Math.min(4, (os.cpus() || []).length || 1));

const createPool = async ({ size = defaultSize(), runtimeOptions } = {}) => {
  if (!runtimeOptions || !runtimeOptions.preset) {
    throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'createPool 需要 runtimeOptions.preset');
  }
  const workerCount = Math.max(1, Number(size) || defaultSize());
  const workerFile = path.join(__dirname, 'poolWorker.js');
  const workers = [];
  let nextId = 1;
  let closed = false;
  let cursor = 0;

  const startWorker = () => {
    const child = fork(workerFile, [], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: process.env
    });
    const pending = new Map();
    child.on('message', msg => {
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.ok) waiter.resolve(msg.result);
      else {
        const err = new RemoteSsrError((msg.error && msg.error.code) || ERROR_CODES.DOM_RENDER_REQUIRED, (msg.error && msg.error.message) || 'pool worker 失败');
        waiter.reject(err);
      }
    });
    child.on('exit', code => {
      for (const waiter of pending.values()) {
        waiter.reject(new RemoteSsrError(ERROR_CODES.DOM_RENDER_REQUIRED, `pool worker 退出: ${code}`));
      }
      pending.clear();
    });
    const request = (type, payload) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        child.send({ id, type, ...payload });
      });
    return { child, request, pending };
  };

  for (let i = 0; i < workerCount; i++) workers.push(startWorker());
  await Promise.all(workers.map(worker => worker.request('init', { options: runtimeOptions })));

  const queues = workers.map(() => Promise.resolve());
  const workerToken = workers.map(() => '');
  const inflight = workers.map(() => 0);
  const leastLoaded = indexes => {
    let best = indexes[0];
    for (const index of indexes) {
      if (inflight[index] < inflight[best]) best = index;
    }
    return best;
  };
  const pickWorker = token => {
    const key = token || '';
    const idleOwned = [];
    const idleFree = [];
    const owned = [];
    const free = [];
    for (let i = 0; i < workers.length; i++) {
      if (workerToken[i] === key) {
        owned.push(i);
        if (!inflight[i]) idleOwned.push(i);
      } else if (!workerToken[i]) {
        free.push(i);
        if (!inflight[i]) idleFree.push(i);
      }
    }
    // 空闲 worker 可以承接已有 token；已绑定其他 token 的 worker 不热切换，避免丢掉已执行模块的 CSS。
    let index;
    if (idleOwned.length) index = idleOwned[cursor++ % idleOwned.length];
    else if (idleFree.length) index = idleFree[0];
    else if (owned.length) index = leastLoaded(owned);
    else if (free.length) index = free[0];
    else index = leastLoaded(workers.map((_, workerIndex) => workerIndex));
    if (!workerToken[index]) workerToken[index] = key;
    inflight[index] += 1;
    return index;
  };
  const renderRemote = payload => {
    if (closed) return Promise.reject(new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'pool 已关闭'));
    const index = pickWorker(payload && payload.token);
    const run = queues[index].then(() => workers[index].request('render', { payload }));
    queues[index] = run.then(
      () => {},
      () => {}
    );
    return run.finally(() => {
      inflight[index] -= 1;
    });
  };

  const close = async () => {
    if (closed) return;
    closed = true;
    await Promise.all(
      workers.map(async worker => {
        try {
          await worker.request('close', {});
        } catch (e) {
          worker.child.kill();
        }
      })
    );
  };

  return { size: workerCount, renderRemote, close };
};

module.exports = { createPool };
