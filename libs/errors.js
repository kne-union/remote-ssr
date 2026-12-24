const ERROR_CODES = {
  INVALID_OPTIONS: 'INVALID_OPTIONS',
  REMOTE_ENTRY_FETCH_FAILED: 'REMOTE_ENTRY_FETCH_FAILED',
  CHUNK_LOAD_TIMEOUT: 'CHUNK_LOAD_TIMEOUT',
  SHARE_SCOPE_MISSING: 'SHARE_SCOPE_MISSING',
  CONTAINER_INIT_FAILED: 'CONTAINER_INIT_FAILED',
  MODULE_NOT_FOUND: 'MODULE_NOT_FOUND',
  PREWARM_ROUND_LIMIT: 'PREWARM_ROUND_LIMIT',
  DOM_RENDER_REQUIRED: 'DOM_RENDER_REQUIRED',
  CSS_COLLECT_FAILED: 'CSS_COLLECT_FAILED'
};

class RemoteSsrError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'RemoteSsrError';
    this.code = code;
    this.details = details;
  }
}

module.exports = { ERROR_CODES, RemoteSsrError };
