import { useCallback, useEffect, useRef } from 'react';
import { useAppInitialProps } from '@mfe/plus';
import { TaskAction } from '@/components/taskList/types/action';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { getCacheBusinessPVTraceId } from '@/pages/Encourage/container/observability/cachePageTraceId';
import { isPreRendering } from '@/pages/Encourage/container/preRender/state';
import { TASK_ITEM_EVENT_NAME, WIDGET_TASK_SHOW_EVENT_NAME } from '@/utils/eventName';
import { useSendLog } from '@/utils/useLog';
import { AnimatedTaskItem } from '../components/tasks/AnimatedTaskItem';
import { UnionMatrixTaskItem, isWatchVideoTask } from '../components/tasks/taskItem';
import { useTaskStore } from '../store';
import { KwaiLinkSourceTypes } from '../types';
import {
    getSignInTaskLogParam,
    getUnionMatrixTaskLogParam,
    getWatchVideoExtraTaskLogParam,
} from '../utils';
import { usePageSource } from '../utils/getPageSource';
import { getMonitorUrl, sendMonitorLog } from '../utils/monitor';
import { useOnPageAppearing } from './usePageRefresh';
import { ReportType, useTaskReport } from './useTaskReport';

// 日常任务曝光事件名：nebula 上报 TASK_ITEM，kwai 上报 NEW_TASK
// - 默认 actionName = TASK_ITEM_EVENT_NAME（平台感知，走常规曝光分支并触发 monitor）
// - 切 tab/页面多报一次用 NEW_TASK_ITEM 标识
const NEW_TASK_ITEM = 'NEW_TASK_ITEM' as const;
type ActionName = typeof TASK_ITEM_EVENT_NAME | typeof NEW_TASK_ITEM;

export function useShowDailyUnionMatrixTask() {
    const { sendShow } = useSendLog();
    const pageSource = usePageSource();
    return useCallback(
        (
            task: UnionMatrixDailyTask,
            index: number,
            actionName: ActionName = TASK_ITEM_EVENT_NAME,
            tabName: string = '',
        ) => {
            const shouldReport = !isPreRendering();
            const logParams = getUnionMatrixTaskLogParam(task, index, pageSource);
            // 签到任务追加 coin_amount/cash_amount/task_day/task_period
            const signInExtraParams =
                task.taskAreaStyleIdentity === 'growth.encourage.signIn'
                    ? getSignInTaskLogParam(task)
                    : {};
            // 看视频额外任务追加 play_time/coin_amount
            const watchVideoExtraParams =
                task.taskAreaStyleIdentity === 'growth.encourage.watchVideoExtra' ||
                task.taskAreaStyleIdentity === 'growth.encourage.watchPhotoTimerWidgetTask'
                    ? getWatchVideoExtraTaskLogParam(task)
                    : {};
            if (shouldReport) {
                sendShow(actionName, {
                    ...logParams,
                    ...signInExtraParams,
                    ...watchVideoExtraParams,
                    tab_name: tabName || null,
                    cache_pv_trace_id: getCacheBusinessPVTraceId(),
                });

                // 添加桌面组件任务专属曝光：与主曝光共用预渲染门控、去重与切 tab 重报时机。
                // 识别条件与发奖链路 isNewWidgetAddTask 同口径。
                if (
                    task?.jumpType === TaskAction.matrixAddDesktopWidget &&
                    !!task.extParams?.rewardUrl &&
                    !!task.extParams?.widget
                ) {
                    const { scene, widget } = task.extParams ?? {};
                    sendShow(WIDGET_TASK_SHOW_EVENT_NAME, {
                        ...logParams,
                        scene: scene ?? null,
                        widget: widget ?? null,
                        tab_name: tabName || null,
                        cache_pv_trace_id: getCacheBusinessPVTraceId(),
                    });
                }

                // 第三方数据检测：商业化下发监控链接时，点击任务，通过image请求上报给客户，做数据校验
                // 仅常规曝光分支（默认 actionName）触发，切 tab 多报不触发
                if (actionName !== NEW_TASK_ITEM) {
                    const { exposureMonitorUrl } = getMonitorUrl(task.extParams);
                    exposureMonitorUrl.forEach(sendMonitorLog);
                }
            }

            // console.log('日常任务展示上报 ====>', logParams.task_name);
        },
        [sendShow, pageSource],
    );
}
/**
 * DSP 任务曝光去重 key。
 * 除 taskId/title 外必须带上 impId：一个 imp_id 对应一次广告曝光，
 * 回后台再回来刷新出新的 imp_id 时必须重新曝光（否则会带旧 imp_id）。
 */
const getDspTaskShowKey = (task: UnionMatrixDailyTask) =>
    `${task.taskId}_${task.title}_${task.extParams?.impId ?? ''}`;

export const useOnDailyTaskShow = (visibleItems: { item: JSX.Element }[]) => {
    // 以 `${taskId}_${title}` 为 key，taskId 相同但 title 变化时视为新任务重新上报
    const reportedDailyTaskIds = useRef<string[]>([]);
    const reportedDailyTaskIdsByTab = useRef<Record<number, string[]>>({});
    const reportedDspTaskIdsByTab = useRef<Record<number, string[]>>({});
    const showDailyUnionMatrixTask = useShowDailyUnionMatrixTask();
    const dspShowReport = useTaskReport(ReportType.SHOW);
    const { appearing: pageShown } = useOnPageAppearing();
    const tabIndex = useTaskStore(state => state.tabIndex);
    const flagTaskList = useTaskStore(state => state.tasks?.dailyTaskView?.flagTaskList || []);
    const tabNameRef = useRef<string>('');
    const tabIndexRef = useRef<number>(0);
    const hasChangedTab = useRef(false);
    // 当前 tab 同步到 ref：render 阶段写入，保证 viewability 回调读到的是最新 tab
    tabIndexRef.current = tabIndex;
    // 复活时本 effect 随代际重跑，为当前 tab 重新播种去重数组，
    // 等价于重挂后切到同一 tab 的上报语义（ByTab 去重结构是普通对象，shim 不清空）。
    useEffect(() => {
        if (tabIndex !== -1 && !hasChangedTab.current) {
            hasChangedTab.current = true;
        }
        reportedDailyTaskIdsByTab.current[tabIndex] = [];
        reportedDspTaskIdsByTab.current[tabIndex] = [];
    }, [tabIndex]);
    useEffect(() => {
        tabNameRef.current = flagTaskList[tabIndex]?.tagShowText;
    }, [flagTaskList, tabIndex]);
    const { source } = useAppInitialProps();

    /** 切换页面上报埋点 */
    useEffect(() => {
        if (pageShown && source === KwaiLinkSourceTypes.bottom_guide_first) {
            reportedDailyTaskIds.current = [];
            visibleItems.forEach(({ item }: { item: JSX.Element }) => {
                if ([UnionMatrixTaskItem, AnimatedTaskItem].includes(item.type)) {
                    showDailyUnionMatrixTask(
                        item.props.task,
                        item.props.index,
                        NEW_TASK_ITEM,
                        tabNameRef.current,
                    );
                    reportedDailyTaskIds.current.push(
                        `${item.props.task.taskId}_${item.props.task.title}`,
                    );
                    if (item.props.task?.jumpType === TaskAction.matrixDspLaunchAppAndReport) {
                        dspShowReport(ReportType.SHOW, item.props.task);
                    }
                }
            });
        }
        if (pageShown && source !== KwaiLinkSourceTypes.bottom_guide_first) {
            reportedDailyTaskIdsByTab.current[tabIndex] = [];
            reportedDspTaskIdsByTab.current[tabIndex] = [];
            visibleItems.forEach(({ item }: { item: JSX.Element }) => {
                if ([UnionMatrixTaskItem, AnimatedTaskItem].includes(item.type)) {
                    showDailyUnionMatrixTask(
                        item.props.task,
                        item.props.index,
                        NEW_TASK_ITEM,
                        tabNameRef.current,
                    );
                    reportedDailyTaskIdsByTab.current[tabIndex].push(
                        `${item.props.task.taskId}_${item.props.task.title}`,
                    );
                    if (item.props.task?.jumpType === TaskAction.matrixDspLaunchAppAndReport) {
                        dspShowReport(ReportType.SHOW, item.props.task);
                        reportedDspTaskIdsByTab.current[tabIndex].push(
                            getDspTaskShowKey(item.props.task),
                        );
                    }
                }
            });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pageShown]);

    return {
        reportShowedDailyTask: useCallback(
            (task: UnionMatrixDailyTask, taskIndex: number) => {
                const taskKey = `${task.taskId}_${task.title}`;
                // ⚠️ 临时：看视频任务 TASK_ITEM 已由 taskItem 通过 keyVisibilityBus 上报，
                // 此处跳过避免双份；后续所有任务统一迁到 useVisibilityReport 后可移除。
                if (!isWatchVideoTask(task) && !reportedDailyTaskIds.current.includes(taskKey)) {
                    showDailyUnionMatrixTask(task, taskIndex);
                    reportedDailyTaskIds.current.push(taskKey);
                }
                if (!reportedDailyTaskIdsByTab.current[tabIndexRef.current].includes(taskKey)) {
                    showDailyUnionMatrixTask(task, taskIndex, NEW_TASK_ITEM, tabNameRef.current);
                    reportedDailyTaskIdsByTab.current[tabIndexRef.current].push(taskKey);
                }
            },
            [showDailyUnionMatrixTask],
        ),
        reportShowDspTask: useCallback(
            (task: UnionMatrixDailyTask) => {
                if (
                    task?.jumpType === TaskAction.matrixDspLaunchAppAndReport &&
                    !reportedDspTaskIdsByTab.current[tabIndexRef.current].includes(
                        getDspTaskShowKey(task),
                    )
                ) {
                    dspShowReport(ReportType.SHOW, task);
                    reportedDspTaskIdsByTab.current[tabIndexRef.current].push(
                        getDspTaskShowKey(task),
                    );
                }
            },
            [dspShowReport],
        ),
        // 任务接口刷新后，上报视口范围内 title 变化的任务曝光
        reportTasksAfterRefresh: useCallback(
            (newTasks: UnionMatrixDailyTask[]) => {
                // 收集视口内所有 task item 的 { taskId, index }
                const visibleTaskEntries = visibleItems
                    .filter(({ item }: { item: JSX.Element }) =>
                        [UnionMatrixTaskItem, AnimatedTaskItem].includes(item.type),
                    )
                    .map(
                        ({ item }: { item: JSX.Element }) =>
                            ({
                                taskId: item.props?.task?.taskId as number,
                                index: item.props?.index as number,
                            }) as { taskId: number; index: number },
                    )
                    .filter(entry => typeof entry.taskId === 'number');

                if (visibleTaskEntries.length === 0) return;

                const visibleTaskIdSet = new Set(visibleTaskEntries.map(e => e.taskId));

                // 遍历新任务中 taskId 在视口内的任务，上报未记录过的
                newTasks.forEach(task => {
                    if (!visibleTaskIdSet.has(task.taskId)) return;
                    const taskKey = `${task.taskId}_${task.title}`;
                    // ⚠️ 临时：看视频任务 TASK_ITEM 已由 taskItem 通过 keyVisibilityBus 上报，
                    // 此处跳过避免双份；后续所有任务统一迁到 useVisibilityReport 后可移除。
                    if (
                        !isWatchVideoTask(task) &&
                        !reportedDailyTaskIds.current.includes(taskKey)
                    ) {
                        const entry = visibleTaskEntries.find(e => e.taskId === task.taskId);
                        showDailyUnionMatrixTask(task, entry?.index ?? 0);
                        reportedDailyTaskIds.current.push(taskKey);
                    }
                });
            },
            [visibleItems, showDailyUnionMatrixTask],
        ),
        // hack操作 任务接口刷新后，上报视口范围内相同 DSP 任务的曝光
        reportDspTasksAfterRefresh: useCallback(
            (newTasks: UnionMatrixDailyTask[]) => {
                // 收集视口内所有 task item 的 taskId
                const visibleTaskIds = new Set(
                    visibleItems
                        .filter(({ item }: { item: JSX.Element }) =>
                            [UnionMatrixTaskItem, AnimatedTaskItem].includes(item.type),
                        )
                        .map(
                            ({ item }: { item: JSX.Element }) => item.props?.task?.taskId as number,
                        )
                        .filter((taskId: number) => typeof taskId === 'number'),
                );

                if (visibleTaskIds.size === 0) return;

                // 遍历新任务中 taskId 在视口内的任务，是 DSP 任务且未上报则上报
                newTasks.forEach(task => {
                    if (
                        visibleTaskIds.has(task.taskId) &&
                        task?.jumpType === TaskAction.matrixDspLaunchAppAndReport &&
                        !reportedDspTaskIdsByTab.current[tabIndexRef.current].includes(
                            getDspTaskShowKey(task),
                        )
                    ) {
                        dspShowReport(ReportType.SHOW, task);
                        reportedDspTaskIdsByTab.current[tabIndexRef.current].push(
                            getDspTaskShowKey(task),
                        );
                    }
                });
            },
            [visibleItems, dspShowReport],
        ),
    };
};
