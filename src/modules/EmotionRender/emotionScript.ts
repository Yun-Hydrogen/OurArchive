import type * as PIXI from 'pixi.js'
import type gsap from 'gsap'
import type {
  SkeletonBoneInfo,
  SkeletonSlotBounds,
} from '@/modules/SkeletonRender/skeletonTypes'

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
  duration: number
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
  ticker: EmotionTicker
  audio: EmotionAudioHandle
  onCleanup(cleanup: () => void): void
}

/** 表情脚本导出的工厂函数，可返回清理函数 */
export type EmotionScriptFactory = (
  context: EmotionScriptContext
) =>
  | void
  | (() => void)
  | Promise<void | (() => void)>

export interface LoadEmotionScriptOptions {
  /**
   * 忽略浏览器模块缓存，重新拉取脚本源码。
   * 同时会把脚本内的相对 `import` 改写成带版本号的绝对 URL，
   * 让 `./_locator.js` 这类共用子模块也一起失效。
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
 * 浏览器按完整 URL 缓存模块，子模块（如 `_locator.js`）不会因为父脚本 URL 变化而失效，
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
