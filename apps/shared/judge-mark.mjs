/**
 * 全站統一的 ○／✕ 判定 SVG 圖示（空心圓與交叉，同 viewBox、同 4..20 幾何範圍、同線寬）。
 */
export function judgeMarkSvg(ok, size = 20) {
  const tone = ok ? "ok" : "retry";
  const shape = ok
    ? '<circle cx="12" cy="12" r="8"/>'
    : '<path d="M4 4L20 20M20 4L4 20"/>';
  return `<svg class="judge-mark judge-mark--${tone}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">${shape}</svg>`;
}
