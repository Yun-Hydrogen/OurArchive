/**
 * 资源提供者（Resource Providers）。
 *
 * `ResourcePicker` 只认识「资源大类」这一个概念：谁需要资源，就用 `ResourceKind`
 * 说出需要哪几类；要什么具体数据，由这里的提供者负责向对应的资源模块取数，
 * 再统一转成 `ResourceEntry` 交给选择器渲染。
 *
 * 新增一类可选资源 = 在这里加一条 `RESOURCE_KIND_META` + 一个 loader，
 * 选择器本身不用改。
 */
import {
  fetchPackageBackgrounds,
  fetchPackageCharacters,
  fetchPackageEmotions,
  fetchPackageMusic,
  fetchPackageSkeletons,
  fetchPackageSounds,
} from '@/modules/API/packagesApi';
import type {
  PackageBackground,
  PackageCharacter,
  PackageEmotion,
  PackageMusic,
  PackageSkeleton,
  PackageSound,
} from '@/modules/API/types';
import { formatBytes, formatDurationDecimal } from '@/utils/format';

/** 选择器支持的资源大类 */
export type ResourceKind =
  | 'character'
  | 'skeleton'
  | 'background'
  | 'music'
  | 'sound'
  | 'emotion';

/** 一个大类的展示信息与它在 `package.yml` 里对应的内容键 */
export interface ResourceKindMeta {
  kind: ResourceKind;
  /** 左侧导航里的分组名 */
  label: string;
  /** 分组图标（完整 FontAwesome class，与项目其他位置一致） */
  icon: string;
  /** 缩略图形状：角色用圆形，其余用方形 */
  shape: 'circle' | 'square';
  /** `package.yml` 的 `package_content` 键；也用于判断某个包是否含这类资源 */
  contentKey: string;
}

/** 导航里的固定展示顺序：先角色的「大件」，再零碎素材 */
export const RESOURCE_KIND_ORDER: readonly ResourceKind[] = [
  'character',
  'skeleton',
  'background',
  'music',
  'sound',
  'emotion',
];

export const RESOURCE_KIND_META: Record<ResourceKind, ResourceKindMeta> = {
  character: {
    kind: 'character',
    label: '角色',
    icon: 'fa-solid fa-user',
    shape: 'circle',
    contentKey: 'hasCharacter',
  },
  skeleton: {
    kind: 'skeleton',
    label: '骨骼',
    icon: 'fa-solid fa-person',
    shape: 'square',
    contentKey: 'Skeletons',
  },
  background: {
    kind: 'background',
    label: '背景',
    icon: 'fa-solid fa-image',
    shape: 'square',
    contentKey: 'Backgrounds',
  },
  music: {
    kind: 'music',
    label: '背景音乐',
    icon: 'fa-solid fa-music',
    shape: 'square',
    contentKey: 'BackgroundMusic',
  },
  sound: {
    kind: 'sound',
    label: '音效',
    icon: 'fa-solid fa-volume-high',
    shape: 'square',
    contentKey: 'Sounds',
  },
  emotion: {
    kind: 'emotion',
    label: '表情',
    icon: 'fa-solid fa-face-smile',
    shape: 'square',
    contentKey: 'Emotions',
  },
};

/** 一条候选项；`value` 是该大类的原生 DTO，原样交回调用方 */
export interface ResourceEntry<T = unknown> {
  /** 同一大类、同一资源包内唯一 */
  key: string;
  label: string;
  description?: string;
  /** 右下角等宽小标签（类型 / 体积 / 时长） */
  meta?: string;
  thumbnail?: string;
  /** 无缩略图时的占位文字，缺省取 `label` 首字 */
  placeholder?: string;
  /** 展示但不可选（如缺文件、骨骼不完整） */
  disabled?: boolean;
  value: T;
}

/** 角色类资源的业务数据：顺带解析出可用的立绘 id */
export interface CharacterResourceValue {
  character: PackageCharacter;
  /** 首选立绘 id；角色没有可用立绘时为空串 */
  skeletonId: string;
}

/** 各大类 `ResourceEntry.value` 的形状 */
export interface ResourceValueMap {
  character: CharacterResourceValue;
  skeleton: PackageSkeleton;
  background: PackageBackground;
  music: PackageMusic;
  sound: PackageSound;
  emotion: PackageEmotion;
}

/** 某个资源包声明支持某大类时，返回它的条目数；不支持返回 `null` */
export function contentCountOf(
  pkg: { contents: Array<{ key: string; exists: boolean; count: number }> },
  kind: ResourceKind
): number | null {
  const contentKey = RESOURCE_KIND_META[kind].contentKey;
  const content = pkg.contents.find((item) => item.key === contentKey);
  if (!content || !content.exists) {
    return null;
  }
  return content.count;
}

function skeletonKindLabel(kind: PackageSkeleton['kind']): string {
  if (kind === 'spine') return 'Spine';
  if (kind === 'dragonbones') return 'DragonBones';
  return '未知格式';
}

/** 角色优先使用已存在的绑定立绘，其次回退到第一条声明 */
function preferredSkeletonId(character: PackageCharacter): string {
  return (
    character.spines.find((item) => item.exists)?.id ??
    character.spine[0] ??
    ''
  );
}

async function loadCharacters(
  packageId: string
): Promise<ResourceEntry<CharacterResourceValue>[]> {
  const { characters } = await fetchPackageCharacters(packageId);

  return characters.map((character) => {
    const skeletonId = preferredSkeletonId(character);
    const label = character.name || character.name_id;
    const meta = [character.school, character.club].filter(Boolean).join(' · ');

    return {
      key: character.name_id,
      label,
      description: meta || '角色立绘',
      thumbnail: character.avatarUrl || undefined,
      placeholder: label.slice(0, 1),
      // 没有可用立绘的角色在「选角色当底图」这类场景里没有意义
      disabled: !skeletonId,
      value: { character, skeletonId },
    };
  });
}

async function loadSkeletons(
  packageId: string
): Promise<ResourceEntry<PackageSkeleton>[]> {
  const { skeletons } = await fetchPackageSkeletons(packageId);

  return skeletons.map((skeleton) => ({
    key: skeleton.id,
    label: skeleton.id,
    description: `${skeleton.files.length} 个文件 · ${formatBytes(skeleton.totalSize)}`,
    meta: skeletonKindLabel(skeleton.kind),
    placeholder: '骨',
    disabled: !skeleton.complete,
    value: skeleton,
  }));
}

async function loadBackgrounds(
  packageId: string
): Promise<ResourceEntry<PackageBackground>[]> {
  const { categories } = await fetchPackageBackgrounds(packageId);
  const entries: ResourceEntry<PackageBackground>[] = [];

  for (const category of categories) {
    for (const image of category.images) {
      entries.push({
        key: image.path,
        label: image.name,
        description: category.id ? category.label : '未分类',
        meta: formatBytes(image.size),
        thumbnail: image.url,
        value: image,
      });
    }
  }

  return entries;
}

async function loadMusic(
  packageId: string
): Promise<ResourceEntry<PackageMusic>[]> {
  const { music } = await fetchPackageMusic(packageId);

  return music.map((track) => ({
    key: track.name_id,
    label: track.title || track.name_id,
    description: [track.artist, track.filename].filter(Boolean).join(' · '),
    meta: track.duration >= 0 ? formatDurationDecimal(track.duration) : undefined,
    placeholder: '♪',
    disabled: !track.exists,
    value: track,
  }));
}

async function loadSounds(
  packageId: string
): Promise<ResourceEntry<PackageSound>[]> {
  const { sounds } = await fetchPackageSounds(packageId);

  return sounds.map((sound) => ({
    key: sound.id_name,
    label: sound.description || sound.id_name,
    description: `${sound.categoryLabel} · ${sound.original_filename}`,
    meta: sound.duration >= 0 ? formatDurationDecimal(sound.duration) : undefined,
    placeholder: '声',
    disabled: !sound.exists,
    value: sound,
  }));
}

async function loadEmotions(
  packageId: string
): Promise<ResourceEntry<PackageEmotion>[]> {
  const { emotions } = await fetchPackageEmotions(packageId);

  return emotions.map((emotion) => ({
    key: emotion.id,
    label: emotion.name || emotion.id,
    description: emotion.description || undefined,
    meta: emotion.hasScript ? 'JS' : '无脚本',
    thumbnail: emotion.images[0],
    placeholder: '表',
    disabled: !emotion.exists,
    value: emotion,
  }));
}

const LOADERS: {
  [K in ResourceKind]: (packageId: string) => Promise<ResourceEntry<ResourceValueMap[K]>[]>;
} = {
  character: loadCharacters,
  skeleton: loadSkeletons,
  background: loadBackgrounds,
  music: loadMusic,
  sound: loadSounds,
  emotion: loadEmotions,
};

/** 向资源模块请求某个资源包下的一类资源 */
export async function listResources<K extends ResourceKind>(
  kind: K,
  packageId: string
): Promise<ResourceEntry<ResourceValueMap[K]>[]> {
  const loader = LOADERS[kind] as (
    id: string
  ) => Promise<ResourceEntry<ResourceValueMap[K]>[]>;
  return loader(packageId);
}
