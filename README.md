# growth-krn-encourage · 快手极速版赚钱页（KRN）

这个项目负责快手极速版 App 内的原生赚钱页。用户在这里查看金币和现金余额、签到、领取任务奖励，也会在看视频或直播时打开任务面板。项目使用 React Native、TypeScript 和 Zustand，由快手 App 的 KRN 容器加载。

如果需求只写了“极速版赚钱页”，先确认页面怎么打开。入口包含 `bundleId=GrowthUGEPage` 时从本仓查起。若是 WebView 加载的 H5 赚钱页，去 `kuaishou-encourage` 的 `apps/nebula/src/pages/earning/`。两个仓库可以独立阅读。

## 从用户看到的功能找到代码

[krn.config.json](krn.config.json) 定义了三个独立加载的代码包。打开页面时，先看代码包名，再看组件名。

| 用户看到的内容 | 代码包 | 入口 |
| --- | --- | --- |
| 赚钱页主页 | `GrowthUGEPage` 的 `main` | [注册入口](src/index.tsx) → [赚钱页](src/pages/Encourage/index.tsx) |
| 视频流任务面板 | `GrowthUGEPage` 的 `feed-task-panel` | [FeedTaskPanel](src/pages/FeedTaskPanel/) |
| 独立弹窗 | `GrowthUGEPagePopup` | [弹窗入口](src/popup/index.tsx)，按 `popupName` 查找 |
| 直播任务面板 | `GrowthLiveTaskPanel` | [直播入口](src/LiveTaskPanel/Entry.tsx) |

## 跟着一次任务读代码

假设用户打开赚钱页，点击“去看视频”，完成后返回。要解释为什么按钮已经变了、余额却没变，可以沿下面四步查看。

1. **打开页面。** [注册入口](src/index.tsx) 把主页的 `usePageDataParams` 指向 `getEncouragePageData`。这是 [接口模块](src/pages/Encourage/apis/index.ts) 导出的 `getPageData` 在入口里的别名。查首屏请求时，从这里开始比搜索某个按钮的文案更直接。
2. **组装页面。** [Encourage](src/pages/Encourage/index.tsx) 组合资产区、任务和引导等模块。页面数据由多个 Zustand store 管理。查列表先看 [taskStore](src/pages/Encourage/store/taskStore.ts)，查大卡看 [taskCardStore](src/pages/Encourage/store/taskCardStore.ts)，查弹窗看 [popupStore](src/pages/Encourage/store/popupStore.ts)。
3. **点击任务。** 从 [单行任务](src/pages/Encourage/components/tasks/taskItem.tsx) 找到按钮绑定的处理函数，记下任务 ID。再查 [refreshStore](src/pages/Encourage/store/refreshStore.ts) 是否记录了当前任务和刷新类型。跳转成功只能说明用户离开了当前页面。
4. **返回赚钱页。** [附加逻辑组件](src/pages/Encourage/components/AdditionalLogic/IndexAdditionalLogic.tsx) 调用 [usePageRefresh](src/pages/Encourage/hooks/usePageRefresh.ts) 处理回页刷新。页面已初始化且从隐藏变为可见时，检查触发了哪种刷新，再到 [useRefresh](src/pages/Encourage/hooks/useRefresh.ts) 看实际请求和状态写入。

### 按现象选择检查点

| 现象 | 先看哪里 | 要确认的事 |
| --- | --- | --- |
| 金币余额仍是旧值 | [资产展示](src/pages/Encourage/components/assetOverview/) 和 `refreshBasicInfo` | 基础信息是否重拉，响应里的余额是否变化 |
| 一条任务的按钮没变 | [任务列表](src/pages/Encourage/components/tasks/) 和 `refreshSingleTask` | `taskByIds` 请求是否包含目标 ID，返回的状态是否更新 |
| 整组任务缺失 | [任务接口](src/pages/Encourage/apis/index.ts) 和 `refreshTask` | 查 `tasks` 原始响应。若请求失败，再查是否命中兜底错误码并请求了 `defaultTasks` |
| 顶部签到或视频卡没出现 | [大卡容器](src/pages/Encourage/components/taskCard/) | 检查响应的 `cardTaskView.cardTasks`，再看卡片组件的显示条件 |
| 标题下的进度条没出现 | [下挂配置](src/pages/Encourage/components/tasks/extra/config.tsx) | 服务端的 `taskAreaStyleIdentity` 能否匹配 `TaskExtraConfig` 中的组件 |
| 弹窗没出现 | [页内弹窗管理](src/pages/Encourage/components/dialogManager/) 或 [独立弹窗入口](src/popup/index.tsx) | 先确定弹窗由谁打开，再检查数据、队列或 `popupName` |

“下挂”指一条任务标题和按钮下方的扩展区域。只加进度条或签到日历时，可以从 [下挂说明](src/pages/Encourage/components/tasks/extra/readme.md) 和 [渲染入口](src/pages/Encourage/components/tasks/extra/index.tsx) 开始。新建整行任务或顶部大卡会影响不同的展示区域。

## 本地数据为什么改了没生效

先看 [入口](src/index.tsx) 中开发环境的 `debugEnableRequestMock` 是否启用，再从 [Mock 路由表](__mocks__/api.ts) 按请求方法和完整路径找返回函数。这个仓库也包含普通版宿主的请求分支，[接口前缀](src/pages/Encourage/apis/urls.ts) 决定了实际命中的数据文件。

| 网络请求 | 对应的本地数据 |
| --- | --- |
| `GET /rest/nebula/encourage/homepage/tasks` | [极速版任务数据](__mocks__/json/rest/nebula/encourage/homepage/tasks.ts) |
| `GET /rest/n/encourage/homepage/tasks` | [普通版任务数据](__mocks__/json/tasks.ts) |

例如，验证视频大卡时，先在命中的文件里找 `cardTasks` 数组，再沿数组里引用的变量找到具体对象。多个版本的样例可能同时存在。临时改一处容易辨认的文案，重载后先核对响应，再核对界面。测完撤销自己的临时改动。

## 与 H5 一起排查弹窗

H5 赚钱页也能打开本仓的独立 KRN 弹窗。遇到“弹窗能打开，关闭后余额没变”，先记下宿主页、`bundleId`、`componentName` 和 `popupName`。在本仓查弹窗发出的消息，再去 `kuaishou-encourage` 的 `packages/krn-dialog/` 和对应应用的 `src/utils/krnDialogHelper.ts` 查接收和刷新。只验证弹窗外观无法覆盖这段交互。

继续阅读可从 [应用注册](lat.md/architecture.md)、[数据与刷新](lat.md/data-flow.md)、[任务体系](lat.md/task-system.md) 和 [弹窗系统](lat.md/popup-system.md) 选择一个主题。

## 在新电脑上调试

准备好公司内网和私有 npm 源访问权限。Node 版本参考 [.nvmrc](.nvmrc)，使用 Yarn Classic 1.22.22，在仓库根目录运行以下命令。

```sh
yarn install --frozen-lockfile
yarn start
```

启动后，用支持 KRN 调试的快手客户端连接本机开发服务，再打开 `kwai://krn?bundleId=GrowthUGEPage&componentName=main`。仅启动服务无法在浏览器里看到原生页面。

确认客户端实际加载了本机代码包，并核对包名和组件名。若页面仍是线上版本，先检查调试连接和加载来源。

### 换机后的首次验证

- 先核对分支和本地改动。只克隆远端仓库不会带上另一台机器尚未提交的修改、本地环境配置和登录状态。
- 用同一条任务依次检查正常展示、空数据和长文案，再验证点击后返回时的任务状态与余额。记录宿主版本、任务 ID 和实际命中的请求，便于复现。
- 本地模拟数据可以验证布局和状态切换。真实登录、奖励到账和跨页面回调需要在对应客户端与服务端环境中单独验证。

更多架构说明见 [知识图谱](lat.md/lat.md)。让 AI 助手修改代码前，先读 [AGENTS.md](AGENTS.md)。

> 当前项目基于 @mfe/plus 框架开发，开发文档可参考 [@mfe/plus Docs](https://docs.corp.kuaishou.com/d/home/fcADZqtoz1GY-mMRPYgDSojEb)

预览链接：kwai://krn?bundleId=GrowthUGEPage&componentName=main

## 开发人员

- lingjunqi <lingjunqi@kuaishou.com>
- pengmaihong <pengmaihong@kuaishou.com>
- liuyongchao <liuyongchao@kuaishou.com>
- leiyilian <leiyilian@kuaishou.com>
