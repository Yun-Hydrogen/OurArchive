import { onBeforeUnmount, ref } from 'vue'
import * as PIXI from 'pixi.js'
import gsap from 'gsap'
import type { PackageEmotion } from '../API/types'
import type {
  SkeletonBoneInfo,
  SkeletonSlotBounds,
} from '../SkeletonRender/skeletonTypes'
import { useGlobalConfig } from '../ConfigProvider/useGlobalConfig'
import { useBackgroundMusic } from '../AudioPlayer/useBackgroundMusic'
import {
  EMOTION_SCRIPT_API_VERSION,
  loadEmotionScript,
  type EmotionAudioHandle,
  type EmotionScriptContext,
  type EmotionTicker,
  type MountAtHandle,
  type MountAtOptions,
} from './emotionScript'
import { ANCHOR_NAMES } from '@/modules/SkeletonRender/boneBindings'

/** 跟随骨骼动画时重新解析锚点的间隔（毫秒） */
const ANCHOR_REFRESH_INTERVAL = 50

/** 语义部位名列表，直接透传给脚本 */
const ANCHOR_NAME_LIST: readonly string[] = ANCHOR_NAMES

/**
 * 宿主解析出的语义锚点（角色本地坐标 + 尺度）。
 * 与 `SkeletonRender/boneLocator.ts` 的 `EmotionAnchor` 同构，这里重复声明是为了
 * 避免 EmotionRender 反向依赖 SkeletonRender 的实现文件。
 */
export interface ResolveAnchorResult {
  /** `offset` 表示未适配骨架，坐标只是占位，需要调用方自己微调 */
  source: 'bone' | 'slot' | 'offset'
  name?: string
  x: number
  y: number
  unit: number
  preset?: string
}

/** 表情播放所需的舞台能力，`useSkeletonStage` 的返回值直接满足 */
export interface EmotionStageAccess {
  /** 角色根容器（Spine / DragonBones） */
  getMountRoot(): PIXI.Container | null
  /** 头顶锚点的角色本地坐标 */
  getHeadAnchor(): { x: number; y: number } | null
  /** 覆盖层：始终位于角色之上 */
  getOverlayRoot(): PIXI.Container | null
  /** 头顶锚点的舞台全局坐标 */
  getHeadGlobalAnchor(): { x: number; y: number } | null
  /** 1 设计像素对应的舞台全局像素 */
  getDesignScale(): number | null
  /** 角色包围盒（角色根容器本地坐标） */
  getCharacterFrame(): PIXI.Rectangle | null
  getBone?(name: string): SkeletonBoneInfo | null
  findBones?(pattern: string | RegExp): SkeletonBoneInfo[]
  findSlotBounds?(pattern: string | RegExp): SkeletonSlotBounds[]
  /** 语义锚点解析（宿主侧骨骼预处理，见 `SkeletonRender/boneLocator.ts`） */
  resolveAnchor?(anchor: string, preset?: string): ResolveAnchorResult | null
  invalidate?(): void
}

interface ActiveSession {
  id: string
  anchorHost: PIXI.Container
  container: PIXI.Container
  localHost: PIXI.Container
  localContainer: PIXI.Container
  character: PIXI.Container
  audio: HTMLAudioElement | null
  abort: AbortController
  cleanups: Set<() => void>
  frameCallbacks: Set<(deltaSeconds: number) => void>
  raf: number
  finished: boolean
}

function fileNameOf(url: string): string {
  const clean = url.split('?')[0] ?? url
  const segment = clean.split('/').pop() ?? clean
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 等脚本自己播完。
 * `emotions.yml` 不再声明时长，节奏完全由脚本的时间轴决定；
 * 停止 / 切换表情时会 abort，这时不必等时间轴自然结束。
 */
async function whenSettled(
  value: PromiseLike<unknown>,
  signal: AbortSignal
): Promise<void> {
  if (signal.aborted) {
    return
  }

  let onAbort: (() => void) | null = null

  try {
    await Promise.race([
      Promise.resolve(value).catch(() => undefined),
      new Promise<void>((resolve) => {
        const handler = () => resolve()
        onAbort = handler
        signal.addEventListener('abort', handler, { once: true })
      }),
    ])
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort)
    }
  }
}

/**
 * 在骨架舞台上播放资源包表情。
 * 表情的表现完全由资源包脚本决定（宿主不再提供内置兜底动画），
 * 同时给脚本两份容器：`container`（头顶锚点 + 540×1012 设计像素）、
 * `localContainer`（与角色本地坐标系 1:1，可配合骨骼/插槽查询原语使用）。
 */
export function useEmotionPlayer(stage: EmotionStageAccess) {
  const { config } = useGlobalConfig()
  const bgm = useBackgroundMusic()

  const playing = ref('')
  const error = ref('')

  const textureCache = new Map<string, PIXI.Texture>()
  let active: ActiveSession | null = null
  let loadToken = 0

  async function loadTextures(
    images: string[]
  ): Promise<Record<string, PIXI.Texture>> {
    const textures: Record<string, PIXI.Texture> = {}

    await Promise.all(
      images.map(async (url) => {
        let texture = textureCache.get(url)
        if (!texture) {
          texture = await PIXI.Texture.fromURL(url)
          textureCache.set(url, texture)
        }
        textures[url] = texture
        textures[fileNameOf(url)] = texture
      })
    )

    return textures
  }

  function syncHosts(session: ActiveSession) {
    const headGlobal = stage.getHeadGlobalAnchor()
    if (headGlobal) {
      session.anchorHost.position.set(headGlobal.x, headGlobal.y)
    }
    const scale = stage.getDesignScale()
    if (scale) {
      session.anchorHost.scale.set(scale)
    }
    const origin = session.character.toGlobal(new PIXI.Point(0, 0))
    session.localHost.position.set(origin.x, origin.y)
    session.localHost.scale.set(
      session.character.scale.x,
      session.character.scale.y
    )
  }

  function startLoop(session: ActiveSession) {
    let last = performance.now()

    const tick = (now: number) => {
      if (session.finished) {
        return
      }

      const delta = Math.min(Math.max((now - last) / 1000, 0), 0.05)
      last = now

      syncHosts(session)

      for (const callback of Array.from(session.frameCallbacks)) {
        try {
          callback(delta)
        } catch (err) {
          error.value = `表情脚本运行时出错：${errorText(err)}`
          stop()
          return
        }
      }

      stage.invalidate?.()
      session.raf = requestAnimationFrame(tick)
    }

    session.raf = requestAnimationFrame(tick)
  }

  function stop() {
    loadToken += 1

    const session = active
    active = null
    playing.value = ''

    if (!session) {
      return
    }

    session.finished = true
    session.abort.abort()

    if (session.raf) {
      cancelAnimationFrame(session.raf)
      session.raf = 0
    }

    for (const cleanup of Array.from(session.cleanups)) {
      try {
        cleanup()
      } catch {
        // 单个清理函数异常不应影响其他清理
      }
    }
    session.cleanups.clear()
    session.frameCallbacks.clear()

    if (session.audio) {
      session.audio.pause()
      session.audio.removeAttribute('src')
      session.audio.load()
      bgm.resume()
    }

    if (session.container.parent) {
      session.container.parent.removeChild(session.container)
    }
    session.container.destroy({ children: true })

    if (session.anchorHost.parent) {
      session.anchorHost.parent.removeChild(session.anchorHost)
    }
    session.anchorHost.destroy({ children: false })

    if (session.localContainer.parent) {
      session.localContainer.parent.removeChild(session.localContainer)
    }
    session.localContainer.destroy({ children: true })

    if (session.localHost.parent) {
      session.localHost.parent.removeChild(session.localHost)
    }
    session.localHost.destroy({ children: false })

    stage.invalidate?.()
  }

  /** 宿主解析 + 挂载：把脚本容器摆到语义锚点上 */
  function createMountAt(
    session: ActiveSession,
    anchorNames: string | readonly string[],
    options: MountAtOptions
  ): MountAtHandle | null {
    if (!stage.resolveAnchor) {
      return null
    }

    // 统一成数组：从高到低依次尝试，第一个能绑上的胜出
    const candidates: readonly string[] =
      typeof anchorNames === 'string' ? [anchorNames] : anchorNames
    if (candidates.length === 0) {
      return null
    }

    const host = new PIXI.Container()
    const inner = new PIXI.Container()
    host.addChild(inner)
    session.localContainer.addChild(host)

    const scaleFactor = options.scale && options.scale > 0 ? options.scale : 1
    const offsetX = options.offsetX ?? 0
    const offsetY = options.offsetY ?? 0
    const follow = options.follow !== false

    let resolved: ResolveAnchorResult | null = null
    let unit = 1
    let timer: ReturnType<typeof setInterval> | null = null
    let disposed = false

    /** 按优先级找到第一个「真绑上」的部位；全都只有默认位置时取第一个 */
    function pick() {
      let fallback: ResolveAnchorResult | null = null

      for (const name of candidates) {
        const hit = stage.resolveAnchor?.(name, options.preset) ?? null
        if (!hit) {
          continue
        }
        if (hit.source !== 'offset') {
          return hit
        }
        if (!fallback) {
          fallback = hit
        }
      }

      return fallback
    }

    function apply() {
      const next = pick()
      if (!next) {
        return
      }

      resolved = next
      unit = Math.max(next.unit * scaleFactor, 0.0001)

      host.position.set(next.x, next.y)
      host.scale.set(unit)
      inner.position.set(offsetX, offsetY)
      stage.invalidate?.()
    }

    apply()

    if (follow) {
      timer = setInterval(() => {
        if (!disposed) {
          apply()
        }
      }, ANCHOR_REFRESH_INTERVAL)
    }

    function dispose() {
      if (disposed) {
        return
      }
      disposed = true
      if (timer) {
        clearInterval(timer)
        timer = null
      }
      if (host.parent) {
        host.parent.removeChild(host)
      }
      host.destroy({ children: true })
      stage.invalidate?.()
    }

    session.cleanups.add(dispose)

    return {
      container: inner,
      get unit() {
        return unit
      },
      get anchor() {
        return resolved
      },
      refresh: apply,
      dispose,
    }
  }

  async function play(
    emotion: PackageEmotion,
    options: { reloadScript?: boolean } = {}
  ): Promise<boolean> {
    stop()
    error.value = ''

    if (!emotion.exists) {
      error.value = '表情贴图缺失，无法播放'
      return false
    }

    if (!emotion.hasScript) {
      error.value = '该表情没有脚本，无法播放'
      return false
    }

    const character = stage.getMountRoot()
    const overlay = stage.getOverlayRoot()
    const anchorPoint = stage.getHeadGlobalAnchor()
    const scale = stage.getDesignScale()
    const frame = stage.getCharacterFrame()
    const head = stage.getHeadAnchor()
    if (!character || !overlay || !anchorPoint || !scale || !frame || !head) {
      error.value = '舞台尚未就绪，暂时无法播放表情'
      return false
    }

    const frameUnit = Math.max(frame.width / 540, 0.0001)
    const framePoint = (nx: number, ny: number) => ({
      x: (frame.x + nx * frame.width - head.x) / frameUnit,
      y: (frame.y + ny * frame.height - head.y) / frameUnit,
    })

    const token = ++loadToken
    let textures: Record<string, PIXI.Texture> = {}

    if (emotion.images.length > 0) {
      try {
        textures = await loadTextures(emotion.images)
      } catch (err) {
        if (token === loadToken) {
          error.value = `贴图加载失败：${errorText(err)}`
        }
        return false
      }
    }

    if (token !== loadToken) {
      return false
    }

    const anchorHost = new PIXI.Container()
    anchorHost.position.set(anchorPoint.x, anchorPoint.y)
    anchorHost.scale.set(scale)

    const container = new PIXI.Container()
    anchorHost.addChild(container)
    overlay.addChild(anchorHost)

    const localHost = new PIXI.Container()
    const localOrigin = character.toGlobal(new PIXI.Point(0, 0))
    localHost.position.set(localOrigin.x, localOrigin.y)
    localHost.scale.set(character.scale.x, character.scale.y)

    const localContainer = new PIXI.Container()
    localHost.addChild(localContainer)
    overlay.addChild(localHost)

    const audio =
      emotion.soundExists && emotion.soundUrl
        ? new Audio(emotion.soundUrl)
        : null
    if (audio) {
      audio.preload = 'auto'
      audio.volume = Math.min(Math.max(config.value.preview_volume / 100, 0), 1)
    }

    const session: ActiveSession = {
      id: emotion.id,
      anchorHost,
      container,
      localHost,
      localContainer,
      character,
      audio,
      abort: new AbortController(),
      cleanups: new Set(),
      frameCallbacks: new Set(),
      raf: 0,
      finished: false,
    }
    active = session
    playing.value = emotion.id

    const audioHandle: EmotionAudioHandle = {
      element: audio,
      play() {
        if (!audio) {
          return
        }
        bgm.suspend(200)
        const result = audio.play()
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            // 浏览器可能拦截自动播放，静默失败即可
          })
        }
      },
      stop() {
        if (!audio) {
          return
        }
        audio.pause()
        audio.currentTime = 0
        bgm.resume()
      },
    }

    const ticker: EmotionTicker = {
      add(callback) {
        session.frameCallbacks.add(callback)
      },
      remove(callback) {
        session.frameCallbacks.delete(callback)
      },
    }

    const context: EmotionScriptContext = {
      apiVersion: EMOTION_SCRIPT_API_VERSION,
      id: emotion.id,
      container,
      localContainer,
      character,
      textures,
      images: [...emotion.images],
      designUnit: scale,
      loop: emotion.loop,
      signal: session.abort.signal,
      PIXI,
      gsap,
      ticker,
      audio: audioHandle,
      framePoint,
      getLocalBounds() {
        return stage.getCharacterFrame() ?? frame.clone()
      },
      getBone(name) {
        return stage.getBone?.(name) ?? null
      },
      findBones(pattern) {
        return stage.findBones?.(pattern) ?? []
      },
      findSlotBounds(pattern) {
        return stage.findSlotBounds?.(pattern) ?? []
      },
      mountAt: (anchorName, mountOptions = {}) =>
        createMountAt(session, anchorName, mountOptions),
      anchorNames: ANCHOR_NAME_LIST,
      stop() {
        if (!session.finished) {
          stop()
        }
      },
      onCleanup(cleanup) {
        if (typeof cleanup === 'function') {
          session.cleanups.add(cleanup)
        }
      },
    }

    startLoop(session)
    stage.invalidate?.()

    try {
      const factory = await loadEmotionScript(
        emotion.scriptUrl,
        emotion.exportName || emotion.id,
        { reload: options.reloadScript === true }
      )
      if (session.finished) {
        return true
      }

      const result = factory(context)

      if (typeof result === 'function') {
        // 清理函数：结束时机由脚本自己用 ctx.stop() 决定
        session.cleanups.add(result)
        return true
      }

      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        // 脚本交回了时间轴 / Promise。后台等它播完再收尾，
        // 不阻塞调用方——`play()` 返回 true 表示「已开始播放」。
        void whenSettled(result as PromiseLike<unknown>, session.abort.signal).then(
          () => {
            if (!emotion.loop && active === session && !session.finished) {
              stop()
            }
          }
        )
        return true
      }

      if (!emotion.loop) {
        // 既没交时间轴也没交清理函数：宿主无从得知何时结束。
        // `emotions.yml` 不再声明 duration，所以明确报错而不是静默靠兜底时长。
        error.value = '表情脚本没有返回时间轴或清理函数，无法判断播放何时结束'
      }
    } catch (err) {
      if (!session.finished) {
        error.value = `表情播放失败：${errorText(err)}`
        stop()
      }
      return false
    }

    return true
  }

  onBeforeUnmount(() => {
    stop()
    for (const texture of textureCache.values()) {
      texture.destroy(true)
    }
    textureCache.clear()
  })

  return {
    playing,
    error,
    play,
    stop,
  }
}
