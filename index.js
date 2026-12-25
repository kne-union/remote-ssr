const { createRuntime, getRuntime, resetRuntime } = require('./libs/createRuntime');
const { createPool } = require('./libs/createPool');
const { renderRemote } = require('./libs/renderRemote');
const { createDocument } = require('./libs/render/document');
const { inlineCss, collectHostCss } = require('./libs/render/css');
const { ERROR_CODES, RemoteSsrError } = require('./libs/errors');
const { stableStringify, getCacheKey, normalizeContainerName, createHostRequire, resolveBaseUrl } = require('./libs/utils');

module.exports = {
  createRuntime,
  getRuntime,
  resetRuntime,
  createPool,
  renderRemote,
  createDocument,
  inlineCss,
  collectHostCss,
  ERROR_CODES,
  RemoteSsrError,
  stableStringify,
  getCacheKey,
  normalizeContainerName,
  createHostRequire,
  resolveBaseUrl
};
