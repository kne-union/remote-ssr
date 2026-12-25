const { escapeHtml } = require('../utils');

const RESET_CSS = 'html,body{margin:0;padding:0}';

// 静态快照的 JS 布局判定已由 viewportWidth 固定（见 installLayoutShim）。
// 若输出 HTML 在窄预览面板中打开，@container 的窄屏断点仍会按真实容器宽度命中，
// 出现「JS 桌面 + CSS 移动端」错配：卡片 padding 从 32px 降到 16px、部分内容区 padding 被清零。
// 桌面快照时把小于 viewportWidth 的容器 max-width 断点锁定为不可能命中，保证与 JS 判定一致。
const normalizeCssForViewport = (css, viewportWidth = 1280, lockContainerQueries = true) => {
  if (!css || !lockContainerQueries || !(viewportWidth >= 768)) return css || '';
  return css.replace(/@container\s+([^{]*?)\(\s*max-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)/g, (match, prefix, maxWidth) => {
    return Number(maxWidth) < viewportWidth ? `@container ${prefix}(min-width: 99999px)` : match;
  });
};

// 把 RenderResult 拼成完整静态 HTML 文档
const createDocument = (
  result = {},
  {
    title = '',
    lang = 'zh-CN',
    inlineCss = true,
    meta = {},
    bodyId = 'root',
    bodyClass,
    viewportWidth = result.viewportWidth || 1280,
    lockContainerQueries = true,
    reset = true
  } = {}
) => {
  const metaTags = Object.entries(meta)
    .map(([name, content]) => `<meta name="${escapeHtml(name)}" content="${escapeHtml(content)}" />`)
    .join('');
  const linkTags = inlineCss && !result.inlineRemoteCss ? (result.remoteCssLinks || []).map(url => `<link rel="stylesheet" href="${escapeHtml(url)}" />`).join('') : '';
  const css = normalizeCssForViewport(result.css, viewportWidth, lockContainerQueries);
  const styleTag = [reset ? `<style>${RESET_CSS}</style>` : '', css ? `<style>${css}</style>` : ''].join('');
  const titleTag = title ? `<title>${escapeHtml(title)}</title>` : '';
  const bodyClassAttr = bodyClass || result.bodyClassName || '';
  // 未内联时远程 CSS 用 <link> 输出，须排在内联 cssinjs 之后，否则 antd reset 仍会盖掉模块 padding。
  return `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8" />${titleTag}${metaTags}${styleTag}${linkTags}</head><body${bodyClassAttr ? ` class="${escapeHtml(bodyClassAttr)}"` : ''}><div id="${escapeHtml(bodyId)}">${result.html || ''}</div></body></html>`;
};

module.exports = { createDocument, normalizeCssForViewport };
