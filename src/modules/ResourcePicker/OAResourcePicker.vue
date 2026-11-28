<script setup lang="ts">
/**
 * 通用资源选择器（受控组件）。
 *
 * 布局：全屏 dialog + 一张主卡片
 * - 左侧 20% 导航：大类 → 该大类下按资源包分的子栏目（没有「全部」）
 * - 右侧主区：当前子栏目的资源卡片网格
 * - 底部：单选 / 多选提示 + 已选数量 + 操作按钮
 */
import { computed, ref, watch } from 'vue';
import {
  rizui_button,
  rizui_dialog,
  rizui_infobox,
  rizui_progress,
  rizui_sidebar,
  rizui_text,
} from 'riz-ui';
import type { NavItem } from 'riz-ui';
import type { ResourceEntry, ResourceKind } from './resourceProviders';
import {
  activeGroupOf,
  cancelResourcePicker,
  confirmResourcePicker,
  selectKind,
  selectPackage,
  useResourcePickerState,
  type ResourcePackageGroup,
  type ResourcePick,
} from './useResourcePicker';

const { state } = useResourcePickerState();

const keyword = ref('');
/** 已选条目：key 用 `kind:packageId:key` 保证跨组唯一 */
/**
 * 已选条目：不只存 key，还把选中那一刻的展示信息（名称 / 缩略图 / 资源包名）快照下来。
 * 否则切到别的资源包、原桶的 entries 被换掉或还没加载时，右侧清单会「凭空少几条」。
 */
const selectedSnapshots = ref<Map<string, ResourcePick>>(new Map());

const selectedKeys = computed(() => Array.from(selectedSnapshots.value.keys()));

const selectedPicks = computed<ResourcePick[]>(() =>
  Array.from(selectedSnapshots.value.values())
);

function pickKey(kind: ResourceKind, packageId: string, key: string): string {
  return `${kind}:${packageId}:${key}`;
}

const current = computed(() => state.value);
const options = computed(() => current.value.options);

/** 大类里至少要有一个资源包才在导航里显示 */
const navKinds = computed(() =>
  current.value.groups.filter((group) => group.packages.length > 0)
);

const activeGroup = computed<ResourcePackageGroup | null>(() =>
  activeGroupOf(current.value)
);

/**
 * 侧边栏树：大类为父节点，该大类下的资源包为子节点。
 * 父节点点击只做展开/收起，真正切换内容的是子节点（`<kind>::<packageId>`）。
 */
const navItems = computed<NavItem[]>(() =>
  navKinds.value.map((group) => ({
    id: group.kind,
    label: group.meta.label,
    icon: group.meta.icon,
    badge: group.packages.length,
    children: group.packages.map((bucket) => ({
      id: `${group.kind}::${bucket.packageId}`,
      label: bucket.packageName,
      badge: bucket.declaredCount ?? undefined,
    })),
  }))
);

/** 当前选中的子节点 id */
const navModel = computed(() =>
  activeKind.value && current.value.activePackageId
    ? `${activeKind.value}::${current.value.activePackageId}`
    : ''
);

/** 默认展开当前大类，方便直接看到它的资源包 */
const navExpanded = computed(() => (activeKind.value ? [activeKind.value] : []));

function parseNavId(id: string): { kind: ResourceKind; packageId: string } | null {
  const at = id.indexOf('::');
  if (at < 0) {
    return null;
  }
  return {
    kind: id.slice(0, at) as ResourceKind,
    packageId: id.slice(at + 2),
  };
}

/** 侧边栏选择：父节点只展开该大类，子节点切换到大类下的具体资源包 */
function handleNavSelect(item: NavItem) {
  const id = String(item.id ?? '');
  const target = parseNavId(id);

  if (!target) {
    selectKind(id as ResourceKind);
    return;
  }
  selectPackage(target.kind, target.packageId);
}

/**
 * 点父节点只做展开/收起，但展开时应把内容切到该大类，
 * 否则会出现「展开了音效、右边还停在角色」的错位。
 */
function handleNavToggle(payload: { item: NavItem; expanded: boolean }) {
  if (!payload?.expanded) {
    return;
  }
  const id = String(payload.item?.id ?? '');
  if (parseNavId(id)) {
    return;
  }
  if (id !== current.value.activeKind) {
    selectKind(id as ResourceKind);
  }
}

/** 当前大类的缩略图形状（角色是圆形头像，其余是方形） */
const activeShape = computed<'circle' | 'square'>(() => {
  const group = navKinds.value.find(
    (item) => item.kind === current.value.activeKind
  );
  return group?.meta.shape === 'circle' ? 'circle' : 'square';
});

const entries = computed<ResourceEntry<unknown>[]>(() => {
  const bucket = activeGroup.value;
  const word = keyword.value.trim().toLowerCase();

  if (!bucket) {
    return [];
  }
  if (!word) {
    return bucket.entries;
  }

  return bucket.entries.filter((entry) =>
    [entry.label, entry.description, entry.meta, entry.key].some((field) =>
      (field ?? '').toLowerCase().includes(word)
    )
  );
});

const selectableEntries = computed(() =>
  entries.value.filter((entry) => !entry.disabled)
);

const canConfirm = computed(() => selectedPicks.value.length > 0);

/** 已选清单按「资源大类 → 资源包」聚合，便于一眼看出跨包选了什么 */
interface SelectedBucket {
  id: string;
  kind: ResourceKind;
  kindLabel: string;
  packageId: string;
  packageName: string;
  entries: ResourcePick[];
}
const selectedBuckets = computed<SelectedBucket[]>(() => {
  const buckets: SelectedBucket[] = [];
  const index = new Map<string, SelectedBucket>();

  for (const pick of selectedPicks.value) {
    const id = `${pick.kind}:${pick.packageId}`;
    let bucket = index.get(id);

    if (!bucket) {
      const group = current.value.groups.find((item) => item.kind === pick.kind);
      bucket = {
        id,
        kind: pick.kind,
        kindLabel: group?.meta.label ?? pick.kind,
        packageId: pick.packageId,
        packageName: pick.packageName,
        entries: [],
      };
      index.set(id, bucket);
      buckets.push(bucket);
    }

    bucket.entries.push(pick);
  }

  return buckets;
});

/** 当前大类（导航未就绪时为空串） */
const activeKind = computed<ResourceKind | ''>(() => current.value.activeKind);

/** 模板里反复用到：当前条目是否已选 */
function isSelectedInActive(entry: ResourceEntry<unknown>): boolean {
  if (!activeKind.value) {
    return false;
  }
  return isSelected(activeKind.value, current.value.activePackageId, entry.key);
}

/** 扫描阶段或当前组仍在加载（含点击后的 300ms 缓冲）都显示骨架 */
const loading = computed(
  () =>
    current.value.stage === 'scanning' ||
    activeGroup.value?.status === 'loading'
);

const emptyText = computed(() => {
  if (current.value.stage === 'error') {
    return current.value.scanError || '资源包扫描失败。';
  }
  if (!navKinds.value.length) {
    return '没有任何资源包提供所需的资源。';
  }
  if (!activeGroup.value) {
    return '这个大类下没有可用的资源包。';
  }
  if (activeGroup.value?.status === 'error') {
    return activeGroup.value.error || '资源加载失败。';
  }
  if (!entries.value.length) {
    return keyword.value.trim() ? '没有匹配的条目。' : options.value.emptyText;
  }
  return '';
});

function isSelected(kind: ResourceKind, packageId: string, key: string): boolean {
  return selectedSnapshots.value.has(pickKey(kind, packageId, key));
}

function toggle(entry: ResourceEntry<unknown>) {
  const bucket = activeGroup.value;
  const kind = activeKind.value;

  if (!bucket || !kind || entry.disabled) {
    return;
  }

  const key = pickKey(kind, bucket.packageId, entry.key);
  const next = new Map(selectedSnapshots.value);

  if (next.has(key)) {
    next.delete(key);
  } else {
    // 选中时就地快照展示信息，之后切换资源包也不会丢
    if (!options.value.multiple) {
      next.clear();
    }
    next.set(key, {
      kind,
      packageId: bucket.packageId,
      packageName: bucket.packageName,
      key: entry.key,
      label: entry.label,
      entry: entry as ResourcePick['entry'],
    });
  }

  selectedSnapshots.value = next;
}

/** 从已选清单里移除一条 */
function removePick(pick: ResourcePick) {
  const key = pickKey(pick.kind, pick.packageId, pick.key);
  if (!selectedSnapshots.value.has(key)) {
    return;
  }
  const next = new Map(selectedSnapshots.value);
  next.delete(key);
  selectedSnapshots.value = next;
}

/** 清空已选 */
function clearPicks() {
  selectedSnapshots.value = new Map();
}

/** 大类展示名（已选清单里显示资源类型） */
function kindLabelOf(kind: ResourceKind): string {
  return (
    current.value.groups.find((item) => item.kind === kind)?.meta.label ?? kind
  );
}

/** 点已选清单里的条目：跳到它所在的资源包 */
function locatePick(pick: ResourcePick) {
  selectPackage(pick.kind, pick.packageId);
}

function confirm() {
  if (!canConfirm.value) {
    return;
  }
  confirmResourcePicker(selectedPicks.value);
}

function cancel() {
  cancelResourcePicker();
}

/**
 * 还原 `initialSelection`。
 * 条目是异步加载的，所以要等对应分组进入 `ready` 才能按 key 匹配；
 * 只还原一次，之后用户的增删不再被覆盖。
 */
const restorePending = ref(false);

/**
 * 每次打开都重置搜索词与选中。
 * `initialSelection` 非空时进入「待还原」状态，等条目就绪后一次性套用。
 */
watch(
  () => current.value.open,
  (open) => {
    if (!open) {
      restorePending.value = false;
      return;
    }
    keyword.value = '';
    selectedSnapshots.value = new Map();
    restorePending.value = options.value.initialSelection.length > 0;
  },
  { immediate: true }
);

watch(
  () => current.value.groups,
  (groups) => {
    if (!current.value.open || !restorePending.value) {
      return;
    }

    // 只要有一组已经就绪就结算一次，避免 initialSelection 永远匹配不上导致状态一直挂着
    if (!groups.some((group) => group.packages.some((b) => b.status === 'ready'))) {
      return;
    }

    const initial = options.value.initialSelection;
    const restored = new Map<string, ResourcePick>();

    for (const group of groups) {
      for (const bucket of group.packages) {
        if (bucket.status !== 'ready') {
          continue;
        }
        for (const entry of bucket.entries) {
          const hit = initial.some(
            (item) =>
              item.kind === group.kind &&
              item.packageId === bucket.packageId &&
              item.key === entry.key
          );
          if (hit) {
            restored.set(pickKey(group.kind, bucket.packageId, entry.key), {
              kind: group.kind,
              packageId: bucket.packageId,
              packageName: bucket.packageName,
              key: entry.key,
              label: entry.label,
              entry: entry as ResourcePick['entry'],
            });
          }
        }
      }
    }

    if (!restored.size) {
      // 目标条目不在已加载的组里：不再等待，避免后续切包时误改选中
      restorePending.value = false;
      return;
    }

    // 单选只保留第一条
    if (!options.value.multiple && restored.size > 1) {
      const first = restored.entries().next().value;
      if (first) {
        restored.clear();
        restored.set(first[0], first[1]);
      }
    }

    selectedSnapshots.value = restored;
    restorePending.value = false;
  }
);

const dialogModel = computed({
  get: () => current.value.open,
  set: (value: boolean) => {
    if (!value) {
      cancel();
    }
  }
});

function summaryLabel(): string {
  const mode = options.value.multiple ? '可多选' : '仅单选';
  return `${mode} · 已选 ${selectedPicks.value.length} 项`;
}
</script>

<template>
  <rizui_dialog
    v-model:show="dialogModel"
    class="oa-rpk-dialog"
    :title="options.title"
    icon="fa-solid fa-folder-open"
    closable
    :mask-close="false"
    width="min(1480px, 96vw)"  >
    <div class="oa-rpk">
      <p v-if="options.description" class="oa-rpk__desc">
        {{ options.description }}
      </p>

      <div class="oa-rpk__main">
        <!-- 左侧导航：大类 → 该大类下的资源包（rizui 侧边栏树） -->
        <div class="oa-rpk__nav">
          <rizui_sidebar
            :model-value="navModel"
            :items="navItems"
            :default-expanded-keys="navExpanded"
            :inset="0"
            :floating="false"
            :bordered="false"
            :collapsible="false"
            @select="handleNavSelect"
            @toggle="handleNavToggle"
          />
        </div>

        <!-- 右侧主区 -->
        <section class="oa-rpk__content">
          <header class="oa-rpk__bar">
            <div class="oa-rpk__bar-title">
              <i
                v-if="activeGroup"
                class="fa-solid fa-box-open oa-rpk__bar-icon"
                aria-hidden="true"
              />
              <span class="oa-rpk__bar-name">
                {{ activeGroup?.packageName ?? '—' }}
              </span>
              <span class="oa-rpk__bar-tip">
                <template v-if="entries.length">
                  {{ entries.length }} / {{ selectableEntries.length }} 项可选
                </template>
              </span>
            </div>

            <div v-if="options.searchable" class="oa-rpk__search">
              <rizui_text
                v-model="keyword"
                type="text"
                :placeholder="options.searchPlaceholder"
              />
            </div>
          </header>

          <div v-if="loading" class="oa-rpk__loading">
            <div class="oa-rpk__loading-bar">
              <rizui_progress :indeterminate="true" :height="4" rounded />
              <span class="oa-rpk__loading-text">
                {{ current.stage === 'scanning' ? '正在扫描资源包…' : '正在读取资源…' }}
              </span>
            </div>

            <!-- 骨架卡片：先铺出网格轮廓，数据到了就地替换，避免整块"跳一下" -->
            <div class="oa-rpk__skeleton" aria-hidden="true">
              <span v-for="n in 8" :key="n" class="oa-rpk__skeleton-card">
                <span class="oa-rpk__skeleton-thumb" />
                <span class="oa-rpk__skeleton-line" />
                <span class="oa-rpk__skeleton-line is-short" />
              </span>
            </div>
          </div>

          <div v-else-if="entries.length" class="oa-rpk__grid">
            <button
              v-for="entry in entries"
              :key="entry.key"
              type="button"
              class="oa-rpk__card"
              :class="{
                'is-selected': isSelectedInActive(entry),
                'is-disabled': entry.disabled,
              }"
              :disabled="entry.disabled"
              :aria-pressed="isSelectedInActive(entry)"
              @click="toggle(entry)"
            >
              <span class="oa-rpk__thumb" :class="`is-${activeShape}`">
                <img
                  v-if="entry.thumbnail"
                  :src="entry.thumbnail"
                  :alt="entry.label"
                  loading="lazy"
                />
                <span v-else class="oa-rpk__thumb-fallback">
                  {{ entry.placeholder ?? entry.label.slice(0, 1) }}
                </span>
              </span>

              <span class="oa-rpk__card-body">
                <span class="oa-rpk__card-label">{{ entry.label }}</span>
                <span v-if="entry.description" class="oa-rpk__card-desc">
                  {{ entry.description }}
                </span>
              </span>

              <code v-if="entry.meta" class="oa-rpk__card-meta">{{ entry.meta }}</code>
            </button>
          </div>

          <rizui_infobox v-else type="info" :text="emptyText" />
        </section>

        <!--
          右侧已选预览：单选 / 多选都常驻，
          用户跨资源包、跨大类挑选时随时能看到自己选了什么（不可折叠，只滚动）。
        -->
        <aside class="oa-rpk__picked" aria-live="polite">
          <header class="oa-rpk__picked-head">
            <span class="oa-rpk__picked-title">已选</span>
            <span class="oa-rpk__picked-count">{{ selectedPicks.length }}</span>
            <span class="oa-rpk__picked-sub">
              {{ selectedBuckets.length }} 个来源
            </span>
            <button
              v-if="selectedPicks.length"
              type="button"
              class="oa-rpk__picked-clear"
              @click="clearPicks"
            >
              清空
            </button>
          </header>

          <div v-if="selectedPicks.length" class="oa-rpk__picked-list">
            <button
              v-for="pick in selectedPicks"
              :key="`${pick.kind}:${pick.packageId}:${pick.key}`"
              type="button"
              class="oa-rpk__pick"
              :title="`${kindLabelOf(pick.kind)} · ${pick.label}`"
              @click="locatePick(pick)"
            >
              <span class="oa-rpk__pick-thumb">
                <img
                  v-if="pick.entry.thumbnail"
                  :src="pick.entry.thumbnail"
                  :alt="pick.label"
                  loading="lazy"
                />
                <span v-else class="oa-rpk__pick-fallback">
                  {{ pick.entry.placeholder ?? pick.label.slice(0, 1) }}
                </span>
              </span>

              <span class="oa-rpk__pick-body">
                <span class="oa-rpk__pick-kind">{{ kindLabelOf(pick.kind) }}</span>
                <span class="oa-rpk__pick-label">{{ pick.label }}</span>
                <span class="oa-rpk__pick-pkg">{{ pick.packageName }}</span>
              </span>

              <span
                class="oa-rpk__pick-remove"
                role="button"
                tabindex="0"
                :aria-label="`移除 ${pick.label}`"
                @click.stop="removePick(pick)"
                @keydown.enter.stop.prevent="removePick(pick)"
                @keydown.space.stop.prevent="removePick(pick)"
              >
                <i class="fa-solid fa-xmark" aria-hidden="true" />
              </span>
            </button>
          </div>

          <p v-else class="oa-rpk__picked-empty">
            <i class="fa-solid fa-inbox" aria-hidden="true" />
            <span>还没有选择</span>
            <span class="oa-rpk__picked-hint">
              {{ options.multiple ? '可在任意资源包中多选' : '点任意条目即选中' }}
            </span>
          </p>
        </aside>
      </div>
    </div>

    <template #footer>
      <div class="oa-rpk__foot">
        <span class="oa-rpk__summary">{{ summaryLabel() }}</span>
        <div class="oa-rpk__actions">
          <rizui_button :text="options.cancelText" @click="cancel" />
          <rizui_button
            primary
            :text="options.confirmText"
            :disabled="!canConfirm"
            @click="confirm"
          />
        </div>
      </div>
    </template>
  </rizui_dialog>
</template>

<style scoped>
.oa-rpk {
  --oa-rpk-card-w: 148px;
  --oa-rpk-card-h: 164px;
  --oa-rpk-thumb-h: 88px;

  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

.oa-rpk__desc {
  font-size: 12px;
  line-height: 1.6;
  color: #6f8ba4;
  margin: 0;
}

.oa-rpk__main {
  display: grid;
  /* 左导航固定偏窄，中间自适应，右侧已选预览给足空间 */
  grid-template-columns: minmax(150px, 190px) minmax(0, 1fr) minmax(240px, 280px);
  grid-template-rows: minmax(0, 1fr);
  gap: 12px;
  min-height: 0;
}

/* ── 左侧导航 ─────────────────────────────── */
.oa-rpk__nav {
  /* 外层只负责裁剪成圆角，内层 rizui_sidebar 自己撑满
     （class 不能直接挂在 rizui_sidebar 上，否则 :deep 选择器全部失效） */
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-radius: 12px;
  background: rgba(244, 250, 255, 0.9);
}

.oa-rpk__nav > * {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

/*
 * 性能：.rnav-root 自带 `backdrop-filter: blur(16px)`，而对话框遮罩层已经有一层
 * `backdrop-filter: blur(2px)`。两层毛玻璃嵌套时，侧边栏每次展开/收起动画都要
 * 重算整块背景模糊，合成器跟不上，连鼠标指针都会掉帧 —— 这里直接关掉内层模糊
 * （外层遮罩已提供毛玻璃观感）。
 *
 * 尺寸：rizui 用**内联 style** 写死 `.rnav-container` 的
 * `width: Npx / flex-basis: Npx` 与 `.rnav-root` 的 `height: calc(100vh - …)`。
 * 内联样式优先级高于类选择器，只能用 !important 让侧边栏撑满网格单元。
 */
.oa-rpk__nav :deep(.rnav-container) {
  width: 100% !important;
  min-width: 0 !important;
  flex: 1 1 auto !important;
  flex-basis: auto !important;
}

.oa-rpk__nav :deep(.rnav-root),
.oa-rpk__nav :deep(.rnav-container) {
  height: 100% !important;
  max-height: 100% !important;
  border: none;
  box-shadow: none;
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

.oa-rpk__nav :deep(.rnav-root) {
  width: 100% !important;
  min-width: 0 !important;
  max-height: 100% !important;
  padding: 6px;
  border-radius: 12px;
  /* 永不折叠，width / padding 过渡纯属浪费 */
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease;
}

/* 展开动画只留在会变化的部分，避免整块重排 */
.oa-rpk__nav :deep(.rnav-body) {
  overflow-y: auto;
  overscroll-behavior: contain;
}

/*
 * 性能：子菜单原本用 `grid-template-rows: 0fr → 1fr` 过渡，
 * 每帧都要重新解析网格轨道并重排内部列表，是掉帧的第二个来源。
 * 这里只保留透明度过渡，高度变化瞬时完成（子项通常只有两三个，视觉上可以接受），
 * 并把布局 / 绘制隔离在这棵子树内，避免牵连对话框其他部分。
 */
.oa-rpk__nav :deep(.rnav-submenu) {
  transition: opacity 0.2s ease;
  contain: layout style;
}

.oa-rpk__nav :deep(.rnav-submenu-inner) {
  contain: layout paint;
}

/* 子栏目：资源包 */

/* ── 右侧主区 ─────────────────────────────── */
.oa-rpk__content {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  /* 衬底：和左右两栏同一套卡片感，内容区不再是"浮在白底上" */
  padding: 9px;
  overflow: hidden;
  border: 1px solid rgba(190, 214, 231, 0.55);
  border-radius: 12px;
  background: rgba(250, 253, 255, 0.9);
}

.oa-rpk__bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-bottom: 2px;
}

.oa-rpk__bar-title {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: 7px;
  min-width: 0;
}

.oa-rpk__bar-icon {
  font-size: 12px;
  color: #7fa8c6;
}

.oa-rpk__bar-name {
  overflow: hidden;
  font-size: 13px;
  font-weight: 700;
  color: #1e4b76;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__bar-tip {
  flex: 0 0 auto;
  font-size: 11px;
  color: #9ab0c2;
}

.oa-rpk__search {
  flex: 0 1 260px;
  min-width: 160px;
}

.oa-rpk__loading {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 4px 2px 0;
}

.oa-rpk__loading-bar {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 0 0 auto;
}

.oa-rpk__loading-text {
  font-size: 11.5px;
  color: #9ab0c2;
}

/* 骨架：和数据网格同一套尺寸变量，避免加载完成时整块跳动 */
.oa-rpk__skeleton {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(auto-fill, var(--oa-rpk-card-w));
  grid-auto-rows: var(--oa-rpk-card-h);
  align-content: start;
  gap: 9px;
  min-height: 0;
  overflow: hidden;
}

.oa-rpk__skeleton-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: var(--oa-rpk-card-w);
  height: var(--oa-rpk-card-h);
  overflow: hidden;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid rgba(190, 214, 231, 0.35);
  border-radius: 11px;
  background: #fff;
}

.oa-rpk__skeleton-thumb,
.oa-rpk__skeleton-line {
  display: block;
  border-radius: 7px;
  background: linear-gradient(
    90deg,
    rgba(0, 144, 254, 0.05) 0%,
    rgba(0, 144, 254, 0.12) 50%,
    rgba(0, 144, 254, 0.05) 100%
  );
  background-size: 200% 100%;
  animation: oa-rpk-shimmer 1.1s ease-in-out infinite;
}

.oa-rpk__skeleton-thumb {
  flex: 0 0 auto;
  width: 100%;
  height: var(--oa-rpk-thumb-h);
}

.oa-rpk__skeleton-line {
  height: 9px;
}

.oa-rpk__skeleton-line.is-short {
  width: 55%;
  height: 7px;
}

@keyframes oa-rpk-shimmer {
  0% {
    background-position: 140% 0;
  }
  100% {
    background-position: -40% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .oa-rpk__skeleton-thumb,
  .oa-rpk__skeleton-line {
    animation: none;
  }
}

/* 卡片网格 */
.oa-rpk__grid {
  display: grid;
  /* 固定卡片宽 + 自动列数：卡片不会被拉伸，换列只改数量 */
  grid-template-columns: repeat(auto-fill, var(--oa-rpk-card-w));
  grid-auto-rows: var(--oa-rpk-card-h);
  align-content: start;
  gap: 9px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

/*
 * 一个资源包可能有 600+ 条（骨骼 631、背景 2079），一次性渲染全部卡片
 * 是切换资源包卡顿的主因。content-visibility 让浏览器跳过视口外卡片的
 * 布局与绘制，只保留占位高度；配合 contain-intrinsic-size 避免滚动条跳动。
 */
.oa-rpk__grid > .oa-rpk__card {
  content-visibility: auto;
  contain-intrinsic-size: auto var(--oa-rpk-card-h);
}

.oa-rpk__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  /* 固定尺寸：内容多少都不改变卡片外框，网格才不会跳动 */
  width: var(--oa-rpk-card-w);
  height: var(--oa-rpk-card-h);
  overflow: hidden;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid rgba(190, 214, 231, 0.55);
  border-radius: 11px;
  background: #fff;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  outline: none;
  transition:
    border-color 0.18s ease,
    background 0.18s ease;
}

.oa-rpk__card:hover:not(.is-disabled) {
  border-color: #40ffdc40;
}

.oa-rpk__card:focus-visible {
  border-color: rgba(0, 144, 254, 0.6);
}

.oa-rpk__card.is-selected {
  border-color: #66ccffbd;
  border-width: 3px;
  background: rgba(0, 144, 254, 0.06);
}

.oa-rpk__card.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.oa-rpk__thumb {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: var(--oa-rpk-thumb-h);
  overflow: hidden;
  border-radius: 9px;
  background: linear-gradient(180deg, #eaf6ff 0%, #d6ecfc 100%);
}

.oa-rpk__thumb.is-circle {
  width: 56px;
  height: 56px;
  margin: 0 auto;
  border-radius: 50%;
}

.oa-rpk__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
}

.oa-rpk__thumb.is-circle img {
  object-position: center;
}

.oa-rpk__thumb-fallback {
  font-size: 20px;
  font-weight: 700;
  color: #7fa8c6;
}

.oa-rpk__thumb.is-circle .oa-rpk__thumb-fallback {
  font-size: 16px;
}

.oa-rpk__card-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  min-height: 0;
}

.oa-rpk__card-label {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 600;
  color: #1e4b76;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__card-desc {
  overflow: hidden;
  font-size: 10.5px;
  color: #8aa3b8;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__card-meta {
  flex: 0 0 auto;
  align-self: flex-start;
  max-width: 100%;
  overflow: hidden;
  padding: 1px 6px;
  border-radius: 5px;
  background: rgba(0, 144, 254, 0.08);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  line-height: 14px;
  color: #1769a8;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__hint {
  font-size: 11px;
  color: #9ab0c2;
}

/* ── 右侧已选栏 ───────────────────────────── */
.oa-rpk__picked {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-height: 0;
  padding: 8px;
  overflow: hidden;
  border: 1px solid rgba(0, 144, 254, 0.22);
  border-radius: 12px;
  background: #66ccff13
}

.oa-rpk__picked-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  padding: 0 2px 6px;
  border-bottom: 1px solid rgba(0, 144, 254, 0.14);
}

.oa-rpk__picked-title {
  font-size: 12px;
  font-weight: 700;
  color: #1769a8;
}

.oa-rpk__picked-count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: #66ccff;
  font-size: 10px;
  font-weight: 700;
  line-height: 16px;
  color: #fff;
  text-align: center;
}

.oa-rpk__picked-sub {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 10px;
  color: #8aa3b8;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__picked-clear {
  flex: 0 0 auto;
  padding: 2px 7px;
  border: none;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.85);
  font-family: inherit;
  font-size: 10.5px;
  color: #5b8fb8;
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;
}

.oa-rpk__picked-clear:hover {
  background: rgba(224, 82, 94, 0.12);
  color: #c2404c;
}

.oa-rpk__picked-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 5px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.oa-rpk__picked-empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 18px 6px;
  font-size: 11.5px;
  color: #9ab0c2;
  text-align: center;
}

.oa-rpk__picked-empty i {
  font-size: 20px;
  color: #c3d5e2;
}

.oa-rpk__picked-hint {
  font-size: 10px;
  color: #b0c2d1;
}

/* 已选条目：[(图片) 资源类型 / 名称 / 资源包名] */
.oa-rpk__pick {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 auto;
  width: 100%;
  padding: 5px 6px;
  border: 1px solid rgba(190, 214, 231, 0.7);
  border-radius: 9px;
  background: #fff;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.oa-rpk__pick:hover {
  border-color: rgba(0, 144, 254, 0.45);
  box-shadow: 0 3px 9px rgba(36, 92, 138, 0.1);
}

.oa-rpk__pick-thumb {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  overflow: hidden;
  border-radius: 7px;
  background: linear-gradient(180deg, #eaf6ff 0%, #d6ecfc 100%);
}

.oa-rpk__pick-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
}

.oa-rpk__pick-fallback {
  font-size: 12px;
  font-weight: 700;
  color: #7fa8c6;
}

.oa-rpk__pick-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}

.oa-rpk__pick-kind {
  font-size: 9.5px;
  color: #a3b6c4;
}

.oa-rpk__pick-label {
  overflow: hidden;
  font-size: 11.5px;
  font-weight: 600;
  color: #1e4b76;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__pick-pkg {
  overflow: hidden;
  font-size: 9.5px;
  color: #8aa3b8;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.oa-rpk__pick-remove {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  font-size: 9px;
  color: #b6c9d8;
  cursor: pointer;
  transition: background 0.16s ease, color 0.16s ease;
}

.oa-rpk__pick-remove:hover {
  background: rgba(224, 82, 94, 0.13);
  color: #c2404c;
}

/* ── 底部 ─────────────────────────────────── */
.oa-rpk__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
}

.oa-rpk__summary {
  font-size: 11.5px;
  font-weight: 600;
  color: #6f8ba4;
}

.oa-rpk__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>

<style>
/*
 * 弹窗被 teleport 到 body，scoped 选择器够不到，只能用全局类名约束尺寸。
 * 尺寸固定为视口内的确定值（不随内容伸缩）：头部 / 底部不压缩，
 * 中间内容区吃满剩余高度，三栏各自内部滚动。
 */
.oa-rpk-dialog {
  width: min(1480px, 96vw) !important;
  height: min(880px, calc(100vh - 80px)) !important;
  height: min(880px, calc(100dvh - 80px)) !important;
  max-width: none;
  max-height: none;
  display: flex;
  flex-direction: column;
}

.oa-rpk-dialog .cdlg-header,
.oa-rpk-dialog .cdlg-footer {
  flex: 0 0 auto;
}

/* 内容区撑满剩余高度，交给里层 .oa-rpk 做纵向分配 */
.oa-rpk-dialog .cdlg-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  /* rizui 默认 0 20px 8px，底部留白交给 footer，这里清零 */
  padding-bottom: 0;
}

/* 底部操作区：去掉 rizui 默认的 16px 下留白，收紧到 10px */
.oa-rpk-dialog .cdlg-footer {
  padding: 6px 20px 10px;
}

.oa-rpk-dialog .cdlg-body > .oa-rpk {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

/* 主区（导航 + 网格 + 已选）吃掉剩余高度，三栏等高 */
.oa-rpk-dialog .oa-rpk__main {
  flex: 1 1 auto;
  min-height: 0;
  /* 单行撑满：三栏各自占满高度；卡片不拉伸由各栏内部的 align-content 控制 */
  grid-template-rows: minmax(0, 1fr);
}

.oa-rpk-dialog .oa-rpk__nav,
.oa-rpk-dialog .oa-rpk__content,
.oa-rpk-dialog .oa-rpk__picked {
  min-height: 0;
}

.oa-rpk-dialog .oa-rpk__grid {
  flex: 1 1 auto;
  min-height: 0;
}
</style>
