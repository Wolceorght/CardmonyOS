import { fitIllustration } from './illustrationBounds.js';

export const STANDARD_ILLUSTRATION_SIZE = 512;
export const STANDARD_ILLUSTRATION_PPI = 72;

// 由 backup/illustration-mask/*.png（540x670）精确提取的各卡型正方形裁剪蒙版坐标
export const ILLUSTRATION_MASK_RECTS = {
  minion: { x: 104, y: 78, size: 332 },
  spell: { x: 114, y: 96, size: 308 },
  weapon: { x: 134, y: 107, size: 275 },
  location: { x: 93, y: 41, size: 356 },
  hero: { x: 143, y: 100, size: 254 },
  power: { x: 182, y: 141, size: 175 }
};

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUInt32BE(buf, offset, value) {
  buf[offset] = (value >>> 24) & 0xff;
  buf[offset + 1] = (value >>> 16) & 0xff;
  buf[offset + 2] = (value >>> 8) & 0xff;
  buf[offset + 3] = value & 0xff;
}

function readUInt32BE(buf, offset) {
  return (
    ((buf[offset] << 24) |
      (buf[offset + 1] << 16) |
      (buf[offset + 2] << 8) |
      buf[offset + 3]) >>> 0
  );
}

function createPhysChunk(ppi = STANDARD_ILLUSTRATION_PPI) {
  const ppm = Math.round(ppi / 0.0254); // 72 PPI -> 2835 pixels/meter
  const chunk = new Uint8Array(21);
  writeUInt32BE(chunk, 0, 9);
  chunk[4] = 0x70; // p
  chunk[5] = 0x48; // H
  chunk[6] = 0x59; // Y
  chunk[7] = 0x73; // s
  writeUInt32BE(chunk, 8, ppm);
  writeUInt32BE(chunk, 12, ppm);
  chunk[16] = 1; // unit: meter
  const crc = crc32(chunk.subarray(4, 17));
  writeUInt32BE(chunk, 17, crc);
  return chunk;
}

// 在 PNG 的 IHDR 后写入/替换标准 pHYs 块，保证 72 PPI 元数据
export function injectPngPpi(pngBytes, ppi = STANDARD_ILLUSTRATION_PPI) {
  if (!pngBytes || pngBytes.length < 33) return pngBytes;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (pngBytes[i] !== sig[i]) return pngBytes;
  }

  const physChunk = createPhysChunk(ppi);
  const parts = [pngBytes.subarray(0, 8)];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= pngBytes.length) {
    const length = readUInt32BE(pngBytes, offset);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > pngBytes.length) break;

    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );

    if (type === 'pHYs') {
      if (!inserted) {
        parts.push(physChunk);
        inserted = true;
      }
    } else {
      parts.push(pngBytes.subarray(offset, chunkEnd));
      if (type === 'IHDR' && !inserted) {
        parts.push(physChunk);
        inserted = true;
      }
    }
    offset = chunkEnd;
  }

  const totalLen = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

export function sanitizeFileName(rawName) {
  let clean = String(rawName || '').trim();
  // 替换非法文件名字符，并去除 ASCII 控制字符
  clean = clean.replace(/[<>:"/\\|?*]/g, '_');
  clean = Array.from(clean)
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('')
    .replace(/\.+$/, '')
    .trim();
  return clean || '未命名卡牌';
}

export function dedupeFileNames(baseNames) {
  const counts = new Map();
  return baseNames.map((raw) => {
    const base = sanitizeFileName(raw);
    const key = base.toLowerCase();
    const seen = counts.get(key) || 0;
    counts.set(key, seen + 1);
    return seen === 0 ? `${base}.png` : `${base}_${seen + 1}.png`;
  });
}

function getDosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

// 零依赖标准 ZIP 打包（STORE 模式 + UTF-8 位标志 0x0800，完整支持中文文件名）
export function buildZipBytes(entries) {
  const encoder = new TextEncoder();
  const { dosDate, dosTime } = getDosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // local file header signature
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression method: STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // central file header signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // compression method: STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true); // relative offset of local header
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralDirSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // end of central dir signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralDirSize + eocd.length;
  const zipBytes = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    zipBytes.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    zipBytes.set(part, pos);
    pos += part.length;
  }
  zipBytes.set(eocd, pos);
  return zipBytes;
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

// 直接从原始高清插画 Blob 变换裁剪至 512x512 透明背景 PNG（72 PPI），不经过 540x670 缩略再放大
export async function renderStandardIllustrationPng(record) {
  if (!record || !record.illustrationBlob) {
    throw new Error('该历史记录没有插画');
  }
  const img = await loadImageFromBlob(record.illustrationBlob);
  const cardType = record.cardData?.chosen?.type || 'minion';
  const maskRect = ILLUSTRATION_MASK_RECTS[cardType] || ILLUSTRATION_MASK_RECTS.minion;

  const transform = record.illustrationTransform || fitIllustration(img.naturalWidth, img.naturalHeight, cardType);
  const scaleFactor = STANDARD_ILLUSTRATION_SIZE / maskRect.size;

  const canvas = document.createElement('canvas');
  canvas.width = STANDARD_ILLUSTRATION_SIZE;
  canvas.height = STANDARD_ILLUSTRATION_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, STANDARD_ILLUSTRATION_SIZE, STANDARD_ILLUSTRATION_SIZE);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.save();
  ctx.translate(
    (transform.offsetX - maskRect.x) * scaleFactor,
    (transform.offsetY - maskRect.y) * scaleFactor
  );
  ctx.scale(transform.scale * scaleFactor, transform.scale * scaleFactor);
  ctx.drawImage(img, 0, 0);
  ctx.restore();

  const rawBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!rawBlob) {
    throw new Error('PNG 编码失败');
  }
  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  return injectPngPpi(rawBytes, STANDARD_ILLUSTRATION_PPI);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.style.display = 'none';
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportStandardIllustrations(records) {
  const validRecords = (records || []).filter((item) => item && item.illustrationBlob);
  if (validRecords.length === 0) {
    return { exportedCount: 0, mode: 'none' };
  }

  if (validRecords.length === 1) {
    const rec = validRecords[0];
    const pngBytes = await renderStandardIllustrationPng(rec);
    const filename = `${sanitizeFileName(rec.cardData?.name)}.png`;
    triggerDownload(new Blob([pngBytes], { type: 'image/png' }), filename);
    return { exportedCount: 1, mode: 'single', filename };
  }

  const fileNames = dedupeFileNames(validRecords.map((rec) => rec.cardData?.name));
  const entries = [];
  for (let i = 0; i < validRecords.length; i++) {
    const pngBytes = await renderStandardIllustrationPng(validRecords[i]);
    entries.push({ name: fileNames[i], data: pngBytes });
  }

  const zipBytes = buildZipBytes(entries);
  const zipFilename = 'CardmonyOS-illustrations.zip';
  triggerDownload(new Blob([zipBytes], { type: 'application/zip' }), zipFilename);
  return { exportedCount: entries.length, mode: 'zip', filename: zipFilename };
}
