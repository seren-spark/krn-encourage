import { Platform } from 'react-native';
import { setCacheBusinessPVTraceId } from '@/pages/Encourage/container/observability/cachePageTraceId';
import { clearHomeHotNavigation, isHomeHotNavigationPending } from '@/utils/navigationTracker';

const CACHE_PAGE_SHOW = 'show';
const CACHE_PAGE_HIDE = 'hide';
const APP_STATE_SHOW = 'show';
const APP_STATE_ACTIVE = 'active';
const APP_STATE_HIDE = 'hide';
const APP_STATE_INACTIVE = 'inactive';
const APP_STATE_BACKGROUND = 'background';

let cachePageLifecycleManaged = false;
let cachePageVisible = true;
let suppressPairedVisibleEvent = false;
let clearPairedVisibleEventTimer: ReturnType<typeof setTimeout> | null = null;
// 只有 cache SHOW 后的业务 ENTER 才属于缓存复活会话；普通底导切换不纳入此状态机。
let cacheBusinessPVEnterPending = false;

// 本轮 cache SHOW 是否已开启过 ENTER 配对窗口。
// 业务 ENTER 依赖 krnCachePageState:show JS 回调（跨 bridge，可延迟数百毫秒）。若用户在这段空窗内返回，
// markCacheBusinessPVEntered 还没来得及执行，仅凭「ENTER 是否已发出」判断会漏掉 LEAVE，
// 留下一条孤立 ENTER。因此改为记录"窗口是否开过"，只要开过就必须配一次 LEAVE。

let cacheBusinessPVEnterWindowOpened = false;
let leaveCacheBusinessPV: (() => void) | null = null;

/**
 * pvTraceLogger 注入的 reportPvTraceCheckpoint 回调。
 *
 * cachePageLifecycle 不直接 import pvTraceLogger（会产生循环依赖），
 * 改由 pvTraceLogger 在 initPvTraceLogger 时通过 registerCachePagePvTraceReporter 注入。
 * 未注入前（页面初始化前）的观测点静默丢弃，与 pvTraceLogger 自身的 sendFn 为 null 时行为一致。
 */
let _pvTraceReporter: ((checkpoint: string, extra: Record<string, unknown>) => void) | null = null;

/**
 * 注入 PV 链路观测上报函数，在 pvTraceLogger.initPvTraceLogger 时调用。
 * 同一实例生命周期内可多次注入（重复注入以最新为准）。
 */
export const registerCachePagePvTraceReporter = (
    reporter: (checkpoint: string, extra: Record<string, unknown>) => void,
): void => {
    _pvTraceReporter = reporter;
};

const reportPvTrace = (checkpoint: string, extra: Record<string, unknown>): void => {
    _pvTraceReporter?.(checkpoint, extra);
};

const clearPairedVisibleEvent = () => {
    suppressPairedVisibleEvent = false;
    if (clearPairedVisibleEventTimer) {
        clearTimeout(clearPairedVisibleEventTimer);
        clearPairedVisibleEventTimer = null;
    }
};

/**
 * 注册缓存容器生命周期接管状态。
 * 页面首次挂载时本身可见；只有收到匹配页面的 cache HIDE 后才进入隐藏状态。
 */
export const configureCachePageLifecycle = (managed: boolean): void => {
    clearHomeHotNavigation();
    cachePageLifecycleManaged = managed;
    cachePageVisible = true;
    clearPairedVisibleEvent();
    setCacheBusinessPVTraceId(null);
    cacheBusinessPVEnterPending = false;
    cacheBusinessPVEnterWindowOpened = false;
};

// 重置所有
export const clearCachePageLifecycle = (): void => {
    clearHomeHotNavigation();
    cachePageLifecycleManaged = false;
    cachePageVisible = true;
    clearPairedVisibleEvent();
    setCacheBusinessPVTraceId(null);
    cacheBusinessPVEnterPending = false;
    cacheBusinessPVEnterWindowOpened = false;
    leaveCacheBusinessPV = null;
};

/** 从独立 traceId 模块 re-export，保持对外 API 不变 */
export { getCacheBusinessPVTraceId as getCacheBusinessPVTraceId } from '@/pages/Encourage/container/observability/cachePageTraceId';

export const isCachePageVisible = (): boolean => cachePageVisible;

/**
 * 业务 ENTER 已发出，关闭本轮配对窗口，避免同一轮 cache SHOW 被重复认领。
 * 普通底导 ENTER（EnterPending 为 false）不进入缓存会话状态机。
 */
export const markCacheBusinessPVEntered = (): void => {
    if (cachePageLifecycleManaged && cacheBusinessPVEnterPending) {
        cacheBusinessPVEnterPending = false;
    }
};

/** 注册业务 ENTER 对应的 LEAVE 上报器；返回值用于组件卸载时解除注册。 */
export const registerCacheBusinessPVLeave = (leave: () => void): (() => void) => {
    leaveCacheBusinessPV = leave;
    return () => {
        if (leaveCacheBusinessPV === leave) {
            leaveCacheBusinessPV = null;
        }
    };
};

/**
 * cache HIDE 是缓存容器的唯一隐藏屏障，负责关闭本轮 cache SHOW 开启的 PV 会话。
 */
export const closeCacheBusinessPV = (): void => {
    if (!cachePageLifecycleManaged || !cacheBusinessPVEnterWindowOpened) return;

    // 只要窗口开过就必须补一次 LEAVE，覆盖「业务 ENTER 尚未跑完就返回」的抢跑场景。
    cacheBusinessPVEnterPending = false;
    cacheBusinessPVEnterWindowOpened = false;
    leaveCacheBusinessPV?.();
};

/**
 * 同步缓存容器状态。
 * cache SHOW 是上一轮 HIDE/LEAVE 完成屏障；其配套 AppState SHOW/ACTIVE 只用于完成
 * Native 生命周期分发，不应再次触发业务恢复。
 */
export const updateCachePageLifecycle = (appState: string): void => {
    if (!cachePageLifecycleManaged) return;

    if (appState === CACHE_PAGE_SHOW || appState === CACHE_PAGE_HIDE) {
        clearHomeHotNavigation();
    }

    if (appState === CACHE_PAGE_SHOW) {
        cachePageVisible = true;
        suppressPairedVisibleEvent = true;
        setCacheBusinessPVTraceId(
            `cache-pv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        );
        // 为本轮容器复活开放一次业务 ENTER 配对窗口。
        cacheBusinessPVEnterPending = true;
        cacheBusinessPVEnterWindowOpened = true;
    } else if (appState === CACHE_PAGE_HIDE) {
        cachePageVisible = false;
        clearPairedVisibleEvent();
        cacheBusinessPVEnterPending = false;
        // 注意：这里不能清 cacheBusinessPVEnterWindowOpened。
        // 业务侧 HIDE 分支是先调 updateCachePageLifecycle(HIDE) 再调 closeCacheBusinessPV()，
        // 若在此处提前清零，closeCacheBusinessPV 将永远读到 false 而不再补发 LEAVE。
        // 该标志统一由 closeCacheBusinessPV 消费后清零。
    }
};

/**
 * Native 已通知缓存页隐藏后，丢弃迟到的 SHOW/ACTIVE；缓存页复活后，所有业务监听器
 * 共同丢弃首个配套 SHOW/ACTIVE。通过异步清理，保证同一原生事件分发中的每个 listener
 * 都读取到相同的 ignore 结果；之后的真实前台事件可正常恢复业务。
 */
export const shouldIgnoreCachePageAppState = (appState: string): boolean => {
    if (!cachePageLifecycleManaged) return false;

    const isVisibleEvent = appState === APP_STATE_SHOW || appState === APP_STATE_ACTIVE;
    if (isVisibleEvent) {
        // managed 由 Boolean(clientPageIdentifier) 配置，已代表逆熵实验参数存在。
        if (Platform.OS === 'android' && isHomeHotNavigationPending()) {
            // 跳转视频流（ksnebula://home/hot）途中迟到的 show/active 一律吞掉：
            // 它可能是同一次点击引发的 change，放行会让自动补签重复发一次 report。
            // 这里有意放弃「看 feed 返回后自动补签」——弹窗随缓存 HIDE 被 removeAllPopup
            // 销毁、复活后按新数据重新入队，签到机会由新一轮弹窗承接，不会漏签。
            return true;
        }
        if (!cachePageVisible) {
            // PV 链路观测：HIDE 窗口期内到达的 show/active 被吞。若后续 krnCachePageState SHOW
            // 因任何原因未到达，页面将永远卡在 invisible，所有 sendShow 被 page_invisible 门拦截。
            // 此点是「页面卡死不可见」的元凶事件定位。
            reportPvTrace('APPSTATE_VISIBLE_IGNORED', {
                ignore_reason: 'page_hidden',
                trigger: appState,
            });
            return true;
        }
        if (!suppressPairedVisibleEvent) return false;

        if (!clearPairedVisibleEventTimer) {
            clearPairedVisibleEventTimer = setTimeout(clearPairedVisibleEvent, 0);
        }
        // PV 链路观测：容器复活配套的 show/active 被吞（正常路径：SHOW 处理器已置可见），
        // 用于与 page_hidden 分支区分、复活漏斗配对
        reportPvTrace('APPSTATE_VISIBLE_IGNORED', {
            ignore_reason: 'paired_event',
            trigger: appState,
        });
        return true;
    }

    if (
        appState === APP_STATE_HIDE ||
        appState === APP_STATE_INACTIVE ||
        appState === APP_STATE_BACKGROUND
    ) {
        clearPairedVisibleEvent();
    }

    return false;
};
