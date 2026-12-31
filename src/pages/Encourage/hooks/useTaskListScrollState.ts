import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const TASK_LIST_SCROLL_IDLE_DELAY_MS = 200;

export type TaskListScrollState = {
    /** 响应式滚动状态；停稳时变化会驱动预加载 Hook 重新检查当前视口。 */
    isScrolling: boolean;
    /** 同步读取滚动状态，避免 React state 异步更新窗口内误触发预加载。 */
    isScrollingNow: () => boolean;
    /** 拖动开始或 onScroll 时调用，并重启停稳计时。 */
    markScrolling: () => void;
};

/**
 * 任务列表滚动状态。
 * 首屏同样等待 200ms 稳定窗口；之后每次滚动均重启计时，连续 200ms 无滚动视为停稳。
 */
export const useTaskListScrollState = (): TaskListScrollState => {
    const [isScrolling, setIsScrolling] = useState(true);
    const isScrollingRef = useRef(true);
    const idleTimerRef = useRef<ReturnType<typeof setTimeout>>();

    const markScrolling = useCallback(() => {
        if (!isScrollingRef.current) {
            isScrollingRef.current = true;
            setIsScrolling(true);
        }
        if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        idleTimerRef.current = setTimeout(() => {
            idleTimerRef.current = undefined;
            isScrollingRef.current = false;
            setIsScrolling(false);
        }, TASK_LIST_SCROLL_IDLE_DELAY_MS);
    }, []);

    const isScrollingNow = useCallback(() => isScrollingRef.current, []);

    useEffect(() => {
        markScrolling();
        return () => {
            if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
        };
    }, [markScrolling]);

    return useMemo(
        () => ({
            isScrolling,
            isScrollingNow,
            markScrolling,
        }),
        [isScrolling, isScrollingNow, markScrolling],
    );
};
