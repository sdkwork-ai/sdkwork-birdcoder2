# Agent Note: Web 安装图标与启动显示

Status: implemented
Archived: 2026-12-13

[English](2026-10-13-web-install-icons-and-launch-display.md) | 中文

## Problem

启动器会自行选择放到桌面上的图标，并对它套用蒙层。安装 manifest 使用的却是鲸鱼 favicon：一个铺满整张画布、背景透明的 SVG 标记，既没有底板，也没有自己的背景。交给蒙层后，标记会丢掉尾鳍，并且以错误的比例填满图标。iOS 完全不读 manifest 图标，此前又没有 `apple-touch-icon` 可回退，因此安装后的 web app 只显示通用图标。manifest 还请求了 `display: "fullscreen"`，这在 Android 上会同时移除两条系统栏，让一个对话界面失去时钟、电量和导航。

## Decision

`apps/web/public/favicon.png` 是 fork 的规范 BirdCoder 栅格图，也是 Web manifest 唯一的安装图标：一条 `any` 记录，尺寸即栅格自身的 1312x1199。上游的四变体渲染器（`render-app-icons.ts`）及其 `maskable` 与 `apple-touch-icon` 文件已删除，因此启动器遮罩的就是这一张栅格图，而不是按用途定制的变体；桌面应用图标由 `apps/desktop/scripts/generate-icons.mjs` 从同一文件派生（`AGENTS.md`，"BirdCoder brand assets"）。

[`pwa-manifest.e2e.ts`](../../../../apps/web/tests/pwa-manifest.e2e.ts) 读取构建产物的安装元数据，并拒绝回退到上游产品名或 SVG 标记：manifest 使用 BirdCoder 名称，保留使每次挂载各自拥有身份的空白 `id`，且只列出一张栅格图。

manifest 请求 `display: "standalone"`，把 `theme_color` 与 `background_color` 定为 `#ffffff`，并只列出一张位图。`apps/web/index.html` 增加 `apple-touch-icon` 链接、`mobile-web-app-capable` 与 `apple-mobile-web-app-title`。它不添加 `theme-color`：该节点由 `ThemePresenter` 独占并跟随解析后的应用内主题，这是静态媒体查询做不到的。标签页 favicon 保持不变。

本决策取代[已归档的 Web 安装 manifest 记录](../../archived/feature/2026-08-06-web-install-manifest.md)中的图标条目与显示模式；其指向 manifest 的链接、产品名、简称与根路径身份仍然有效。

## Alternatives considered

**只保留 `favicon.svg` 作为图标。** 这会让不读 manifest 图标的 iOS 只显示通用图标，而该标记已经抵达自身边界，启动器的蒙层必然裁切它。`pwa-manifest.e2e.ts` 把未缩放图块的越界保留为浏览器像素反向对照。

**不使用生成器，直接提交位图。** 底板素材随桌面应用图标变化。手工导出的图标集会静默漂移，也无法记录使其可安装的裁剪方式与安全区缩放。

**另画一个浏览器专用标记。** 产品只有一个已批准的底板。第二个标记需要设计师批准，并且无法与旁边已安装的桌面应用保持一致。

**保留 `display: "fullscreen"`。** 隐藏两条系统栏适合沉浸式界面，而不适合用户对着时钟阅读、并从应用切换器返回的对话；`fullscreen` 也无法在不滑动的情况下恢复系统栏。

**为离线启动引入 service worker。** 安装、启动与重连都不需要它。离线使用是独立能力，有自己的缓存失效约定，当前没有需求要求它。

## Consequences

仓库携带四张已提交的栅格图，均由同一个脚本从 `apps/desktop/resources/icon.svg` 渲染。桌面图块变化时，需要重新运行该脚本并审查 PNG diff。单元测试检查已提交 PNG 的尺寸、圆角 SVG 的裁切矩形、与 macOS 素材一致的圆角半径，以及源图缺少所需 SVG 元素时的拒绝行为，不加载原生渲染器。浏览器测试执行生成器，并解码生成结果和全部四张构建后的 PNG，检查声明边长、`any` 图标的透明圆角、Apple touch 与 maskable 图标的不透明角落，以及相对于源图块的图案范围；图案范围允许两个像素的栅格化容差。maskable 检查同时限制图案范围的上界和下界，并以未缩放图块作为安全区反向对照。测试也将 Apple 图标曲线边缘的部分像素覆盖与直接小尺寸渲染的 SVG 对比；后者保留源图的硬像素边缘。

manifest 的 `theme_color` 是单个值，无法跟随应用内主题；因此当用户选择的主题与系统方案不同时，该值会一直生效，直到 `ThemePresenter` 在启动后不久写入同步节点。该 presenter 仍是 `meta[name="theme-color"]` 的唯一所有者：第二个静态节点会在文档顺序上胜出，使周边浏览器界面与已渲染的配色脱节，这一点由 `settings-chrome.e2e.ts` 固定。

iOS 忽略 `background_color`，并用自己的圆角矩形裁切触摸图标；底板自带的留白使鲸鱼避开该蒙层。Android 为桌面选择 maskable 位图，为安装界面选择 `any` 位图。安装图标不是 service worker：安装后的 Web App 仍要求 Host 可达。

真机安装、启动显示与窗口模式仍属设备检查。
