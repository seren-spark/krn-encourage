import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { PlusStyle } from '@mfe/plus';
import Button from '@/components/@pet/krn-adapt.button';
import { reportPvTraceCheckpoint } from '@/pages/Encourage/container/observability/pvTraceLogger';
import useLogin from '../../hooks/useLogin';
import { useRefresh } from '../../hooks/useRefresh';
import { useTabTask } from '../../hooks/useTabTask';
import { useTaskData } from '../../hooks/useTaskData';
import { TodoListMode, useTodoList } from '../../hooks/useTodoList';
import { usePageStore, useTaskStore } from '../../store';
import { useLoginStore } from '../../store/login';
import { useTaskCardStore } from '../../store/taskCardStore';
import { VisibilityKey, getTaskVisibilityKey } from '../../utils/visibilityKey';
import { RankingBubble } from '../ranking/RankingBubble';
import { UnifyTaskSectionHeader, UnionMatrixTaskItem } from '../tasks';
import { FlagTaskTab } from '../tasks/FlagTaskTab';
import FoldedTaskList from '../tasks/FoldedTaskList';
import FoldedTaskTab from '../tasks/FoldedTaskTab';
import { RecentTaskList } from '../tasks/RecentTaskList';
import TaskAreaLoading from './TaskAreaLoading';

/** tasks 与兜底接口都确认失败且无可渲染任务时，任务区展示「点我刷新」兜底按钮。 */
const isTaskFallbackVisible = (
    tasks: unknown,
    doTask: unknown,
    requestCode: number,
    defaultRequestCode: number,
): boolean => (!tasks || !doTask) && requestCode >= 0 && defaultRequestCode >= 0;

const useStyles = PlusStyle.create({
    buttonContainer: {
        alignItems: 'center',
        marginBottom: 140,
        marginTop: 104,
    },
    buttonText: {
        color: '#fff',
        fontSize: 16,
        fontWeight: 'bold',
    },
    mainButton: {
        width: 188,
    },
    // 只调整标题内部间距，外层白底 cell 不上移，避免遮挡顶部圆角。
    newProfitRecommendHeader: {
        marginTop: -4,
    },
});

export const useTaskAreaRows = (): JSX.Element[] => {
    const matrixUnionTask = useTaskStore(
        store => store.tasks?.dailyTaskView?.unionMatrixDailyTasks || [],
    );
    const startFoldTaskIndex = useTaskStore(
        store => store.tasks?.dailyTaskView?.startFoldTaskIndex,
    );
    const requestCode = useTaskStore(store => store.requestCode);
    const defaultRequestCode = useTaskStore(store => store.defaultRequestCode);
    const taskLoaded = useTaskStore(store => store.taskLoaded);
    const { hitTaskStyleChange } = useTaskData();
    const isLoggedIn = useLoginStore(state => state.isLoggedIn);
    const { login, enableHalfScreenLogin } = useLogin();
    const { isShowFinishAllTodoTasksEffect, todoListMode } = useTodoList();
    const hitEncourageKrnV5 = usePageStore(
        state => state.data?.data?.accountInfo?.frontEndSwitchMap?.hitEncourageKrnV5,
    );

    const isNewProfitStyle = usePageStore(
        state => state.data?.data?.accountInfo?.frontEndSwitchMap?.isNewProfitStyle === true,
    );

    const todoTag = useMemo(() => {
        return {
            isShow:
                todoListMode === TodoListMode.EFFECT_MODE || todoListMode === TodoListMode.TAG_MODE,
            showEffectMode: isShowFinishAllTodoTasksEffect,
            showTagMode: todoListMode === TodoListMode.TAG_MODE,
        };
    }, [todoListMode, isShowFinishAllTodoTasksEffect]);

    const tabTaskProps = useTabTask();
    const { foldedTaskList, doTask } = tabTaskProps;
    const folded = useTaskStore(state => state.folded);
    const tasks = useTaskStore(state => state.tasks);
    const styles = useStyles();
    const recommendHeaderStyle = isNewProfitStyle ? styles.newProfitRecommendHeader : undefined;
    const earnPageTaskFalButtonName = '点我刷新 精彩继续';
    const { refreshTask, refreshSingleTaskAfterCountDown, refreshSingleTask } = useRefresh();
    // tasks 与兜底接口都确认失败且没有可渲染任务时，展示「点我刷新」兜底按钮。
    const showTaskFallbackButton = isTaskFallbackVisible(
        tasks,
        doTask,
        requestCode,
        defaultRequestCode,
    );
    // 兜底按钮点击次数（由 V2 复活代际复位）。
    const fallbackClickCountRef = useRef(0);
    const [isRetrying, setIsRetrying] = useState(false);
    const retryInFlightRef = useRef(false);
    const retryTask = useCallback(async () => {
        // Loading 提交前同步拦住连续点击；只对兜底按钮重试开启局部 Loading。
        if (retryInFlightRef.current) return;
        retryInFlightRef.current = true;
        setIsRetrying(true);
        try {
            fallbackClickCountRef.current += 1;
            reportPvTraceCheckpoint('TASK_FALLBACK_BUTTON_CLICKED', {
                request_code: requestCode,
                default_request_code: defaultRequestCode,
                click_count: fallbackClickCountRef.current,
            });
            // 不传 isInit，保留 Fix 原兜底按钮的非首屏刷新语义。
            await refreshTask();
        } finally {
            retryInFlightRef.current = false;
            setIsRetrying(false);
        }
    }, [defaultRequestCode, refreshTask, requestCode]);

    useEffect(() => {
        if (!showTaskFallbackButton) return;
        reportPvTraceCheckpoint('TASK_FALLBACK_BUTTON_SHOWN', {
            request_code: requestCode,
            default_request_code: defaultRequestCode,
            click_count: fallbackClickCountRef.current,
        });
    }, [showTaskFallbackButton, requestCode, defaultRequestCode]);

    const earningsLeaderboard = usePageStore(
        state => state.data?.data?.accountInfo?.earningsLeaderboard,
    );
    const progressLLbnsData = useTaskCardStore(state => state.progressLLbnsData());
    const isHitLadderProgressPacket = !!progressLLbnsData;
    const rankingText =
        earningsLeaderboard?.show === true && earningsLeaderboard.displayText?.trim()
            ? earningsLeaderboard.displayText
            : undefined;
    // 有进度红包时：仅同时下发排行榜气泡才展示日常任务标题
    const showSectionHeader = !isHitLadderProgressPacket || !!rankingText;

    const rankingNode = useMemo(
        () => (rankingText ? <RankingBubble rankingText={rankingText} /> : undefined),
        [rankingText],
    );

    const recentTask = tabTaskProps.recentTask;
    const dailyTaskText =
        useTaskStore(state => state.tasks?.dailyTaskView?.dailyTaskText) || '日常任务';
    const dailyTaskDesc = useTaskStore(state => state.tasks?.dailyTaskView?.dailyTaskDesc) || '';

    // 推荐任务区配置：把 unionMatrixDailyTasks 前 N 个任务独立成「推荐任务」区
    // 仅在没有多 Tab（flagTaskList 为空）、没有常玩区（frequentlyPlayedTasks 为空）时生效
    const recommendZoneTaskCount = useTaskStore(
        state => state.tasks?.dailyTaskView?.recommendZoneTaskCount,
    );
    // 未开启推荐区时，日常标题复用推荐标题的改版态间距。
    const dailyHeaderStyle =
        recommendZoneTaskCount == null || recommendZoneTaskCount === 0
            ? recommendHeaderStyle
            : undefined;
    const recommendTaskText =
        useTaskStore(state => state.tasks?.dailyTaskView?.recommendTaskText) || '推荐任务';
    const hasMultiTab = (tabTaskProps.taskList?.length ?? 0) > 0;
    const hasRecentTask = recentTask.length > 0;
    const recommendCount =
        !hasMultiTab && !hasRecentTask && recommendZoneTaskCount && recommendZoneTaskCount > 0
            ? Math.min(recommendZoneTaskCount, matrixUnionTask.length)
            : 0;

    // 旧任务列表分区：推荐区（前 recommendCount 个）+ 日常区（剩余任务，沿用 startFoldTaskIndex 折叠）
    // 关键：各分区渲染时 index 始终传任务在全量数组中的原始索引，保证埋点 index 与不分区时完全一致
    const { recommendTasks, visibleTasks, foldedTasks } = useMemo(() => {
        // 推荐区优先完整展示，不参与折叠
        const recommended = recommendCount > 0 ? matrixUnionTask.slice(0, recommendCount) : [];
        const restTasks = matrixUnionTask.slice(recommended.length);
        // startFoldTaskIndex 是相对全量数组的索引，换算成日常区内的偏移
        const foldOffset =
            startFoldTaskIndex && startFoldTaskIndex > 0
                ? startFoldTaskIndex - recommended.length
                : -1;
        // 未配置折叠 / 折叠点被推荐区覆盖 / 折叠点超出任务总数 → 日常区不折叠
        if (foldOffset < 0 || foldOffset >= restTasks.length) {
            return {
                recommendTasks: recommended,
                visibleTasks: restTasks,
                foldedTasks: [] as typeof matrixUnionTask,
            };
        }
        return {
            recommendTasks: recommended,
            visibleTasks: restTasks.slice(0, foldOffset),
            foldedTasks: restTasks.slice(foldOffset),
        };
    }, [matrixUnionTask, startFoldTaskIndex, recommendCount]);

    const rows = useMemo(() => {
        if (!tasks || !doTask) {
            if (showTaskFallbackButton) {
                return [
                    <View key={'buttonContainer'} style={styles.buttonContainer}>
                        <Button
                            key={'earnPageTaskFalButton'}
                            style={styles.mainButton}
                            onClick={retryTask}
                            text={earnPageTaskFalButtonName}
                            titleStyle={styles.buttonText}
                        />
                    </View>,
                ];
            }
            // 任务首次请求中：展示半屏 loading
            if (!taskLoaded) {
                return [<TaskAreaLoading key={'taskAreaLoading'} />];
            }
            return [];
        }
        if (hitTaskStyleChange && hitEncourageKrnV5) {
            // Tab 已承担分区标题，不再重复展示「日常任务」标题楼层。
            return [
                ...(showSectionHeader
                    ? [
                          <UnifyTaskSectionHeader
                              title={dailyTaskText}
                              subTitle={dailyTaskDesc}
                              todoTag={todoTag}
                              rankingNode={rankingNode}
                              key={'unifyTaskSectionHeader'}
                          />,
                      ]
                    : []),
                ...FlagTaskTab({
                    ...tabTaskProps,
                    doTask,
                    refreshSingleTaskAfterCountDown,
                }),
                <FoldedTaskTab
                    list={foldedTaskList}
                    key="foldedTaskTab"
                    visibilityKey={VisibilityKey.FoldedTaskTab}
                />,
                ...FoldedTaskList({
                    folded,
                    ...tabTaskProps,
                    doTask,
                    refreshSingleTaskAfterCountDown,
                }),
            ];
        }
        const hasFoldedTasks = foldedTasks.length > 0;
        const hasRecommendTasks = recommendTasks.length > 0;
        // 日常区任务排在推荐区之后，渲染索引 = 推荐区任务数 + 日常区内索引（即全量数组原始索引）
        const dailyIndexOffset = recommendTasks.length;
        // 推荐区最后一个任务是否需要分割线，取决于其下方是否还有日常内容
        const hasDailyContent = visibleTasks.length > 0 || hasFoldedTasks;

        const recommendTaskItems = recommendTasks.map((task, index) => (
            <UnionMatrixTaskItem
                key={`matrixUnionRecommendTaskItem-${task.taskId}-${task.title}`}
                index={index}
                isLast={!hasDailyContent && index === recommendTasks.length - 1}
                task={task}
                isLoggedIn={isLoggedIn}
                login={login}
                enableHalfScreenLogin={enableHalfScreenLogin}
                refreshTask={refreshSingleTaskAfterCountDown}
                refreshSingleTask={refreshSingleTask}
                visibilityKey={getTaskVisibilityKey(task.taskId, task.title)}
            />
        ));

        const foldedTaskItems = folded
            ? []
            : foldedTasks.map((task, index) => (
                  <UnionMatrixTaskItem
                      key={`matrixUnionTaskItem-${task.taskId}-${task.title}`}
                      index={dailyIndexOffset + visibleTasks.length + index}
                      isLast={index === foldedTasks.length - 1}
                      task={task}
                      isLoggedIn={isLoggedIn}
                      login={login}
                      enableHalfScreenLogin={enableHalfScreenLogin}
                      refreshTask={refreshSingleTaskAfterCountDown}
                      refreshSingleTask={refreshSingleTask}
                      visibilityKey={getTaskVisibilityKey(task.taskId, task.title)}
                  />
              ));

        return [
            <RecentTaskList
                key={'recentTaskList'}
                taskList={recentTask}
                show={recentTask.length > 0}
            />,
            // 推荐任务区：无多 Tab、无常玩区时由接口 recommendZoneTaskCount 开启
            ...(hasRecommendTasks
                ? [
                      <UnifyTaskSectionHeader
                          title={recommendTaskText}
                          containerStyle={recommendHeaderStyle}
                          key={'recommendTaskSectionHeader'}
                      />,
                      ...recommendTaskItems,
                  ]
                : []),
            ...(showSectionHeader
                ? [
                      <UnifyTaskSectionHeader
                          title={dailyTaskText}
                          containerStyle={dailyHeaderStyle}
                          subTitle={dailyTaskDesc}
                          todoTag={todoTag}
                          rankingNode={rankingNode}
                          key={'unifyTaskSectionHeader'}
                      />,
                  ]
                : []),
            ...visibleTasks.map((task, index) => (
                <UnionMatrixTaskItem
                    key={`matrixUnionTaskItem-${task.taskId}-${task.title}`}
                    index={dailyIndexOffset + index}
                    isLast={!hasFoldedTasks && index === visibleTasks.length - 1}
                    task={task}
                    isLoggedIn={isLoggedIn}
                    login={login}
                    enableHalfScreenLogin={enableHalfScreenLogin}
                    refreshTask={refreshSingleTaskAfterCountDown}
                    refreshSingleTask={refreshSingleTask}
                    visibilityKey={getTaskVisibilityKey(task.taskId, task.title)}
                />
            )),
            ...foldedTaskItems,
            ...(hasFoldedTasks
                ? [
                      <FoldedTaskTab
                          list={foldedTasks}
                          key="foldedTaskTab-fold"
                          visibilityKey={VisibilityKey.FoldedTaskTabFold}
                          logEventName="TASK_ITEM_LIST_MORE"
                          logExtraParams={{
                              title: folded ? '展开' : '收起',
                              fold_index: startFoldTaskIndex,
                          }}
                      />,
                  ]
                : []),
        ];
    }, [
        tasks,
        doTask,
        recentTask,
        showTaskFallbackButton,
        taskLoaded,
        styles,
        retryTask,
        hitTaskStyleChange,
        hitEncourageKrnV5,
        recommendHeaderStyle,
        dailyHeaderStyle,
        tabTaskProps,
        foldedTaskList,
        folded,
        todoTag,
        visibleTasks,
        foldedTasks,
        recommendTasks,
        recommendTaskText,
        startFoldTaskIndex,
        isLoggedIn,
        login,
        enableHalfScreenLogin,
        refreshSingleTask,
        refreshSingleTaskAfterCountDown,
        dailyTaskText,
        dailyTaskDesc,
        rankingNode,
        showSectionHeader,
    ]);
    // 响应写入 tasks 后仍保留 Loading，直到本轮请求（含 fallback）完整结束。
    return useMemo(
        () => (isRetrying ? [<TaskAreaLoading key={'taskAreaLoading'} />] : rows),
        [isRetrying, rows],
    );
};

/** @deprecated 请使用 useTaskAreaRows */
export const TaskArea = (): JSX.Element[] => {
    return useTaskAreaRows();
};
