<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  MAX_HISTORY_RECORDS,
  applyHistoryCard,
  historyVersion,
  listCardHistory,
  toggleHistoryFavorite
} from './cardHistory.js';

const isHistoryDisplaying = ref(false);
const isLoading = ref(false);
const loadError = ref('');
const records = ref([]);
const historyContainer = ref(null);
const thumbnailUrls = new Map();

const favoriteCount = computed(() => records.value.filter((item) => item.favorite).length);

function revokeAllThumbnails() {
  for (const url of thumbnailUrls.values()) {
    URL.revokeObjectURL(url);
  }
  thumbnailUrls.clear();
}

function getThumbnailUrl(record) {
  if (!record || !record.thumbnailBlob) return '';
  if (thumbnailUrls.has(record.id)) {
    return thumbnailUrls.get(record.id);
  }
  const url = URL.createObjectURL(record.thumbnailBlob);
  thumbnailUrls.set(record.id, url);
  return url;
}

async function loadHistory() {
  isLoading.value = true;
  loadError.value = '';
  try {
    const list = await listCardHistory();
    revokeAllThumbnails();
    records.value = list;
  } catch (err) {
    console.error('读取历史记录失败:', err);
    loadError.value = '无法读取本地历史记录，请检查浏览器是否禁用了 IndexedDB 或处于无痕模式';
  } finally {
    isLoading.value = false;
  }
}

function setPanelVisible(visible) {
  isHistoryDisplaying.value = visible;
  if (!historyContainer.value) return;
  if (visible) {
    historyContainer.value.style.maxHeight = '100dvh';
    document.body.style.overflow = 'hidden';
  } else {
    historyContainer.value.style.maxHeight = '0';
    document.body.style.overflow = 'auto';
  }
}

async function displayHistory() {
  const next = !isHistoryDisplaying.value;
  setPanelVisible(next);
  if (next) {
    await loadHistory();
  }
}

async function onApplyCard(record) {
  await applyHistoryCard(record);
  setPanelVisible(false);
}

async function onToggleFavorite(record) {
  try {
    const updated = await toggleHistoryFavorite(record.id);
    if (updated) {
      const idx = records.value.findIndex((item) => item.id === record.id);
      if (idx !== -1) {
        records.value[idx] = updated;
      }
    }
  } catch (err) {
    console.error('切换收藏状态失败:', err);
  }
}

function formatSavedTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return hhmm;
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hhmm}`;
  }
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

function handleKeydown(e) {
  if (e.key === 'Escape' && isHistoryDisplaying.value) {
    setPanelVisible(false);
  }
}

watch(historyVersion, () => {
  if (isHistoryDisplaying.value) {
    loadHistory();
  }
});

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown);
  revokeAllThumbnails();
});
</script>

<template>
  <div id="history-button-container">
    <div id="history-button-box">
      <span id="history-button" @click="displayHistory()">
        历史记录
      </span>
    </div>
  </div>

  <div id="history-container" ref="historyContainer">
    <div id="history-box">
      <div id="history-frame">
        <svg width="32" height="32" style="position: absolute; top: -16px; left: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="0" x2="32" y2="0" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="0" y1="0" x2="0" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
        <svg width="32" height="32" style="position: absolute; top: -16px; right: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="0" x2="32" y2="0" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="32" y1="0" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
        <svg width="32" height="32" style="position: absolute; bottom: -16px; left: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="0" x2="0" y2="32" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="0" y1="32" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
        <svg width="32" height="32" style="position: absolute; bottom: -16px; right: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="32" y1="0" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="0" y1="32" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
      </div>

      <div id="history-header">
        <div id="history-title">历史记录</div>
        <div id="history-meta">
          {{ records.length }} / {{ MAX_HISTORY_RECORDS }}
        </div>
      </div>

      <div v-if="loadError" class="history-empty history-error">
        {{ loadError }}
      </div>
      <div v-else-if="isLoading && records.length === 0" class="history-empty">
        正在加载历史记录...
      </div>
      <div v-else-if="records.length === 0" class="history-empty">
        暂无历史记录，保存卡牌后将自动记录在这里
      </div>
      <div v-else class="history-grid">
        <div
          v-for="item in records"
          :key="item.id"
          class="history-card"
          :class="{ 'is-favorite': item.favorite }"
          title="点击应用此卡牌"
          @click="onApplyCard(item)"
        >
          <button
            type="button"
            class="favorite-btn"
            :class="{ active: item.favorite }"
            :title="item.favorite ? '已收藏锁定（点击取消）' : '收藏锁定，永久存储'"
            :aria-label="item.favorite ? '取消收藏' : '收藏锁定'"
            @click.stop="onToggleFavorite(item)"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg">
              <path
                d="M12 2.5l2.93 5.94 6.56.95-4.74 4.62 1.12 6.53L12 17.45l-5.87 3.09 1.12-6.53-4.74-4.62 6.56-.95L12 2.5z"
                :fill="item.favorite ? 'currentColor' : 'none'"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linejoin="round"
              />
            </svg>
          </button>

          <div class="history-thumb-wrap">
            <img
              v-if="item.thumbnailBlob"
              class="history-thumb"
              :src="getThumbnailUrl(item)"
              :alt="item.cardData?.name || '卡牌预览'"
              loading="lazy"
            />
            <div v-else class="history-thumb-placeholder">无预览图</div>
          </div>

          <div class="history-card-info">
            <div class="history-card-name">{{ item.cardData?.name || '未命名卡牌' }}</div>
            <div class="history-card-time">{{ formatSavedTime(item.savedAt) }}</div>
          </div>
        </div>
      </div>
    </div>

    <div id="history-back-button" @click="displayHistory()">
      返回
    </div>
  </div>
</template>

<style scoped>
  #history-button-container{
    overflow: hidden;
  }
  #history-button-box{
    box-sizing: border-box;
    font-weight: 500;
    text-align: left;
    line-height: 1.75;
    letter-spacing: -.025em;
    color: var(--disabled-color);
    user-select: none;
  }
  #history-button{
    cursor: pointer;
    transition: all .2s ease;
  }
  #history-button:active{
    color: var(--shape-color);
  }

  #history-container{
    width: 100%;
    height: 100dvh;
    max-height: 0;
    overflow: hidden;
    position: fixed;
    bottom: 0;
    left: 0;
    z-index: 9999;
    background-color: var(--background-color);
    transition: max-height .5s ease;
  }

  #history-box{
    width: 1200px;
    height: 70%;
    margin: 6.75em auto 4em auto;
    padding: 2em;
    border: 1px 0 solid var(--border-color);
    box-sizing: border-box;
    user-select: none;
    overflow: auto;
    color: var(--shape-color);
  }

  #history-frame{
    width: inherit;
    height: inherit;
    position: absolute;
    pointer-events: none;
    transform: translate(-2em, -2em);
  }

  #history-header{
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1em;
    margin-bottom: 2em;
  }

  #history-title{
    width: fit-content;
    font-size: 3em;
    font-weight: 500;
    line-height: 1.1;
  }

  #history-meta{
    font-size: 1em;
    font-weight: 300;
    color: var(--disabled-color);
  }

  .history-empty{
    margin-top: 6em;
    text-align: center;
    font-size: 1.25em;
    font-weight: 300;
    color: var(--disabled-color);
  }

  .history-error{
    color: var(--error-color);
  }

  .history-grid{
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
    gap: 1.25em;
  }

  .history-card{
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: .75em .75em .65em .75em;
    border-radius: 10px;
    border: 1.5px solid transparent;
    background-color: transparent;
    cursor: pointer;
    transition: background-color .2s ease, border-color .2s ease, transform .15s ease;
  }

  .history-card.is-favorite{
    border-color: var(--border-color);
  }

  .history-card:active{
    background-color: var(--hover-color);
  }

  .favorite-btn{
    position: absolute;
    top: .45em;
    right: .45em;
    z-index: 2;
    width: 30px;
    height: 30px;
    padding: 0;
    border: none;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: var(--background-color);
    color: var(--disabled-color);
    cursor: pointer;
    opacity: .85;
    transition: color .2s ease, background-color .2s ease, opacity .2s ease, transform .15s ease;
  }

  .favorite-btn.active{
    color: #f5a623;
    opacity: 1;
  }

  .favorite-btn:active{
    transform: scale(.92);
  }

  .history-thumb-wrap{
    width: 100%;
    aspect-ratio: 540 / 670;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .history-thumb{
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }

  .history-thumb-placeholder{
    font-size: .9em;
    font-weight: 300;
    color: var(--disabled-color);
  }

  .history-card-info{
    width: 100%;
    margin-top: .5em;
    text-align: center;
  }

  .history-card-name{
    font-size: 1em;
    font-weight: 500;
    color: var(--shape-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .history-card-time{
    margin-top: .15em;
    font-size: .8em;
    font-weight: 300;
    color: var(--disabled-color);
  }

  #history-back-button{
    width: 5em;
    margin: 0 auto;
    display: flex;
    border-radius: 8px;
    justify-content: center;
    align-items: center;
    font: 500 2em var(--font-family);
    line-height: 1.75em;
    background-color: var(--background-color);
    color: var(--disabled-color);
    border-bottom: 1.5px solid var(--border-color);
    transition: all .2s ease;
    cursor: pointer;
    user-select: none;
  }
  #history-back-button:active{
    background-color: var(--hover-color);
    color: var(--shape-color);
    border-bottom: 1.5px solid var(--harmony-blue);
  }

  @media (max-width: 1200px) {
    #history-back-button{
      width: calc(100% - 2em);
      margin: 0 1em;
    }

    #history-box{
      width: 100%;
      margin: 4em auto;
      max-width: 750px;
    }

    #history-frame{
      display: none;
    }

    .history-grid{
      grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
      gap: .85em;
    }
  }

  @media (hover: hover) {
    #history-button:hover{
      color: var(--shape-color);
    }

    .history-card:hover{
      background-color: var(--hover-color);
    }

    .favorite-btn:hover{
      opacity: 1;
      color: #f5a623;
      background-color: var(--hover-color);
    }

    #history-back-button:hover{
      background-color: var(--hover-color);
      color: var(--shape-color);
    }

    #history-box::-webkit-scrollbar{
      width: 4px;
    }
    #history-box::-webkit-scrollbar-thumb{
      background-color: #858585;
      border-radius: 2px;
    }
    #history-box::-webkit-scrollbar-track{
      background-color: var(--background-color);
      border-radius: 2px;
    }
    #history-box::-webkit-scrollbar-button{
      height: 4px;
      background-color: transparent;
    }
  }
</style>
