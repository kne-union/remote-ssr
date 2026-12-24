const { escapeHtml } = require('../utils');

// 把 RenderResult 拼成完整静态 HTML 文档
const createDocument = (result = {}, { title = '', lang = 'zh-CN', inlineCss = true, meta = {}, bodyId = 'root', bodyClass } = {}) => {
  const metaTags = Object.entries(meta)
    .map(([name, content]) => `<meta name="${escapeHtml(name)}" content="${escapeHtml(content)}" />`)
    .join('');
  const linkTags = inlineCss && !result.inlineRemoteCss ? (result.remoteCssLinks || []).map(url => `<link rel="stylesheet" href="${escapeHtml(url)}" />`).join('') : '';
  const styleTag = result.css ? `<style>${result.css}</style>` : '';
  const titleTag = title ? `<title>${escapeHtml(title)}</title>` : '';
  const bodyClassAttr = bodyClass || result.bodyClassName || '';
  return `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8" />${titleTag}${metaTags}${linkTags}${styleTag}</head><body${bodyClassAttr ? ` class="${escapeHtml(bodyClassAttr)}"` : ''}><div id="${escapeHtml(bodyId)}">${result.html || ''}</div></body></html>`;
};

module.exports = { createDocument };
