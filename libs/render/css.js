const fs = require('fs');
const path = require('path');
const { ERROR_CODES, RemoteSsrError } = require('../errors');

// 按收集顺序内联远程 CSS（保持优先级稳定）
const inlineCss = async (urls = [], fetchImpl = global.fetch) => {
  if (!urls.length) return '';
  if (typeof fetchImpl !== 'function') {
    throw new RemoteSsrError(ERROR_CODES.CSS_COLLECT_FAILED, '内联远程 CSS 需要 fetchImpl');
  }
  try {
    const texts = await Promise.all(
      urls.map(async url => {
        const res = await fetchImpl(url);
        if (typeof res === 'string') return res;
        if (!res || !res.ok) throw new Error(`${res && res.status ? res.status : ''} ${url}`);
        return res.text();
      })
    );
    return texts.join('\n');
  } catch (e) {
    throw new RemoteSsrError(ERROR_CODES.CSS_COLLECT_FAILED, `远程 CSS 拉取失败: ${e.message}`, { cause: e });
  }
};

// 读取宿主 CRA 构建产物中的 CSS Modules，配合 exportOnlyLocals 保证类名一致
const collectHostCss = ({ buildDir } = {}) => {
  if (!buildDir) return '';
  const cssDir = path.join(buildDir, 'static', 'css');
  if (!fs.existsSync(cssDir)) return '';
  return fs
    .readdirSync(cssDir)
    .filter(file => file.endsWith('.css'))
    .sort()
    .map(file => fs.readFileSync(path.join(cssDir, file), 'utf8'))
    .join('\n');
};

module.exports = { inlineCss, collectHostCss };
