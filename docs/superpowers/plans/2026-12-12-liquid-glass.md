# Bilan Liquid Glass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: If the environment provides subagent-driven-development (recommended) or executing-plans skills, use one to implement this plan task-by-task; otherwise execute the tasks directly in this session, in order. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 默认启用暗色液态玻璃，允许随时切回经典深色，保持行情与图表清晰。

**Architecture:** 先用独立 CSS 实现完整外观，再用单个按需绘制的 WebGL2 画布增强当前控件。页面仍负责交互和选中状态，装饰层只读状态，不接管点击。

**Tech Stack:** 原生 JS、CSS、WebGL2、现有 Node 测试与 Capacitor Android 打包流程。

**Spec:** [已确认的方案 B](../specs/2026-12-12-liquid-glass-design.md)；默认值及切换方式已获确认。

## Global Constraints

- 不引入 React、前端构建步骤或外部网络资源；保留直接打开网页和 APK 静态同步。
- 保留安全区和至少 44px 的触控高度，正文及价格对比度目标至少 4.5:1。
- 深蓝黑底、香槟金选中态，保留用户涨跌配色。图表和行情行不折射，不截屏。
- 经典模式关闭渲染；减少动态效果时不滑动、不形变。回退不改用户偏好。

## Review Focus

1. 升级已有自选与涨跌配置，缺少外观键时只应用新默认值。
2. 快速切换周期并打开“更多”，高亮始终跟随最后选择。
3. 提醒保存失败或关闭时，画布不能吞点击、触发二次提交或残留。
4. 初始化失败或上下文丢失时，当前选中项仍清晰。
5. 后台、控件卸载、静止时不持续绘制，即使行情持续刷新。

---

### Task 1: 外观偏好与 CSS 基线

**Files:** 修改 `js/store.js:22-29`、`js/views/settings.js` 的配色区与重置入口、`index.html`、`android/scripts/copy-web.mjs`、`tests/store.test.mjs`；新建 `css/glass.css`、`js/glass.js`。

**Interfaces:** 消费 `STORE.get/set/reset`；提供 `GLASS.apply(mode: string): void`，仅 `classic` 使用经典外观，其余值统一为 `glass`，写入根元素 `data-appearance`。

- [ ] 在现有测试文件添加升级、切换和重置用例：

```js
test('appearance is independent of existing market preferences', () => {
  STORE._backend = new MapStorage();
  STORE.set('colorScheme', 'green-up');
  STORE.set('watchlist', ['ETHUSDT']);
  assert.equal(STORE.get('appearance'), 'glass');
  STORE.set('appearance', 'classic');
  assert.equal(STORE.get('appearance'), 'classic');
  assert.equal(STORE.get('colorScheme'), 'green-up');
  assert.deepEqual(STORE.get('watchlist'), ['ETHUSDT']);
  STORE.reset();
  assert.equal(STORE.get('appearance'), 'glass');
});
```

- [ ] 运行 `node --test tests/store.test.mjs`，确认首次默认值断言失败。
- [ ] 在 `KEYS` 和 `DEFAULTS` 加入 `appearance` 与默认值 `glass`。设置页提供“液态玻璃 / 经典深色”，切换即存并调用 `GLASS.apply`，重置后重新读取；不触发涨跌配色事件。
- [ ] 在 `index.html` 最后一个样式之后加载玻璃样式，存储脚本之后加载外观脚本并立即应用偏好；复制清单同步加入这两个文件。
- [ ] 仅对玻璃模式设置导航占位内胶囊、周期选中态、搜索及自选/现货切换、弹层、开关、保存按钮和数据卡片。先设高不透明度底色，再增强模糊；保留焦点轮廓。
- [ ] 重跑存储测试，预期全过。直接打开网页切换两次并刷新，确认选择持久、经典模式恢复原样。
- [ ] 仅暂存本任务列出的文件，提交 `feat: add persistent Bilan appearance and glass CSS baseline`。

### Task 2: 单画布材质与控件切换

**Files:** 新建 `js/glass-renderer.js`、`tests/glass.test.mjs`；修改 `js/glass.js`、`css/glass.css`、`js/app.js`、`js/views/kline.js`、`js/alerts-ui.js`、`index.html`、`android/scripts/copy-web.mjs`。

**Interfaces:** 在 Task 1 上增加 `GLASS.refresh(): void`。`GlassRenderer.create(canvas): {draw(width,height,press): boolean, dispose(): void} | null`。`js/glass.js` 向 Node 测试导出纯函数 `target(mode, alert, interval, nav)` 和 `canDraw(visible, connected, ready, dirty)`。

- [ ] 在 `tests/glass.test.mjs` 沿用存储测试的加载方式，添加以下断言：

```js
test('only the foreground control owns the lens', () => {
  assert.equal(target('glass','save','more','nav'), 'save');
  assert.equal(target('glass',null,'more','nav'), 'more');
  assert.equal(target('glass',null,null,'nav'), 'nav');
  assert.equal(target('classic','save','more','nav'), null);
});
test('inactive surfaces do not draw', () => {
  assert.equal(canDraw(true,true,true,true), true);
  for (let i=0; i<4; i++)
    assert.equal(canDraw(...[0,1,2,3].map(j => j !== i)), false);
});
```

- [ ] 运行 `node --test tests/glass.test.mjs`，确认因导出缺失失败。
- [ ] 在外观脚本前加载渲染器，并同步复制清单。实现圆角距离场裁切、边缘法线偏移采样深蓝渐变与金色细带纹理，中心弱折射。失败返回 `null`，首帧成功前不隐藏 CSS 底色。
- [ ] 依次选择 `.alert-editor[open] .alert-primary`、`.kl-itv.active`、可见 `.app-nav [aria-current="page"]`。画布置于目标所在容器内、文字下方且不参与命中和无障碍树。跨容器先还原旧状态，同容器从当前坐标过渡到最新目标。
- [ ] 导航更新、周期选中及卸载、提醒打开与关闭后调用 `refresh`。按压、旋转、滚动与容器尺寸变化合并到单帧；动画结束清空脏标记。禁止监听行情 DOM 全树。隐藏或脱离时取消绘制，回前台重新定位。
- [ ] 经典模式释放资源；上下文丢失或绘制失败立即解除增强样式，恢复后按当前偏好重建。减少动态效果时直接定位。
- [ ] 重跑玻璃测试，预期全过。浏览器快速切周期至“更多”，模拟提醒保存失败再关闭，检查只提交一次、画布回到最新周期；禁用 WebGL2 和模拟上下文丢失各一次，验证 CSS 选中态与偏好。记录静止时及后台绘制计数，行情刷新不应增加计数。
- [ ] 仅暂存本任务列出的文件，提交 `feat: render refraction on the active Bilan control`。

### Task 3: 网页与 Android 验收

**Files:** 核对 `android/scripts/copy-web.mjs` 和 `android/scripts/verify-apk.mjs`；测试 `tests/*.test.mjs`。本任务不改版本、不发布。

**Interfaces:** 使用前两项任务的外观开关及渲染回退；验证网页和包内行为一致。

- [ ] 仓库根运行 `node --test "tests/*.test.mjs"`，预期零失败。
- [ ] 在 360px、390px 宽及横屏检查最后一行可滚入、按钮高度、文字对比度、弹窗键盘和安全区；检查切换外观、减少动画、图表缩放和历史翻页。
- [ ] 在 `android/` 依次执行 `npm run sync`、`npm run build -- --test`、`npm run verify`，各自退出码为零。检查 APK 的 `assets/public/` 下三个新增资源均存在且与源码一致。
- [ ] 同一 Android 设备对比两种模式的滚动、图表拖动和后台恢复。记录设备、结果及未测项；没有设备则明确标为待真机验证。
