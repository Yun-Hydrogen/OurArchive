/**
 * 语义挂载解析（宿主侧骨骼预处理）。
 *
 * 流程只有两步，**没有任何角色兜底**：
 *
 * 1. **查预设** —— 用 `boneBindings.ts` 的规则表按语义部位找骨骼 / 插槽；
 * 2. **没命中就偏移** —— 视为「未适配的骨架」，从角色原点按固定设计像素偏移摆放，
 *    由资源包作者用 `mountAt()` 的 `offsetX` / `offsetY` / `scale` 自己微调。
 *
 * 为什么不做几何推断？
 * 几何推断（按脸插槽 / 光环 / 包围盒比例猜五官）看着聪明，实际是「角色兜底」：
 * 每换一套资产就要重新猜系数，不同角色的脸插槽有的可见有的不可见，
 * 结果完全不可预测（同一份表情在某些角色上会掉到膝盖）。
 * 现在的约定很明确：**适配过就精确，没适配就摆一个固定位置让人自己调。**
 */

import {
  ANCHOR_NAMES,
  BONE_BINDING_PRESETS,
  PRESET_ORDER,
  presetUnitOf,
  resolveBoneBinding,
  type BoneQuerySource,
  type EmotionAnchorName,
  type ResolvedBinding,
} from './boneBindings';

export * from './boneBindings';

/** 设计框宽度：1 设计像素 = 540 分之一个设计框宽 */
export const DESIGN_FRAME_WIDTH = 540;

/**
 * 未绑定时的**默认位置**（设计像素，以角色原点为参考）。
 *
 * 项目只回答两件事：
 * 1. 这个部位**能不能绑**（预设里有没有规则）；
 * 2. 绑不上时给一个**默认位置**，让表情至少出现在角色上半身而不是原点。
 *
 * **具体偏移由用户脚本自己负责** —— 项目不预设任何「按角色微调」的数值。
 * 脚本想要别的落点，就自己给 `ctx.mountAt(anchor, { offsetX, offsetY, scale })`。
 */
export const DEFAULT_POSITION = { x: 0, y: -0.42 * 1012 } as const;

/** 角色整体包围盒（角色根容器本地坐标），仅用于换算「未适配骨架」的尺度 */
export interface LocatorBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 定位需要的全部输入 */
export interface BoneLocatorSource extends BoneQuerySource {
  /** 角色本地坐标系下的内容包围盒 */
  getLocalBounds(): LocatorBounds | null;
}

/** 解析结果 */
export interface EmotionAnchor {
  /**
   * - `bone` / `slot`：这个部位**能绑**，坐标精确
   * - `offset`：这个部位**绑不上**，坐标只是 `DEFAULT_POSITION`，用户脚本自行调整
   */
  source: 'bone' | 'slot' | 'offset';
  /** 命中的名字（bone / slot 时有效） */
  name?: string;
  /** 角色本地坐标 */
  x: number;
  y: number;
  /** 1 设计像素对应的角色本地单位 */
  unit: number;
  /** 命中的预设；`offset` 时为 undefined */
  preset?: string;
}

/* --------------------------- 公开入口 --------------------------- */

/**
 * 解析一个语义锚点。
 *
 * 项目只回答「这个部位能不能绑」：
 * - 预设里有规则 → `source: 'bone' | 'slot'`，坐标精确；
 * - 没有规则 → `source: 'offset'`，坐标是 `DEFAULT_POSITION`（角色原点上方），
 *   **不按角色做任何微调**，落点由用户脚本用 `offsetX` / `offsetY` 自己负责。
 *
 * @param source 骨骼 / 插槽 / 包围盒查询能力（`useSkeletonStage` 的返回值即可）
 * @param anchor 语义部位，见 `ANCHOR_NAMES`
 * @param preset 只用一个预设；不传则按 `PRESET_ORDER` 回退
 */
export function resolveEmotionAnchor(
  source: BoneLocatorSource,
  anchor: EmotionAnchorName,
  preset?: string
): EmotionAnchor {
  const hit = resolveBoneBinding(source, anchor, preset);

  if (hit) {
    const unit = resolveUnit(source, hit);
    return {
      source: hit.source,
      name: hit.name,
      x: hit.x,
      y: hit.y,
      unit,
      preset: hit.preset,
    };
  }

  // 绑不上：只给默认位置，不做任何按角色的偏移。
  // 尺度沿用同族预设（例如 BA 的 `PRESET_UNITS.ba = 1`），这样未绑定部位与
  // 已绑定部位的表情尺寸一致；连预设都没有时才按包围盒换算。
  const sibling = resolveBoneBinding(source, 'headTop', preset);
  const unit = resolveUnit(source, sibling);
  return {
    source: 'offset',
    x: DEFAULT_POSITION.x * unit,
    y: DEFAULT_POSITION.y * unit,
    unit,
    preset: sibling?.preset,
  };
}

/** 一次解析全部锚点（调试 / 面板用） */
export function resolveAllAnchors(
  source: BoneLocatorSource,
  preset?: string
): Record<string, EmotionAnchor> {
  const result: Record<string, EmotionAnchor> = {};
  for (const anchor of ANCHOR_NAMES) {
    result[anchor] = resolveEmotionAnchor(source, anchor, preset);
  }
  return result;
}

/* --------------------------- 尺度 --------------------------- */

/**
 * 1 设计像素对应多少角色本地单位。
 *
 * **命中预设时**：预设自带固定尺度（`PRESET_UNITS`）优先，其次是专用标记骨的缩放。
 * 预设没写固定尺度时按角色包围盒换算 —— 这是唯一的尺度依据，不再按脸/光环猜。
 */
export function resolveUnit(
  source: BoneLocatorSource,
  resolved: ResolvedBinding | null
): number {
  const presetUnit = presetUnitOf(resolved?.preset);
  if (presetUnit !== null) {
    return presetUnit;
  }

  // 专用标记骨（oa_*）自带缩放 = 作者已经在控制尺度
  if (resolved?.bone && /^oa_/i.test(resolved.name)) {
    const scale = Math.max(
      Math.abs(resolved.bone.scaleX) || 0,
      Math.abs(resolved.bone.scaleY) || 0
    );
    if (scale > 0) {
      return scale;
    }
  }

  return boundsUnit(source);
}

function boundsUnit(source: BoneLocatorSource): number {
  const bounds = safeBounds(source);
  if (bounds && bounds.height > 0) {
    return bounds.height / 1012;
  }
  if (bounds && bounds.width > 0) {
    return bounds.width / DESIGN_FRAME_WIDTH;
  }
  return 1;
}

function safeBounds(source: BoneLocatorSource): LocatorBounds | null {
  try {
    return source.getLocalBounds();
  } catch {
    return null;
  }
}

/* --------------------------- 辅助 --------------------------- */

/** 预设名列表（给设置面板 / 文档用） */
export function listBindingPresets(): string[] {
  return [...PRESET_ORDER];
}

/** 识别当前骨架属于哪个预设（用于 UI 显示「已适配 / 未适配」） */
export function detectPreset(source: BoneLocatorSource): string | null {
  for (const name of PRESET_ORDER) {
    if (resolveBoneBinding(source, 'headTop', name)) {
      return name;
    }
  }
  return null;
}
