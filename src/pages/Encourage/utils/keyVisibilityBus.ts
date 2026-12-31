/**
 * 通用 key 可见性事件总线
 * FlatList onViewableItemsChanged → 下挂组件 subscribeVisible
 *
 * 所有业务共用同一实例，key 本身天然互斥，无需额外 channel。
 *
 * 切底导回来重报机制：
 * selectTaskTab → clearReportedKeys() + reNotify()
 *   → clearVersion 递增 + firedKeys 清空，所有 subscribeVisible 监听者版本号过期
 *   → 若 key 仍可见则重新触发回调
 *   对等 H5 resetShowLog + show.updateAll
 *
 * bus 级 firedKeys 去重：
 * 同一 visibilityKey 在同一 clearVersion 版本内只会触发一次上报，
 * 避免 FlatList windowing 导致 cell 反复挂载 → subscribe 闭包重建 → 重复曝光。
 * 对等 H5 showLogMap（按 key 记录已上报状态，独立于 IntersectionObserver 生命周期）。
 *
 * 监听者按 key 分桶索引：
 * 内部维护 Map<key, Set<listener>>，notify 时只遍历当前可见 key 对应的桶，
 * 复杂度从 O(L)（总订阅数）降到 O(V)（可见 key 数），滚动场景显著降负载。
 */

type KeyListener = () => void;
type VisibilityStateListener = (visible: boolean) => void;

/** 按 key 分桶的监听者索引：仅在对应 key 可见时才通知 */
const keyListeners = new Map<string, Set<KeyListener>>();
/** 持续可见状态监听者：与曝光去重协议隔离，仅在进入/离开视口时派发 true/false。 */
const visibilityStateListeners = new Map<string, Set<VisibilityStateListener>>();
let currentVisibleKeys = new Set<string>();
/** 首个 FlatList viewability 快照前按可见处理，避免首屏动图未知态误暂停。 */
let hasVisibilitySnapshot = false;
/** subscribeVisible 去重用：clearReportedKeys() 时递增，每个闭包记录上次触发版本 */
let clearVersion = 0;
/** bus 级已触发 key 集合：同一版本内已上报的 key，clearReportedKeys() 时清空 */
const firedKeys = new Set<string>();

/** 判断某 key 当前是否可见 */
const isKeyVisible = (key: string) => currentVisibleKeys.has(key);

/** 内部：向 key 桶挂入监听者，返回取消订阅函数 */
const addKeyListener = (key: string, fn: KeyListener): (() => void) => {
    let bucket = keyListeners.get(key);
    if (!bucket) {
        bucket = new Set();
        keyListeners.set(key, bucket);
    }
    bucket.add(fn);
    return () => {
        const b = keyListeners.get(key);
        if (!b) return;
        b.delete(fn);
        if (b.size === 0) keyListeners.delete(key);
    };
};

/** 内部：通知某 key 桶内所有监听者（Set.forEach 允许迭代期间安全 delete 自身） */
const dispatchKey = (key: string) => {
    const bucket = keyListeners.get(key);
    if (!bucket) return;
    bucket.forEach(fn => fn());
};

/** 内部：向指定 key 的持续状态监听者派发，单个性能优化消费方异常不影响列表链路。 */
const dispatchVisibilityState = (key: string, visible: boolean) => {
    visibilityStateListeners.get(key)?.forEach(listener => {
        try {
            listener(visible);
        } catch {
            // 持续可见状态属于性能优化，消费方异常不能阻断既有曝光和滚动逻辑。
        }
    });
};

export const keyVisibilityBus = {
    /** 更新当前可见 key 集合，通知所有订阅者（由 ScrollFlatList 调用） */
    notify(visibleKeys: Set<string>) {
        const previousVisibleKeys = currentVisibleKeys;
        const hadVisibilitySnapshot = hasVisibilitySnapshot;
        // 调用方保证每次传入新的 Set 实例（ScrollFlatList 内 `new Set()` 构造），
        // 这里直接引用赋值，避免额外 O(k) 拷贝 + GC 压力。
        currentVisibleKeys = visibleKeys;
        hasVisibilitySnapshot = true;
        // 曝光协议保持原行为：按所有当前可见 key 派发，由 firedKeys / clearVersion 去重。
        visibleKeys.forEach(dispatchKey);

        if (!hadVisibilitySnapshot) {
            // 首快照前持续状态默认可见；首快照只需给实际不可见的已订阅 key 补 false。
            visibilityStateListeners.forEach((_listeners, key) => {
                if (!visibleKeys.has(key)) dispatchVisibilityState(key, false);
            });
            return;
        }

        // 持续状态协议只派发集合差异，支持离屏暂停和回屏恢复。
        previousVisibleKeys.forEach(key => {
            if (!visibleKeys.has(key)) dispatchVisibilityState(key, false);
        });
        visibleKeys.forEach(key => {
            if (!previousVisibleKeys.has(key)) dispatchVisibilityState(key, true);
        });
    },

    /** 查询某 key 当前是否可见 */
    isVisible(key: string): boolean {
        return isKeyVisible(key);
    },

    /** 首个 viewability 快照前按可见处理，供持续播放状态初始化。 */
    isVisibilityStateVisible(key: string): boolean {
        return !hasVisibilitySnapshot || isKeyVisible(key);
    },

    /**
     * 订阅某 key 的持续可见状态：进入视口派发 true，离开视口派发 false，可反复触发。
     * 该协议不参与 firedKeys / clearVersion，不受曝光重报和容器复活重置影响。
     */
    subscribeVisibilityState(key: string, listener: VisibilityStateListener): () => void {
        let bucket = visibilityStateListeners.get(key);
        if (!bucket) {
            bucket = new Set();
            visibilityStateListeners.set(key, bucket);
        }
        bucket.add(listener);

        try {
            listener(!hasVisibilitySnapshot || isKeyVisible(key));
        } catch {
            // 与 notify 保持相同隔离，新增性能优化不能影响组件原有挂载流程。
        }

        return () => {
            const currentBucket = visibilityStateListeners.get(key);
            if (!currentBucket) return;
            currentBucket.delete(listener);
            if (currentBucket.size === 0) visibilityStateListeners.delete(key);
        };
    },

    /**
     * 持久化订阅某 key 的可见事件。
     * 双重去重：
     *   1. 闭包 lastFiredVersion：同一订阅生命周期内同一版本不重复触发；
     *   2. bus 级 firedKeys：同一 visibilityKey 在同一版本内跨订阅去重，
     *      避免 FlatList 回收 cell 后再挂载导致的重复曝光。
     * clearReportedKeys() 后版本递增 + firedKeys 清空，可重触发。
     * 适用首次可见上报 + 切底导回来重报的场景。
     */
    subscribeVisible(key: string, listener: () => void): () => void {
        let lastFiredVersion = -1;

        const tryFire = () => {
            if (!isKeyVisible(key)) return;
            if (lastFiredVersion === clearVersion) return;
            // bus 级去重：同一版本内该 key 已上报过则跳过
            if (firedKeys.has(key)) {
                lastFiredVersion = clearVersion;
                return;
            }
            lastFiredVersion = clearVersion;
            firedKeys.add(key);
            listener();
        };

        // 挂载时若已可见，立即触发（skipInitial 除外）
        tryFire();

        return addKeyListener(key, tryFire);
    },

    /**
     * 一次性订阅某 key 的首次可见事件：
     * - 若挂载时已可见：立即触发一次并自动退订
     * - 否则订阅到首次可见后触发，并自动退订
     * - 不受 clearReportedKeys()/reNotify() 影响（真正的 once，切底导也不重触发）
     * 适用埋点以外、只需展示一次的场景（如小手引导）。
     */
    subscribeOnceVisible(key: string, listener: () => void): () => void {
        let fired = false;
        let unsubscribe = () => {};

        const tryFire = () => {
            if (fired) return;
            if (!isKeyVisible(key)) return;
            fired = true;
            unsubscribe();
            listener();
        };

        tryFire();
        if (fired) return () => {};

        unsubscribe = addKeyListener(key, tryFire);
        return unsubscribe;
    },

    /** 清除所有已上报记录（对等 H5 resetShowLog 中 isDone=false） */
    clearReportedKeys() {
        clearVersion++;
        firedKeys.clear();
    },

    /**
     * 从 bus 级 firedKeys 中删除某个 key，允许其在当前版本内被再次触发。
     * 供 useVisibilityReport 的 resubscribeKeys 语义使用（业务字段变化 → 允许重报），
     * 不影响 clearVersion；相较 clearReportedKeys() 的粒度更细，不会影响其他 key。
     */
    clearFiredKey(key: string) {
        firedKeys.delete(key);
    },

    /** 用当前可见 key 集合重新通知所有活跃订阅者（对等 H5 show.updateAll） */
    reNotify() {
        currentVisibleKeys.forEach(dispatchKey);
    },

    /** 页面销毁时重置可见态和上报状态 */
    reset() {
        currentVisibleKeys = new Set<string>();
        keyListeners.clear();
        visibilityStateListeners.clear();
        hasVisibilitySnapshot = false;
        clearVersion = 0;
        firedKeys.clear();
    },

    /**
     * 容器复活专用重置：保留监听器与可见集合，递增版本 + 清空已上报标记。
     *
     * 与 reset() 的区别：reset() 清空监听器和 currentVisibleKeys，会让复活后的新订阅
     * 因 visible=false 永不上报。复活场景需要「保留可见快照 + 允许重报」。
     *
     * 不重派 currentVisibleKeys：withEpoch 会给所有 shimmed effect 注入 epoch 依赖，
     * useVisibilityReport 的订阅在每轮复活都会先 unsubscribe 旧闭包再 subscribe 新闭包，
     * 不存在跨复活存活的订阅需要 dispatch 触发。新订阅 mount 时的 tryFire 会读取
     * 保留的 currentVisibleKeys 判定可见性，firedKeys 已清空，能正常上报。
     * 若保留 dispatch，旧订阅在 cleanup 前被触发上报，新订阅 mount 时
     * useVisibilityReport 调 clearFiredKey 又清掉 firedKeys → tryFire 再报一次 = 双报。
     */
    resetForRevival() {
        clearVersion++;
        firedKeys.clear();
    },
};
