<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  MAX_HISTORY_RECORDS,
  applyHistoryCard,
  deleteCardHistory,
  historyVersion,
  listCardHistory,
  toggleHistoryFavorite
} from './cardHistory.js';
import { exportStandardIllustrations } from './illustrationExport.js';

const isHistoryDisplaying = ref(false);
const isLoading = ref(false);
const isSelectMode = ref(false);
const isExporting = ref(false);
const loadError = ref('');
const records = ref([]);
const selectedIds = ref(new Set());
const historyContainer = ref(null);
const thumbnailUrls = new Map();

const exportableRecords = computed(() => records.value.filter((item) => Boolean(item.illustrationBlob)));
const selectedCount = computed(() => selectedIds.value.size);
const isAllExportableSelected = computed(() => (
  exportableRecords.value.length > 0 &&
  exportableRecords.value.every((item) => selectedIds.value.has(item.id))
));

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

function exitSelectMode() {
  isSelectMode.value = false;
  selectedIds.value = new Set();
}

function enterSelectMode() {
  if (exportableRecords.value.length === 0) return;
  isSelectMode.value = true;
  selectedIds.value = new Set();
}

async function loadHistory() {
  isLoading.value = true;
  loadError.value = '';
  try {
    const list = await listCardHistory();
    revokeAllThumbnails();
    records.value = list;
    // 清理已不存在或无插画的勾选项
    if (selectedIds.value.size > 0) {
      const validIds = new Set(list.filter((item) => Boolean(item.illustrationBlob)).map((item) => item.id));
      const next = new Set();
      for (const id of selectedIds.value) {
        if (validIds.has(id)) next.add(id);
      }
      selectedIds.value = next;
    }
  } catch (err) {
    console.error('读取历史记录失败:', err);
    loadError.value = '无法读取本地历史记录，请检查浏览器是否禁用了 IndexedDB 或处于无痕模式';
  } finally {
    isLoading.value = false;
  }
}

function setPanelVisible(visible) {
  isHistoryDisplaying.value = visible;
  if (!visible) {
    exitSelectMode();
  }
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

function toggleSelectRecord(record) {
  if (!record.illustrationBlob) return;
  const next = new Set(selectedIds.value);
  if (next.has(record.id)) {
    next.delete(record.id);
  } else {
    next.add(record.id);
  }
  selectedIds.value = next;
}

function toggleSelectAll() {
  if (isAllExportableSelected.value) {
    selectedIds.value = new Set();
  } else {
    selectedIds.value = new Set(exportableRecords.value.map((item) => item.id));
  }
}

async function onCardClick(record) {
  if (isSelectMode.value) {
    toggleSelectRecord(record);
    return;
  }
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

async function onDeleteRecord(record) {
  if (record.favorite) {
    const cardName = record.cardData?.name || '未命名卡牌';
    if (!window.confirm(`「${cardName}」已收藏锁定，确定要删除吗？`)) {
      return;
    }
  }
  try {
    await deleteCardHistory(record.id);
    const thumbUrl = thumbnailUrls.get(record.id);
    if (thumbUrl) {
      URL.revokeObjectURL(thumbUrl);
      thumbnailUrls.delete(record.id);
    }
    records.value = records.value.filter((item) => item.id !== record.id);
  } catch (err) {
    console.error('删除历史记录失败:', err);
  }
}

async function onExportSelected() {
  if (isExporting.value || selectedIds.value.size === 0) return;
  const targetRecords = records.value.filter(
    (item) => selectedIds.value.has(item.id) && Boolean(item.illustrationBlob)
  );
  if (targetRecords.length === 0) return;

  isExporting.value = true;
  try {
    await exportStandardIllustrations(targetRecords);
    exitSelectMode();
  } catch (err) {
    console.error('导出标准化插画失败:', err);
    alert('导出插画失败，请重试');
  } finally {
    isExporting.value = false;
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
  if (e.key !== 'Escape' || !isHistoryDisplaying.value) return;
  if (isSelectMode.value) {
    exitSelectMode();
  } else {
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
        <div id="history-heading">
          <div id="history-title">历史记录</div>
          <div id="history-meta">
            {{ records.length }} / {{ MAX_HISTORY_RECORDS }}
          </div>
        </div>

        <div v-if="records.length > 0" id="history-actions">
          <template v-if="!isSelectMode">
            <button
              type="button"
              class="history-action-btn"
              :disabled="exportableRecords.length === 0"
              :title="exportableRecords.length === 0 ? '当前没有包含插画的历史记录' : '勾选记录导出 512×512 标准化插画'"
              @click="enterSelectMode()"
            >
              导出插画
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="history-action-btn"
              @click="toggleSelectAll()"
            >
              {{ isAllExportableSelected ? '取消全选' : '全选' }}
            </button>
            <button
              type="button"
              class="history-action-btn primary"
              :disabled="selectedCount === 0 || isExporting"
              @click="onExportSelected()"
            >
              {{ isExporting ? '导出中...' : (selectedCount > 1 ? `打包导出（${selectedCount}）` : `导出（${selectedCount}）`) }}
            </button>
            <button
              type="button"
              class="history-action-btn"
              :disabled="isExporting"
              @click="exitSelectMode()"
            >
              取消
            </button>
          </template>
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
          :class="{
            'is-favorite': !isSelectMode && item.favorite,
            'is-select-mode': isSelectMode,
            'is-selected': isSelectMode && selectedIds.has(item.id),
            'is-unexportable': isSelectMode && !item.illustrationBlob
          }"
          :title="isSelectMode ? (item.illustrationBlob ? '点击选择或取消' : '该卡牌没有插画') : '点击应用此卡牌'"
          @click="onCardClick(item)"
        >
          <template v-if="!isSelectMode">
            <button
              type="button"
              class="card-icon-btn delete-btn"
              :title="item.favorite ? '删除记录（已收藏需确认）' : '删除记录'"
              aria-label="删除记录"
              @click.stop="onDeleteRecord(item)"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M5 7h14M10 11v6M14 11v6M8 7l1-3h6l1 3M7 7l1 13h8l1-13"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>

            <button
              type="button"
              class="card-icon-btn favorite-btn"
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
          </template>

          <template v-else>
            <span
              v-if="item.illustrationBlob"
              class="select-check"
              :class="{ checked: selectedIds.has(item.id) }"
              aria-hidden="true"
            >
              <svg v-if="selectedIds.has(item.id)" viewBox="0 0 24 24" width="14" height="14" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M5 12.5l4.5 4.5L19 7.5"
                  fill="none"
                  stroke="#ffffff"
                  stroke-width="2.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <span v-else class="no-art-badge">无插画</span>
          </template>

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

  <Teleport to="body">
    <Transition name="export-fade">
      <div v-if="isExporting" class="export-overlay" role="status" aria-live="polite" aria-label="正在导出插画">
        <div class="export-spinner"></div>
      </div>
    </Transition>
  </Teleport>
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

  #history-heading{
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 1em;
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

  #history-actions{
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: .65em;
  }

  .history-action-btn{
    padding: .4em .95em;
    border: 0;
    border-bottom: 1.5px solid var(--border-color);
    border-radius: 8px;
    background-color: var(--background-color);
    color: var(--shape-color);
    font: 500 1em var(--font-family);
    line-height: 1.4;
    cursor: pointer;
    transition: background-color .2s ease, color .2s ease, border-color .2s ease, opacity .2s ease;
  }

  .history-action-btn.primary{
    color: var(--harmony-blue);
  }

  .history-action-btn:disabled{
    color: var(--disabled-color);
    border-bottom-color: var(--border-color);
    opacity: .55;
    cursor: not-allowed;
  }

  .history-action-btn:not(:disabled):active{
    background-color: var(--hover-color);
    border-bottom-color: var(--harmony-blue);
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

  .history-card.is-selected{
    border-color: var(--harmony-blue);
    background-color: var(--hover-color);
  }

  .history-card.is-unexportable{
    opacity: .42;
    cursor: not-allowed;
  }

  .history-card:not(.is-unexportable):active{
    background-color: var(--hover-color);
  }

  .card-icon-btn{
    position: absolute;
    top: .45em;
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
    transition: color .2s ease, background-color .2s ease, opacity .2s ease, transform .15s ease;
  }

  .card-icon-btn:active{
    transform: scale(.92);
  }

  .delete-btn{
    left: .45em;
    opacity: .85;
  }

  .favorite-btn{
    right: .45em;
    opacity: .85;
  }

  .favorite-btn.active{
    color: #f5a623;
    opacity: 1;
  }

  .select-check{
    position: absolute;
    top: .55em;
    left: .55em;
    z-index: 2;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    border: 1.5px solid var(--border-color);
    background-color: var(--background-color);
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    transition: background-color .15s ease, border-color .15s ease;
  }

  .select-check.checked{
    background-color: var(--harmony-blue);
    border-color: var(--harmony-blue);
  }

  .no-art-badge{
    position: absolute;
    top: .55em;
    left: .55em;
    z-index: 2;
    padding: .15em .45em;
    border-radius: 6px;
    font-size: .75em;
    font-weight: 500;
    background-color: var(--hover-color);
    color: var(--disabled-color);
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

  .export-overlay{
    position: fixed;
    inset: 0;
    z-index: 10000;
    background-color: rgba(0, 0, 0, .35);
    display: flex;
    align-items: center;
    justify-content: center;
    user-select: none;
  }

  .export-spinner{
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: 4px solid rgba(255, 255, 255, .32);
    border-top-color: var(--harmony-blue);
    animation: export-spin .8s linear infinite;
  }

  @keyframes export-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .export-fade-enter-active,
  .export-fade-leave-active{
    transition: opacity .15s ease;
  }

  .export-fade-enter-from,
  .export-fade-leave-to{
    opacity: 0;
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

    .history-action-btn:not(:disabled):hover{
      background-color: var(--hover-color);
    }

    .history-card:not(.is-unexportable):hover{
      background-color: var(--hover-color);
    }

    .card-icon-btn,
    .favorite-btn.active{
      opacity: 0;
    }

    .history-card:hover .card-icon-btn,
    .card-icon-btn:focus-visible{
      opacity: .9;
    }

    .history-card:hover .favorite-btn.active,
    .favorite-btn.active:focus-visible{
      opacity: 1;
    }

    .delete-btn:hover{
      opacity: 1;
      color: var(--error-color);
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
