# 表情（Emotions）资源包开发者指南

本文档面向资源包作者，说明 **Our Archive** 的表情目录结构、`emotions.yml` 配置，以及如何用资源包内的 JavaScript 脚本绘制表情。

---

## 1. 目录结构

```text
<资源包>/
└── emtions/                  # 目录名由 package.yml 的 Emotions.path 决定
    ├── index/
    │   └── emotions.yml
    ├── images/
    │   ├── emoicon_balloon_n.png
    │   └── emoicon_heart.png
    └── scripts/
        ├── _locator.js       # 语义定位辅助（多个表情共用，推荐）
        └── heart.js          # 一条表情一个脚本，按需拆分
```

`package.yml` 里需要声明分类与目录：

```yaml
- package_content:
    - Emotions:
      supported: true
      path: emtions
```

程序只从 `path` 指向的目录读取 `index/emotions.yml`，也只允许下发该目录内的图片与 `.js` / `.mjs` 脚本。

---

## 2. `index/emotions.yml`

```yaml
emotions:
  - id: heart
    name: 爱心
    description: 头顶冒出爱心气泡
    script: scripts/heart.js      # 该表情专用的脚本（导出名缺省等于 id）
    images:
      - images/emoicon_balloon_n.png
      - images/emoicon_heart.png
    duration: 1.35

  - id: music
    name: 音符
    images:
      - images/emoicon_note.png
    duration: 1.1
    loop: false
```

| 字段 | 必填 | 说明 |
| :--- | :--- | :--- |
| `id` | 是 | 表情唯一标识，同时作为默认 `export` |
| `name` | 否 | 展示名，缺省为 `id` |
| `description` | 否 | 展示描述（当前预览列表不显示，仅作为索引数据保留） |
| `images` | 是 | 图片相对路径，按**从下到上**的绘制顺序排列；也接受单个字符串 |
| `script` | 是 | 该表情的脚本相对路径；没有脚本的表情不会被播放 |
| `export` | 否 | 脚本导出名；缺省为 `id` |
| `duration` | 否 | 动画时长（秒），脚本没返回 Promise 时用它决定自动清理时机 |
| `loop` | 否 | 是否循环；循环表情不会自动停止 |
| `sound` | 否 | 音效相对路径（如 `sounds/sfx_emoticon_motion_heart.wav`）；必须显式声明，服务端不进行任何基于 ID 的自动识别或文件名推导回退；未配置或文件不存在时不播放音效 |

约定：

- **一条表情一个脚本**，命名与 `id` 一致（`heart` → `scripts/heart.js`），便于按表情维护。
- 早期版本支持过顶层 `script:`（整包共用入口）、`motion:`（旧 motion JSON）与 `entry:`；
  这些字段已经从默认包里移除，新资源包不要再使用。
- **音效不自动回退**：服务端不会自动扫描或隐式识别类似 `sounds/sfx_emoticon_motion_${id}.wav` 的音效文件。表情若需要音效，必须在 `emotions.yml` 中显式指定 `sound:` 字段。

格式与大小限制：

- 脚本只允许 `.js` / `.mjs`，单文件最大 **512 KB**。
- 路径必须位于表情目录内，越界路径会被忽略。

---

## 3. 脚本入口

脚本是标准 ES Module。宿主按 `export` 取导出函数；没有同名导出时会尝试 `default[export]` 与 `default`。

```js
// scripts/heart.js —— 文件名与表情 id 一致，由 emotions.yml 的 script 绑定
import { mountEmotion } from './_locator.js';

export function heart(ctx) {
  const { PIXI, textures, gsap, audio } = ctx;

  const balloonTexture = textures['emoicon_balloon_n.png'];
  const heartTexture = textures['emoicon_heart.png'];
  if (!balloonTexture || !heartTexture) return;

  // 语义定位：默认挂在头顶，尺度按头部（光环/眼睛/面部插槽）换算
  const { container } = mountEmotion(ctx);

  // 气泡宽 = 0.38 × 540 设计像素，任何角色上比例一致
  const balloonScale = (0.38 * 540) / balloonTexture.width;
  const balloonWidth = balloonTexture.width * balloonScale;
  const balloonHeight = balloonTexture.height * balloonScale;

  // 容器原点就是头顶锚点：用「气泡宽」为单位定位到角色左上方
  const balloon = new PIXI.Sprite(balloonTexture);
  balloon.anchor.set(1, 1);
  balloon.position.set(balloonWidth * -1.2, balloonWidth * 0.7);
  balloon.scale.set(balloonScale);
  container.addChild(balloon);

  // 爱心落在气泡主体中心（0.48 / 0.5 是气泡贴图里的相对位置）
  const heartScale = (0.4 * balloonWidth) / heartTexture.width;
  const heart = new PIXI.Sprite(heartTexture);
  heart.anchor.set(0.5);
  heart.position.set(
    balloon.x - balloonWidth * 0.52,
    balloon.y - balloonHeight * 0.5
  );
  heart.scale.set(heartScale);
  container.addChild(heart);

  audio.play();

  // 心跳式缩放：大 → 原尺寸 → 略大，然后一起淡出（对齐 BA-Story 的 Heart）
  const timeline = gsap.timeline();
  timeline
    .to(heart.scale, { x: heartScale * 1.2, y: heartScale * 1.3, duration: 0.25 }, 0)
    .to(heart.scale, { x: heartScale, y: heartScale, duration: 0.25 }, 0.25)
    .to(heart.scale, { x: heartScale * 1.1, y: heartScale * 1.2, duration: 0.25 }, 0.5)
    .to([balloon, heart], { alpha: 0, duration: 0.2 }, 0.75);

  // 返回清理函数；切换表情 / 卸载组件时调用
  return () => timeline.kill();
}
```

脚本可以返回：

- `void`：宿主按 `duration` 等待后清理（`loop: true` 时一直保留）。
- 清理函数：在停止、切换、卸载时调用。
- `Promise<void | (() => void)>`：宿主等待完成；完成后按 `loop` 决定是否停止。

---

## 4. Context

| 字段 | 说明 |
| :--- | :--- |
| `apiVersion` | 当前为 `1`；破坏性改动会递增 |
| `id` | 表情 id |
| `container` | 已挂到头顶锚点的 Pixi 容器，坐标原点即锚点，内部按 540×1012 设计像素换算 |
| `localContainer` | 与角色本地坐标系 1:1 对齐的覆盖层容器（始终位于角色之上，跟随画布平移与缩放），适合脚本自行按骨骼/插槽语义定位 |
| `character` | 角色根容器（Spine 实例或 DragonBones display） |
| `framePoint(nx, ny)` | 把角色包围盒的 0–1 比例坐标换算成容器内设计坐标 |
| `getLocalBounds()` | 返回角色在自身本地坐标系下的包围盒 `{ x, y, width, height }` |
| `getBone(name)` | 按名称精确查询骨骼在角色本地坐标系下的位置、缩放与角度 |
| `findBones(pattern)` | 按名称或正则查询匹配的骨骼列表（角色本地坐标） |
| `findSlotBounds(pattern)` | 按名称或正则查询当前激活插槽在角色本地坐标系下的包围盒列表 |
| `textures` | 预载贴图，键为文件名（如 `heart.png`）与完整 URL |
| `images` | 图片 URL 数组 |
| `designUnit` | 1 设计像素对应的舞台全局像素，一般不需要手动换算 |
| `duration` / `loop` | `emotions.yml` 的声明值 |
| `signal` | `AbortSignal`，切换或停止时触发 |
| `PIXI` | Pixi 命名空间 |
| `gsap` | GSAP 实例，可选使用 |
| `ticker` | `add(cb)` / `remove(cb)`，回调参数为秒 |
| `audio` | `play()` / `stop()` / `element` |
| `onCleanup(fn)` | 注册清理函数 |

### 坐标

- `container` 的原点来自宿主的兜底锚点（Spine 优先 `Head` / `head`，其次 `halo` / `Halo`，都没有时用角色包围盒估算），
  内部按 **540 × 1012 设计像素**换算。它只用于兼容旧脚本，**不建议新脚本直接依赖**：
  部分骨骼的 `Head` 是颈部枢轴，且设计尺度的旧实现会随角色整体包围盒（翅膀 / 武器 / 长外套）变化。
- 新脚本请使用 `mountEmotion(ctx)`（见下一节）取得按语义定位、按头部尺度缩放的容器。
- 贴图尺寸一律按设计框换算，不要写死缩放：

```js
const scale = (0.25 * 540) / texture.width; // 显示宽度 = 0.25 × 540 设计像素
```

- 子元素之间推荐用「父元素显示宽 / 高」做单位，这样父元素换尺寸时不会错位：

```js
heart.position.set(
  balloon.x - balloonWidth * 0.52, // 气泡主体中心
  balloon.y - balloonHeight * 0.5
);
```

- 角色平移、缩放时，宿主会让 `container` 与 `localContainer` 同步跟随；脚本不需要处理舞台缩放。

### 语义定位（推荐，本资源包的 `_locator.js`）

宿主**不内置任何具体游戏的骨骼命名规则**，只提供引擎无关的原语：
`ctx.localContainer`（与角色本地坐标系 1:1 对齐、始终位于角色之上的覆盖层）、
`ctx.getLocalBounds()`、`ctx.getBone()`、`ctx.findBones()`、`ctx.findSlotBounds()`。

本资源包用 `scripts/_locator.js` 在这组原语上实现「语义优先 → 兼容兜底」：

```js
import { mountEmotion } from './_locator.js';

export function twinkle(ctx) {
  const { container } = mountEmotion(ctx);          // 默认 anchor: 'headTop'
  const { container: mouthHost } = mountEmotion(ctx, { anchor: 'mouth' });
  // …
}
```

- 可用锚点：`headTop`（默认）、`halo`、`faceCenter`、`leftEye`、`rightEye`、`mouth`、`leftCheek`、`rightCheek`。
- 解析顺序（每一级都先看语义骨骼 / 插槽，再看几何兜底）：
  1. 约定专用骨：`oa_head_top` / `emotion_head` / `emotion_anchor` / `head_top`、`oa_eye_l`、`oa_mouth` 等；
  2. 部位骨骼或插槽：`L_Eye*` / `R_Eye*` / `Mouth*` / `Mouse*`；
  3. 面部插槽包围盒（`00` / `01_Normal` / `default` / `face*`），按比例推算眼、嘴、脸颊与头顶；
  4. 光环骨骼 / 插槽（`halo*`、`Halo_root`、`halo_normal`…）；
  5. 最后的角色包围盒兜底。
- 尺度 `unit`（1 设计像素对应的角色本地单位）同样按 头部优先 的顺序推导：专用骨缩放 → 双眼间距 → 光环高度 → 面部高度 → 面宽 → 包围盒钳位，
  因此**大翅膀 / 长外套 / 武器不再把表情整体放大**。
- `mountEmotion` 会每 50 ms 重新解析一次锚点并跟随骨骼动画；`anchor` 可在单个表情里指定，
  例如流泪挂 `leftEye` / `rightEye`、叹气挂 `mouth`、脸红挂 `leftCheek` / `rightCheek`。
- 自定义骨骼（含 DragonBones）只要在头顶放一根 `oa_head_top` 骨、在脸部位放 `oa_eye_l` / `oa_mouth`，
  就能跳过所有几何推断，得到 100% 精准的定位。

> 注意：`renderer` 只给入口脚本 URL 加 `?v=<mtime>`。脚本内部 `import './_locator.js'` 的 URL
> 不带版本号，修改 `_locator.js` 后浏览器的模块表会继续命中旧模块。
>
> **调试时不刷新页面也能生效**：表情预览页的每个表情都有「重载 JS」按钮，它会把脚本源码重新
> fetch、把其中的相对 `import` 改写成带 `?v=<时间戳>` 的绝对 URL，再以 Blob 模块导入，
> 因此父脚本与 `_locator.js` 等子模块会一起失效并重播（见 [NeedNotice 条目 71](../../agents/NeedNotice.md)）。

### 关于 BA-Story 的「固定盒」

BA-Story 用的是一个 **540 × 1012 的设计画布**（不是角色骨骼包围盒）。它的表情配置
`startPositionOffset` 是 0–1 的归一化坐标，换算到 Spine 本地坐标的公式是：

```ts
offsetX = (startPositionOffset.x - 0.8) * 540
offsetY = (startPositionOffset.y - 1.2) * 1012
```

`0.8 / 1.2` 是 BA Spine 资源导出原点在设计框里的位置；图片缩放按 `scale * 540 / image.width`。
注意在 BA-Story 里 **540 设计像素 = 540 Spine 本地单位**（容器 `scale = 1` 直接挂在 `spine` 下），
所以它的偏移量是一组写死的 Spine 本地坐标——只对 BA 官方固定比例的立绘成立，换成
DragonBones 或自定义比例的骨骼就会整体飞掉。

我们保留了相同的「设计像素」尺度与图片缩放公式，但把**锚点与尺度交给资源包脚本按语义推导**：
容器挂在角色之上、按 `unit` 换算到角色本地坐标系，因此既不需要知道骨骼原点在哪，
也不会被翅膀 / 武器 / 颈部枢轴骨带偏。

---

## 5. 只支持脚本表情

表情的表现**完全由包内脚本决定**，宿主不再提供任何内置动画：

- 没有 `script` 的表情会出现在列表里，但「预览」按钮不可用，也不会被播放；
- 脚本里没写的元素就不会出现，宿主不会替你补气泡或图标；
- `duration` 只在脚本未返回 Promise 时用于决定何时自动清理（`loop: true` 时不清）。

---

## 6. 限制

- 暂不支持 DragonBones 二进制骨骼（`.dbbin`），请导出 `*_ske.json` + `*_tex.json`。
- DragonBones 当前只暴露动作列表，插槽差分留待后续版本。
- 脚本不能可靠地在服务端渲染（SSR）环境运行；表情只在浏览器端播放。
