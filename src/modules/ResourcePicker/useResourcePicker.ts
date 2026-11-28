import { computed, shallowRef } from 'vue';
import { fetchResourcePackages } from '@/modules/API/packagesApi';
import { apiErrorMessage } from '@/modules/API/request';
import {
  RESOURCE_KIND_META,
  RESOURCE_KIND_ORDER,
  contentCountOf,
  listResources,
  type ResourceEntry,
  type ResourceKind,
  type ResourceKindMeta,
  type ResourceValueMap,
} from './resourceProviders';

/**
 * 通用资源选择器：全局单例 + `openResourcePicker()` 的 Promise 接口。
 *
 * 调用方**只说需要哪几类资源**，不再自己拼候选项：
 *
 * ```ts
 * const picked = await openResourcePicker([
 *   { kind: 'character' },
 *   { kind: 'skeleton' },
 * ]);
 * ```
 *
 * 流程：请求大类 → 扫描资源包 → 按「大类 / 资源包」两级归组 →
 * 选中某组时才向对应资源模块取该类资源 → 渲染 → 把结果交回调用方。
 */

/** 一次请求：需要哪一类资源，可限定只看某些资源包 */
export interface ResourcePickerRequest {
  kind: ResourceKind;
  /** 只在这些资源包里找；省略表示全部资源包 */
  packageIds?: string[];
}

/** 某个资源包在某个大类下的加载状态 */
export type ResourcePackageStatus = 'idle' | 'loading' | 'ready' | 'error';

/** 大类 → 资源包 的第二级栏目 */
export interface ResourcePackageGroup {
  packageId: string;
  packageName: string;
  /** `package.yml` 声明的条目数；`null` 表示未声明 */
  declaredCount: number | null;
  status: ResourcePackageStatus;
  error: string;
  entries: ResourceEntry<unknown>[];
}

/** 左侧导航的一个大类 */
export interface ResourceKindGroup {
  kind: ResourceKind;
  meta: ResourceKindMeta;
  packages: ResourcePackageGroup[];
}

/** 选择结果：把「哪一类 / 哪个包 / 哪个条目」一起交给调用方 */
export interface ResourcePick<K extends ResourceKind = ResourceKind> {
  kind: K;
  packageId: string;
  packageName: string;
  key: string;
  label: string;
  entry: ResourceEntry<ResourceValueMap[K]>;
}

export interface ResourcePickerOptions {
  title?: string;
  description?: string;
  /** 没有候选时的提示 */
  emptyText?: string;
  confirmText?: string;
  cancelText?: string;
  /** 多选模式 */
  multiple?: boolean;
  /** 是否显示搜索框 */
  searchable?: boolean;
  searchPlaceholder?: string;
  /**
   * 打开时默认选中的条目。
   * 只用于「二次打开还能看到上次选了什么」，匹配不上的会被忽略。
   */
  initialSelection?: Array<{ kind: ResourceKind; packageId: string; key: string }>;
}

interface PickerState {
  open: boolean;
  /** 扫描资源包列表阶段 */
  stage: 'idle' | 'scanning' | 'ready' | 'error';
  scanError: string;
  groups: ResourceKindGroup[];
  options: Required<ResourcePickerOptions>;
  activeKind: ResourceKind | '';
  activePackageId: string;
}

const DEFAULT_OPTIONS: Required<ResourcePickerOptions> = {
  title: '选择资源',
  description: '',
  emptyText: '没有可选的资源。',
  confirmText: '确认选择',
  cancelText: '取消',
  multiple: false,
  searchable: true,
  searchPlaceholder: '搜索名称、描述、标识…',
  initialSelection: [],
};

const EMPTY_STATE: PickerState = {
  open: false,
  stage: 'idle',
  scanError: '',
  groups: [],
  options: DEFAULT_OPTIONS,
  activeKind: '',
  activePackageId: '',
};

const state = shallowRef<PickerState>({ ...EMPTY_STATE });

let resolver: ((picks: ResourcePick[] | null) => void) | null = null;
/** 关闭旧流程时递增，避免旧请求的回包污染新状态 */
let session = 0;

/** 已加载的「大类:资源包」缓存；换导航来回切换不重复请求 */
const entryCache = new Map<string, ResourceEntry<unknown>[]>();

function cacheKey(kind: ResourceKind, packageId: string): string {
  return `${kind}:${packageId}`;
}

function patchState(patch: Partial<PickerState>) {
  state.value = { ...state.value, ...patch };
}

/** 只读状态，供宿主组件消费 */
export function useResourcePickerState() {
  return { state: computed(() => state.value) };
}

/** 取某个大类下某个资源包已加载的条目（未加载返回空数组） */
export function entriesOf(
  current: PickerState,
  kind: ResourceKind,
  packageId: string
): ResourceEntry<unknown>[] {
  const group = current.groups.find((item) => item.kind === kind);
  const bucket = group?.packages.find((item) => item.packageId === packageId);
  return bucket?.entries ?? [];
}

/** 当前导航选中的那个资源包分组 */
export function activeGroupOf(current: PickerState): ResourcePackageGroup | null {
  const group = current.groups.find((item) => item.kind === current.activeKind);
  return (
    group?.packages.find((item) => item.packageId === current.activePackageId) ??
    null
  );
}

/** 把请求去重、按固定顺序排列；同一大类的 `packageIds` 取并集 */
function normalizeRequests(
  requests: ResourcePickerRequest[]
): Array<{ kind: ResourceKind; packageIds: string[] | null }> {
  const limits = new Map<ResourceKind, Set<string> | null>();

  for (const request of requests) {
    const ids = request.packageIds?.filter(Boolean) ?? [];
    const existing = limits.get(request.kind);

    if (existing === null) {
      continue;
    }
    if (!ids.length) {
      limits.set(request.kind, null);
      continue;
    }
    if (existing === undefined) {
      limits.set(request.kind, new Set(ids));
      continue;
    }
    for (const id of ids) {
      existing.add(id);
    }
  }

  return RESOURCE_KIND_ORDER.filter((kind) => limits.has(kind)).map((kind) => {
    const limit = limits.get(kind);
    return { kind, packageIds: limit ? Array.from(limit) : null };
  });
}

/** 按请求扫描资源包，建立「大类 → 资源包」两级导航 */
async function buildGroups(
  requests: ResourcePickerRequest[],
  token: number
): Promise<boolean> {
  patchState({ stage: 'scanning', scanError: '', groups: [] });

  let packages;
  try {
    packages = (await fetchResourcePackages()).packages;
  } catch (err) {
    if (token !== session) {
      return false;
    }
    patchState({
      stage: 'error',
      scanError: apiErrorMessage(err, '资源包扫描失败'),
    });
    return false;
  }

  if (token !== session) {
    return false;
  }

  const groups: ResourceKindGroup[] = [];

  for (const { kind, packageIds } of normalizeRequests(requests)) {
    const limit = packageIds ? new Set(packageIds) : null;

    const buckets: ResourcePackageGroup[] = packages
      .filter((pkg) => (limit ? limit.has(pkg.id) : true))
      .map((pkg) => {
        const cached = entryCache.get(cacheKey(kind, pkg.id));
        return {
          packageId: pkg.id,
          packageName: pkg.name || pkg.id,
          declaredCount: contentCountOf(pkg, kind),
          status: cached ? 'ready' : 'idle',
          error: '',
          entries: cached ?? [],
        } as ResourcePackageGroup;
      })
      // 没声明这类资源的包不进导航
      .filter(
        (bucket) =>
          bucket.declaredCount !== null &&
          (bucket.declaredCount > 0 || bucket.entries.length > 0)
      );

    groups.push({ kind, meta: RESOURCE_KIND_META[kind], packages: buckets });
  }

  const firstKind = groups.find((group) => group.packages.length > 0)?.kind ?? '';
  const firstPackage =
    groups.find((group) => group.kind === firstKind)?.packages[0]?.packageId ?? '';

  if (firstKind && firstPackage) {
    lastPackageOfKind.set(firstKind, firstPackage);
  }

  patchState({
    stage: 'ready',
    groups,
    activeKind: firstKind,
    activePackageId: firstPackage,
  });

  return true;
}

function updateBucket(
  kind: ResourceKind,
  packageId: string,
  patch: Partial<ResourcePackageGroup>
) {
  const groups = state.value.groups.map((group) => {
    if (group.kind !== kind) {
      return group;
    }
    return {
      ...group,
      packages: group.packages.map((bucket) =>
        bucket.packageId === packageId ? { ...bucket, ...patch } : bucket
      ),
    };
  });

  patchState({ groups });
}

/**
 * 切换资源包时的「感知延迟」。
 *
 * 点击后先把 loading 状态点亮、让骨架/进度动画跑起来，缓冲这么久再真正发请求——
 * 否则请求在 10ms 内返回时，导航高亮 + 加载动画 + 列表替换三件事挤在同一帧，
 * 观感上是「卡一下然后突然换掉」。
 */
const SWITCH_SETTLE_MS = 300;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 每次导航切换递增；只有最新一轮的缓冲结束时才允许落地 */
let switchSeq = 0;

/** 拉某一组（大类 + 资源包）的条目 */
export async function loadPackageGroup(
  kind: ResourceKind,
  packageId: string,
  options: { immediate?: boolean } = {},
  seq = options.immediate ? switchSeq : ++switchSeq
): Promise<void> {
  const token = session;
  const cached = entryCache.get(cacheKey(kind, packageId));

  /** 本轮是否仍然是用户停留的那一组 */
  const stillCurrent = () => token === session && seq === switchSeq;

  // 缓存命中也要走一遍缓冲：否则整组内容会在同一帧被替换掉，
  // 观感是「闪一下」，反而比真实加载更晃眼。
  if (cached) {
    if (!options.immediate) {
      updateBucket(kind, packageId, { status: 'loading', error: '' });
      await delay(SWITCH_SETTLE_MS);
      if (!stillCurrent()) {
        return;
      }
    }
    updateBucket(kind, packageId, {
      status: 'ready',
      entries: cached,
      error: '',
    });
    return;
  }

  updateBucket(kind, packageId, { status: 'loading', error: '' });

  // 缓冲：先让加载动画播起来，再发请求；请求本身也在这之后再开始计时
  if (!options.immediate) {
    await delay(SWITCH_SETTLE_MS);
    // 缓冲期间用户可能又切走了，只让最后一次切换继续
    if (!stillCurrent() || !isActiveGroup(kind, packageId)) {
      return;
    }
  }

  try {
    const entries = (await listResources(
      kind,
      packageId
    )) as ResourceEntry<unknown>[];

    // 结果永远写进缓存（下次切回来能直接命中），但只有仍是当前组才更新 UI
    if (token === session) {
      entryCache.set(cacheKey(kind, packageId), entries);
    }
    if (!stillCurrent() || !isActiveGroup(kind, packageId)) {
      return;
    }

    updateBucket(kind, packageId, { status: 'ready', entries, error: '' });
  } catch (err) {
    if (!stillCurrent() || !isActiveGroup(kind, packageId)) {
      return;
    }
    updateBucket(kind, packageId, {
      status: 'error',
      error: apiErrorMessage(err, '资源加载失败'),
    });
  }
}

/** 当前导航是否停在这一组 */
function isActiveGroup(kind: ResourceKind, packageId: string): boolean {
  return (
    state.value.activeKind === kind && state.value.activePackageId === packageId
  );
}

/** 记住每个大类上次选中的资源包，来回切换不丢导航位置 */
const lastPackageOfKind = new Map<ResourceKind, string>();

/** 切换左侧大类；优先回到该类上次选中的资源包 */
export function selectKind(kind: ResourceKind) {
  const group = state.value.groups.find((item) => item.kind === kind);
  if (!group) {
    return;
  }

  const remembered = lastPackageOfKind.get(kind);
  const nextPackageId =
    (remembered && group.packages.some((bucket) => bucket.packageId === remembered)
      ? remembered
      : group.packages[0]?.packageId) ?? '';

  // 点的就是当前大类：不重新加载，否则会白闪一次骨架
  if (isActiveGroup(kind, nextPackageId) && nextPackageId) {
    return;
  }

  patchState({ activeKind: kind, activePackageId: nextPackageId });

  if (nextPackageId) {
    lastPackageOfKind.set(kind, nextPackageId);
    void loadPackageGroup(kind, nextPackageId);
  }
}

/** 切换子栏目（资源包） */
export function selectPackage(kind: ResourceKind, packageId: string) {
  // 点的就是当前资源包：不重新加载
  if (isActiveGroup(kind, packageId)) {
    return;
  }

  lastPackageOfKind.set(kind, packageId);
  patchState({ activeKind: kind, activePackageId: packageId });
  void loadPackageGroup(kind, packageId);
}

/** 确保当前导航对应的资源已加载（首次打开，不额外缓冲） */
export function ensureActiveLoaded() {
  const { activeKind, activePackageId } = state.value;
  if (!activeKind || !activePackageId) {
    return;
  }
  void loadPackageGroup(activeKind, activePackageId, { immediate: true });
}

/**
 * 打开选择框。
 * 单选返回一条结果，多选返回数组；用户取消或新请求打断时返回 `null`。
 */
export function openResourcePicker(
  requests: ResourcePickerRequest[],
  options: ResourcePickerOptions & { multiple?: false }
): Promise<ResourcePick | null>;
export function openResourcePicker(
  requests: ResourcePickerRequest[],
  options: ResourcePickerOptions & { multiple: true }
): Promise<ResourcePick[] | null>;
export function openResourcePicker(
  requests: ResourcePickerRequest[],
  options: ResourcePickerOptions = {}
): Promise<ResourcePick | ResourcePick[] | null> {
  // 上一次还没关就再开：让上一次直接返回 null
  resolver?.(null);
  resolver = null;

  const merged = { ...DEFAULT_OPTIONS, ...options };
  session += 1;
  const token = session;

  // 新一轮选择：导航位置重新从第一个大类开始，但保留各类上次选中的资源包
  lastPackageOfKind.clear();

  patchState({
    ...EMPTY_STATE,
    open: true,
    stage: 'scanning',
    options: merged,
  });

  void buildGroups(requests, token).then((ok) => {
    if (ok && token === session) {
      ensureActiveLoaded();
    }
  });

  return new Promise<ResourcePick[] | null>((resolve) => {
    resolver = resolve;
  }).then((picks) => {
    if (!picks) {
      return null;
    }
    return merged.multiple ? picks : (picks[0] ?? null);
  }) as Promise<ResourcePick | ResourcePick[] | null>;
}

/** 组件内部：确认选择 */
export function confirmResourcePicker(picks: ResourcePick[]) {
  const resolve = resolver;
  resolver = null;
  session += 1;
  patchState({ open: false });
  resolve?.(picks);
}

/** 组件内部：取消 / 关闭 */
export function cancelResourcePicker() {
  const resolve = resolver;
  resolver = null;
  session += 1;
  patchState({ open: false });
  resolve?.(null);
}

/** 组件内部：`v-model:show` 的可写入口 */
export function setResourcePickerOpen(open: boolean) {
  if (!open) {
    cancelResourcePicker();
  }
}

/** 页面卸载时兜底，避免 Promise 永远挂着 */
export function disposeResourcePicker() {
  cancelResourcePicker();
}

/** 资源包内容变动（如新增资源包）后清缓存 */
export function clearResourcePickerCache() {
  entryCache.clear();
}

