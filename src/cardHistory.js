import { ref } from 'vue';

const DB_NAME = 'cardHistory';
const DB_VERSION = 1;
const STORE_NAME = 'cards';
export const MAX_HISTORY_RECORDS = 100;

export const historyVersion = ref(0);

let dbPromise = null;
let applyCardHandler = null;

export function registerApplyCardHandler(fn) {
  applyCardHandler = fn;
}

export async function applyHistoryCard(record) {
  if (typeof applyCardHandler === 'function') {
    await applyCardHandler(record);
    return true;
  }
  return false;
}

function openHistoryDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true
        });
        store.createIndex('savedAt', 'savedAt', { unique: false });
        store.createIndex('fingerprint', 'fingerprint', { unique: false });
      }
    };
    request.onsuccess = (event) => {
      resolve(event.target.result);
    };
    request.onerror = (event) => {
      dbPromise = null;
      reject(event.target.error);
    };
  });
  return dbPromise;
}

export async function hashBlob(blob) {
  if (!blob) return null;
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle && crypto.subtle.digest) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(hashBuffer);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  // 非安全上下文兜底哈希（FNV-1a 64-bit 双半段 + 字节长度）
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[bytes.length - 1 - i];
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${bytes.length}-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

function normalizeCardData(raw) {
  return {
    name: raw.name || '',
    cost: raw.cost || '',
    attack: raw.attack || '',
    health: raw.health || '',
    rune: {
      blood: raw.rune?.blood || '',
      frost: raw.rune?.frost || '',
      unholy: raw.rune?.unholy || ''
    },
    text: raw.text || '',
    race: raw.race || '',
    secondRace: raw.secondRace || '',
    isEnabled: {
      secondClass: Boolean(raw.isEnabled?.secondClass),
      multiClass: Boolean(raw.isEnabled?.multiClass),
      dragon: Boolean(raw.isEnabled?.dragon),
      secondRace: Boolean(raw.isEnabled?.secondRace),
      mini: Boolean(raw.isEnabled?.mini),
      multiTag: raw.isEnabled?.multiTag !== undefined ? Boolean(raw.isEnabled.multiTag) : true
    },
    chosen: {
      type: raw.chosen?.type || 'minion',
      class: raw.chosen?.class || 'neutral',
      secondClass: raw.chosen?.secondClass || 'dk',
      multiClass: raw.chosen?.multiClass || 'none',
      rarity: raw.chosen?.rarity || 'free',
      banner: raw.chosen?.banner || 'none',
      emblem: raw.chosen?.emblem ?? 'none'
    }
  };
}

function normalizeTransform(transform) {
  if (!transform) return null;
  return {
    offsetX: Math.round(transform.offsetX * 100) / 100,
    offsetY: Math.round(transform.offsetY * 100) / 100,
    scale: Math.round(transform.scale * 10000) / 10000
  };
}

function buildFingerprint(cardData, illustrationHash, illustrationTransform) {
  return JSON.stringify({
    cardData,
    illustration: illustrationHash
      ? { hash: illustrationHash, transform: illustrationTransform }
      : null
  });
}

export async function saveCardHistory({
  cardData,
  thumbnailBlob = null,
  illustrationBlob = null,
  illustrationName = '',
  illustrationHash = null,
  illustrationTransform = null
}) {
  const db = await openHistoryDB();
  const normalizedData = normalizeCardData(cardData);
  const resolvedHash = illustrationBlob
    ? (illustrationHash || await hashBlob(illustrationBlob))
    : null;
  const normalizedTransform = illustrationBlob ? normalizeTransform(illustrationTransform) : null;
  const fingerprint = buildFingerprint(normalizedData, resolvedHash, normalizedTransform);
  const now = Date.now();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getAllReq = store.getAll();

    let resultPayload = null;

    getAllReq.onsuccess = () => {
      const allRecords = getAllReq.result || [];
      const existing = allRecords.find((item) => item.fingerprint === fingerprint);

      if (existing) {
        const updated = {
          ...existing,
          savedAt: now,
          thumbnailBlob: thumbnailBlob || existing.thumbnailBlob,
          illustrationName: illustrationBlob ? (illustrationName || existing.illustrationName) : ''
        };
        store.put(updated);
        resultPayload = { status: 'updated', record: updated };
        return;
      }

      if (allRecords.length >= MAX_HISTORY_RECORDS) {
        const evictable = allRecords
          .filter((item) => !item.favorite)
          .sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));

        const needToDelete = allRecords.length - MAX_HISTORY_RECORDS + 1;
        if (evictable.length < needToDelete) {
          resultPayload = { status: 'full_favorites' };
          return;
        }
        for (let i = 0; i < needToDelete; i++) {
          store.delete(evictable[i].id);
        }
      }

      const newRecord = {
        fingerprint,
        cardData: normalizedData,
        thumbnailBlob,
        illustrationBlob: illustrationBlob || null,
        illustrationName: illustrationBlob ? (illustrationName || '已保存插画') : '',
        illustrationHash: resolvedHash,
        illustrationTransform: normalizedTransform,
        favorite: false,
        savedAt: now
      };
      const addReq = store.add(newRecord);
      addReq.onsuccess = (ev) => {
        resultPayload = {
          status: 'created',
          record: { ...newRecord, id: ev.target.result }
        };
      };
    };

    tx.oncomplete = () => {
      if (resultPayload && resultPayload.status !== 'full_favorites') {
        historyVersion.value++;
      }
      resolve(resultPayload);
    };

    tx.onerror = () => {
      reject(tx.error);
    };
  });
}

export async function listCardHistory() {
  const db = await openHistoryDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function toggleHistoryFavorite(id) {
  const db = await openHistoryDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);
    let updated = null;

    getReq.onsuccess = () => {
      const record = getReq.result;
      if (!record) return;
      updated = { ...record, favorite: !record.favorite };
      store.put(updated);
    };

    tx.oncomplete = () => {
      if (updated) {
        historyVersion.value++;
      }
      resolve(updated);
    };

    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteCardHistory(id) {
  const db = await openHistoryDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);

    tx.oncomplete = () => {
      historyVersion.value++;
      resolve(true);
    };

    tx.onerror = () => reject(tx.error);
  });
}
