const { createRuntime, renderRemote, resetRuntime } = require('..');

let runtimePromise = null;
let queue = Promise.resolve();

const reply = (id, payload) => {
  if (process.send) process.send({ id, ...payload });
};

const handle = async msg => {
  if (!msg || !msg.type) return;
  try {
    if (msg.type === 'init') {
      runtimePromise = createRuntime(msg.options || {});
      await runtimePromise;
      reply(msg.id, { ok: true });
      return;
    }
    if (msg.type === 'render') {
      const runtime = await runtimePromise;
      const result = await renderRemote({ runtime, ...(msg.payload || {}) });
      reply(msg.id, { ok: true, result });
      return;
    }
    if (msg.type === 'close') {
      resetRuntime();
      reply(msg.id, { ok: true });
      process.exit(0);
    }
  } catch (e) {
    reply(msg.id, {
      ok: false,
      error: {
        message: e && e.message,
        code: e && e.code,
        stack: e && e.stack
      }
    });
  }
};

process.on('message', msg => {
  queue = queue.then(() => handle(msg), () => handle(msg));
});
