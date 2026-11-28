import type * as PIXI from 'pixi.js'
import type gsap from 'gsap'
import type {
  SkeletonBoneInfo,
  SkeletonSlotBounds,
} from '@/modules/SkeletonRender/skeletonTypes'
import type { ResolveAnchorResult } from './useEmotionPlayer'

/** 表情脚本 API 版本，破坏性改动时递增 */
export const EMOTION_SCRIPT_API_VERSION = 1

/** 表情脚本可用的逐帧回调（delta 单位为秒） */
export interface EmotionTicker {
  add(callback: (deltaSeconds: number) => void): void
  remove(callback: (deltaSeconds: number) => void): void
}

/** 表情脚本可用的音频控制 */
export interface EmotionAudioHandle {
  element: HTMLAudioElement | null
  play(): void
  stop(): void
}

/**
 * 传给表情脚本的上下文。
 * `container` 已挂在角色头部锚点，坐标原点即锚点，内部使用 540×1012 设计像素；
 * `designUnit` 表示 1 设计像素对应的舞台全局像素，通常不需要手动换算。
 */
export interface EmotionScriptContext {
  apiVersion: number
  id: string
  container: PIXI.Container
  /**
   * 与角色本地坐标系 1:1 对齐的覆盖层容器（始终位于角色之上，自动跟随画布平移与缩放）。
   * 适合资源包脚本自行按骨骼/插槽语义定位（头顶、眼睛、嘴巴等）。
   */
  localContainer: PIXI.Container
  character: PIXI.Container
  /** 键为图片文件名（如 `heart.png`）与完整 URL */
  textures: Record<string, PIXI.Texture>
  images: string[]
  designUnit: number
  /** 是否循环播放；`loop: true` 时宿主不因脚本播完而自动停止 */
  loop: boolean
  signal: AbortSignal
  PIXI: typeof PIXI
  gsap: typeof gsap
  /** 素材/脚本按 540×1012 设计框定位：nx/ny 为相对角色包围盒的 0–1 比例 */
  framePoint(nx: number, ny: number): { x: number; y: number }
  /** 角色在自身本地坐标系下的包围盒 */
  getLocalBounds(): PIXI.Rectangle
  /** 按名称精确查询骨骼（角色本地坐标） */
  getBone(name: string): SkeletonBoneInfo | null
  /** 按名称或正则查询骨骼列表（角色本地坐标） */
  findBones(pattern: string | RegExp): SkeletonBoneInfo[]
  /** 按名称或正则查询当前激活插槽的包围盒（角色本地坐标） */
  findSlotBounds(pattern: string | RegExp): SkeletonSlotBounds[]
  /**
   * 语义挂载：由**宿主**解析语义部位并返回一个原点落在该部位、按语义尺度缩放、
   * 内部仍以设计像素作画的容器。
   *
   * 第一个参数可以是**优先级列表**：
   *
   * ```js
   * const { container } = ctx.mountAt(['headTop', 'faceCenter'], { offsetY: -20 })
   * ```
   *
   * 从高到低依次尝试，第一个「能绑上」的部位胜出；全都绑不上时退回宿主默认位置。
   */
  mountAt(anchors: string | readonly string[], options?: MountAtOptions): MountAtHandle | null
  /** 列出全部语义部位名（`headTop` / `leftEye` / `mouth` …） */
  readonly anchorNames: readonly string[]
  /**
   * 由脚本主动结束表情（淡出播完后收尾）。
   * 宿主不再按固定时长自动清理，脚本若自行计时就用它收尾。
   */
  stop(): void
  ticker: EmotionTicker
  audio: EmotionAudioHandle
  onCleanup(cleanup: () => void): void
}

/** `mountAt()` 的可选项 */
export interface MountAtOptions {
  /**
   * 绑定优先级列表：从高到低依次尝试，第一个**能绑上**的部位胜出。
   *
   * ```js
   * ctx.mountAt(['mouth', 'faceCenter', 'headTop'])  // 嘴 → 脸 → 头顶
   * ```
   *
   * 单给一个名字等价于只写一个元素的列表。
   * 全部部位都绑不上时，退回宿主给的默认位置。
   */
  anchors?: string | readonly string[]
  /** 只用一个骨绑定预设（`'oa'` / `'ba'` / `'generic'`），默认全部依次回退 */
  preset?: string
  /** 在锚点上再偏移若干**设计像素** */
  offsetX?: number
  offsetY?: number
  /** 在语义尺度上再乘倍数（调表情大小） */
  scale?: number
  /** 是否每 50ms 重新解析锚点以跟随骨骼动画，默认 true */
  follow?: boolean
}

/** `mountAt()` 的返回值 */
export interface MountAtHandle {
  /** 脚本作画用的容器；原点是锚点，单位是设计像素 */
  container: PIXI.Container
  /** 1 设计像素对应的角色本地单位（已乘 `scale`） */
  readonly unit: number
  /** 当前解析到的锚点信息 */
  readonly anchor: ResolveAnchorResult | null
  /** 立即重新解析一次 */
  refresh(): void
  /** 卸载容器；已自动注册到 `onCleanup` */
  dispose(): void
}

/** 表情脚本导出的工厂函数，可返回清理函数 */
export type EmotionScriptFactory = (
  context: EmotionScriptContext
) =>
  | void
  | (() => void)
  | PromiseLike<void | (() => void)>

export interface LoadEmotionScriptOptions {
  /**
   * 忽略浏览器模块缓存，重新拉取脚本源码。
   * 同时会把脚本内的相对 `import` 改写成带版本号的绝对 URL，
   * 让 `./shared.js` 这类共用子模块也一起失效。
   */
  reload?: boolean
}

/** 匹配 `from './x.js'`、`import './x.js'`、`import('./x.js')` 里的相对说明符 */
const RELATIVE_SPECIFIER_PATTERNS = [
  /(\bfrom\s*)(['"])(\.{1,2}\/[^'"]*)\2/g,
  /(\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]*)\2/g,
  /(\bimport\s+)(['"])(\.{1,2}\/[^'"]*)\2/g,
]

/**
 * 把相对导入改写成绝对 URL 并追加版本号。
 * 浏览器按完整 URL 缓存模块，子模块（如 `./shared.js`）不会因为父脚本 URL 变化而失效，
 * 只能改写说明符本身。
 */
function rewriteRelativeSpecifiers(
  source: string,
  baseUrl: string,
  version: string
): string {
  return RELATIVE_SPECIFIER_PATTERNS.reduce(
    (text, pattern) =>
      text.replace(pattern, (match, prefix: string, quote: string, specifier: string) => {
        try {
          const resolved = new URL(specifier, baseUrl)
          resolved.searchParams.set('v', version)
          return `${prefix}${quote}${resolved.href}${quote}`
        } catch {
          return match
        }
      }),
    source
  )
}

function resolveAbsoluteUrl(url: string): string {
  const base =
    typeof window !== 'undefined' ? window.location.href : 'http://localhost/'
  return new URL(url, base).href
}

/** 以「源码 → Blob 模块」的方式导入，绕过父脚本与子模块的模块表缓存 */
async function importFreshModule(
  url: string,
  version: string
): Promise<Record<string, unknown>> {
  const absoluteUrl = resolveAbsoluteUrl(url)
  const response = await fetch(absoluteUrl, { cache: 'no-cache' })
  if (!response.ok) {
    throw new Error(`脚本拉取失败：HTTP ${response.status}`)
  }

  const source = await response.text()
  const rewritten = rewriteRelativeSpecifiers(source, absoluteUrl, version)
  const blob = new Blob([rewritten], { type: 'text/javascript' })
  const blobUrl = URL.createObjectURL(blob)

  try {
    return (await import(/* @vite-ignore */ blobUrl)) as Record<string, unknown>
  } finally {
    // 模块已实例化并求值；延迟回收，避免脚本内部再发起的动态 import 丢失 base URL
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
  }
}

function pickFactory(
  module: Record<string, unknown>,
  exportName: string
): EmotionScriptFactory {
  const fallback = module.default as Record<string, unknown> | undefined
  const candidate =
    module[exportName] ?? fallback?.[exportName] ?? fallback ?? module.default

  if (typeof candidate !== 'function') {
    throw new Error(`表情脚本未导出可调用的 "${exportName}"`)
  }

  return candidate as EmotionScriptFactory
}

/**
 * 动态加载资源包内的表情脚本。
 * URL 来自本机 API（`/api/packages/:id/...`），仅允许同源脚本。
 */
export async function loadEmotionScript(
  url: string,
  exportName: string,
  options: LoadEmotionScriptOptions = {}
): Promise<EmotionScriptFactory> {
  if (!options.reload) {
    const module = (await import(/* @vite-ignore */ url)) as Record<string, unknown>
    return pickFactory(module, exportName)
  }

  const version = `${Date.now()}`
  try {
    return pickFactory(await importFreshModule(url, version), exportName)
  } catch (error) {
    // 只有「模块说明符无法解析」才退回普通导入；
    // 脚本自身的 SyntaxError / 运行时错误必须原样抛出，否则会掩盖真正的问题
    const message = error instanceof Error ? error.message : String(error)
    if (/resolve module specifier|Invalid URL/i.test(message)) {
      const fallbackUrl = new URL(resolveAbsoluteUrl(url))
      fallbackUrl.searchParams.set('reload', version)
      const module = (await import(
        /* @vite-ignore */ fallbackUrl.href
      )) as Record<string, unknown>
      return pickFactory(module, exportName)
    }
    throw error
  }
}
