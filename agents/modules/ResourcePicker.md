# ResourcePicker — 通用资源选择器

> 源码：`src/modules/ResourcePicker/`

## 关联文件

| 文件 | 作用 |
| --- | --- |
| `resourceProviders.ts` | **资源提供者**：资源大类的元信息、`package.yml` 内容键映射、各大类的取数 loader、DTO → `ResourceEntry` 的映射 |
| `useResourcePicker.ts` | 全局单例 + `openResourcePicker()` Promise 接口；扫描资源包、按「大类 / 资源包」归组、按需加载、导航状态 |
| `OAResourcePicker.vue` | 选择器组件（消费全局状态），RizUI 控件 + `rizui_sidebar` 导航 |
| `OAResourcePickerHost.vue` | 单例宿主，`App.vue` 常驻挂载一次 |

## 职责边界

调用方**只说需要哪几类资源**，不拼候选项：

```ts
const picked = await openResourcePicker(
  [
    { kind: 'character', packageIds: ['DefaultPackage'] },
    { kind: 'skeleton' },
  ],
  { title: '选择表情底图', confirmText: '在舞台上预览' }
);
// picked: { kind, packageId, packageName, key, label, entry }
```

数据流：

1. **接收请求** —— 大类 + 可选的 `packageIds` 限制；
2. **解析需要什么类型** —— `RESOURCE_KIND_META` 决定展示名 / 图标 / 缩略图形状 / `package.yml` 内容键；
3. **向资源提供模块取数** —— `fetchResourcePackages()` 先拿全部资源包，用 `contentCountOf()`
   过滤出真正声明了该类资源的包；用户切到某个「大类 + 资源包」时才调一次 `listResources()`
   （内部转发到 `packagesApi` 的对应端点），结果缓存在 `entryCache`；
4. **按资源包分类呈现** —— 侧边栏是大类 → 资源包的两级树，**没有「全部」子栏目**；
5. **把结果返回给调用方** —— `ResourcePick` 带上大类、资源包、条目与原始 DTO。

新增一类可选资源 = 在 `resourceProviders.ts` 里加一条 `RESOURCE_KIND_META` + 一个 loader + 一个 `LOADERS` 条目，
选择器与调用方都不用改。

## 布局

dialog 尺寸**固定**为 `min(1480px, 96vw) × min(880px, 100dvh - 80px)`，不随内容伸缩；
内部是三栏卡片，各栏自己滚动：

| 区域 | 内容 |
| --- | --- |
| 左 ~190px | `rizui_sidebar` 树：大类为父节点，资源包为子节点 |
| 中间 | 当前资源包的卡片网格，带衬底（与左右两栏同一套圆角 + 边框 + 浅底），可搜索、可滚动 |
| 右 ~280px | **单选 / 多选都常驻**的已选预览，不可折叠只滚动；每条是 `(图片) 资源类型 / 名称 / 资源包名` |

已选预览的意义：用户会跨资源包、跨大类挑选，切走后必须还能看到自己选了什么。
点已选条目的正文会跳到它所在的资源包，点 `×` 直接移除；头部有「清空」。
没有选中项时显示占位（图标 + 「还没有选择」+ 当前模式的提示）。

被选中的卡片靠**背景高亮 + 描边**表示，不用复选框。

底部固定显示 `可多选 / 仅单选` 与已选数量，右侧是取消 / 确认。

### 侧边栏的性能与尺寸约束

`rizui_sidebar` 默认不适合直接塞进已有毛玻璃的对话框，会明显掉帧（连鼠标指针都卡），尺寸也会顶破网格：

1. **`.rnav-root` 自带 `backdrop-filter: blur(16px)`**。对话框遮罩层已经有一层
   `backdrop-filter: blur(2px)`，两层毛玻璃嵌套时，侧边栏每次展开/收起都要重算背景模糊，
   合成器跟不上。→ `:deep(.rnav-root)` 把内层 `backdrop-filter` 置为 `none`。
2. **`.rnav-submenu` 用 `grid-template-rows: 0fr → 1fr` 过渡**，每帧都要重算网格轨道并重排内部列表。
   → 只保留 `opacity` 过渡，高度变化瞬时完成（子项只有两三个，观感可接受）。
3. **尺寸是内联样式写死的**：`.rnav-container` 上是 `width: Npx` / `flex-basis: Npx`，
   `.rnav-root` 上是 `height: calc(100vh - …)`。内联优先级高于类选择器，
   必须用 `!important` 才能让它撑满网格单元——否则会保留默认 240px 定宽并把内容顶出去。
4. **class 不能直接写在 `rizui_sidebar` 上**：那样 class 会落到它自己的根元素，
   `:deep(.rnav-root)` 这种「祖先 → 内部」的选择器全部失效。外面必须再包一层 `.oa-rpk__nav`。
5. 顺手去掉 `.rnav-root` 上 `width` / `padding` 的过渡：这里永远不折叠，那两个过渡纯属浪费。
6. 给 `.rnav-submenu` / `.rnav-submenu-inner` 加 `contain`，把布局与绘制隔离在这棵子树内。

### 切换资源包时的缓冲

一个资源包可能有 600+ 条（骨骼 631、背景 2079），点击切换后如果立刻渲染，
「导航高亮 + 加载动画 + 整块列表替换」会挤在同一帧，观感就是「卡一下然后突然换掉」。

处理方式（`useResourcePicker.ts`）：

1. 点击后**立刻**把该组置为 `loading`，骨架卡片先铺出来；
2. `await delay(300)` 让加载动画跑完；
3. 再发请求（缓存命中则直接取），数据到齐后**一次性**替换骨架。

配套细节：
- `switchSeq` 递增序号 + `isActiveGroup()` 双重校验：缓冲期间又切走了就静默放弃，只有最后停留的组能落地。
- 缓存命中**也**走这 300ms 缓冲，否则整组内容会在同一帧闪一下，比真实加载更晃眼。
- 结果无论如何都会写进 `entryCache`（下次切回来能直接命中），但只有仍是当前组才更新 UI。
- 点击当前已选中的大类 / 资源包会提前 `return`，不产生假加载闪动。
- 首次打开走 `immediate: true`，不额外等待。

### 大列表渲染

卡片网格用 `content-visibility: auto` + `contain-intrinsic-size: auto 150px`：
视口外的卡片跳过布局与绘制，只保留占位高度。这是 600+ 卡片切换不卡的关键。

### 卡片尺寸必须固定

卡片尺寸写在 `.oa-rpk` 的三个自定义属性上，网格与骨架共用同一套：

```css
.oa-rpk {
  --oa-rpk-card-w: 148px;
  --oa-rpk-card-h: 164px;   /* = padding 8×2 + thumb 88 + gap 6×2 + 三行文本 ≈ 40 */
  --oa-rpk-thumb-h: 88px;
}
```

- 网格用 `repeat(auto-fill, var(--oa-rpk-card-w))` + `grid-auto-rows: var(--oa-rpk-card-h)`，
  **不用** `minmax(148px, 1fr)`：`1fr` 会让卡片被拉伸到整行宽度，`grid-template-rows: 1fr`
  会让卡片被拉伸到整列高度，只有 3 个角色时就是这个样子（卡片变成细长条）。
- `.oa-rpk__card` 显式写 `width` / `height` + `box-sizing: border-box` + `overflow: hidden`，
  内容多少都不改变外框，网格不会跳动。
- **高度要贴着内容算**：`--oa-rpk-card-h` 留多了卡片底部就是一片空白。
  当前组成是 `padding 8×2 + thumb 88 + gap 6×2 + 标题 18 + 描述 14 + meta 16 ≈ 164`，
  改任何一项都要同步改这个变量。
- `.oa-rpk__card-body` 用 `flex: 1 1 auto` + `justify-content: center`，
  把中间的弹性空间均分给文本块，避免空白全堆在底部。
- 缩略图用 `height: var(--oa-rpk-thumb-h)` 而不是 `aspect-ratio`，否则宽度一变高度就跟着变。
- 骨架卡片用**完全相同的三个变量与内边距**，加载完成时卡片原地替换、不位移。
- 中间内容区 `.oa-rpk__content` 也有衬底（圆角 + 边框 + `rgba(250,253,255,.9)`），
  和左右两栏视觉一致；内部 `padding: 9px`，`overflow: hidden` 让网格自己滚。

## 状态与缓存

- `state` 用 `shallowRef`：单个资源包可能有 2000+ 条（背景图），不能深响应。
- `entryCache` 以 `kind:packageId` 为键，来回切导航不重复请求。
- `selectedSnapshots` 用 `Map` 存**选中时的展示快照**（名称 / 缩略图 / 资源包名），
  不只存 key——否则切到别的资源包、原桶 `entries` 被替换或尚未加载时，
  右侧已选清单会「凭空少几条」。
- `session` 计数器 + `switchSeq` 序号：关闭 / 打断 / 快速连切时，旧的回包都会被丢弃。
- 同一时刻只允许一个选择流程：新的调用会让上一个 Promise 直接返回 `null`。
- `initialSelection` 只在首次出现 `ready` 组时还原一次；匹配不上就立即结算，
  避免状态一直挂着导致后续切包时误改选中。
- 每个大类记住上次选中的资源包（`lastPackageOfKind`），切回来不会跳回第一个。

## RizUI 控件

| 位置 | 控件 |
| --- | --- |
| 对话框外壳 / 底部操作区 | `rizui_dialog`（`#footer` 插槽）+ `rizui_button` |
| 左侧导航 | `rizui_sidebar`（= `rizui_nav`），树状两级，父节点点击只展开 |
| 搜索 | `rizui_text`（`v-model`） |
| 加载中 | `rizui_progress`（`indeterminate`） |
| 空态 / 错误 | `rizui_infobox` |

> dialog 被 teleport 到 `body`，scoped 样式够不到：**固定尺寸**与三栏高度分配都写在
> 非 scoped 的 `.oa-rpk-dialog` 里。尺寸用 `!important` 盖掉 rizui 的内联
> `width` / `max-width`，`height` 给确定值而不是 `max-height`，否则弹窗会随内容胀缩；
> `.cdlg-header` / `.cdlg-footer` 设 `flex: 0 0 auto`，内容区 `flex: 1 1 auto; min-height: 0`
> 吃满剩余高度，三栏各自滚动，右侧已选再多也不会把按钮顶出视口。

## 相关文档

- [EmotionRender](./EmotionRender.md)
- [SkeletonRender](./SkeletonRender.md)
- [PackageView](../views/PackageView.md)
