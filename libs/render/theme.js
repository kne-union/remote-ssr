// 生成与 components-core:Global（#component-core-theme）一致的主题色变量。
// 变量必须挂在 document.body 的设计 token 作用域类上，不能写 :root：
// 远程 CSS 的 var(--primary-color) 依赖 body 上的宿主变量，:root 中的 var() 会在声明处求值而失效。
const DEFAULT_COLOR_PRIMARY = '#4096ff';
const DEFAULT_THEME_TOKEN = { colorPrimary: DEFAULT_COLOR_PRIMARY };

const parseColor = input => {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  const rgb = value.match(/^rgb\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)\s*\)$/i);
  if (rgb) return rgb.slice(1).map(Number);
  const hex = value.startsWith('#') ? value.slice(1) : '';
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map(ch => ch + ch)
          .join('')
      : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16));
};

// 与 tinycolor.mix(primary, #ffffff, 1 - ratio) 相同的线性混白结果
const mixWhite = (rgb, ratio) => `rgb(${rgb.map(channel => Math.round(channel * ratio + 255 * (1 - ratio))).join(', ')})`;

const createThemeCss = ({ bodyClassName = '', themeToken = DEFAULT_THEME_TOKEN } = {}) => {
  const classNames = String(bodyClassName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!classNames.length || !themeToken) return '';
  const colorPrimary = themeToken.colorPrimary || DEFAULT_COLOR_PRIMARY;
  const rgb = parseColor(colorPrimary);
  if (!rgb) return '';

  const selector = classNames.map(name => `.${name.replace(/[+/=]/g, ch => `\\${ch}`)}`).join('');
  const vars = [`--primary-color:${colorPrimary}`, `--primary-color-red:${rgb[0]}`, `--primary-color-green:${rgb[1]}`, `--primary-color-blue:${rgb[2]}`, `--primary-color-06:${mixWhite(rgb, 0.06)}`];
  for (let i = 1; i <= 10; i++) {
    vars.push(`--primary-color-${i}:${mixWhite(rgb, i / 10)}`);
  }
  return `${selector}{${vars.join(';')}}`;
};

module.exports = { createThemeCss, DEFAULT_COLOR_PRIMARY, DEFAULT_THEME_TOKEN, parseColor };
