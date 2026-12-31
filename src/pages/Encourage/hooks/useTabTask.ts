import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated } from 'react-native';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { useSendLog } from '@/utils/useLog';
import { ActionName, useRadarLogger } from '@/utils/useRadarLogger';
import { useCustomExecutorContext } from '../components/tasks/customExecutor/CustomExecutorContext';
import { useTaskStore } from '../store';
import { isTaskFinish } from '../utils/task';

export const useTabTask = () => {
    const { taskStart, taskEnd } = useRadarLogger();
    const context = useCustomExecutorContext();
    const doTask = context?.doTask;
    const taskList = useTaskStore(store => store.tasks?.dailyTaskView?.flagTaskList || []);
    const recentTask =
        useTaskStore(store => store.tasks?.dailyTaskView?.frequentlyPlayedTasks) || [];
    const tabIndex = useTaskStore(store => store.tabIndex);
    const setTabIndex = useTaskStore(store => store.onTabIndexChange);
    const { sendClick } = useSendLog();
    const rotateAnim = useRef(new Animated.Value(0)).current;
    const routes = useMemo(
        () =>
            taskList?.map(item => {
                return {
                    key: item.tagKey,
                    text: item.tagShowText,
                };
            }) || [],
        [taskList],
    );
    const rotate = rotateAnim?.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: ['0deg', '360deg', '720deg'],
    });

    const [displayedTaskList, setDisplayedTaskList] = useState(taskList);

    const displayedTaskListRef = useRef(displayedTaskList);
    const tabIndexRef = useRef(tabIndex);
    const leavingReportedTaskIdsRef = useRef<Set<number>>(new Set());
    useEffect(() => {
        displayedTaskListRef.current = displayedTaskList;
        tabIndexRef.current = tabIndex;
    }, [displayedTaskList, tabIndex]);

    // 当 taskList 变化时：如果当前 tab 没有减少任务，则立刻同步更新；有减少则不更新
    useEffect(() => {
        if (!displayedTaskListRef.current?.length && taskList?.length) {
            setDisplayedTaskList(JSON.parse(JSON.stringify(taskList)));
            return;
        }
        if (!displayedTaskListRef.current?.length || !taskList?.length) return;
        const currentDisplayed = displayedTaskListRef.current[tabIndexRef.current];
        const currentIncoming = taskList[tabIndexRef.current];
        if (!currentDisplayed || !currentIncoming) return;

        const oldIds = (currentDisplayed?.taskList || []).map(t => t.taskId);
        const newIds = (currentIncoming?.taskList || []).map(t => t.taskId);
        const oldFoldedIds = (currentDisplayed?.foldedTaskList || []).map(t => t.taskId);
        const newFoldedIds = (currentIncoming?.foldedTaskList || []).map(t => t.taskId);
        const allNewIds = [...newIds, ...newFoldedIds];

        // 非折叠区任务移到折叠区且状态变为已完成，也视为「消失」（需播放离场动画）
        const hasCompletedMovedToFolded = oldIds.some(id => {
            if (newIds.includes(id)) return false;
            const taskInNewFolded = currentIncoming?.foldedTaskList?.find(t => t.taskId === id);
            return !!taskInNewFolded && isTaskFinish(taskInNewFolded.taskStatus);
        });

        const hasDisappearing =
            oldIds.some(id => !allNewIds.includes(id)) ||
            oldFoldedIds.some(id => !allNewIds.includes(id)) ||
            hasCompletedMovedToFolded;
        if (hasDisappearing) {
            return;
        }

        if (!hasDisappearing) {
            const newDisplayed = displayedTaskListRef.current?.map((item, index) => {
                if (index === tabIndexRef.current) {
                    return {
                        ...item,
                        taskList: currentIncoming?.taskList,
                        foldedTaskList: currentIncoming?.foldedTaskList,
                    };
                }
                return item;
            });
            setDisplayedTaskList(newDisplayed);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [taskList]);
    const handleIndexChange = useCallback(
        (currentIndex: number) => {
            sendClick('TASK_MODUEL_TAB', {
                title: routes[currentIndex]?.text,
            });
            setTabIndex(currentIndex);
            const newTaskList = displayedTaskList.map(item => {
                if (item.tagKey === routes[currentIndex]?.key) {
                    return {
                        ...item,
                        taskList: taskList[currentIndex]?.taskList,
                        foldedTaskList: taskList[currentIndex]?.foldedTaskList,
                    };
                }
                return item;
            });
            setDisplayedTaskList(newTaskList);
        },
        [displayedTaskList, routes, sendClick, setTabIndex, taskList],
    );

    const onRemove = useCallback(
        (task?: UnionMatrixDailyTask, removePrevStep = 'animated_task_item_leave_end') => {
            const incomingTaskList = taskList[tabIndex]?.taskList ?? [];
            const incomingFoldedTaskList = taskList[tabIndex]?.foldedTaskList ?? [];
            const incomingTaskIds = incomingTaskList.map(t => t.taskId);
            const incomingFoldedTaskIds = incomingFoldedTaskList.map(t => t.taskId);
            const newTaskList = displayedTaskList.map(item => {
                if (item.tagKey === routes[tabIndex]?.key) {
                    return {
                        ...item,
                        taskList: taskList[tabIndex]?.taskList,
                        foldedTaskList: taskList[tabIndex]?.foldedTaskList,
                    };
                }
                return item;
            });
            setDisplayedTaskList(newTaskList);
            if (task) {
                taskEnd({
                    task_name: ActionName.TASK_ITEM_REMOVE,
                    step_name: 'task_item_removed',
                    prev_step: removePrevStep,
                    state: '1',
                    extra_info: {
                        incomingFoldedTaskIds,
                        incomingTaskIds,
                        taskId: task.taskId,
                        taskTitle: task.title,
                        tabIndex,
                    },
                });
            }
        },
        [displayedTaskList, routes, tabIndex, taskEnd, taskList],
    );

    const leaving = useCallback(
        task => {
            const allNewIds = [
                ...(taskList[tabIndex]?.taskList?.map(t => t.taskId) ?? []),
                ...(taskList[tabIndex]?.foldedTaskList?.map(t => t.taskId) ?? []),
            ];
            // 情况一：任务从两个列表中彻底消失
            const disappearingTasks = displayedTaskList[tabIndex]?.taskList?.filter(
                t => !allNewIds.includes(t.taskId),
            );
            const disappearingFoldedTasks = displayedTaskList[tabIndex]?.foldedTaskList?.filter(
                t => !allNewIds.includes(t.taskId),
            );

            // 情况二：任务从非折叠区移到折叠区，且新状态为已完成
            const inDisplayedTaskList = displayedTaskList[tabIndex]?.taskList?.some(
                t => t.taskId === task.taskId,
            );
            const taskInNewFolded = taskList[tabIndex]?.foldedTaskList?.find(
                t => t.taskId === task.taskId,
            );
            const isMovedToFoldedAndCompleted =
                inDisplayedTaskList &&
                !!taskInNewFolded &&
                isTaskFinish(taskInNewFolded.taskStatus);

            const isLeaving =
                !!disappearingTasks?.find(value => value.taskId === task.taskId) ||
                !!disappearingFoldedTasks?.find(value => value.taskId === task.taskId) ||
                isMovedToFoldedAndCompleted;

            if (isLeaving) {
                const hasReported = leavingReportedTaskIdsRef.current.has(task.taskId);
                if (!hasReported) {
                    leavingReportedTaskIdsRef.current.add(task.taskId);
                    taskStart({
                        task_name: ActionName.TASK_ITEM_REMOVE,
                        step_name: 'task_item_leaving',
                        state: '1',
                        extra_info: {
                            taskId: task?.taskId,
                            taskTitle: task?.title,
                            tabIndex,
                        },
                    });
                }
            } else {
                leavingReportedTaskIdsRef.current.delete(task.taskId);
            }

            return isLeaving;
        },
        [displayedTaskList, tabIndex, taskList, taskStart],
    );
    const foldedTaskList = useMemo(() => {
        return taskList[tabIndex]?.foldedTaskList;
    }, [taskList, tabIndex]);
    return {
        taskList,
        recentTask,
        tabIndex,
        setTabIndex,
        rotate,
        handleIndexChange,
        doTask,
        onRemove,
        leaving,
        foldedTaskList,
        displayedTaskList,
    };
};
