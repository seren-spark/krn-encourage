/**
 * Encourage 页面的 Zustand store 注册表。
 *
 * 一份条目同时驱动两件事，避免「新增 store 只加了一处」：
 *   - `models`：交给 plus 在应用初始化时挂载的 provider 列表
 *   - `useResetAllStores`：容器复活时清零哪些 store
 *
 * 每条必须显式二选一：`reset: true`，或 `skipReset: '原因'`。两者都不给会编译失败。
 * `reset: true` 的条目还会被 `useAPI` / `store` 的返回值约束住——对应 store 的状态里
 * 没有 `$reset` 同样编译失败，所以「登记了重置但没实现」不会漏到运行时。
 *
 * 条目分两类，因为生命周期不同：
 *   - 插件 store（`create` from `@gundam/krn-plugin-zustand`，`kind: 'instance'`）：
 *     每个 Provider 实例各建一份，重置必须取本实例的 API；模块级捕获的 set 只会指向
 *     最后挂载的实例，多实例共存时会把重置打到别人身上。
 *   - 原生 zustand store（`create` from `zustand`，`kind: 'global'`）：全 JS 上下文共用
 *     一份，不进 models，重置直接 `.getState().$reset()`。
 *
 * 模块级单例（不进 React state 的那些）不在这里，见 `../container/revival/reset/globalSingletons.ts`。
 */
import { type ZustandProviderProps } from '@gundam/krn-plugin-zustand';
import { type ResettableStore } from '@/pages/Encourage/container/revival/reset/types';
import { adTaskBarStoreProvider, useAdTaskBarStoreAPI } from './adTaskBarStore';
import { animatedImagePlaybackStoreProvider } from './animatedImagePlaybackStore';
import { useEarnStickyBarDisplayStore } from './earnStickyBar';
import { feedStoreProvider, useFeedStoreAPI } from './feedStore';
import { useGuideStore } from './guide';
import { useGuideQueueStore } from './guideQueue';
import { useHandGuideStore } from './handGuide';
import { useLoginStore } from './login';
import { pageStoreProvider } from './pageStore';
import { pollingProvider, usePollingStoreAPI } from './pollingStore';
import { popupStoreProvider, usePopupStoreAPI } from './popupStore';
import { useRefreshSceneStore } from './refreshSceneStore';
import { refreshProvider, useRefreshStoreAPI } from './refreshStore';
import { retainPopupStoreProvider, useRetainPopupStoreAPI } from './retainPopupStore';
import {
    shareLLcnExpandPanelStoreProvider,
    useShareLLcnExpandPanelStoreAPI,
} from './shareLLcnExpandPanelStore';
import { taskCardStoreProvider, useTaskCardStoreAPI } from './taskCardStore';
import { taskStoreProvider, useTaskStoreAPI } from './taskStore';
import { treasureBoxStoreProvider, useTreasureBoxStoreAPI } from './treasureBoxStore';
import { profitStoreProvider, useProfitStoreAPI } from './useProfitStore';

type StoreProvider = ZustandProviderProps['storeInit'] extends () => (infer P)[] ? P : never;

/**
 * 注册表条目。
 *
 * `reset: true` 的行要求 `useAPI` / `store` 返回的 handle 带 `$reset`；
 * 跳过重置的行用 `skipReset` 记录原因，并通过 `reset?: never` 阻止两样都写。
 */
export type StoreEntry =
    | {
          kind: 'instance';
          provider: StoreProvider;
          /** 取本实例 store API 的 hook，必须在 ZustandProvider 之下调用 */
          useAPI: () => ResettableStore;
          reset: true;
          skipReset?: never;
      }
    | {
          kind: 'instance';
          provider: StoreProvider;
          useAPI?: never;
          reset?: never;
          /** 复活时不需要重置的明确理由（必填，防止漏配被静默放过） */
          skipReset: string;
      }
    | {
          kind: 'global';
          store: ResettableStore;
          reset: true;
          skipReset?: never;
      }
    | {
          kind: 'global';
          store: { getState: () => unknown };
          reset?: never;
          skipReset: string;
      };

export type InstanceStoreEntry = Extract<StoreEntry, { kind: 'instance' }>;
/** 复活时需要重置的行（`useResetAllStores` 遍历用） */
export type InstanceResetEntry = Extract<StoreEntry, { kind: 'instance'; reset: true }>;
export type GlobalResetEntry = Extract<StoreEntry, { kind: 'global'; reset: true }>;

/**
 * 全量注册表。顺序即重置顺序：先插件 store（按本实例 API），再原生 store。
 *
 * 插件用 `instanceStore` 声明，保留 `useAPI` 的返回类型以便校验 `$reset` 是否存在。
 */
const instanceStore = <API extends ResettableStore>(
    entry: InstanceStoreEntry & { useAPI: () => API; reset: true },
): InstanceStoreEntry & { useAPI: () => API; reset: true } => entry;

export const storeEntries: StoreEntry[] = [
    // ---- 插件 store：每 Provider 实例一份 ----
    {
        kind: 'instance',
        provider: animatedImagePlaybackStoreProvider,
        skipReset:
            '动图播放运行态：pageVisible 由页面壳层 syncPageVisible -> syncAnimatedImageVisibility 每轮 SHOW/HIDE 显式同步，实验开关（cpuOpt/disableImgAnim/idle 预加载）在 JS 上下文内不变，与 optimization 分支 resetAllStores 不重置它的语义保持一致',
    },
    instanceStore({
        kind: 'instance',
        provider: popupStoreProvider,
        useAPI: usePopupStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: taskStoreProvider,
        useAPI: useTaskStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: feedStoreProvider,
        useAPI: useFeedStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: retainPopupStoreProvider,
        useAPI: useRetainPopupStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: treasureBoxStoreProvider,
        useAPI: useTreasureBoxStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: shareLLcnExpandPanelStoreProvider,
        useAPI: useShareLLcnExpandPanelStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: profitStoreProvider,
        useAPI: useProfitStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: adTaskBarStoreProvider,
        useAPI: useAdTaskBarStoreAPI,
        reset: true,
    }),
    {
        kind: 'instance',
        provider: pageStoreProvider,
        skipReset:
            'pageStore.$reset 已实现（清瞬时态、保留 data 快照），但复活要把 dataSource 置 none、预渲染首屏要保持 cache，两种路径取值不同，由调用点自己 setBasicInfoDataSource / setTaskDataSource',
    },
    instanceStore({
        kind: 'instance',
        provider: taskCardStoreProvider,
        useAPI: useTaskCardStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: pollingProvider,
        useAPI: usePollingStoreAPI,
        reset: true,
    }),
    instanceStore({
        kind: 'instance',
        provider: refreshProvider,
        useAPI: useRefreshStoreAPI,
        reset: true,
    }),

    // ---- 原生 zustand store：全上下文共用一份 ----
    {
        kind: 'global',
        store: useRefreshSceneStore,
        reset: true,
    },
    {
        kind: 'global',
        store: useHandGuideStore,
        reset: true,
    },
    {
        kind: 'global',
        store: useGuideStore,
        reset: true,
    },
    {
        kind: 'global',
        store: useGuideQueueStore,
        reset: true,
    },
    {
        kind: 'global',
        store: useLoginStore,
        skipReset:
            'loginStore.$reset 已实现，但登录态由会话持有，复活不改变登录关系；其重置语义等价于登出',
    },
    {
        kind: 'global',
        store: useEarnStickyBarDisplayStore,
        reset: true,
    },
];

/** 需要在复活时重置的插件 store，顺序即重置顺序 */
export const instanceResetEntries = storeEntries.filter(
    (entry): entry is InstanceResetEntry => entry.kind === 'instance' && entry.reset === true,
);

/** 需要在复活时重置的原生 store，在插件 store 之后执行 */
export const globalResetEntries = storeEntries.filter(
    (entry): entry is GlobalResetEntry => entry.kind === 'global' && entry.reset === true,
);

/** 交给 plus 挂载的 provider 列表，从注册表派生（跳不跳过重置都进 models） */
export const models = storeEntries
    .filter((entry): entry is InstanceStoreEntry => entry.kind === 'instance')
    .map(entry => entry.provider);
