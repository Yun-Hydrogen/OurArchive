/**
 * 骨绑定预设（宿主侧骨骼预处理）。
 *
 * 只做一件事：把「语义部位」翻译成骨骼 / 插槽的匹配规则。
 * 纯数据 + 纯匹配函数，不依赖 Pixi，也不做坐标换算，因此可以单独在 node 里跑。
 *
 * 为什么要单独一个文件？
 * - 宿主只提供引擎无关原语（`getBone` / `findBones` / `findSlotBounds`）；
 * - 「头顶是哪根骨」「眼睛叫 L_Eye 还是 Eye_L」属于**引擎 / 资产约定**，
 *   集中在这里之后，接入新骨架只需要加一套预设，表情脚本与渲染器都不用改。
 *
 * 匹配规则语法
 * ------------
 * 每个部位给一组**候选规则**，按顺序尝试，第一个命中的胜出：
 *
 * ```ts
 * { bone: 'oa_head_top' }          // 精确实名（走 getBone，最快）
 * { slot: 'oa_mouth' }             // 精确插槽名
 * { bone: /^Head$/i }              // 正则骨骼名（走 findBones）
 * { slot: /^(Mouth|Mouse)/i }      // 正则插槽名
 * ```
 *
 * 约定优先级：**精确实名 > 正则**。全部规则都没命中时，`boneLocator.ts` 会返回固定偏移
 * （`source: 'offset'`）——本项目不做任何按比例猜位置的「角色兜底」。
 */

import type { SkeletonBoneInfo, SkeletonSlotBounds } from './skeletonTypes';

/** 支持的语义锚点（也是 `resolveEmotionAnchor()` 的 `anchor` 取值） */
export const ANCHOR_NAMES = [
  // 头部 / 脸
  'headTop',
  'headCenter',
  'halo',
  'faceCenter',
  'faceLeft',
  'faceRight',
  'forehead',
  'leftEye',
  'rightEye',
  'leftBrow',
  'rightBrow',
  'mouth',
  'nose',
  'chin',
  'leftCheek',
  'rightCheek',
  'leftEar',
  'rightEar',
  'hair',
  // 躯干
  'neck',
  'chest',
  'waist',
  'hip',
  // 手臂 / 手 / 武器
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftHand',
  'rightHand',
  'leftWeapon',
  'rightWeapon',
  // 腿 / 脚
  'leftThigh',
  'rightThigh',
  'leftKnee',
  'rightKnee',
  'leftFoot',
  'rightFoot',
  // 其它挂点
  'back',
  'tail',
  'leftWing',
  'rightWing',
] as const;

export type EmotionAnchorName = (typeof ANCHOR_NAMES)[number];

/** 一条匹配规则：骨骼或插槽，字符串=精确，正则=模糊 */
export interface BoneBindingRule {
  bone?: string | RegExp;
  slot?: string | RegExp;
}

/** 一个预设：语义部位 → 规则数组 */
export type BoneBindingPreset = Partial<Record<EmotionAnchorName, BoneBindingRule[]>>;

/** 定位时需要的骨骼查询能力，由 `useSkeletonStage` 提供 */
export interface BoneQuerySource {
  getBone(name: string): SkeletonBoneInfo | null;
  findBones(pattern: string | RegExp): SkeletonBoneInfo[];
  findSlotBounds(pattern: string | RegExp): SkeletonSlotBounds[];
}

/** 命中结果 */
export interface ResolvedBinding {
  anchor: EmotionAnchorName;
  source: 'bone' | 'slot';
  name: string;
  x: number;
  y: number;
  bone?: SkeletonBoneInfo;
  slot?: SkeletonSlotBounds;
  /** 命中的预设名；显式指定 preset 时为 undefined */
  preset?: string;
}

/**
 * 预设：一串「命名体系 → 规则表」。
 *
 * `resolveEmotionAnchor(ctx, anchor, preset)` 可以用名字选一个；不传则按
 * `PRESET_ORDER` 逐级回退（先自定义约定，再 BA，再通用英文）。
 */
export const BONE_BINDING_PRESETS: Record<string, BoneBindingPreset> = {
  /**
   * 我们的自定义约定。强烈建议自建骨架照这套命名，
   * 加完就能跳过后面所有启发式，100% 精准。
   */
  oa: {
    headTop: [{ bone: 'oa_head_top' }, { bone: 'emotion_head' }, { bone: 'emotion_anchor' }],
    headCenter: [{ bone: 'oa_head' }],
    halo: [{ bone: 'oa_halo' }, { slot: 'oa_halo' }],
    faceCenter: [{ bone: 'oa_face' }, { slot: 'oa_face' }],
    leftEye: [{ bone: 'oa_eye_l' }, { slot: 'oa_eye_l' }],
    rightEye: [{ bone: 'oa_eye_r' }, { slot: 'oa_eye_r' }],
    mouth: [{ bone: 'oa_mouth' }, { slot: 'oa_mouth' }],
    leftCheek: [{ bone: 'oa_cheek_l' }],
    rightCheek: [{ bone: 'oa_cheek_r' }],
    neck: [{ bone: 'oa_neck' }],
    chest: [{ bone: 'oa_chest' }],
    waist: [{ bone: 'oa_waist' }],
    hip: [{ bone: 'oa_hip' }],
    leftShoulder: [{ bone: 'oa_shoulder_l' }],
    rightShoulder: [{ bone: 'oa_shoulder_r' }],
    leftElbow: [{ bone: 'oa_elbow_l' }],
    rightElbow: [{ bone: 'oa_elbow_r' }],
    leftHand: [{ bone: 'oa_hand_l' }],
    rightHand: [{ bone: 'oa_hand_r' }],
    leftWeapon: [{ bone: 'oa_weapon_l' }, { bone: 'oa_weapon' }],
    rightWeapon: [{ bone: 'oa_weapon_r' }, { bone: 'oa_weapon' }],
    leftThigh: [{ bone: 'oa_thigh_l' }],
    rightThigh: [{ bone: 'oa_thigh_r' }],
    leftKnee: [{ bone: 'oa_knee_l' }],
    rightKnee: [{ bone: 'oa_knee_r' }],
    leftFoot: [{ bone: 'oa_foot_l' }],
    rightFoot: [{ bone: 'oa_foot_r' }],
    back: [{ bone: 'oa_back' }],
    tail: [{ bone: 'oa_tail' }],
    leftWing: [{ bone: 'oa_wing_l' }],
    rightWing: [{ bone: 'oa_wing_r' }],
  },

  /**
   * 蔚蓝档案（BA）Spine 资产。
   * 实际资产里骨骼只有 `root` / `PC_Layer` / `halo` 三根，脸和五官全靠**插槽**：
   * `00_default` / `01_normal` / `05_serious` … 是表情插槽，`halo` / `Halo_Blur` 是光环。
   *
   * 关键：脸只有一整块插槽，**没有独立的眼 / 嘴插槽**，也没有左右脸之分。
   * 所以这里只映射「真实存在」的 4 个部位；`leftEye` / `mouth` / `faceLeft` 等
   * 一律返回 `source: 'offset'`（默认位置），由用户脚本自己 `offsetX` / `offsetY` 摆放。
   */
  ba: {
    headTop: [{ bone: /^halo$/i }],
    halo: [{ slot: /^halo$/i }, { bone: /^halo$/i }],
    faceCenter: [{ slot: /^\d{2}([_a-z0-9]+)?$/i }],
    neck: [{ bone: /^PC_Layer$/i }],
  },

  /**
   * 通用英文命名（Spine 官方示例、Live2D 转 Spine、多数第三方角色）。
   * 左右成对部位由 `pairedRules()` 生成，同时覆盖：
   * `L_Eye` / `Eye_L` / `LeftEye` / `EyeLeft` 四种写法。
   */
  generic: (() => {
    const eye = pairedRules(['eye']);
    const brow = pairedRules(['brow', 'eyebrow']);
    const cheek = pairedRules(['cheek']);
    const ear = pairedRules(['ear']);
    const shoulder = pairedRules(['shoulder']);
    const elbow = pairedRules(['elbow', 'arm_lower', 'forearm']);
    const hand = pairedRules(['hand', 'wrist']);
    const weapon = pairedRules(['weapon', 'gun', 'item']);
    const thigh = pairedRules(['thigh', 'leg_upper', 'upper_leg']);
    const knee = pairedRules(['knee']);
    const foot = pairedRules(['foot', 'ankle', 'leg_lower', 'lower_leg']);
    const wing = pairedRules(['wing']);

    return {
      headTop: [{ bone: /^head$/i }],
      headCenter: [{ bone: /^head$/i }, { bone: /^face$/i }],
      hair: [{ bone: /^(hair|front_?hair|back_?hair)/i }],
      faceCenter: [{ bone: /^head$/i }, { bone: /^face$/i }],
      faceLeft: cheek.left,
      faceRight: cheek.right,
      forehead: [{ bone: /^(forehead|brow_?center)$/i }],
      leftEye: [...eye.left, { slot: /^(l_)?eye_?l(?:eft)?$/i }],
      rightEye: [...eye.right, { slot: /^(r_)?eye_?r(?:ight)?$/i }],
      leftBrow: brow.left,
      rightBrow: brow.right,
      mouth: [
        { bone: /^mouth$/i },
        { bone: /^mouse$/i },
        { slot: /^(mouth|mouse)$/i },
      ],
      nose: [{ bone: /^nose$/i }],
      chin: [{ bone: /^chin$/i }],
      leftCheek: cheek.left,
      rightCheek: cheek.right,
      leftEar: ear.left,
      rightEar: ear.right,
      neck: [{ bone: /^neck$/i }],
      chest: [{ bone: /^(chest|spine_?2|upper_?body)$/i }],
      waist: [{ bone: /^(waist|spine_?1|spine)$/i }],
      hip: [{ bone: /^(hip|pelvis|root_?pelvis)$/i }],
      leftShoulder: shoulder.left,
      rightShoulder: shoulder.right,
      leftElbow: elbow.left,
      rightElbow: elbow.right,
      leftHand: hand.left,
      rightHand: hand.right,
      leftWeapon: weapon.left,
      rightWeapon: weapon.right,
      leftThigh: thigh.left,
      rightThigh: thigh.right,
      leftKnee: knee.left,
      rightKnee: knee.right,
      leftFoot: foot.left,
      rightFoot: foot.right,
      back: [{ bone: /^back$/i }],
      tail: [{ bone: /^tail/i }],
      leftWing: wing.left,
      rightWing: wing.right,
    } satisfies BoneBindingPreset;
  })(),
};

/** 默认回退顺序：先自定义约定，再 BA，最后通用英文 */
export const PRESET_ORDER = ['oa', 'ba', 'generic'] as const;

/**
 * 生成左右成对部位的规则，覆盖四种常见命名：
 *
 * - `L_Eye` / `R_Eye`（下划线缩写前缀）
 * - `Eye_L` / `Eye_R`（下划线缩写后缀）
 * - `LeftEye` / `RightEye`（驼峰全称前缀）
 * - `EyeLeft` / `EyeRight`（驼峰全称后缀）
 *
 * `parts` 给出该部位所有可能的词根（如 `['elbow', 'arm_lower', 'armLower']`），
 * 驼峰写法会自动生成（`arm_lower` → `armLower`）。
 */
function pairedRules(parts: string[]): Record<'left' | 'right', BoneBindingRule[]> {
  const variants = new Set<string>();
  for (const part of parts) {
    variants.add(part);
    // snake → camel：arm_lower → armLower
    if (part.includes('_')) {
      variants.add(part.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()));
    }
  }

  const build = (short: string, long: string, suffix: string): BoneBindingRule[] => {
    const rules: BoneBindingRule[] = [];
    for (const part of variants) {
      const cap = part.charAt(0).toUpperCase() + part.slice(1);
      rules.push({ bone: new RegExp(`^(?:${short}_)?${part}_?${suffix}$`, 'i') });
      rules.push({ bone: new RegExp(`^${long}${cap}$`, 'i') });
      rules.push({ bone: new RegExp(`^${cap}${long}$`, 'i') });
      rules.push({ bone: new RegExp(`^${short}_${part}`, 'i') });
    }
    return rules;
  };

  return {
    left: build('l', 'left', 'l(?:eft)?'),
    right: build('r', 'right', 'r(?:ight)?'),
  };
}

/**
 * 预设自带的尺度约定（1 设计像素 = 多少角色本地单位）。
 *
 * - `ba`：蔚蓝档案的 Spine 资产按 **1:1** 使用设计像素（BA-Story 的容器
 *   `scale = 1` 直接挂在 spine 下，图片缩放按 `scale * 540 / width`），
 *   所以这里直接钉死 1.0，而不是从包围盒推算——BA 立绘含光环/武器，包围盒
 *   高达 2400 本地单位，按包围盒推算会把表情放大 2.4 倍。
 * - `oa` / `generic`：不写，交给 `boneLocator` 的头部优先推导。
 */
export const PRESET_UNITS: Record<string, number> = {
  ba: 1,
};

/** 取某个预设的固定尺度；没有则返回 null */
export function presetUnitOf(preset: string | undefined): number | null {
  if (!preset) {
    return null;
  }
  const unit = PRESET_UNITS[preset];
  return typeof unit === 'number' && unit > 0 ? unit : null;
}

function patternOf(rule: BoneBindingRule) {
  if (rule.bone !== undefined) {
    return { kind: 'bone' as const, pattern: rule.bone };
  }
  if (rule.slot !== undefined) {
    return { kind: 'slot' as const, pattern: rule.slot };
  }
  return null;
}

/** 精确名走 getBone（省一次全量遍历），正则走 findBones */
function findBone(source: BoneQuerySource, pattern: string | RegExp): SkeletonBoneInfo | null {
  if (typeof pattern === 'string') {
    return source.getBone(pattern);
  }
  return source.findBones(pattern)[0] ?? null;
}

/**
 * 一个正则会命中多个插槽（BA 的 `00_default` / `01_normal` / … 全是脸），
 * 这里按部位挑最合适的一个，避免随机取第一个。
 */
function pickSlot(
  slots: SkeletonSlotBounds[],
  anchor: EmotionAnchorName
): SkeletonSlotBounds | null {
  if (slots.length === 0) {
    return null;
  }
  if (slots.length === 1) {
    return slots[0];
  }

  if (anchor === 'leftEye' || anchor === 'leftCheek' || anchor === 'leftEar') {
    return [...slots].sort((a, b) => a.x - b.x)[0];
  }
  if (anchor === 'rightEye' || anchor === 'rightCheek' || anchor === 'rightEar') {
    return [...slots].sort((a, b) => b.x - a.x)[0];
  }

  // 其它部位取「最靠上」的那块（Spine 的 y 轴向上）
  return [...slots].sort((a, b) => b.y + b.height / 2 - (a.y + a.height / 2))[0];
}

/**
 * 用一组规则解析某个部位。
 *
 * @param source 骨骼查询能力（`useSkeletonStage` 的返回值即可）
 * @param anchor 语义部位，见 `ANCHOR_NAMES`
 * @param preset 只用一个预设；不传则按 `PRESET_ORDER` 全部试一遍
 */
export function resolveBoneBinding(
  source: BoneQuerySource,
  anchor: EmotionAnchorName,
  preset?: string
): ResolvedBinding | null {
  const names = preset ? [preset] : [...PRESET_ORDER];

  for (const presetName of names) {
    const table = BONE_BINDING_PRESETS[presetName];
    const rules = table?.[anchor];
    if (!rules) {
      continue;
    }

    for (const rule of rules) {
      const target = patternOf(rule);
      if (!target) {
        continue;
      }

      if (target.kind === 'bone') {
        const bone = findBone(source, target.pattern);
        if (bone) {
          return {
            anchor,
            source: 'bone',
            name: bone.name,
            x: bone.x,
            y: bone.y,
            bone,
            preset: preset ? undefined : presetName,
          };
        }
        continue;
      }

      const slot = pickSlot(source.findSlotBounds(target.pattern), anchor);
      if (slot) {
        return {
          anchor,
          source: 'slot',
          name: slot.name,
          x: slot.x + slot.width / 2,
          y: slot.y + slot.height / 2,
          slot,
          preset: preset ? undefined : presetName,
        };
      }
    }
  }

  return null;
}

/** 列出某个部位在所有预设里会尝试哪些规则（文档 / 调试用） */
export function describeBoneBinding(
  anchor: EmotionAnchorName
): Array<{ preset: string; kind: 'bone' | 'slot'; pattern: string }> {
  const rows: Array<{ preset: string; kind: 'bone' | 'slot'; pattern: string }> = [];

  for (const presetName of PRESET_ORDER) {
    const rules = BONE_BINDING_PRESETS[presetName]?.[anchor];
    if (!rules) {
      continue;
    }
    for (const rule of rules) {
      const target = patternOf(rule);
      if (!target) {
        continue;
      }
      rows.push({
        preset: presetName,
        kind: target.kind,
        pattern:
          target.pattern instanceof RegExp ? target.pattern.source : String(target.pattern),
      });
    }
  }

  return rows;
}
