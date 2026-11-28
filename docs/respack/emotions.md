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
        └── heart.js          # 一条表情一个脚本，按需拆分
```

> 骨骼部位的解析**不在资源包里**，而是宿主程序的一部分：
> `src/modules/SkeletonRender/boneBindings.ts`（骨绑定预设）与
> `src/modules/SkeletonRender/boneLocator.ts`（预设命中 / 未绑上给默认位置）。
> 资源包脚本通过 `ctx.mountAt(anchor)` 使用它，见「语义定位」章节。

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

  - id: music
    name: 音符
    images:
      - images/emoicon_note.png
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
| `loop` | 否 | 是否循环；循环表情不会因脚本播完而自动停止 |
| `sound` | 否 | 音效相对路径（如 `sounds/sfx_emoticon_motion_heart.wav`）；必须显式声明，服务端不进行任何基于 ID 的自动识别或文件名推导回退；未配置或文件不存在时不播放音效 |

> **没有 `duration` 字段**。节奏完全由脚本掌握：脚本交回时间轴（或自定义 Promise）后，
> 宿主等它 resolve 才收工，因此不存在「yml 时长写短了被提前掐断」的问题，
> 表情列表也不再显示时长。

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

### 脚本结构：四个分区

**每个表情脚本都必须按这四个分区书写**，顺序固定。前两个分区是纯数值，
调参时只需要动它们；后两个分区是动画实现与锚点声明，动画细节一般不用改。

| 分区 | 内容 | 谁维护 |
| :--- | :--- | :--- |
| **1｜大小与偏移量** | `CONFIG`：整体 `scale`、`offsetX / offsetY`、各贴图的相对尺寸与相对位置 | 资源包作者（调参） |
| **2｜各动画持续时间** | `TIMING`：每一段的秒数 | 资源包作者（调参） |
| **3｜动画实现细节** | 图元搭建、时间轴、缓动、补间内容 | 一般不用改 |
| **4｜骨骼绑定顺序** | `ANCHORS`：**从高到低**的语义部位列表 | 资源包作者 |

> **即使是 BA 的默认行为，也必须在分区 1 写出大小与偏移量。**
> 项目只负责「这个部位能不能绑」，不给任何角色预设位置。

### 完整示例：`heart.js`

```js
/**
 * 表情脚本 - 爱心 (heart)
 */

/* ================================================================
 * 分区 1｜大小与偏移量
 * ================================================================ */
const CONFIG = {
  /** 整体大小：1 = 基准。调大调小改这个 */
  scale: 1,
  /** 整体偏移（设计像素）。x 越小越往左，y 越大越往下 */
  offsetX: 0,
  offsetY: 0,
  /** 气泡宽 = BALLOON_RATIO × 540 设计像素 */
  BALLOON_RATIO: 0.4,
  /** 气泡相对锚点的位置，单位是「气泡宽」 */
  BALLOON_OFFSET: { x: -1.7, y: 1.1 },
  /** 爱心宽 = HEART_RATIO × 气泡宽 */
  HEART_RATIO: 0.4,
  BALLOON_BODY: { x: 0.48, y: 0.5 },
};

/* ================================================================
 * 分区 2｜各动画持续时间（秒）
 * ================================================================ */
const TIMING = {
  /** 每段心跳的时长 */
  JUMP: 0.25,
  /** 结尾淡出 */
  FADE_OUT: 0.2,
};

/* ================================================================
 * 分区 3｜动画实现细节（一般不用改）
 * ================================================================ */
export function heart(ctx) {
  const { PIXI, textures, gsap, signal, audio } = ctx;

  const mounted = ctx.mountAt(ANCHORS, {
    offsetX: CONFIG.offsetX,
    offsetY: CONFIG.offsetY,
    scale: CONFIG.scale,
  });
  if (!mounted) return;
  const { container } = mounted;

  // …按 CONFIG / TIMING 摆图、建时间轴
  ctx.onCleanup(() => timeline.kill());
  return timeline;   // 宿主等它播完再清理
}

/* ================================================================
 * 分区 4｜骨骼绑定顺序（从高到低）
 * ================================================================ */
const ANCHORS = ['headTop'];
```

### 分区 4：绑定优先级

> `ANCHORS` 声明在文件末尾，而分区 3 的函数体里会引用它 —— 这是安全的：
> 导出函数在模块求值完成后才被宿主调用，那时 `ANCHORS` 早已初始化。

`mountAt()` 的第一参数可以是**列表**，从高到低依次尝试，
第一个「能绑上」的部位胜出：

```js
const ANCHORS = ['mouth', 'faceCenter', 'headTop'];  // 嘴 → 脸 → 头顶
```

- 单给一个名字等价于只写一个元素的列表。
- **全部部位都绑不上时**，宿主返回默认位置（角色原点上方），
  此时表情会落在角色上半身但未必精准 —— 这正是分区 1 的 `offsetX / offsetY`
  存在的意义：**用户脚本自己负责把表情挪到想要的位置**。
- 想知道某个骨架到底能绑哪些部位，看 `ctx.anchorNames`，
  或直接用 `ctx.resolveAnchor(名字)` 单点查询（返回 `source` 字段：
  `bone` / `slot` = 真绑上了，`offset` = 没绑上，只给了默认位置）。

### 返回值与生命周期

**`emotions.yml` 里没有时长字段，生命周期的唯一来源是脚本的返回值。**

| 返回 | 宿主行为 |
| :--- | :--- |
| **时间轴 / Promise（推荐）** | 后台等它 resolve 后清理，`play()` 立即返回。gsap `timeline()` 本身就是 thenable，`return timeline` 即可 |
| 清理函数 | 立即登记为清理回调；宿主不知道何时结束，需脚本自己调 `ctx.stop()` |
| `void` | 宿主无法判断结束，**不自动停止**，`loop: false` 时报错提示 |

```js
// 推荐写法：时间轴直接交回宿主
const timeline = gsap.timeline();
timeline.to(sprite, { alpha: 1, duration: 0.2 }).to(sprite, { alpha: 0, duration: 0.3 });

ctx.onCleanup(() => timeline.kill());   // 停止 / 切换时收回
return timeline;                        // 宿主等它播完再清理
```

- 需要循环的自定义节奏：返回一个永不 resolve 的 Promise，或用 `ctx.stop()` 主动收尾。
- `loop: true` 时即使返回的时间轴播完，宿主也**不会**自动停止。
- 停止、切换、卸载都会触发 `signal` 的 abort 并执行 `onCleanup` 登记的函数。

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
| `mountAt(anchor, options?)` | **语义挂载**：宿主解析「头顶 / 左眼 / 嘴…」等部位并返回容器，见「语义定位」 |
| `anchorNames` | 全部语义部位名（41 个），只读数组 |
| `stop()` | 由脚本主动结束表情（自己计时 / 淡出播完时收尾） |
| `textures` | 预载贴图，键为文件名（如 `heart.png`）与完整 URL |
| `images` | 图片 URL 数组 |
| `designUnit` | 1 设计像素对应的舞台全局像素，一般不需要手动换算 |
| `loop` | `emotions.yml` 的声明值；决定脚本播完后是否自动停止 |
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
- 新脚本请使用 `ctx.mountAt(anchor)`（见下一节）取得按语义定位、按头部尺度缩放的容器。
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

### 语义定位（宿主 `SkeletonRender` 模块）

宿主**不内置任何具体游戏的骨骼命名规则**，但提供了「语义部位 → 坐标 + 尺度」的解析能力，
位于骨骼模块内，属于**程序对骨骼的预处理**：

| 文件 | 职责 |
| :--- | :--- |
| `src/modules/SkeletonRender/boneBindings.ts` | **骨绑定预设**：语义部位 → 骨骼 / 插槽匹配规则。接入新骨架只改这里 |
| `src/modules/SkeletonRender/boneLocator.ts` | 定位主逻辑：预设命中 → 否则**默认位置**；尺度只来自预设或标记骨 |

**项目只回答两件事**：这个部位**能不能绑**、以及绑不上时给一个**默认位置**。
它**不为任何角色预设微调值**——落点是资源包脚本自己的事。

```js
export function twinkle(ctx) {
  // 第一参数可以是优先级列表；从高到低取第一个能绑上的
  const mounted = ctx.mountAt(['headTop', 'faceCenter'], {
    offsetX: CONFIG.offsetX,   // 这些偏移是脚本自己的，不是项目给的
    offsetY: CONFIG.offsetY,
    scale: CONFIG.scale,
  });
  if (!mounted) return;   // 舞台未就绪（没有骨头可查）
  const { container } = mounted;
}
```

`mounted.anchor.source` 告诉你结果：

| `source` | 含义 |
| :--- | :--- |
| `bone` / `slot` | **真绑上了**，坐标来自预设命中的骨骼 / 插槽 |
| `offset` | **没绑上**，坐标只是宿主给的默认位置（角色原点上方），需要脚本自己 `offsetX / offsetY` 挪 |

`ctx.mountAt(anchor, options)` 的可选项：

| 选项 | 默认 | 说明 |
| :--- | :--- | :--- |
| `preset` | 全部依次尝试 | 只用某个预设：`'oa'` / `'ba'` / `'generic'` |
| `offsetX` / `offsetY` | `0` | 在锚点上再偏移若干**设计像素**（脚本自己的调参） |
| `scale` | `1` | 在语义尺度上再乘倍数（脚本自己的大小调节） |
| `follow` | `true` | 每 50 ms 重新解析锚点，跟随呼吸 / 摆头 |

返回 `{ container, unit, anchor, refresh(), dispose() }`；`dispose()` 已自动注册到 `ctx.onCleanup`。

> 底层也可以用 `ctx.getBone()` / `ctx.findBones()` / `ctx.findSlotBounds()` /
> `ctx.localContainer` 自己实现定位，但常规需求用 `mountAt()` 就够了。

#### 支持的锚点（41 个）

**头部 / 脸**：`headTop`（默认）、`headCenter`、`halo`、`faceCenter`、`faceLeft`、`faceRight`、
`forehead`、`leftEye`、`rightEye`、`leftBrow`、`rightBrow`、`mouth`、`nose`、`chin`、
`leftCheek`、`rightCheek`、`leftEar`、`rightEar`、`hair`

**躯干**：`neck`、`chest`、`waist`、`hip`

**手臂 / 手 / 武器**：`leftShoulder`、`rightShoulder`、`leftElbow`、`rightElbow`、
`leftHand`、`rightHand`、`leftWeapon`、`rightWeapon`

**腿 / 脚**：`leftThigh`、`rightThigh`、`leftKnee`、`rightKnee`、`leftFoot`、`rightFoot`

**其它挂点**：`back`、`tail`、`leftWing`、`rightWing`

#### 三种预设

`resolveBoneBinding()` 按 `PRESET_ORDER = ['oa', 'ba', 'generic']` 依次尝试，第一个命中的胜出。

**① `oa` —— 推荐的自定义骨架命名（31 个部位，全部精确实名）**

在自己的骨架里按这套命名放骨，就能跳过偏移路径，得到 100% 精准定位：

| 部位 | 骨骼名 | 部位 | 骨骼名 |
| :--- | :--- | :--- | :--- |
| `headTop` | `oa_head_top` | `neck` | `oa_neck` |
| `headCenter` | `oa_head` | `chest` | `oa_chest` |
| `halo` | `oa_halo` | `waist` | `oa_waist` |
| `faceCenter` | `oa_face` | `hip` | `oa_hip` |
| `leftEye` | `oa_eye_l` | `leftShoulder` | `oa_shoulder_l` |
| `rightEye` | `oa_eye_r` | `rightShoulder` | `oa_shoulder_r` |
| `leftCheek` | `oa_cheek_l` | `leftElbow` | `oa_elbow_l` |
| `rightCheek` | `oa_cheek_r` | `rightElbow` | `oa_elbow_r` |
| `mouth` | `oa_mouth` | `leftHand` | `oa_hand_l` |
| `back` | `oa_back` | `rightHand` | `oa_hand_r` |
| `tail` | `oa_tail` | `leftWeapon` | `oa_weapon_l` / `oa_weapon` |
| `leftWing` | `oa_wing_l` | `rightWeapon` | `oa_weapon_r` / `oa_weapon` |
| `rightWing` | `oa_wing_r` | `leftThigh` | `oa_thigh_l` |
| | | `rightThigh` | `oa_thigh_r` |
| | | `leftKnee` | `oa_knee_l` |
| | | `rightKnee` | `oa_knee_r` |
| | | `leftFoot` | `oa_foot_l` |
| | | `rightFoot` | `oa_foot_r` |

兼容别名：`emotion_head`、`emotion_anchor` 也可作为 `headTop`；`oa_eye_l` / `oa_mouth` 可放在骨骼或插槽上。

**② `ba` —— 蔚蓝档案 Spine 资产（4 个部位）**

BA 资产骨骼只有 `root` / `PC_Layer` / `halo` 三根，五官是一整块表情插槽（`00_default`、`01_normal`…）：

| 部位 | 匹配规则 |
| :--- | :--- |
| `headTop` | 骨 `/^halo$/i` |
| `halo` | 插槽 `/^halo$/i`，回退骨 `/^halo$/i` |
| `faceCenter` | 插槽 `/^\d{2}([_a-z0-9]+)?$/i`（取面积最大的那块） |
| `neck` | 骨 `/^PC_Layer$/i` |

> 其余部位（左眼、嘴、脸颊…）**没有独立骨骼/插槽**，解析会走 `offset` 分支：
> 坐标是宿主给的默认位置，再由资源包用 `offsetX` / `offsetY` 自己挪。
> 曾经的「按脸宽 / 脸高比例推算五官」已被移除——它属于角色兜底，换一套资产就失效。
>
> BA 的尺度固定为 **1 设计像素 = 1 本地单位**（`PRESET_UNITS.ba = 1`，与 BA-Story 一致），
> 不走包围盒推算——BA 立绘含光环与武器，包围盒高达 2400 本地单位，按包围盒算会把表情放大 2.4 倍。
>
> BA 真实存在的部位只有 4 个。`faceLeft` / `faceRight` / `leftEye` / `mouth` 这些
> **走默认位置**，需要脚本自己用 `offsetX` / `offsetY` 摆到脸颊 / 眼睛旁边。

**③ `generic` —— 通用英文命名（38 个部位）**

覆盖 Spine 官方示例、Live2D 转 Spine 与多数第三方角色。左右成对部位由 `pairedRules()`
统一生成，**同时覆盖四种写法**：

| 前缀式 | 后缀式 |
| :--- | :--- |
| `L_Eye` / `R_Eye` | `Eye_L` / `Eye_R` |
| `LeftEye` / `RightEye` | `EyeLeft` / `EyeRight` |

即 `LeftThigh`、`Thigh_L`、`L_Thigh`、`ThighLeft` 都能命中 `leftThigh`。

| 部位 | 词根（自动展开 4 种写法） |
| :--- | :--- |
| `leftEye` / `rightEye` | `eye`（另加插槽同名回退） |
| `leftBrow` / `rightBrow` | `brow`、`eyebrow` |
| `leftCheek` / `rightCheek`、`faceLeft` / `faceRight` | `cheek` |
| `leftEar` / `rightEar` | `ear` |
| `leftShoulder` / `rightShoulder` | `shoulder` |
| `leftElbow` / `rightElbow` | `elbow`、`arm_lower`、`forearm` |
| `leftHand` / `rightHand` | `hand`、`wrist` |
| `leftWeapon` / `rightWeapon` | `weapon`、`gun`、`item` |
| `leftThigh` / `rightThigh` | `thigh`、`leg_upper`、`upper_leg` |
| `leftKnee` / `rightKnee` | `knee` |
| `leftFoot` / `rightFoot` | `foot`、`ankle`、`leg_lower`、`lower_leg` |
| `leftWing` / `rightWing` | `wing` |

单个部位（非左右成对）：

| 部位 | 候选规则 |
| :--- | :--- |
| `headTop` / `headCenter` / `faceCenter` | 骨 `/^head$/i`，回退 `/^face$/i` |
| `hair` | `/^(hair\|front_?hair\|back_?hair)/i` |
| `forehead` | `/^(forehead\|brow_?center)$/i` |
| `mouth` | `/^mouth$/i`、`/^mouse$/i`、插槽同名 |
| `nose` / `chin` | `/^nose$/i` / `/^chin$/i` |
| `neck` | `/^neck$/i` |
| `chest` | `/^(chest\|spine_?2\|upper_?body)$/i` |
| `waist` | `/^(waist\|spine_?1\|spine)$/i` |
| `hip` | `/^(hip\|pelvis\|root_?pelvis)$/i` |
| `back` / `tail` | `/^back$/i` / `/^tail/i` |

#### 规则语法

`boneBindings.ts` 的 `BONE_BINDING_PRESETS` 里，每个部位是一个**规则数组**，按顺序试，第一个命中即胜出：

```ts
headTop: [
  { bone: 'oa_head_top' },        // 精确实名（最快，走 getBone）
  { bone: /^halo$/i },            // 正则（走 findBones）
  { slot: 'oa_face' },            // 插槽（走 findSlotBounds）
],
```

- 字符串 = **精确匹配**，正则 = **模糊匹配**；
- 骨骼优先于插槽是调用方自己排的顺序，引擎不强制；
- 想加新部位：在 `BONE_BINDING_PRESETS` 的某个预设里加一条，再把它加进 `ANCHOR_NAMES`。

#### 尺度（`unit`）

1 设计像素对应多少角色本地单位，**只有两个来源**：

1. **预设声明的固定尺度**（`PRESET_UNITS`）：例如 `ba: 1`，即 1 设计像素 = 1 本地单位。
2. **专用标记骨的缩放**：`oa_head_top` 这类 `oa_*` 骨的 `worldScale`。
3. 都没有时，按角色包围盒高换算（1 个设计框高 = 1012 设计像素）。

> 不再按「脸插槽 / 光环」猜系数。猜出来的尺度会随角色不同而变化，
> 是过去「同一表情在 A 角色正常、在 B 角色放大 2 倍」的直接原因。

#### 没绑上时：默认位置，脚本自负

如果某个语义部位在同族预设里**没有匹配规则**（例如 BA 没有独立的左眼 / 嘴插槽），
解析结果的 `source` 会是 `offset`：

- 坐标是宿主给的**默认位置**（`DEFAULT_POSITION`：角色原点上方 0.42 个设计框高）；
- 项目**不再**按脸宽 / 光环 / 包围盒去猜五官位置，也**不再**为任何角色做额外微调；
- 尺度沿用同族预设（如 `PRESET_UNITS.ba = 1`），保证和已绑上的表情一样大。

这意味着：**如果脚本不做回退，表情就会停在默认位置**，看起来「乱飞」也属正常。
想要精确落点，脚本自己给偏移：

```js
// BA 上并没有独立的「左脸」骨，source 会是 'offset'（默认位置），靠偏移自己摆过去
const mounted = ctx.mountAt(['faceLeft', 'headTop'], { offsetX: -60, offsetY: -30 });
```

> 与 BA 无关的骨架大多走这条路径：先绑 `headTop`（Top 骨 / halo 之类），
> 再用 `offsetX` / `offsetY` 把表情挪到想要的位置。

#### 自定义骨骼接入清单

1. **最省事**：按 `oa` 预设命名放骨（`oa_head_top` / `oa_eye_l` / `oa_mouth` / `oa_hand_l` …），
   定位与尺度全部精确。
2. **已有自己的命名**：在 `boneBindings.ts` 的 `BONE_BINDING_PRESETS` 里新增一个预设（如 `myRig`），
   加进 `PRESET_ORDER`，脚本里用 `ctx.mountAt(['headTop'], { preset: 'myRig' })` 指定。
3. **什么预设都没命中**：解析走 `offset` 分支，用 `mountAt()` 的 `offsetX` / `offsetY` / `scale`
   自己摆到想要的位置即可——这也是 BA 之外大多数第三方骨架的默认路径。

> 注意：`renderer` 只给入口脚本 URL 加 `?v=<mtime>`。脚本内部若还有相对 `import`，
> 子模块 URL 不带版本号，改完浏览器的模块表会继续命中旧模块。
>
> **调试时不刷新页面也能生效**：表情预览页的每个表情都有「重载 JS」按钮，它会把脚本源码重新
> fetch、把其中的相对 `import` 改写成带 `?v=<时间戳>` 的绝对 URL，再以 Blob 模块导入，
> 因此父脚本与所有子模块会一起失效并重播（见 [NeedNotice 条目 71](../../agents/NeedNotice.md)）。
>
> 骨绑定与定位逻辑在宿主程序里，改动它需要重新构建前端，不属于资源包热更新范围。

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
- 播放多久由脚本决定：交回时间轴 / Promise 后宿主等它 resolve，`loop: true` 时不清。

---

## 6. 限制

- 暂不支持 DragonBones 二进制骨骼（`.dbbin`），请导出 `*_ske.json` + `*_tex.json`。
- DragonBones 当前只暴露动作列表，插槽差分留待后续版本。
- 脚本不能可靠地在服务端渲染（SSR）环境运行；表情只在浏览器端播放。
