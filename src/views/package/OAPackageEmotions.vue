<script setup lang="ts">
/**
 * 资源包详情 → 表情分类。
 * 在独立舞台上选择角色 / 骨骼作为底图，并直接叠加播放表情。
 */
import { computed, ref, watch } from 'vue';
import { rizui_infobox, rizui_progress } from 'riz-ui';
import type {
  PackageCharacter,
  PackageEmotion,
  PackageSkeleton,
} from '@/modules/API/types';
import OAEmotionStage from '@/modules/EmotionRender/OAEmotionStage.vue';
import {
  openResourcePicker,
  type ResourcePick,
} from '@/modules/ResourcePicker/useResourcePicker';
import type { CharacterResourceValue } from '@/modules/ResourcePicker/resourceProviders';

const props = defineProps<{
  packageId: string;
  emotions: PackageEmotion[];
  skeletons: PackageSkeleton[];
  characters: PackageCharacter[];
  loading: boolean;
  error: string;
  /** 页头搜索词（父组件持有，按分类分离） */
  keyword: string;
}>();

interface EmotionStageHandle {
  playEmotion: (
    emotion: PackageEmotion,
    options?: { reloadScript?: boolean }
  ) => Promise<boolean>;
  stopEmotion: () => void;
  isReady?: boolean;
}

const stageRef = ref<EmotionStageHandle | null>(null);
const activeEmotionId = ref('');

/**
 * 当前选中的底图。`kind` 决定它是「角色」还是「骨骼」条目，
 * 两者最终都落到一个骨骼目录 id 上供舞台加载。
 */
interface SelectedBase {
  kind: 'character' | 'skeleton';
  packageId: string;
  packageName: string;
  /** 资源条目的 key（角色是 `name_id`，骨骼是立绘目录名） */
  key: string;
  label: string;
  /** 舞台要加载的骨骼目录 id */
  skeletonId: string;
}

const selected = ref<SelectedBase | null>(null);

const stageReady = computed(() => stageRef.value?.isReady === true);

watch(selected, () => {
  activeEmotionId.value = '';
  stageRef.value?.stopEmotion();
});

/** 有可用底图才让「选择角色 / 骨骼」按钮亮起来 */
const hasBase = computed(
  () => props.characters.length > 0 || props.skeletons.some((item) => item.complete)
);

/**
 * 首次进入自动选一个底图，省掉一次点击：
 * 优先第一个有立绘的角色，其次第一个完整的骨骼目录。
 * 用户手动选过就不再覆盖（除非它已失效）。
 */
watch(
  [() => props.characters, () => props.skeletons],
  ([characters, skeletons]) => {
    const isCharacterValid = (skeletonId: string) =>
      characters.some((item) =>
        item.spines.some((spine) => spine.id === skeletonId && spine.exists)
      );
    const isSkeletonValid = (skeletonId: string) =>
      skeletons.some((item) => item.id === skeletonId && item.complete);

    if (selected.value) {
      const valid =
        selected.value.kind === 'character'
          ? isCharacterValid(selected.value.skeletonId)
          : isSkeletonValid(selected.value.skeletonId);
      if (valid) {
        return;
      }
    }

    const character = characters.find((item) =>
      item.spines.some((spine) => spine.exists)
    );
    if (character) {
      selected.value = {
        kind: 'character',
        packageId: props.packageId,
        packageName: '',
        key: character.name_id,
        label: character.name || character.name_id,
        skeletonId: character.spines.find((item) => item.exists)?.id ?? '',
      };
      return;
    }

    const skeleton = skeletons.find((item) => item.complete);
    selected.value = skeleton
      ? {
          kind: 'skeleton',
          packageId: props.packageId,
          packageName: '',
          key: skeleton.id,
          label: skeleton.id,
          skeletonId: skeleton.id,
        }
      : null;
  },
  { immediate: true }
);

const filtered = computed(() => {
  const word = props.keyword.trim().toLowerCase();
  if (!word) {
    return props.emotions;
  }

  return props.emotions.filter((emotion) =>
    [emotion.id, emotion.name, emotion.description].some((field) =>
      field.toLowerCase().includes(word)
    )
  );
});

/**
 * 请求「角色」与「骨骼」两类资源。
 * 选择器负责向资源模块取数、按资源包分组；这里只把结果映射成舞台要的底图。
 */
async function chooseBase() {
  const picked = await openResourcePicker(
    [
      { kind: 'character', packageIds: [props.packageId] },
      { kind: 'skeleton', packageIds: [props.packageId] },
    ],
    {
      title: '请选择使用的角色或骨骼',
      description: '请选择用于预览表情动画的骨骼或角色。',
      emptyText: '这个资源包里没有可用的角色或骨骼。',
      confirmText: '确定',
      initialSelection: selected.value
        ? [
            {
              kind: selected.value.kind,
              packageId: selected.value.packageId,
              key: selected.value.key,
            },
          ]
        : [],
    }
  );

  if (!picked) {
    return;
  }

  selected.value = toBase(picked);
}

/** 把选择结果映射成舞台需要的「骨骼目录 id」 */
function toBase(picked: ResourcePick): SelectedBase {
  const base = {
    packageId: picked.packageId,
    packageName: picked.packageName,
    key: picked.key,
    label: picked.label,
  };

  if (picked.kind === 'character') {
    const value = picked.entry.value as CharacterResourceValue;
    return { ...base, kind: 'character', skeletonId: value.skeletonId };
  }

  return { ...base, kind: 'skeleton', skeletonId: picked.key };
}

async function previewEmotion(emotion: PackageEmotion, reloadScript = false) {
  if (!canPlay(emotion)) {
    return;
  }

  activeEmotionId.value = emotion.id;
  await stageRef.value?.playEmotion(emotion, { reloadScript });
}

/** 重载脚本并立即播放一次，用于调试外部脚本 */
async function reloadEmotionScript(emotion: PackageEmotion) {
  if (!canPlay(emotion)) {
    return;
  }

  activeEmotionId.value = emotion.id;
  await stageRef.value?.playEmotion(emotion, { reloadScript: true });
}

/** 只有带脚本、贴图齐全并且舞台就绪的表情才能播放 */
function canPlay(emotion: PackageEmotion): boolean {
  return emotion.exists && emotion.hasScript && Boolean(selected.value) && stageReady.value;
}

function previewTitle(emotion: PackageEmotion): string {
  if (!emotion.exists) return '贴图缺失';
  if (!emotion.hasScript) return '该表情没有脚本，暂时无法播放';
  if (!selected.value) return '先选择一个角色或骨骼';
  if (!stageReady.value) return '舞台正在载入';
  return '在舞台上播放这个表情';
}

function reloadTitle(emotion: PackageEmotion): string {
  if (!emotion.exists) return '贴图缺失';
  if (!emotion.hasScript) return '该表情没有脚本，无法重载';
  if (!selected.value) return '先选择一个角色或骨骼';
  if (!stageReady.value) return '舞台正在载入';
  return '忽略缓存重新拉取脚本（含共用子模块）并重播';
}

function stopPreview() {
  activeEmotionId.value = '';
  stageRef.value?.stopEmotion();
}
</script>

<template>
  <div class="oa-pkg__toolbar">
    <p class="oa-pkg__summary">
      <template v-if="loading && !emotions.length">正在读取表情索引…</template>
      <template v-else>
        <strong>{{ emotions.length }}</strong> 个表情
        <span class="oa-pkg__dot" aria-hidden="true">·</span>
        {{ filtered.length }} 个匹配
      </template>
    </p>
  </div>

  <Transition name="oa-swap" mode="out-in">
    <div v-if="loading && !emotions.length" key="loading" class="oa-pkg__state oa-pkg__state--inline">
      <p class="oa-pkg__state-text">正在读取表情索引…</p>
      <rizui_progress :indeterminate="true" :height="6" rounded />
    </div>

    <div v-else-if="error" key="error" class="oa-pkg__notice">
      <rizui_infobox type="error" :text="`读取表情失败：${error}`" />
    </div>

    <div v-else key="content" class="oa-pkg__emo-page">
      <section class="oa-pkg__emo-board">
        <div class="oa-pkg__emo-board__head">
          <div class="oa-pkg__emo-board__title">
            <span class="oa-pkg__emo-board__eyebrow">表情舞台</span>
            <strong>{{ selected?.label || '未选择底图' }}</strong>
            <span v-if="selected" class="oa-pkg__emo-board__meta">
              {{ selected.kind === 'character' ? '角色' : '骨骼' }} ·
              {{ selected.skeletonId }}
            </span>
          </div>

          <div class="oa-pkg__emo-board__actions">
            <button
              v-if="activeEmotionId"
              type="button"
              class="oa-pkg__emo-ghost"
              @click="stopPreview"
            >
              停止表情
            </button>
            <button
              type="button"
              class="oa-pkg__emo-choose"
              :disabled="!hasBase"
              @click="chooseBase"
            >
              选择角色 / 骨骼
            </button>
          </div>
        </div>

        <OAEmotionStage
          ref="stageRef"
          class="oa-pkg__emo-stage"
          :package-id="packageId"
          :skeleton-id="selected?.skeletonId ?? ''"
        />
      </section>

      <aside class="oa-pkg__emo-side">

        <div v-if="filtered.length" class="oa-pkg__emo-list">
          <article
            v-for="emotion in filtered"
            :key="emotion.id"
            class="oa-pkg__emo"
            :class="{
              'is-missing': !emotion.exists,
              'is-script': emotion.hasScript,
              'is-active': activeEmotionId === emotion.id,
            }"
          >
            <div class="oa-pkg__emo__thumb">
              <img
                v-if="emotion.images.length"
                :src="emotion.images[0]"
                alt=""
                loading="lazy"
              />
              <span v-else class="oa-pkg__emo__thumb-empty">无贴图</span>
            </div>

            <div class="oa-pkg__emo__body">
              <div class="oa-pkg__emo__head">
                <span class="oa-pkg__emo__name">{{ emotion.name || emotion.id }}</span>
                <span
                  v-if="emotion.hasScript"
                  class="oa-pkg__emo__badge oa-pkg__emo__badge--script"
                >
                  JS
                </span>
                <span v-else class="oa-pkg__emo__badge oa-pkg__emo__badge--muted">
                  无脚本
                </span>
                <span v-if="emotion.loop" class="oa-pkg__emo__badge">循环</span>
              </div>

              <div class="oa-pkg__emo__meta">
                <code>{{ emotion.id }}</code>
                <span v-if="!emotion.exists" class="oa-pkg__emo__miss">贴图缺失</span>
              </div>
            </div>

            <button
              type="button"
              class="oa-pkg__emo__preview"
              :disabled="!canPlay(emotion)"
              :title="previewTitle(emotion)"
              @click="previewEmotion(emotion)"
            >
              {{ activeEmotionId === emotion.id ? '重播' : '预览' }}
            </button>

            <button
              type="button"
              class="oa-pkg__emo__reload"
              :disabled="!canPlay(emotion)"
              :title="reloadTitle(emotion)"
              @click="reloadEmotionScript(emotion)"
            >
              重载 JS
            </button>
          </article>
        </div>

        <div v-else class="oa-pkg__empty">
          <p>{{ keyword ? '没有匹配的表情。' : '这个资源包没有表情。' }}</p>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.oa-pkg__emo-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(260px, 32%, 380px);
  gap: 12px;
  flex: 1;
  min-height: 0;
  align-items: stretch;
}

.oa-pkg__emo-board {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 10px;
  border: 1px solid rgba(47, 90, 125, 0.12);
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.5);
}

/* 舞台吃满剩余高度 */
.oa-pkg__emo-board :deep(.oa-emo-stage) {
  flex: 1;
  min-height: 300px;
  height: auto;
}

/* 右侧表情列表：自己滚动，舞台区域不受影响 */
.oa-pkg__emo-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

/* 窄屏（或侧边栏很宽时）退回上下布局，避免舞台被挤成一条 */
@media (max-width: 1080px) {
  .oa-pkg__emo-page {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(300px, 1fr) minmax(160px, 40%);
  }

  .oa-pkg__emo-side {
    overflow-y: auto;
  }
}


.oa-pkg__emo-board__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 4px 0;
}

.oa-pkg__emo-board__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}

.oa-pkg__emo-board__eyebrow {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #8aa3b8;
}

.oa-pkg__emo-board__title strong {
  overflow: hidden;
  font-size: 13px;
  color: #214e73;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-pkg__emo-board__meta {
  overflow: hidden;
  font-size: 10.5px;
  color: #8aa3b8;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-pkg__emo-board__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.oa-pkg__emo-choose,
.oa-pkg__emo-ghost {
  padding: 5px 13px;
  border: 1px solid rgba(63, 127, 181, 0.28);
  border-radius: 999px;
  background: #fff;
  color: #35628a;
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease;
}

.oa-pkg__emo-ghost {
  border-color: rgba(47, 90, 125, 0.14);
  color: #6e879b;
}

.oa-pkg__emo-choose:hover:not(:disabled) {
  border-color: transparent;
  background: linear-gradient(135deg, #7bb8e8 0%, #3f7fb5 100%);
  color: #fff;
}

.oa-pkg__emo-ghost:hover {
  border-color: rgba(63, 127, 181, 0.34);
  color: #1769a8;
}

.oa-pkg__emo-choose:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.oa-pkg__emo-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.oa-pkg__emo {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.95);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.78);
  box-shadow: 0 4px 12px rgba(36, 92, 138, 0.06);
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease;
}

.oa-pkg__emo:hover {
  border-color: rgba(123, 184, 232, 0.6);
  box-shadow: 0 8px 20px rgba(36, 92, 138, 0.12);
}

.oa-pkg__emo.is-missing {
  opacity: 0.6;
}

.oa-pkg__emo.is-script {
  border-left: 3px solid rgba(226, 150, 66, 0.7);
}

.oa-pkg__emo.is-active {
  border-color: rgba(0, 144, 254, 0.55);
  background: rgba(0, 144, 254, 0.06);
}

.oa-pkg__emo__thumb {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  overflow: hidden;
  border-radius: 9px;
  background: linear-gradient(180deg, #f7fbff 0%, #e6f2fd 100%);
}

.oa-pkg__emo__thumb img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.oa-pkg__emo__thumb-empty {
  font-size: 10px;
  color: #9db3c6;
}

.oa-pkg__emo__body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.oa-pkg__emo__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.oa-pkg__emo__name {
  font-size: 13px;
  font-weight: 700;
  color: #214e73;
}

.oa-pkg__emo__badge {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(226, 241, 253, 0.9);
  color: #4a7396;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.5;
}

.oa-pkg__emo__badge--script {
  background: #ffe9d6;
  color: #b45c15;
}

.oa-pkg__emo__badge--muted {
  background: rgba(226, 232, 238, 0.9);
  color: #8a9bab;
}

.oa-pkg__emo__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: #8aa0b3;
}

.oa-pkg__emo__meta code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
}

.oa-pkg__emo__miss {
  color: #b45c15;
}

.oa-pkg__emo__script:hover {
  text-decoration: underline;
}

.oa-pkg__emo__preview {
  padding: 6px 14px;
  border: 1px solid rgba(63, 127, 181, 0.28);
  border-radius: 999px;
  background: #fff;
  color: #35628a;
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    box-shadow 0.2s ease;
}

.oa-pkg__emo__preview:hover:not(:disabled) {
  border-color: transparent;
  background: linear-gradient(135deg, #7bb8e8 0%, #3f7fb5 100%);
  color: #fff;
  box-shadow: 0 4px 14px rgba(47, 116, 168, 0.26);
}

.oa-pkg__emo__preview:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.oa-pkg__emo__reload {
  padding: 6px 10px;
  border: 1px dashed rgba(63, 127, 181, 0.32);
  border-radius: 999px;
  background: transparent;
  color: #6e879b;
  font-family: inherit;
  font-size: 11.5px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s ease,
    color 0.2s ease,
    border-color 0.2s ease;
}

.oa-pkg__emo__reload:hover:not(:disabled) {
  border-style: solid;
  border-color: rgba(63, 127, 181, 0.55);
  background: rgba(226, 241, 253, 0.7);
  color: #1769a8;
}

.oa-pkg__emo__reload:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
