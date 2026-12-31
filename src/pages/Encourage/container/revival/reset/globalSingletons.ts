/**
 * 容器复活时的全局单例重置清单。
 *
 * 这里集中管理所有「模块级单例」的复活重置逻辑，和 同目录 `useResetAllStores.ts` 的 `useResetAllStores`
 * （Zustand store 重置）是并列关系：
 *   - Zustand store：按本实例的 store API 写回初始值，走 `useResetAllStores`
 *   - 模块级单例：不走 React state，React 树重建后不会自动重置，走本文件
 *
 * 新增模块级单例时，只需要在本文件顶部加 import + 在 `resetGlobalSingletons` 里加一行调用，
 * 不需要改 `index.tsx`。
 *
 * 控制状态由 `prepareCachePageRevival` 在复活重建前同步为可见，保证新子树初始状态正确。
 *
 * 与 `cleanupGlobalSingletons` 的区别：
 *   - reset：复活重置，保留监听器、清上报标记（firedKeys），允许同一订阅重报
 *   - cleanup：页面实例真实卸载，彻底清空所有状态与监听器
 */
import { resetBasicInfoReady } from '@/pages/Encourage/apis/basicInfo';
import { resetHalfScreenLoginFlag } from '@/pages/Encourage/hooks/useLogin';
import { prepareCachePageRevival } from '@/pages/Encourage/hooks/usePageRefresh';
import { resetTasksPreCache } from '@/pages/Encourage/hooks/useRefresh';
import { keyVisibilityBus } from '@/pages/Encourage/utils/keyVisibilityBus';
import { pageVisitDurationTracker } from '@/pages/Encourage/utils/pageVisitDuration';
import { clearEventTracking } from '@/utils/eventTracking';

export const resetGlobalSingletons = () => {
    resetBasicInfoReady();
    pageVisitDurationTracker.reset();
    resetTasksPreCache();
    resetHalfScreenLoginFlag();
    clearEventTracking();
    // 保活改造后改用 resetForRevival：reset() 会清空监听器和可见集合，干掉保活行（看视频大卡）的曝光上报
    keyVisibilityBus.resetForRevival();
    prepareCachePageRevival();
};

/**
 * 页面实例真实卸载时的全局单例清理。
 *
 * 与 `resetGlobalSingletons` 分开的原因：复活语义要求「保留监听器 + 允许重报」，
 * 卸载语义要求「彻底清空」，混成一件事会让复活链路误清保活行订阅（VIDEO_BIG_CARD_MODULE
 * 等保活组件的曝光在复活后丢失）。
 *
 * 调用点挂在页面实例的卸载 cleanup（不参与复活重建的那一层），不散落到业务组件里。
 */
export const cleanupGlobalSingletons = () => {
    keyVisibilityBus.reset();
};
