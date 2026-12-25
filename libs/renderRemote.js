const { ERROR_CODES, RemoteSsrError } = require('./errors');

const renderRemote = async ({ runtime, token, props = {}, options = {}, ...renderOptions }) => {
  if (!runtime || !token) {
    throw new RemoteSsrError(ERROR_CODES.INVALID_OPTIONS, 'renderRemote 需要 runtime 与 token');
  }
  const cssKey = renderOptions.cssKey || token;
  const run = async () => {
    if (typeof runtime.beginRender === 'function') await runtime.beginRender(cssKey);
    const mod = await runtime.load(token, options);
    return runtime.render(runtime.React.createElement(mod, props), { ...renderOptions, cssKey });
  };
  return typeof runtime.exclusive === 'function' ? runtime.exclusive(run) : run();
};

module.exports = { renderRemote };
