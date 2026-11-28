# EmotionRender — 表情脚本宿主与舞台预览

> 源码：`src/modules/EmotionRender/`

## 关联文件

| 文件 | 作用 |
| --- | --- |
| `emotionScript.ts` | 动态 `import()` 资源包脚本、导出解析、Context 类型；`reload` 时改写相对 specifier |
| `useEmotionPlayer.ts` | 预载贴图、挂载 `container` / `localContainer` 双容器、播放 / 停止、清理 |
| `OAEmotionStage.vue` | 独立表情舞台：按 `packageId` / `skeletonId` 装配骨骼，暴露 `playEmotion(emotion, { reloadScript })` / `stopEmotion()` |

> 语义定位（骨绑定预设 → 命中即精确，未命中的部位给宿主默认位置）位于**骨骼模块**内：
> `SkeletonRender/boneBindings.ts`（预设）与 `SkeletonRender/boneLocator.ts`（解析），
> 由 `useSkeletonStage` 暴露为 `resolveAnchor()`，脚本通过 `ctx.mountAt()` 使用；
> 项目**不为任何角色预设偏移量**，偏移由资源包脚本自己写。
> 资源包作者视角的说明见 [emotions.md](../../docs/respack/emotions.md) 的「语义定位」章节。

表情预览**不再**嵌在骨骼预览页里。资源包详情 → 表情分类采用「舞台 + 右侧列表」两栏布局：
左边是 `OAEmotionStage`，右边是表情列表（独立滚动），通过 `ResourcePicker` 选择角色 / 骨骼作为底图，
选中的骨骼 id 变化时舞台重新加载并清空正在播放的表情；每个表情卡还有「重载 JS」按钮，
走 `loadEmotionScript(url, export, { reload: true })` 重新拉取父脚本与子模块。

## 关键实现

### 挂载坐标

- 舞台提供 `getOverlayRoot()`：始终位于角色之上的 Pixi 容器。
- `getHeadGlobalAnchor()`：头顶锚点的舞台全局坐标。
- `getDesignScale()`：1 设计像素对应的舞台全局像素。
- `getCharacterFrame()` / `getHeadAnchor()`：角色本地包围盒与头顶锚点，用于 `framePoint`。
- `framePoint(nx, ny)` 把角色包围盒的 0–1 比例坐标换算成容器内设计坐标，
  与 BA-Story 的 `startPositionOffset` 语义一致（BA 使用固定 540×1012 设计框，
  而不是直接拿 `Head` 骨骼世界坐标）。
- `useEmotionPlayer` 创建 `anchorHost`（位置设为头顶全局坐标，缩放设为设计比例）与 `localHost`（与角色本地坐标系 1:1 对齐，跟随角色平移与缩放）；
  脚本既可直接用 `container`（540 × 1012 设计像素），也可挂载到 `localContainer` 并通过 `getBone` / `findBones` / `findSlotBounds` / `getLocalBounds` 自行实现语义定位与兼容兜底。
- 默认包的做法：脚本用 `ANCHORS = ['headTop']`（分区 4）声明绑定优先级，调用 `ctx.mountAt(ANCHORS)`，
  宿主解析语义锚点并在 `localContainer` 上摆好容器（按该骨架的语义尺度缩放），脚本内部仍按设计像素作画。
  骨绑定规则见 `SkeletonRender/boneBindings.ts`；没命中预设时由 `boneLocator.ts` 返回默认位置，
  再由脚本分区 1 的 `offsetX` / `offsetY` 自己挪到目标位置。

### 播放流程

1. 预载 `images` 为 `PIXI.Texture`，按文件名与 URL 建立索引。
2. 创建 `anchorHost` / `container` 与 `localHost` / `localContainer`，挂到覆盖层。
3. 构造 `EmotionScriptContext`（`container`、`localContainer`、`textures`、`audio`、`PIXI`、`gsap`、`ticker`、`signal`、`framePoint`、`getLocalBounds`、`getBone`、`findBones`、`findSlotBounds`）。
4. `import(/* @vite-ignore */ scriptUrl)`，按 `export` / `default` 取工厂函数并执行。
5. 没有 `script` 的表情直接拒绝播放（`error = '该表情没有脚本，无法播放'`）——宿主不再有内置兜底动画。
6. 生命周期由脚本返回值决定：`return timeline` 后宿主 `await` 它播完才清理（`emotions.yml` 已无 `duration`）。脚本也可用 `ctx.stop()` 自行收尾。
7. 停止时：abort、取消 RAF、执行清理函数、移除并销毁容器、恢复 BGM。

### 脚本信任

当前版本**未实现**脚本信任/沙箱，资源包脚本会直接执行；相关机制后续再补。

### 重载脚本（调试）

[loadEmotionScript](C:/Users/YunHydrogenP/Documents/Projects/OurArchiveStudio/src/modules/EmotionRender/emotionScript.ts) 支持 `{ reload: true }`：

1. `fetch` 脚本源码（`cache: 'no-cache'`）；
2. 把源码里的相对 `import`（`from './x.js'`、`import './x.js'`、`import('./x.js')`）
   改写成带 `?v=<Date.now()>` 的绝对 URL；
3. 以 `Blob` 模块 `import()` 求值，绕过浏览器模块表缓存；
4. Blob URL 延迟 10 秒回收（防止脚本内部再动态 `import` 时丢失 base URL）。

表情预览页每个表情卡片有「重载 JS」按钮，走这条路径并立即重播；
`play()` 的第二个参数 `{ reloadScript: true }` 是它的入口。

## 已知坑

- 不能把 Pixi 对象交给 Vue `readonly` 深代理；`stage` 用 `markRaw` 传递。
- 覆盖层必须在角色加载后重新提到 `app.stage` 末尾，否则表情会被角色盖住。
- 脚本返回的时间轴必须在 `onCleanup` 里 `kill()`，否则切换表情会残留。
- 表情列表与舞台是两个独立滚动区：舞台固定、列表单独滚动，避免滑到列表底部时错过表情播放。
