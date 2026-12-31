// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ScrollView, type View } from 'react-native';
import EventBus from '@kds/react-native-eventbus';
import useLiveBridge from '@live/bridge-hook/macro';
import { useAppInitialProps, useRootWindowSize, useScreenSize, useSinglePage } from '@mfe/plus';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { debounce } from '@/utils/baseUtils';
import {
    ATTACHED_TASK_HEIGHT,
    CLOSE_PAGE_EVENT,
    HEADER_HEIGHT,
    REWARD_EVENT,
    TASK_HEIGHT,
    TASK_IDENTIFY,
} from '../constants';
import { usePageStore, usePopupStore } from '../store';
import { type IHomeData } from '../type';
import { useLog } from './useLog';
import { useRefresh } from './useRefresh';

export const usePage = () => {
    const {
        loading,
        errorInfo,
        hasError: originHasError,
        data: originData,
    } = useSinglePage<IHomeData>();
    const { taskId } = useAppInitialProps();
    const { height } = useRootWindowSize();
    const showPopup = usePopupStore(state => state.showPopup);
    const scrollViewRef = useRef<ScrollView>(null);
    const setData = usePageStore(state => state.setData);
    const data = usePageStore(state => state.data);
    const { refreshHome } = useRefresh();
    const screenSize = useScreenSize();
    const setError = usePageStore(state => state.setHasError);
    const hasError = usePageStore(state => state.hasError);

    /** 初始化流程 */
    useEffect(() => {
        setData(originData);
        setError(originHasError);
        if (originData?.popup) {
            showPopup(originData.popup);
        }
    }, [originData, originHasError, setData, setError, showPopup]);

    /** 如果打开面板时 完成了看视频任务 需要刷新面板 */
    useEffect(() => {
        const id = EventBus.subscribe(REWARD_EVENT, () => {
            const task = data?.dailyTaskInfo?.taskInfo.find(
                task => task.taskAreaStyleIdentity === TASK_IDENTIFY.VIDEO_TASK,
            );
            if (task) refreshHome();
        });
        return () => {
            EventBus.unSubscribeByCallbackId(REWARD_EVENT, id);
        };
    }, [data?.dailyTaskInfo?.taskInfo, refreshHome]);

    // 添加获取TaskList位置的函数
    const taskListRef = useRef<View>(null);
    const [taskListTop, setTaskListTop] = useState(0);
    const taskListTopRef = useRef(0);
    const setTaskListTopDebounce = debounce(
        y => {
            setTaskListTop(y ?? 0);
            taskListTopRef.current = y ?? 0;
        },
        400,
        false,
    );
    const hasScrolled = useRef<boolean>();
    const measureTaskListPosition = e => {
        const { y } = e?.nativeEvent?.layout ?? {};
        setTaskListTopDebounce(y);
    };
    /*
     * 添加滚动到指定task的函数
     */
    const scrollToTask = useCallback(() => {
        if (scrollViewRef.current && data?.dailyTaskInfo) {
            const index = data?.dailyTaskInfo?.taskInfo.findIndex(
                task => String(task.taskId) === taskId,
            );
            if (index === -1) {
                return;
            }
            const taskPosition = data?.dailyTaskInfo?.taskInfo
                ?.slice(0, index)
                .reduce((totalHeight, task) => {
                    const taskHeight = task.taskAreaStyleIdentity
                        ? screenSize(ATTACHED_TASK_HEIGHT)
                        : screenSize(TASK_HEIGHT);
                    return totalHeight + taskHeight;
                }, 0);
            const scrollPosition = taskListTop + taskPosition;
            scrollViewRef.current.scrollTo({
                y: scrollPosition,
                animated: true,
            });
            hasScrolled.current = true;
        }
    }, [data?.dailyTaskInfo, taskListTop, taskId, screenSize]);
    useEffect(() => {
        if (!taskListTop || !taskId || hasScrolled.current) {
            return;
        }
        scrollToTask();
    }, [hasError, scrollToTask, taskId, taskListTop]);

    /** 处理多个半屏情况 */
    const bridge = useLiveBridge();
    useEffect(() => {
        EventBus.sendEvent(CLOSE_PAGE_EVENT, {});
        const id = EventBus.subscribe(CLOSE_PAGE_EVENT, () => {
            bridge.closePage();
        });
        return () => EventBus.unSubscribeByCallbackId(CLOSE_PAGE_EVENT, id);
    }, [bridge]);

    /*
     * 任务曝光埋点
     */
    const exposedItems = useRef(new Set());
    const { taskItemLog } = useLog();
    // 检查item是否在可视区域内
    const getItemHeight = useCallback(
        task => {
            return task.taskAreaStyleIdentity === TASK_IDENTIFY.VIDEO_TASK
                ? screenSize(ATTACHED_TASK_HEIGHT)
                : screenSize(TASK_HEIGHT);
        },
        [screenSize],
    );
    const checkItemVisibility = useCallback(
        (scrollY, item: UnionMatrixDailyTask, index) => {
            const itemTop = data?.dailyTaskInfo?.taskInfo?.slice(0, index).reduce(
                (pre, value) => {
                    const itemHeight = getItemHeight(value);
                    return pre + itemHeight;
                },
                taskListTopRef.current + screenSize(34),
            );

            const itemBottom = itemTop + getItemHeight(item);
            const screenBottom = scrollY + height - screenSize(HEADER_HEIGHT); // 减去header高度
            const isVisible = itemBottom < screenBottom;

            if (isVisible && !exposedItems.current.has(item.taskId)) {
                exposedItems.current.add(item.taskId);
                const videoTaskParams =
                    item.taskAreaStyleIdentity === TASK_IDENTIFY.VIDEO_TASK &&
                    item?.extParams?.canReward
                        ? { task_bubble_title: '立即领取' }
                        : undefined;
                // 触发曝光埋点
                taskItemLog(item, index + 1, 'SHOW', videoTaskParams);
            }
        },
        [data?.dailyTaskInfo?.taskInfo, getItemHeight, height, screenSize, taskItemLog],
    );
    const handleScroll = useCallback(
        e => {
            const scrollY = e.nativeEvent.contentOffset.y;
            data?.dailyTaskInfo?.taskInfo?.forEach((item, index) => {
                checkItemVisibility(scrollY, item, index);
            });
        },
        [checkItemVisibility, data?.dailyTaskInfo?.taskInfo],
    );

    useEffect(() => {
        setTimeout(() => {
            data?.dailyTaskInfo?.taskInfo?.forEach((item, index) => {
                checkItemVisibility(0, item, index);
            });
        }, 1000);
    }, [checkItemVisibility, data?.dailyTaskInfo?.taskInfo]);
    return {
        loading,
        errorInfo,
        hasError,
        data,
        scrollViewRef,
        measureTaskListPosition,
        taskListRef,
        taskListTop,
        handleScroll,
    };
};
