import { snapdom } from '@zumer/snapdom';

const fontDataUrlCache = new Map();
const fontInflightCache = new Map();
let indexedFontFaces = null;

function isWebKitOrIOS() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isSafariUA = /^((?!chrome|android).)*safari/i.test(ua);
  const isIOSUA = /iPad|iPhone|iPod/i.test(ua);
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return isSafariUA || isIOSUA || isIPadOS;
}

function normalizeFamily(raw) {
  return String(raw || '')
    .split(',')[0]
    .trim()
    .replace(/^['"]+|['"]+$/g, '');
}

function normalizeWeight(raw) {
  const s = String(raw || '400').trim().toLowerCase();
  if (s === 'normal') return '400';
  if (s === 'bold') return '700';
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? String(n) : '400';
}

function parseUnicodeRange(ur) {
  if (!ur) return [];
  const ranges = [];
  const parts = ur.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const m = part.match(/^U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f?]+))?$/i);
    if (!m) continue;
    const expand = (hex) => {
      if (!hex.includes('?')) return parseInt(hex, 16);
      return [
        parseInt(hex.replace(/\?/g, '0'), 16),
        parseInt(hex.replace(/\?/g, 'F'), 16)
      ];
    };
    const a = expand(m[1]);
    if (m[2]) {
      const b = expand(m[2]);
      const min = Array.isArray(a) ? a[0] : a;
      const max = Array.isArray(b) ? b[1] : b;
      ranges.push([Math.min(min, max), Math.max(min, max)]);
    } else if (Array.isArray(a)) {
      ranges.push([a[0], a[1]]);
    } else {
      ranges.push([a, a]);
    }
  }
  return ranges;
}

function rangesMatchCodepoints(ranges, codepoints) {
  if (!ranges.length) return true;
  for (const cp of codepoints) {
    for (let i = 0; i < ranges.length; i++) {
      if (cp >= ranges[i][0] && cp <= ranges[i][1]) {
        return true;
      }
    }
  }
  return false;
}

function extractFirstUrl(srcValue, baseHref) {
  const m = String(srcValue || '').match(/url\(\s*(['"]?)([^"')]+)\1\s*\)/i);
  if (!m || !m[2]) return null;
  const raw = m[2].trim();
  if (raw.startsWith('data:')) return raw;
  try {
    return new URL(raw, baseHref || location.href).href;
  } catch {
    return raw;
  }
}

function getIndexedFontFaces() {
  if (indexedFontFaces && indexedFontFaces.length > 0) {
    return indexedFontFaces;
  }
  const list = [];
  const seen = new Set();
  for (const sheet of document.styleSheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    const baseHref = sheet.href || location.href;
    for (const rule of rules) {
      if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
      const family = normalizeFamily(rule.style.getPropertyValue('font-family'));
      if (!family) continue;
      const weight = normalizeWeight(rule.style.getPropertyValue('font-weight'));
      const style = (rule.style.getPropertyValue('font-style') || 'normal').trim() || 'normal';
      const unicodeRange = (rule.style.getPropertyValue('unicode-range') || '').trim();
      const src = rule.style.getPropertyValue('src') || '';
      const url = extractFirstUrl(src, baseHref);
      if (!url) continue;

      const dedupeKey = `${family}|${weight}|${style}|${url}|${unicodeRange}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      list.push({
        family,
        weight,
        style,
        url,
        unicodeRange,
        ranges: parseUnicodeRange(unicodeRange)
      });
    }
  }
  if (list.length > 0) {
    indexedFontFaces = list;
  }
  return list;
}

function blobToFontDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (!raw.startsWith('data:')) {
        reject(new Error('Invalid font dataURL'));
        return;
      }
      resolve(raw.replace(/^data:[^;]*;/, 'data:font/woff2;'));
    };
    reader.onerror = () => reject(new Error('Failed to read font blob'));
    reader.readAsDataURL(blob);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function fetchSingleAttempt(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      credentials: 'same-origin',
      signal: controller.signal
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    return await blobToFontDataURL(blob);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFontDataURL(url) {
  if (url.startsWith('data:')) return url;
  if (fontDataUrlCache.has(url)) {
    return fontDataUrlCache.get(url);
  }
  if (fontInflightCache.has(url)) {
    return fontInflightCache.get(url);
  }

  const task = (async () => {
    const maxAttempts = 3;
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const dataUrl = await fetchSingleAttempt(url, 15000);
        fontDataUrlCache.set(url, dataUrl);
        return dataUrl;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts) {
          await sleep(300 * attempt);
        }
      }
    }
    throw lastError || new Error(`Failed to fetch font: ${url}`);
  })();

  fontInflightCache.set(url, task);
  try {
    return await task;
  } finally {
    fontInflightCache.delete(url);
  }
}

function collectCodepoints(text) {
  const set = new Set();
  for (const ch of String(text || '')) {
    set.add(ch.codePointAt(0));
  }
  return set;
}

// 并行拉取并永久缓存本次渲染所需的全部字体分片 Base64，规避 snapdom 串行 3 秒超时与缓存丢失
async function buildInlineFontsCSS(fontSpecs) {
  const allFaces = getIndexedFontFaces();
  const matchedFaces = [];
  const seenFaceKeys = new Set();

  for (const spec of fontSpecs) {
    if (!spec || !spec.text) continue;
    const targetFamily = normalizeFamily(spec.family);
    const targetWeight = normalizeWeight(spec.weight || '400');
    const codepoints = collectCodepoints(spec.text);
    if (codepoints.size === 0) continue;

    for (const face of allFaces) {
      if (face.family !== targetFamily || face.weight !== targetWeight) continue;
      if (!rangesMatchCodepoints(face.ranges, codepoints)) continue;
      const key = `${face.family}|${face.weight}|${face.url}`;
      if (seenFaceKeys.has(key)) continue;
      seenFaceKeys.add(key);
      matchedFaces.push(face);
    }
  }

  if (matchedFaces.length === 0) return '';

  const rules = await Promise.all(
    matchedFaces.map(async (face) => {
      try {
        const dataUrl = await fetchFontDataURL(face.url);
        const urPart = face.unicodeRange ? `unicode-range:${face.unicodeRange};` : '';
        return `@font-face{font-family:"${face.family}";font-style:${face.style};font-weight:${face.weight};src:url("${dataUrl}") format("woff2");${urPart}}`;
      } catch (err) {
        console.warn('[exportRasterizer] 字体分片内联失败:', face.url, err);
        return '';
      }
    })
  );

  return rules.filter(Boolean).join('');
}

function injectFontsIntoSvgDataUrl(rawDataUrl, fontsCSS) {
  if (!fontsCSS) return rawDataUrl;
  const prefix = 'data:image/svg+xml;charset=utf-8,';
  if (!rawDataUrl.startsWith(prefix)) return rawDataUrl;
  let svgString = decodeURIComponent(rawDataUrl.slice(prefix.length));

  // 单份注入到 <foreignObject> 的 <style> 顶部，避免重复 Base64 体积翻倍
  if (/(<foreignObject\b[^>]*>\s*<style\b[^>]*>)/i.test(svgString)) {
    svgString = svgString.replace(/(<foreignObject\b[^>]*>\s*<style\b[^>]*>)/i, `$1${fontsCSS}`);
  } else {
    svgString = svgString.replace(/(<svg\b[^>]*>)/i, `$1<style>${fontsCSS}</style>`);
  }

  return `${prefix}${encodeURIComponent(svgString)}`;
}

function loadImage(src, mountParent = null) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.loading = 'eager';
    img.decoding = 'sync';
    if (mountParent) {
      mountParent.appendChild(img);
    }
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function pixelsEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// Safari / iOS WebKit 的 SVGImage 会在首次绘制时才异步解码内嵌的 Base64 WOFF2 分片；
// 通过离屏真实尺寸挂载 + 多次重绘像素稳定校验，确保所有分片解码完成后再输出 Canvas。
async function svgDataUrlToCanvas(svgDataUrl, width, height, hasEmbeddedFonts) {
  const webkit = isWebKitOrIOS();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const ctx = canvas.getContext('2d', { willReadFrequently: webkit });

  let tempSlot = null;
  try {
    if (webkit) {
      tempSlot = document.createElement('div');
      tempSlot.setAttribute('aria-hidden', 'true');
      tempSlot.style.cssText = `position:fixed;left:-99999px;top:0;width:${canvas.width}px;height:${canvas.height}px;overflow:hidden;opacity:0.001;pointer-events:none;`;
      document.body.appendChild(tempSlot);
    }
    const img = await loadImage(svgDataUrl, tempSlot);
    if (img.decode) {
      await img.decode().catch(() => {});
    }

    if (!webkit || !hasEmbeddedFonts) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    }

    // 第 0 次绘制：触发 WebKit SVGImage 解码全部内嵌 Base64 字体分片
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let prevPixels = new Uint32Array(
      ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer
    );

    let changedAtLeastOnce = false;
    const maxPasses = 8;
    for (let pass = 1; pass <= maxPasses; pass++) {
      await nextFrame();
      await sleep(pass === 1 ? 120 : 80);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const currPixels = new Uint32Array(
        ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer
      );
      const same = pixelsEqual(prevPixels, currPixels);
      if (!same) {
        changedAtLeastOnce = true;
      } else if (changedAtLeastOnce || pass >= 2) {
        break;
      }
      prevPixels = currPixels;
    }

    return canvas;
  } finally {
    if (tempSlot && tempSlot.parentNode) {
      tempSlot.parentNode.removeChild(tempSlot);
    }
  }
}

export async function rasterizeNodeWithFonts(node, { width, height, fontSpecs = [] }) {
  const [rawSvgUrl, fontsCSS] = await Promise.all([
    snapdom.toRaw(node, {
      width,
      height,
      dpr: 1,
      cache: 'soft',
      embedFonts: false
    }),
    buildInlineFontsCSS(fontSpecs)
  ]);

  const finalSvgUrl = injectFontsIntoSvgDataUrl(rawSvgUrl, fontsCSS);
  return await svgDataUrlToCanvas(finalSvgUrl, width, height, Boolean(fontsCSS));
}
