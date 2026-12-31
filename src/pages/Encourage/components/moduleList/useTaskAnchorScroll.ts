import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { type FlatList, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useAppInitialProps } from '@mfe/plus';

// 定位前预渲染目标行及后十行；仍未测量时沿用失败重试。
export const INITIAL_NUM_TO_RENDER = 10;
const ANCHOR_RENDER_MARGIN = 10;
const MAX_SCROLL_RETRY = 5;
const SCROLL_RETRY_INTERVAL_MS = 250; // 单次设定间隔，不代表渲染或定位总耗时。

interface UseTaskAnchorScrollParams {
    flatListRef: RefObject<FlatList>;
    rowCount: number;
    onScrollBeginDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onMomentumScrollEnd?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

export const useTaskAnchorScroll = ({
    flatListRef,
    rowCount,
    onScrollBeginDrag,
    onMomentumScrollEnd,
}: UseTaskAnchorScrollParams) => {
    const { focusTaskId } = useAppInitialProps();
    // 仅带 focusTaskId 时预渲染并接入失败重试。
    const anchorEnabled = !!focusTaskId;
    // 每次定位独立使用重试配额。
    const scrollRetryRef = useRef(0);
    // RN 同步失败回调会置回该标记，用于恢复重试配额。
    const retryFailedAgainRef = useRef(false);
    // initialNumToRender 计 FlatList cell，下挂不单独计行。
    const [numToRender, setNumToRender] = useState(INITIAL_NUM_TO_RENDER);

    const scrollTimerRef = useRef<ReturnType<typeof setTimeout>>();
    const clearScrollTimer = useCallback(() => {
        if (scrollTimerRef.current !== undefined) clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = undefined;
    }, []);
    const cancelTaskScroll = useCallback(() => {
        clearScrollTimer();
        scrollRetryRef.current = 0;
        setNumToRender(INITIAL_NUM_TO_RENDER);
    }, [clearScrollTimer]);
    const scheduleScroll = useCallback(
        (scroll: () => void) => {
            clearScrollTimer();
            scrollTimerRef.current = setTimeout(() => {
                scrollTimerRef.current = undefined;
                try {
                    scroll();
                } catch {
                    cancelTaskScroll();
                }
            }, SCROLL_RETRY_INTERVAL_MS);
        },
        [clearScrollTimer, cancelTaskScroll],
    );
    useEffect(() => clearScrollTimer, [clearScrollTimer]);

    const prepareTaskScroll = useCallback(
        (targetIndex: number, scroll: () => void) => {
            cancelTaskScroll();
            // 从首行起包含目标行，再预渲染十行。
            setNumToRender(Math.min(rowCount, targetIndex + 1 + ANCHOR_RENDER_MARGIN));
            scheduleScroll(scroll);
        },
        [cancelTaskScroll, rowCount, scheduleScroll],
    );

    // 落点未测量时补渲染并重试，最多五次。
    const onScrollToIndexFailed = useCallback(
        (info: { index: number; highestMeasuredFrameIndex: number }) => {
            retryFailedAgainRef.current = true;
            if (scrollRetryRef.current >= MAX_SCROLL_RETRY) {
                cancelTaskScroll();
                return;
            }
            scrollRetryRef.current += 1;
            // info.index 是落点；目标在其后三行，余量与首次预渲染一致。
            setNumToRender(count => Math.max(count, info.index + 3 + 1 + ANCHOR_RENDER_MARGIN));
            scheduleScroll(() => {
                retryFailedAgainRef.current = false;
                flatListRef.current?.scrollToIndex({
                    index: info.index,
                    animated: true,
                });
                // 未再次失败则恢复配额，渲染额度留到滚动结束再恢复。
                if (!retryFailedAgainRef.current) {
                    scrollRetryRef.current = 0;
                }
            });
        },
        [flatListRef, scheduleScroll, cancelTaskScroll],
    );

    // 滚动结束时清理等待并恢复默认渲染额度。
    const handleMomentumScrollEnd = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            cancelTaskScroll();
            onMomentumScrollEnd?.(event);
        },
        [onMomentumScrollEnd, cancelTaskScroll],
    );

    const handleScrollBeginDrag = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            // 与失败重试同口径：非 focusTaskId 的深滚动（三连）活动期用户触摸同样
            // 取消程序锚定（防与用户拖动打架 + 触发 numToRender 复位）
            if (anchorEnabled || numToRender > INITIAL_NUM_TO_RENDER) cancelTaskScroll();
            onScrollBeginDrag?.(event);
        },
        [anchorEnabled, numToRender, cancelTaskScroll, onScrollBeginDrag],
    );

    return {
        numToRender,
        prepareTaskScroll,
        onScrollToIndexFailed,
        handleMomentumScrollEnd,
        handleScrollBeginDrag,
    };
};
