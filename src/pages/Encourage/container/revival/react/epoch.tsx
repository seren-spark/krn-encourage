import React, { type ReactNode, createContext, useEffect, useMemo, useState } from 'react';

/**
 * 复活代际与「两阶段提交」。
 *
 * 一轮 commit 的固定顺序（render → layout → passive destroy → passive create）里
 * 没有能插入复位的空隙，故拆成两轮：
 *
 *   epoch N+1  拆解代：只跑 cleanup，所有 create 被抑制（等价组件被卸载）
 *   epoch N+2  挂载代：ref 已复位，create 用复位后的值执行
 *
 * 复位由本文件的 Provider 在拆解代末尾执行——祖先的 passive effect 晚于所有子孙，
 * 正好落在「cleanup 已跑完」与「新 create 尚未执行」之间。
 *
 * 代际状态按**页面实例**持有（`ReviveController`），不做模块级单例：
 * 同一 JS 上下文可能同时存在多个 Encourage 容器（预渲染/后台保活实例与前台实例），
 * 共享一份状态会让 A 的复活广播到 B、并复位 B 的 ref，而 B 的 store 并没有重置。
 * 与 `store/registry` 的「重置必须按本实例」是同一约束。
 *
 * 「先清理、后代际推进」不由调用方排序保证：`revive(beforeRevive)` 先同步执行回调，
 * 再推进代际，两步收在同一个入口里，不单独暴露 bump。
 */

/** 复位判据由 shim 提供，本文件只负责触发时机。 */
export interface ReviveRefEntry {
    ref: { current: unknown };
    reset: () => void;
}

export class ReviveController {
    /** 当前代际；拆解代与挂载代都从它读。 */
    epoch = 0;

    /** 正在拆解的代际；该代的 commit 只跑 cleanup，不跑 create。-1 表示没有进行中的复活。 */
    teardownEpoch = -1;

    /** 已完成的复活次数；用作需真重挂节点的 key，避免拆解代里多换一次。 */
    generation = 0;

    private readonly listeners = new Set<() => void>();

    /** shim 在 useRef 首次渲染时登记的复位动作，由拆解收尾统一执行。 */
    private readonly refs = new Set<ReviveRefEntry>();

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    /**
     * 复活入口：`beforeRevive` 是本实例的业务状态清理（`resetAllStores`、全局单例复位、
     * dataSource 标记等），在这里同步执行完才推进代际，保证挂载代重跑的 effect 读到的是
     * 已清理的 store——顺序由入口保证，不再依赖调用方把语句排对。
     *
     * 拆解未收尾时返回 `'merged'` 且不推进代际：并发起新一轮会把 teardownEpoch 推到新代际，
     * 进行中的收尾永远匹配不上，拆解态永久停留、页面所有 create 被抑制。
     * 回调仍照常执行——进行中的那一轮已按自己的入口 reset 过，但本轮 SHOW 带来的
     * `isCacheReviving`、dataSource 等标记必须按本轮写入，否则页面会在数据未回来时被判为就绪。
     */
    revive = (beforeRevive: () => void): 'started' | 'merged' => {
        beforeRevive();
        if (this.teardownEpoch >= 0) return 'merged';
        this.epoch += 1;
        this.teardownEpoch = this.epoch;
        this.listeners.forEach(listener => listener());
        return 'started';
    };

    /**
     * 拆解收尾：复位 ref → generation +1 → 退出拆解态 → 推进代际触发挂载代。
     * 返回 false 表示当前代际没有待收尾的拆解。
     */
    finishTeardown = () => {
        if (this.teardownEpoch < 0 || this.teardownEpoch !== this.epoch) return false;
        // finally 兜底：抛错时若停留在拆解态，页面所有 effect 都不再执行。
        try {
            this.refs.forEach(entry => entry.reset());
            this.generation += 1;
        } finally {
            this.teardownEpoch = -1;
            this.epoch += 1;
        }
        this.listeners.forEach(listener => listener());
        return true;
    };

    registerRef = (entry: ReviveRefEntry) => {
        this.refs.add(entry);
    };

    unregisterRef = (entry: ReviveRefEntry) => {
        this.refs.delete(entry);
    };
}

/** 每个页面实例建一个；卸载时随实例一起丢弃。 */
export const useReviveController = () => useState(() => new ReviveController())[0];

/** 该代是否处于拆解代；是则新 effect 的 create 一律被抑制。 */
export const isTeardown = (controller: ReviveController | null, epoch: number) =>
    !!controller && controller.teardownEpoch >= 0 && controller.teardownEpoch === epoch;

export type ReviveContextValue = {
    /**
     * null 表示不在任何 Provider 子树内（页面壳层、全局单例）。
     * 此时 epoch 恒为 0、useRef 不登记复位，行为与原生 React 完全一致。
     */
    controller: ReviveController | null;
    epoch: number;
    /** 已完成的复活次数；`useReviveState` 据此在复活后回到初值。 */
    generation: number;
};

export const ReviveContext = createContext<ReviveContextValue>({
    controller: null,
    epoch: 0,
    generation: 0,
});

/**
 * 复活语义的地理边界：Provider 之内 effect 重跑、memo 重算、守卫 ref 复位；
 * Provider 之上（页面壳层、全局单例）读到 context 默认值，永不复位。
 *
 * 当前挂在 `LoadingWrapperInner` 内、仅包 `EncouragePage`；不要上提到 AppWrapper。
 */
export const ReviveEpochProvider = ({
    controller,
    children,
}: {
    controller: ReviveController;
    children?: ReactNode;
}) => {
    const [epoch, setEpoch] = useState(controller.epoch);

    // 挂载时对齐本实例代际，避免 Provider 晚于 bump 挂载导致读到过期值。
    useEffect(() => {
        setEpoch(controller.epoch);
        return controller.subscribe(() => setEpoch(controller.epoch));
    }, [controller]);

    // 故意不给依赖：收尾判定只能靠「这一代已提交」，必须每轮 render 后检查一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (controller.finishTeardown()) setEpoch(controller.epoch);
    });

    // generation 与 epoch 同步推进（finishTeardown 里一起改），挂在 epoch 上即可
    const value = useMemo(
        () => ({ controller, epoch, generation: controller.generation }),
        [controller, epoch],
    );

    return <ReviveContext.Provider value={value}>{children}</ReviveContext.Provider>;
};
