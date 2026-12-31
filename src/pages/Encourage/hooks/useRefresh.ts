import { useCallback, useEffect, useRef } from 'react';
import { sleep, useAppInitialProps, useRequestAPI, useWebLogger } from '@mfe/plus';
import {
    type ResponseValidateResult,
    type ResponseValidateResultPass,
} from '@mfe/plus/types/request/types';
import { useLoading } from '@/components/@pet/krn-adapt.loading/LoadingProvider';
import { TaskAction } from '@/components/taskList/types/action';
import {
    SpecialRefreshPopup,
    TaskRefreshType,
    type UnionMatrixDailyTask,
} from '@/components/taskList/types/task';
import { TaskId } from '@/constants';
import { TaskCardId, type TasksResponse } from '@/pages/Encourage/apis/tasks';
import { isCachePageVisible } from '@/pages/Encourage/container/lifecycle/cachePageLifecycle';
import {
    beginLifecycleRefresh,
    endLifecycleRefresh,
    isLifecycleGenerationCurrent,
    isLifecycleRefreshActive,
} from '@/pages/Encourage/container/lifecycle/lifecycleRefreshState';
import {
    markPvTraceFirstScreenRound,
    reportFirstScreenApiStart,
} from '@/pages/Encourage/container/observability/pvTraceLogger';
import {
    PxStageSourceType,
    PxStageTriggerType,
    getCurrentPxStageTrigger,
    getPxStageFailureReason,
    reportPxStage,
} from '@/pages/Encourage/container/observability/pxStageLog';
import { isPreRendering } from '@/pages/Encourage/container/preRender/state';
import { type PopupParams, RefreshType } from '@/popup/types';
import { isNotNil } from '@/utils/baseUtils';
import { isKwai } from '@/utils/is';
import {
    logP1,
    logP2,
    logRefreshManual,
    logRefreshPolling,
    logTaskStatusRefresh,
    useRequestAPIWithLog,
} from '@/utils/krn-recovery-logger';
import { setStorage } from '@/utils/storage';
import {
    BASIC_INFO_URL,
    DEFAULT_TASKS_URL,
    TASKS_BY_IDS_URL,
    TASKS_URL,
    TREASURE_BOX_URL,
    type TaskByIdsRequestParams,
    usePopupRequest,
} from '../apis';
import { type BasicInfoResponse, getBasicInfoReady, notifyBasicInfoReady } from '../apis/basicInfo';
import { type TreasureBoxData } from '../components/pendant/types';
import { GUIDE_POPUP_IDS } from '../constants/guideQueue';
import {
    usePageStore,
    usePollingStore,
    usePopupStore,
    useRefreshStore,
    useTaskCardStore,
    useTreasureBoxStore,
} from '../store';
import { RefreshSceneType, useRefreshSceneStore } from '../store/refreshSceneStore';
import { useTaskStore } from '../store/taskStore';
import { useWidgetInstallReportStore } from '../store/widgetInstallReportStore';
import { KwaiLinkSourceTypes, type RequestError } from '../types';
import { updateIsLoginInUrlPackage } from '../utils';
import { usePageSource } from '../utils/getPageSource';
import { getTaskById, getTaskCommonParams, isTaskStatusChange } from '../utils/task';

import { getUserInfoSync } from '../utils/userInfo';
import { type RegisterGuideContext, registerGuidesFromData } from './useGuideQueue';
import useInpush from './useInPush';
import { useParsedTextToast } from './useParsedTextToast';
import { createPolling } from './usePolling';

// 缓存 tasks 预请求所需的 URL 和 params，供下次预请求命中（详见 optimize.config.json）。
// 按 source 分 key 存：当前 source + TOP source（含 nosource）都写一份，覆盖首次进入即命中。
// key 追加 uid 隔离（tasks_pre_params__${uid}__${source} / tasks_pre_params__${uid}__nosource），
// 切换账号后新旧 uid key 不同，预请求不会复用旧账号数据。
const TOP_TASKS_PRE_SOURCES = [
    '', // nosource
    KwaiLinkSourceTypes.timer,
    KwaiLinkSourceTypes.bottom_guide_first,
    KwaiLinkSourceTypes.bottom_guide_second,
];
const buildTasksPreParamsForSource = (
    uid: string,
    baseParams: Record<string, any>,
    targetSource: string,
): { storageKey: string; paramsJson: string } => {
    const variant: Record<string, any> = { ...baseParams };
    if (targetSource) variant.source = targetSource;
    else delete variant.source;
    variant.bizParams = JSON.stringify(variant);
    return {
        storageKey: targetSource
            ? `tasks_pre_params__${uid}__${targetSource}`
            : `tasks_pre_params__${uid}__nosource`,
        paramsJson: JSON.stringify(variant),
    };
};
// 本次 bundle 生命周期内只写一次（容器复活时由 resetTasksPreCache 重置）。
let tasksPreCacheWritten = false;
/** 容器复活时重置，允许新 view 重新写入 tasks 预请求参数缓存 */
export const resetTasksPreCache = () => {
    tasksPreCacheWritten = false;
};

type RefreshOptions = {
    basicInfoResult?: Promise<ResponseValidateResult<BasicInfoResponse> | undefined>;
    lifecycleGeneration?: number;
    // 只有 refreshLifecycle 发起的请求传 lifecycle，用于识别首屏/复活 PX 链路。
    requestScope?: 'lifecycle' | 'normal';
};

const isStoreUpdateAllowed = (options?: Pick<RefreshOptions, 'lifecycleGeneration'>) => {
    if (options?.lifecycleGeneration === undefined) return true;
    return (
        isCachePageVisible() &&
        isLifecycleRefreshActive() &&
        isLifecycleGenerationCurrent(options.lifecycleGeneration)
    );
};

const updateStore = (update: () => void, options?: RefreshOptions) => {
    if (isStoreUpdateAllowed(options)) update();
};
const cacheTasksPreRequestParams = (params: Record<string, any>) => {
    if (tasksPreCacheWritten) return;
    tasksPreCacheWritten = true;
    // uid 获取不到（未登录/异常）时不写缓存，避免预请求携带空/错误身份数据
    const userId = getUserInfoSync()?.userId;
    if (!userId) return;
    try {
        // 快照语义是「下一次冷启首屏请求的参数」，不是「最近一次请求的参数」：
        // 预请求只在 bundle 加载时发起，消费方必然是冷启首屏请求（场景 INIT）。
        // 容器复活（CACHE_REVIVAL，场景 REENTRY）也会走到这里并覆盖同一批 storage key，
        // 若不归一，下一次冷启的 init 请求会在 initRequest / refreshType（连带 bizParams）
        // 上与预请求参数不一致、直接不命中；首笔 init 请求失败后由其它场景补写也有同样问题。
        // 归一后 bizParams 由 buildTasksPreParamsForSource 基于归一的 variant 重建。
        const initParams: Record<string, any> = {
            ...params,
            initRequest: true,
            refreshType: RefreshSceneType.INIT,
        };
        setStorage('growth-encourage', 'tasks_pre_url', TASKS_URL);
        const targets = new Set<string>([initParams.source ?? '', ...TOP_TASKS_PRE_SOURCES]);
        targets.forEach(targetSource => {
            const { storageKey, paramsJson } = buildTasksPreParamsForSource(
                userId,
                initParams,
                targetSource,
            );
            setStorage('growth-encourage', storageKey, paramsJson);
        });
    } catch {
        // ignore
    }
};

export const useRefreshStoreActions = () => {
    const onTaskDataLoaded = useTaskStore(state => state.onTaskDataLoaded);
    const clearDspDownloadState = useTaskStore(state => state.clearDspDownloadState);
    const onBasicInfoDataLoaded = usePageStore(state => state.onBasicInfoDataLoaded);
    const setCacheReviving = usePageStore(state => state.setCacheReviving);
    // 数据来源标记 setter：真实接口回写时置 'real'，曝光闸门据此放行
    const setBasicInfoDataSource = usePageStore(state => state.setBasicInfoDataSource);
    const setTaskDataSource = usePageStore(state => state.setTaskDataSource);
    /** 吸底栏数据已拆成独立接口：basicInfo 刷新成功后同步触发一次吸底栏刷新 */
    const triggerLadderRedPackBottomBarRefresh = usePageStore(
        state => state.triggerLadderRedPackBottomBarRefresh,
    );
    const showPopup = usePopupStore(state => state.showPopup);
    const setTaskLoadedForPopup = usePopupStore(state => state.setTaskLoaded);
    const onTasksUpdateByIds = useTaskStore(state => state.onTasksUpdateByIds);
    const setRequestCode = useTaskStore(state => state.setRequestCode);
    const clearTasksOnError = useTaskStore(state => state.clearTasksOnError);
    const clearTaskCardsOnError = useTaskCardStore(state => state.clearTaskCardsOnError);
    const setDefaultRequestCode = useTaskStore(state => state.setDefaultRequestCode);
    const resetRefresh = useRefreshStore(state => state.resetRefresh);
    const onTaskDataLoadError = usePageStore(state => state.onTaskDataLoadError);
    const onTreasureBoxDataLoaded = useTreasureBoxStore(state => state.onTreasureBoxDataLoaded);
    const onTaskCardDataLoaded = useTaskCardStore(state => state.onTaskCardDataLoaded);
    const updateTaskCardMap = useTaskCardStore(state => state.updateTaskCardMap);
    // 数据来源标记 setter：真实 task 接口回写时置 'real'，曝光闸门据此放行
    const setCardDataSource = useTaskCardStore(state => state.setCardDataSource);

    const cancelLastPolling = usePollingStore(state => state.cancelLastPolling);
    const addPollTask = usePollingStore(state => state.addPollTask);
    const removePollTask = usePollingStore(state => state.removePollTask);
    const addPollingCancelFn = usePollingStore(state => state.addPollingCancelFn);
    const removePollingCancelFn = usePollingStore(state => state.removePollingCancelFn);

    return {
        onTaskDataLoaded,
        clearDspDownloadState,
        onBasicInfoDataLoaded,
        setCacheReviving,
        setBasicInfoDataSource,
        setTaskDataSource,
        showPopup,
        setTaskLoadedForPopup,
        onTasksUpdateByIds,
        setRequestCode,
        clearTasksOnError,
        clearTaskCardsOnError,
        setDefaultRequestCode,
        resetRefresh,
        onTaskDataLoadError,
        onTreasureBoxDataLoaded,
        onTaskCardDataLoaded,
        updateTaskCardMap,
        setCardDataSource,
        triggerLadderRedPackBottomBarRefresh,
        cancelLastPolling,
        addPollTask,
        removePollTask,
        addPollingCancelFn,
        removePollingCancelFn,
    };
};

export type RefreshStoreActions = ReturnType<typeof useRefreshStoreActions>;

export const useRefreshWithStoreActions = (actions: RefreshStoreActions) => {
    const {
        onTaskDataLoaded,
        clearDspDownloadState,
        onBasicInfoDataLoaded,
        setCacheReviving,
        setBasicInfoDataSource,
        setTaskDataSource,
        showPopup,
        setTaskLoadedForPopup,
        onTasksUpdateByIds,
        setRequestCode,
        clearTasksOnError,
        clearTaskCardsOnError,
        setDefaultRequestCode,
        resetRefresh,
        onTaskDataLoadError,
        onTreasureBoxDataLoaded,
        onTaskCardDataLoaded,
        updateTaskCardMap,
        setCardDataSource,
        triggerLadderRedPackBottomBarRefresh,
        cancelLastPolling,
        addPollTask,
        removePollTask,
        addPollingCancelFn,
        removePollingCancelFn,
    } = actions;
    const { showInPushWithReport } = useInpush();
    const request = useRequestAPI();
    const requestWithLog = useRequestAPIWithLog();
    const initialProps = useAppInitialProps();
    const { rootTag, source, step, focusTaskId } = initialProps;
    const pxInitialPropsRef = useRef(initialProps);
    pxInitialPropsRef.current = initialProps;
    // 对齐 H5 getPageSource
    const pageSource = usePageSource();
    const webLogger = useWebLogger();
    const { updateCurrentUrlPackage } = webLogger;
    const { setLoading } = useLoading();
    const { showParsedTextToast } = useParsedTextToast();
    const getTaskRequestCommonParams = useCallback(
        () =>
            getTaskCommonParams(
                pageSource,
                step as string | undefined,
                focusTaskId as string | undefined,
            ),
        [pageSource, step, focusTaskId],
    );

    const enableNebulaEarnPageCanRefreshPopup = usePageStore(
        store =>
            store.data?.data?.accountInfo?.frontEndSwitchMap?.enableNebulaEarnPageCanRefreshPopup,
    );
    const earnPageTaskFallBackErrorCodesData = usePageStore(
        store => store.data?.data?.earnPageTaskFallBackErrorCodes,
    );
    const enableEarnPageTaskFallBackData = usePageStore(
        store =>
            store.data?.data?.accountInfo?.frontEndSwitchMap?.enableEarnPageTaskFallBack ?? false,
    );
    const specifiedTasksRefreshIdSetSize = usePopupStore(
        store => store.specifiedTasksRefreshIdSet?.size ?? 0,
    );
    const forcePopupBackToEarnPageFalse = useRefreshStore(
        store => store.popupBackToEarnPage.forcePopupBackToEarnPageFalse,
    );
    const lastBackToEarnPageForPopupApi = usePopupStore(
        store => store.lastBackToEarnPageForPopupApi,
    );
    const clearSpecifiedTasksRefreshIdSet = usePopupStore(
        store => store.clearSpecifiedTasksRefreshIdSet,
    );
    const accountRollbackPopupData = usePageStore(
        store => store.data?.data?.accountInfo?.accountRollbackPopup,
    );
    const enableEarnPageTaskFallBack = useRef(false);
    const earnPageTaskFallBackErrorCodes = useRef<number[]>([]);
    const accountRollbackPopupRef = useRef(accountRollbackPopupData);
    accountRollbackPopupRef.current = accountRollbackPopupData;

    // ─── 统一引导队列 guideQueue 注册所需的业务上下文（ref 模式，对齐 accountRollbackPopupRef 写法） ───
    // registerGuidesFromData 是普通函数（非 hook），无法用 usePageStore.getState()（plugin 包装的 store
    // 不在 hook 外暴露 getState），故在此订阅切片并写入 ref，供 refreshPopup / setTaskData 闭包读取最新值
    const guideAccountInfo = usePageStore(store => store.data?.data?.accountInfo);
    const guideShowNewGuide = useTaskCardStore(
        store => store.watchVideoCardData()?.showNewGuide === true,
    );
    const guideContextRef = useRef<RegisterGuideContext>({});
    guideContextRef.current = {
        accountInfo: guideAccountInfo,
        showNewGuide: guideShowNewGuide,
    };

    useEffect(() => {
        enableEarnPageTaskFallBack.current = enableEarnPageTaskFallBackData;
        earnPageTaskFallBackErrorCodes.current = earnPageTaskFallBackErrorCodesData ?? [];
    }, [enableEarnPageTaskFallBackData, earnPageTaskFallBackErrorCodesData]);

    const setTaskData = useCallback(
        (res: ResponseValidateResultPass<TasksResponse>) => {
            // [CCT] 真实 task 接口数据实际写 store 的时间锚点
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    phase: 'CCT_REAL_TASKS_STORE_WRITE',
                    taskCount: res.data?.data?.dailyTaskView?.unionMatrixDailyTasks?.length ?? 0,
                    message: '真实 task 接口数据写 store 时刻（与缓存注入写入区分）',
                },
            });
            // 服务端超时情况下，接口返回数据为空，直接返回
            if (res.data.data?.cardTaskView === null && res.data.data?.dailyTaskView === null) {
                // 即使超时也需要通知 popup 可以出队，否则弹窗队列会因 taskLoaded 永远为 false 而永久阻塞
                setTaskLoadedForPopup(true);
                return;
            }
            // task 接口返回，1007 大卡引导状态确定：在 setTaskLoaded(true) 之前同步注册组件型引导
            // （profit-migrate / video-progress-guide / ladder-red-pack-guide），保证 guideBlocking
            // 在 setTaskLoaded 触发出队判断时已为 true，避免弹窗抢跑在 1007 引导之前
            // 1007 的 showNewGuide 直接从本次响应 cardTaskView 计算（onTaskCardDataLoaded 在
            // registerGuidesFromData 之后才写入 store，同 tick 内 store 读不到，需绕过 store 时序）。
            // 仅当响应中存在 1007 卡时覆盖（undefined 回退 useGuideQueue 的 store 订阅值），
            // 避免 false 误注销后续以其它接口（taskByIds）更新的真实引导开关
            const videoCardTasks = (res.data?.data?.cardTaskView?.cardTasks ?? []).filter(
                card => card.taskCardId === TaskCardId.WATCH_VIDEO,
            );
            const videoCardShowNewGuide =
                videoCardTasks.length > 0
                    ? videoCardTasks.some(
                          card =>
                              (card.taskCardShowDetail as { showNewGuide?: boolean } | undefined)
                                  ?.showNewGuide === true,
                      )
                    : undefined;
            registerGuidesFromData({
                ctx: {
                    ...guideContextRef.current,
                    videoCardShowNewGuide,
                },
            });
            // timer 冷启动解耦提交：真实 tasks 谁先返回谁写 store，与预渲染/复活链路同一方向；
            // 磁盘缓存注入的按路防覆盖守卫在 index.tsx 注入回调内（marker 已翻 'real' 的路跳过注入）。
            res.data?.data && onTaskDataLoaded(res.data?.data);
            // task 接口已返回，1007 大卡引导状态确定，通知 popupStore 弹窗可以安全出队
            setTaskLoadedForPopup(true);
            // 真实 task 数据回写，标记 cardDataSource='real'，放行依赖 cardData 的组件曝光闸门
            setCardDataSource('real');
            // cardTaskView 为 null 时也需要更新 store，否则旧大卡数据不会被清空
            if (res.data?.data) {
                onTaskCardDataLoaded(
                    res.data.data.cardTaskView ?? {
                        cardTasks: [],
                        enableCarousel: false,
                        userGuideIntervalDays: 0,
                        carouselIntervalMs: 0,
                        carouselDisableIntervalMs: 0,
                    },
                );
            }
        },
        [onTaskCardDataLoaded, onTaskDataLoaded, setCardDataSource, setTaskLoadedForPopup],
    );

    const refreshTask = useCallback(
        // eslint-disable-next-line complexity
        async (isInit?: boolean, options?: RefreshOptions) => {
            const isLifecycleRequest = options?.requestScope === 'lifecycle';
            let shouldReportPxStage = isLifecycleRequest;
            const reportShowTaskFailed = (path: string, reason: unknown) => {
                if (!shouldReportPxStage) return;
                // 上报时机：任务区域无法进入成功展示链路时，先上报 ShowTask start 再失败收口。
                if (!isLifecycleRequest) {
                    reportPxStage(PxStageSourceType.SHOW_TASK, 'start', pxInitialPropsRef.current, {
                        path,
                    });
                }
                reportPxStage(PxStageSourceType.SHOW_TASK, 'end', pxInitialPropsRef.current, {
                    path,
                    status: 'Fail',
                    reason: getPxStageFailureReason(reason),
                });
            };
            try {
                // ⚠️ 注意：修改此接口的请求参数（params）时，需同步更新预请求配置
                // 预请求配置文件：optimize.config.json
                const requestCommonParams = await getTaskRequestCommonParams();
                shouldReportPxStage =
                    isLifecycleRequest ||
                    (getCurrentPxStageTrigger() === PxStageTriggerType.PAGE_CREATE &&
                        requestCommonParams.initRequest === true);
                if (shouldReportPxStage) {
                    // 上报时机：初始化、首个真实上屏或 cache revival 新一轮刷新真实发起 TASKS_URL 前。
                    reportPxStage(
                        PxStageSourceType.PREFETCH_TASK,
                        'start',
                        pxInitialPropsRef.current,
                        {
                            path: TASKS_URL,
                        },
                    );
                }
                // PV 链路观测：task 接口请求即打点（不论成败）；pvTraceLogger 集中门只放行
                // 每个首屏轮的第一笔，轮询/手动刷新等非首屏请求静默丢弃。
                reportFirstScreenApiStart('task', TASKS_URL, {
                    init_request: requestCommonParams.initRequest === true,
                });
                // 20261104 新增添加桌面组件任务：安装确认后的首次 tasks 请求携带安装标识
                // （一次性，取走即清空，见 widgetInstallReportStore）；预请求缓存不含该标识，
                // 只在安装信号触发后的显式刷新里携带
                const requestParams = {
                    ...requestCommonParams,
                    ...useWidgetInstallReportStore.getState().consumeInstallReportParams(),
                };
                const res = await requestWithLog<TasksResponse>({
                    method: 'GET',
                    url: TASKS_URL,
                    headers: {
                        KdsNsr: true,
                    },
                    params: {
                        ...requestParams,
                        bizParams: JSON.stringify(requestParams),
                    },
                });
                const resCode = res.raw.data?.result ?? 0;
                const taskStageEndOptions = {
                    path: TASKS_URL,
                    status: res.validate ? ('Success' as const) : ('Fail' as const),
                    reason: res.validate
                        ? undefined
                        : getPxStageFailureReason(
                              res.raw.data?.message ?? res.raw.data?.result ?? res.raw.data,
                          ),
                };
                if (shouldReportPxStage) {
                    // 上报时机：TASKS_URL 返回并完成 res.validate 判断后，上报 PrefetchTask end。
                    reportPxStage(
                        PxStageSourceType.PREFETCH_TASK,
                        'end',
                        pxInitialPropsRef.current,
                        taskStageEndOptions,
                    );
                }
                updateStore(() => setRequestCode(resCode), options);

                if (res.validate) {
                    cacheTasksPreRequestParams(requestCommonParams);
                    if (shouldReportPxStage && !isLifecycleRequest) {
                        // TASKS_URL 返回后若数据为空可能不触发重新渲染，上报ShowTask fail。
                        if (
                            res.data.data?.cardTaskView === null &&
                            res.data.data?.dailyTaskView === null
                        ) {
                            reportShowTaskFailed(TASKS_URL, 'task_data_empty');
                        } else {
                            // 上报时机：TASKS_URL 返回可渲染任务数据后，在 setTaskData 前上报 ShowTask start。
                            reportPxStage(
                                PxStageSourceType.SHOW_TASK,
                                'start',
                                pxInitialPropsRef.current,
                                {
                                    path: TASKS_URL,
                                },
                            );
                        }
                    }
                    updateStore(() => setTaskData(res), options);
                    const dspTasks = res.data?.data?.dailyTaskView?.unionMatrixDailyTasks?.filter(
                        (task: UnionMatrixDailyTask) =>
                            task?.jumpType === TaskAction.matrixDspLaunchAppAndReport,
                    );

                    if (
                        isInit &&
                        dspTasks?.some(
                            (t: UnionMatrixDailyTask) =>
                                t?.extParams?.dspResourceType === 'NEW_USER_RESOURCE',
                        )
                    ) {
                        updateStore(() => clearDspDownloadState(), options);
                    }
                    return true;
                }

                let basicInfoForFallback: ResponseValidateResult<BasicInfoResponse> | undefined;
                if (!res.validate) {
                    // tasks 失败时等待 basicinfo 完成，确保 fallback 开关数据已就绪。
                    // 生命周期事务使用本轮 basicInfo 响应，避免读取上一轮 store 快照。
                    basicInfoForFallback = options?.basicInfoResult
                        ? await options.basicInfoResult
                        : undefined;
                    if (!options?.basicInfoResult) await getBasicInfoReady();
                }
                const fallbackEnabled =
                    basicInfoForFallback?.validate && basicInfoForFallback.data?.data
                        ? basicInfoForFallback.data.data.accountInfo?.frontEndSwitchMap
                              ?.enableEarnPageTaskFallBack ?? false
                        : enableEarnPageTaskFallBack.current;
                const fallbackErrorCodes =
                    basicInfoForFallback?.validate && basicInfoForFallback.data?.data
                        ? basicInfoForFallback.data.data.earnPageTaskFallBackErrorCodes ?? []
                        : earnPageTaskFallBackErrorCodes.current;

                if (!res.validate && fallbackEnabled && fallbackErrorCodes.includes(resCode)) {
                    // 上报时机：主任务接口失败后进入 fallback；PrefetchTask end 仍以上方 TASKS_URL 失败结果为准。
                    const defauleRes = await request<TasksResponse>({
                        method: 'GET',
                        url: DEFAULT_TASKS_URL,
                        headers: {
                            KdsNsr: true,
                        },
                        params: {
                            ...requestCommonParams,
                            bizParams: JSON.stringify(requestCommonParams),
                        },
                    });
                    updateStore(
                        () => setDefaultRequestCode(defauleRes.raw.data?.result ?? 0),
                        options,
                    );

                    if (defauleRes.validate) {
                        if (shouldReportPxStage && !isLifecycleRequest) {
                            if (
                                defauleRes.data.data?.cardTaskView === null &&
                                defauleRes.data.data?.dailyTaskView === null
                            ) {
                                // TASKS_URL 返回后若数据为空可能不触发重新渲染，上报ShowTask fail。
                                reportShowTaskFailed(DEFAULT_TASKS_URL, 'default_task_data_empty');
                            } else {
                                // 上报时机：fallback 返回可渲染任务数据后，在 setTaskData 前上报 ShowTask start。
                                reportPxStage(
                                    PxStageSourceType.SHOW_TASK,
                                    'start',
                                    pxInitialPropsRef.current,
                                    {
                                        path: DEFAULT_TASKS_URL,
                                    },
                                );
                            }
                        }
                        updateStore(() => setTaskData(defauleRes), options);
                    } else {
                        // fallback 也失败：清掉旧 tasks，让 taskArea 局部兜底生效。
                        // 复活时 taskStore.$reset 会保留旧快照，不清则 `!tasks` 不成立，页面继续展示过期任务。
                        // 大卡数据在 taskCardStore（由 setTaskData 另行写入），不同步清会只消失任务列表、大卡残留。
                        updateStore(() => {
                            clearTasksOnError();
                            clearTaskCardsOnError();
                            if (isInit) {
                                logP1({
                                    logType: 'EXCEPTION',
                                    eventName: 'load_default_task_error',
                                    modelId: 'task',
                                    requestUrl: DEFAULT_TASKS_URL,
                                    requestParams: requestCommonParams,
                                    extra: {
                                        defauleRes,
                                    },
                                });
                                onTaskDataLoadError(defauleRes as RequestError);
                            }
                        }, options);
                    }
                    reportShowTaskFailed(
                        DEFAULT_TASKS_URL,
                        defauleRes.raw.data?.message ??
                            defauleRes.raw.data?.result ??
                            defauleRes.raw.data,
                    );
                    return defauleRes.validate;
                }
                /* 如果不需要调用默认接口，给接口状态码置为0 */
                updateStore(() => setDefaultRequestCode(0), options);
                reportShowTaskFailed(
                    TASKS_URL,
                    res.raw.data?.message ?? res.raw.data?.result ?? res.raw.data,
                );

                if (!res.validate) {
                    // 同上：任务接口失败且未走 fallback，清掉旧 tasks 与大卡以触发局部兜底。
                    updateStore(() => {
                        clearTasksOnError();
                        clearTaskCardsOnError();
                    }, options);
                }
                if (isInit && !res.validate) {
                    updateStore(() => {
                        logP1({
                            logType: 'EXCEPTION',
                            eventName: 'load task error',
                            modelId: 'task',
                            requestUrl: DEFAULT_TASKS_URL,
                            requestParams: requestCommonParams,
                            extra: {
                                res,
                            },
                        });
                        onTaskDataLoadError(res as RequestError);
                    }, options);
                }
                return false;
            } catch (error) {
                if (shouldReportPxStage) {
                    // 上报时机：TASKS_URL 请求抛异常时，先确保 PrefetchTask start，再上报 failed end。
                    reportPxStage(
                        PxStageSourceType.PREFETCH_TASK,
                        'start',
                        pxInitialPropsRef.current,
                        {
                            path: TASKS_URL,
                        },
                    );
                    reportPxStage(
                        PxStageSourceType.PREFETCH_TASK,
                        'end',
                        pxInitialPropsRef.current,
                        {
                            path: TASKS_URL,
                            status: 'Fail',
                            reason: getPxStageFailureReason(error),
                        },
                    );
                }
                reportShowTaskFailed(TASKS_URL, error);
                if (options?.lifecycleGeneration !== undefined) {
                    updateStore(() => {
                        clearTasksOnError();
                        clearTaskCardsOnError();
                    }, options);
                }
                if (isInit) {
                    updateStore(() => onTaskDataLoadError(error as RequestError), options);
                }
                return false;
            } finally {
                // task 接口本轮已结束（无论成功/失败/异常），解除资产区动画封印
                // 对齐 basicInfo 的处理：setBasicInfoDataSource('real') 在 L633 同样不区分成败
                updateStore(() => {
                    setTaskDataSource('real');
                    // task 本轮已 settle（含失败/异常），放行弹窗出队闸门：
                    // setTaskLoaded 仅在 setTaskData 成功/超时空数据路径置位，失败轮漏置会让
                    // 弹窗队列永久阻塞（首次上屏第一轮 task 异常即触发，弹窗请求了但永不出队）。
                    // 与超时路径「即使超时也通知 popup 可出队」原则一致；
                    // 复活时 popupStore.$reset 也把 taskLoaded 归 false 置回未就绪，
                    // 本处无论成败都补齐 true，两轮行为对齐。
                    setTaskLoadedForPopup(true);
                }, options);
            }
        },
        [
            getTaskRequestCommonParams,
            requestWithLog,
            setRequestCode,
            setDefaultRequestCode,
            setTaskData,
            setTaskDataSource,
            setTaskLoadedForPopup,
            request,
            onTaskDataLoadError,
            clearTasksOnError,
            clearTaskCardsOnError,
            clearDspDownloadState,
        ],
    );

    const fetchTaskByIds = useCallback(
        async (params: TaskByIdsRequestParams) => {
            const requestCommonParams = await getTaskRequestCommonParams();
            const requestParams = {
                dailyTaskIds: params.dailyTaskIds.join(','),
                cardTaskIds: params.cardTaskIds.join(','),
                ...requestCommonParams,
            };
            return request<TasksResponse, { [key: string]: any }>({
                method: 'GET',
                url: TASKS_BY_IDS_URL,
                params: {
                    ...requestParams,
                    bizParams: JSON.stringify(requestParams),
                },
            });
        },
        [getTaskRequestCommonParams, request],
    );

    const refreshSingleTask = useCallback(
        async (params: TaskByIdsRequestParams) => {
            const res = await fetchTaskByIds(params);
            if (res.validate) {
                res.data?.data && onTasksUpdateByIds(res.data?.data, rootTag);
                res.data?.data?.cardTaskView && updateTaskCardMap(res.data?.data.cardTaskView);
                resetRefresh();
            }
        },
        [fetchTaskByIds, onTasksUpdateByIds, rootTag, updateTaskCardMap, resetRefresh],
    );
    const refreshBasicInfo = useCallback(
        // eslint-disable-next-line complexity
        async (options?: RefreshOptions) => {
            const isLifecycleRequest = options?.requestScope === 'lifecycle';
            const shouldReportPxStage = isLifecycleRequest;
            let status: 'Success' | 'Fail' = 'Fail';
            let reason: string | undefined;
            let hasReportedPrefetchBasicInfoEnd = false;
            let hasValidBasicInfo = false;
            let response: ResponseValidateResult<BasicInfoResponse> | undefined;
            if (shouldReportPxStage) {
                // 上报时机：首个真实上屏或 cache revival 真实发起 basicInfo 刷新前。
                reportPxStage(
                    PxStageSourceType.PREFETCH_BASIC_INFO,
                    'start',
                    pxInitialPropsRef.current,
                    {
                        path: BASIC_INFO_URL,
                    },
                );
            }
            // PV 链路观测：basicInfo 请求即打点；pvTraceLogger 集中门只放行每个首屏轮的
            // 第一笔（冷启动首轮由 usePageState 的 loading 翻转处打，此处覆盖预渲染首屏/复活轮的
            // 生命周期刷新，非首屏的显式刷新被静默丢弃）。
            reportFirstScreenApiStart('basicInfo', BASIC_INFO_URL);
            try {
                const res = await request<BasicInfoResponse>({
                    method: 'GET',
                    url: BASIC_INFO_URL,
                    headers: {
                        KdsNsr: true,
                    },
                    params: {
                        source,
                    },
                });
                response = res;
                status = res.validate ? 'Success' : 'Fail';
                reason = res.validate
                    ? undefined
                    : getPxStageFailureReason(
                          res.raw.data?.message ?? res.raw.data?.result ?? res.raw.data,
                      );
                if (shouldReportPxStage) {
                    // 上报时机：cache revival basicInfo 返回并完成 res.validate 判断后、写入 store 前，上报 PrefetchBasicInfo end。
                    reportPxStage(
                        PxStageSourceType.PREFETCH_BASIC_INFO,
                        'end',
                        pxInitialPropsRef.current,
                        {
                            path: BASIC_INFO_URL,
                            status,
                            reason,
                        },
                    );
                    hasReportedPrefetchBasicInfoEnd = true;
                }
                hasValidBasicInfo = res.validate && !!res.data?.data;
                if (res.validate && !hasValidBasicInfo) {
                    reason = getPxStageFailureReason('basic_info_data_empty');
                }
                if (res.validate && hasValidBasicInfo && !isLifecycleRequest) {
                    // 真实 basicInfo 即将写入 store 前，开始统计资产区渲染耗时。
                    reportPxStage(
                        PxStageSourceType.SHOW_BASIC,
                        'start',
                        pxInitialPropsRef.current,
                        {
                            path: BASIC_INFO_URL,
                        },
                    );
                }
                updateStore(() => {
                    if (res.validate && hasValidBasicInfo) {
                        // 只有有效真实 basicInfo 写入 store 后才标记 real；失败保留 cache/none 来源。
                        setBasicInfoDataSource('real');
                        // 在 data 写入 store 之前，先同步更新 currentUrlPackage.params.is_login
                        updateIsLoginInUrlPackage(res.data?.result, updateCurrentUrlPackage);
                        onBasicInfoDataLoaded(res.data);
                        // 吸底栏数据走独立接口：basicInfo 刷新成功后同步触发一次吸底栏刷新
                        //（不再把 bottomBar 放在 basicInfo 里消费，避免双源）
                        triggerLadderRedPackBottomBarRefresh();
                    } else if (shouldReportPxStage) {
                        // 仅复活场景写错误态
                        onTaskDataLoadError(res as RequestError);
                    }
                }, options);
            } catch (error) {
                reason = getPxStageFailureReason(error);
                if (options?.lifecycleGeneration !== undefined) {
                    updateStore(() => {
                        onTaskDataLoadError(error as RequestError);
                    }, options);
                }
                throw error;
            } finally {
                if (shouldReportPxStage) {
                    if (!hasReportedPrefetchBasicInfoEnd) {
                        // 上报时机：cache revival basicInfo 未能在响应分支完成上报时，在 finally 兜底上报 PrefetchBasicInfo failed end。
                        reportPxStage(
                            PxStageSourceType.PREFETCH_BASIC_INFO,
                            'end',
                            pxInitialPropsRef.current,
                            {
                                path: BASIC_INFO_URL,
                                status,
                                reason,
                            },
                        );
                    }
                    if (!(status === 'Success' && hasValidBasicInfo)) {
                        // 上报时机：cache revival basicInfo 失败、异常或无有效数据时，先上报 ShowBasic start。
                        // end 在生命周期统一编排后由 refreshLifecycle 收口。
                        if (!isLifecycleRequest) {
                            reportPxStage(
                                PxStageSourceType.SHOW_BASIC,
                                'start',
                                pxInitialPropsRef.current,
                                {
                                    path: BASIC_INFO_URL,
                                },
                            );
                        }
                    }
                }
                // basicInfo 这一轮请求已经结束
                if (options?.lifecycleGeneration !== undefined) {
                    // 生命周期刷新由两路请求都 settle 后统一结束复活态。
                    updateStore(() => {
                        notifyBasicInfoReady();
                    }, options);
                } else {
                    updateStore(() => {
                        notifyBasicInfoReady();
                        setCacheReviving(false);
                    }, options);
                }
            }
            return response;
        },
        [
            request,
            source,
            onBasicInfoDataLoaded,
            setBasicInfoDataSource,
            setCacheReviving,
            updateCurrentUrlPackage,
            onTaskDataLoadError,
            triggerLadderRedPackBottomBarRefresh,
        ],
    );

    /** 首次真实上屏和缓存复活专用：并行刷新，两路 settle 后统一结束复活态。 */
    const refreshLifecycle = useCallback(async () => {
        // 每轮首次真实上屏/缓存复活重新放行 basicInfo、tasks、popup 的首屏请求观测。
        markPvTraceFirstScreenRound();
        const generation = beginLifecycleRefresh();
        const lifecycleOptions: RefreshOptions = {
            lifecycleGeneration: generation,
            requestScope: 'lifecycle',
        };

        const basicInfoResult = refreshBasicInfo(lifecycleOptions);
        const taskResult = refreshTask(false, {
            ...lifecycleOptions,
            basicInfoResult,
        });
        const basicInfoOutcome = basicInfoResult.then(
            response => {
                const ok =
                    response?.validate === true &&
                    !!response.data?.data &&
                    isStoreUpdateAllowed(lifecycleOptions);
                if (ok) {
                    reportPxStage(
                        PxStageSourceType.SHOW_BASIC,
                        'start',
                        pxInitialPropsRef.current,
                        { path: BASIC_INFO_URL },
                    );
                }
                return ok;
            },
            () => false,
        );
        const taskOutcome = taskResult.then(
            result => result === true && isStoreUpdateAllowed(lifecycleOptions),
            () => false,
        );
        const [basicInfoOk, taskOk] = await Promise.all([basicInfoOutcome, taskOutcome]);

        if (!isCachePageVisible()) {
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    phase: 'REFRESH_LIFECYCLE_HIDE_DROPPED',
                    generation,
                    message: 'refreshLifecycle 检测到页面已隐藏,丢弃本轮收口',
                },
            });
            return;
        }
        if (!isLifecycleGenerationCurrent(generation)) {
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    phase: 'REFRESH_LIFECYCLE_STALE_GENERATION_DROPPED',
                    generation,
                    basicInfoOk,
                    taskOk,
                    message: 'refreshLifecycle 事务标记已过期,丢弃本轮收口',
                },
            });
            return;
        }

        if (basicInfoOk && taskOk) {
            reportPxStage(PxStageSourceType.SHOW_TASK, 'start', pxInitialPropsRef.current, {
                path: TASKS_URL,
            });
        }
        setCacheReviving(false);
        endLifecycleRefresh(generation);
        if (!basicInfoOk) {
            reportPxStage(PxStageSourceType.CANCEL, pxInitialPropsRef.current, {
                reason: 'basic_info_request_failed',
            });
        }
    }, [refreshBasicInfo, refreshTask, setCacheReviving]);

    const fetchPopup = usePopupRequest();
    const refreshPopup = useCallback(
        async (params?: PopupParams) => {
            clearSpecifiedTasksRefreshIdSet();

            const res = await fetchPopup(params);
            // HIDE 门控：请求期间页面已隐藏，丢弃旧页面返回的数据，
            // 避免弹窗在下次复活时被误展示。与 usePopupShow.fetchAndShow 行为对齐。
            if (!isCachePageVisible()) {
                logP2({
                    logType: 'LIFECYCLE',
                    eventName: 'GrowthCenterTask',
                    modelId: 'lifecycle',
                    extra: {
                        phase: 'REFRESH_POPUP_HIDE_DROPPED',
                        message: 'refreshPopup 检测到页面已隐藏,丢弃在途弹窗结果',
                    },
                });
                return;
            }
            if (res.validate && isNotNil(res.data?.data) && isNotNil(res.data?.data?.popups)) {
                // 对齐 H5 fetchPopups：不清空队列，将新弹窗追加到现有队列
                // account-rollback / account-migrate-strong / treasure-box-migrate 三个迁移引导
                // 均原样处理后进入弹窗型引导注册（无互斥关系；account-rollback 引导数据直接来自
                // basicInfo.accountInfo.accountRollbackPopup，无需从 popup 响应注入）
                const normalize = res.data?.data?.popups
                    ?.map(item => ({
                        id: item.popupId as string | number,
                        data: {
                            ...item,
                        },
                    }))
                    ?.filter(item => item.id && item.id !== 0);
                // 弹窗型迁移引导（account-rollback / account-migrate-strong / treasure-box-migrate）
                // 由统一引导队列 guideQueue 管理，从 popupStore 队列中过滤掉，不参与 showPopup 出队
                // 渲染由 dialogManager 基于 guideQueue.currentRegistration 处理
                const guidePopupIds = new Set<number>(GUIDE_POPUP_IDS);
                const guidePopups = (normalize ?? []).filter(item =>
                    guidePopupIds.has(Number(item.id)),
                );
                const normalPopups = (normalize ?? []).filter(
                    item => !guidePopupIds.has(Number(item.id)),
                );
                // 在 showPopup 之前同步注册所有引导（弹窗型 + 当时已就绪的组件型），
                // 保证 guideBlocking 在 showPopup 出队判断时已为 true，避免弹窗抢跑
                registerGuidesFromData({ ctx: guideContextRef.current, popupItems: guidePopups });
                if (normalPopups.length > 0) {
                    showPopup(normalPopups);
                }
            }
            if (res.validate && res.data?.data?.toastInfo?.text) {
                showParsedTextToast(
                    res.data.data.toastInfo.text,
                    () => {
                        refreshBasicInfo();
                        refreshTask();
                    },
                    res.data.data.toastInfo.landingRefresh,
                    refreshBasicInfo,
                );
            }
            if (
                res.validate &&
                isNotNil(res.data?.data) &&
                res.data?.data?.inpushList?.length > 0
            ) {
                showInPushWithReport(res.data?.data?.inpushList);
            }
        },
        [
            clearSpecifiedTasksRefreshIdSet,
            fetchPopup,
            showPopup,
            showParsedTextToast,
            refreshBasicInfo,
            refreshTask,
            showInPushWithReport,
            // accountRollbackPopupRef 是稳定的 ref 对象，不需要放在依赖数组中
            // eslint-disable-next-line react-hooks/exhaustive-deps
        ],
    );

    const refreshPopupWithLoading = useCallback(
        async (task: UnionMatrixDailyTask) => {
            const { refreshPopupTimeout = 0, refreshPopupShowLoading } = task?.extParams || {};
            if (refreshPopupShowLoading) {
                // 显示 loading
                setLoading(true);
            }

            // 等待refreshPopupTimeout秒
            await sleep(refreshPopupTimeout);

            await refreshPopup();
            if (refreshPopupShowLoading) {
                setLoading(false);
            }
        },
        [setLoading, refreshPopup],
    );

    const refreshPollingTask = useCallback(
        (taskIds: TaskByIdsRequestParams, task: UnionMatrixDailyTask) => {
            const {
                taskId,
                extParams: {
                    refreshInterval,
                    refreshTimes,
                    refreshTaskListWhenSuccess = false,
                    refreshBasicWhenSuccess = true,
                    refreshPopupWhenSuccess = false,
                },
            } = task;

            // 记录轮询刷新触发日志
            logRefreshPolling(taskId, {
                refreshInterval,
                refreshTimes,
            });

            // 取消上一次轮询
            cancelLastPolling(taskId);

            // 轮询逻辑
            const { cancel } = createPolling({
                interval: refreshInterval,
                times: refreshTimes,
                async fetcher() {
                    const res = await fetchTaskByIds(taskIds);
                    return res;
                },
                callback(res) {
                    if (res.validate) {
                        if (!res.data?.data) {
                            return false;
                        }
                        onTasksUpdateByIds(res.data?.data, rootTag);
                        updateTaskCardMap(res.data?.data.cardTaskView);
                        resetRefresh();
                        const currentTask = getTaskById(
                            res.data?.data?.dailyTaskView?.unionMatrixDailyTasks,
                            taskId,
                        );
                        // 任务状态改变，刷新金币数，取消轮询
                        if (isTaskStatusChange(task, currentTask)) {
                            // 记录任务状态变化日志
                            logTaskStatusRefresh(taskId, {
                                oldStatus: task.taskStatus,
                                newStatus: currentTask?.taskStatus,
                                oldTakeStatus: task.takeStatus,
                                newTakeStatus: currentTask?.takeStatus,
                            });
                            refreshBasicWhenSuccess && refreshBasicInfo();
                            refreshTaskListWhenSuccess && refreshTask();
                            refreshPopupWhenSuccess && refreshPopupWithLoading(task);
                            return true;
                        }
                        return false;
                    }
                    return false;
                },
                endCallback() {
                    // 轮询结束时的清理逻辑
                    removePollTask(taskId);
                    removePollingCancelFn(taskId);
                },
            });

            // 记录 cancel
            addPollTask(taskId);
            addPollingCancelFn(taskId, cancel);
        },
        [
            cancelLastPolling,
            addPollTask,
            addPollingCancelFn,
            fetchTaskByIds,
            onTasksUpdateByIds,
            rootTag,
            updateTaskCardMap,
            resetRefresh,
            refreshBasicInfo,
            refreshTask,
            refreshPopupWithLoading,
            removePollTask,
            removePollingCancelFn,
        ],
    );

    // 宝箱挂件信息
    const refreshTreasureBox = useCallback(async () => {
        // 预渲染期间 mfe/plus request 被拦截返回 { validate: true, data: {}, raw: { data: {} } }：
        // - res.validate === true，所以 while (!res.validate) 重试循环不会执行；
        // - 但 res.data?.data 是 undefined，isNotNil 判定失败，
        if (isPreRendering()) return undefined;
        const requestTreasureBox = () =>
            request<TreasureBoxData>({
                method: 'GET',
                url: TREASURE_BOX_URL,
                params: {
                    source,
                },
            });

        const maxRetry = 2; // 首次请求失败后最多重试次数
        let res = await requestTreasureBox();

        // 接口失败，总共最多请求 1 + maxRetry 次，每次间隔1秒
        let retryCount = 0;
        while (!res.validate && retryCount < maxRetry) {
            retryCount++;
            webLogger.radarEvent({
                name: `[宝箱未展示] info接口失败，第${retryCount}次重试`,
                extra_info: JSON.stringify(res.raw?.data),
            });
            await sleep(1000);
            res = await requestTreasureBox();
        }

        if (res.validate && isNotNil(res.data?.data)) {
            webLogger.radarEvent({
                name: '[宝箱处理中] info接口调用成功',
                extra_info: JSON.stringify(res.data),
            });
            onTreasureBoxDataLoaded(res.data.data);
            if (!isNotNil(res.data?.data?.status)) {
                webLogger.radarEvent({
                    name: '[宝箱未展示] 原因: 宝箱接口status为空',
                    extra_info: JSON.stringify(res.data),
                });
            }
            if (res.data?.data?.hideForQuite) {
                webLogger.radarEvent({
                    name: '[宝箱未展示] 原因: 反转实验命中时隐藏宝箱',
                    extra_info: JSON.stringify(res.data),
                });
            }
            return res.data.data;
        }

        webLogger.radarEvent({
            name: '[宝箱未展示] 原因: 宝箱接口请求失败',
            extra_info: JSON.stringify(res.raw?.data),
        });

        return undefined;
    }, [request, source, onTreasureBoxDataLoaded, webLogger]);

    /**
     * TODO: 主站推全后可删除
     * forcePopupBackToEarnPageFalse 看广告回来后需要强制改为false（对齐H5逻辑）
     */
    const getPopupParams = useCallback(() => {
        const popupParams: PopupParams = {};

        const { refreshSceneType } = useRefreshSceneStore.getState();
        popupParams.refreshType = refreshSceneType as string;

        /**
         * 命中刷新广告引流弹窗时机实验
         * 特定任务二级页面返回赚钱页，刷新广告引流弹窗任务白名单
         */
        if (enableNebulaEarnPageCanRefreshPopup && specifiedTasksRefreshIdSetSize > 0) {
            popupParams.refreshType = RefreshType.WHITE_TASK_LIST_PAGE_BACK;
        }
        if (!isKwai) {
            return popupParams;
        }

        return {
            ...popupParams,
            ...(forcePopupBackToEarnPageFalse && lastBackToEarnPageForPopupApi !== true
                ? { backToEarnPage: false }
                : {}),
        };
    }, [
        enableNebulaEarnPageCanRefreshPopup,
        forcePopupBackToEarnPageFalse,
        lastBackToEarnPageForPopupApi,
        specifiedTasksRefreshIdSetSize,
    ]);

    // 刷新前
    const preRefresh = useCallback(
        (refreshType?: TaskRefreshType) => {
            // 命中刷新广告引流弹窗时机实验
            if (enableNebulaEarnPageCanRefreshPopup && specifiedTasksRefreshIdSetSize > 0) {
                // 如果之前会刷新popup，就不需要再刷新弹窗
                if (SpecialRefreshPopup[refreshType || TaskRefreshType.ALL]) {
                    const popupParams = getPopupParams();
                    refreshPopup(popupParams);
                    return true;
                }
            }
            return false;
        },
        [
            enableNebulaEarnPageCanRefreshPopup,
            getPopupParams,
            refreshPopup,
            specifiedTasksRefreshIdSetSize,
        ],
    );

    // 不传默认刷新全部
    const refresh = useCallback(
        async (
            refreshType = TaskRefreshType.ALL,
            taskIds?: TaskByIdsRequestParams,
            currentTask?: UnionMatrixDailyTask,
            refreshScene?: RefreshType,
        ) => {
            logP2({
                logType: 'STEP',
                eventName: 'refreshing...',
                modelId: 'task',
                extra: {
                    refreshType,
                },
            });

            // 记录手动刷新日志（非轮询刷新）
            if (refreshType !== TaskRefreshType.POLLING_TASK) {
                logRefreshManual(refreshType, {
                    refreshScene,
                    taskId: currentTask?.taskId,
                });
            }

            resetRefresh();

            const hasRefreshedPopupInPreRefresh = preRefresh(refreshType);

            if (refreshType === TaskRefreshType.NONE) {
                // 不执行任何刷新，由任务自身在回调中刷新
                return;
            }
            if (refreshType === TaskRefreshType.ALL) {
                // 等待300ms再刷新
                await sleep(300);
                // 延迟捕获 popupParams：切换底导时 reentry effect 先覆盖 REENTRY，
                // selectTaskTab（krn_task_tab_changed）后置 task_select，此处捕获能读到最新值
                // （对齐 H5 reload(TASK_SELECT)），避免 popup 请求带 reentry
                const popupParams: PopupParams | undefined = getPopupParams();
                Promise.all([
                    refreshBasicInfo(),
                    refreshTask(false),
                    refreshTreasureBox(),
                    refreshPopup(popupParams),
                ]);
            }
            if (refreshType === TaskRefreshType.BASIC_INFO) {
                refreshBasicInfo();
            }
            if (refreshType === TaskRefreshType.BASIC_INFO_WITH_ALL_TASKS) {
                refreshBasicInfo();
                refreshTask();
                // 主站二级页回显需刷新 popup与H5同步；极速版保持原有行为。
                if (isKwai && !hasRefreshedPopupInPreRefresh) {
                    refreshPopup(getPopupParams());
                }
            }
            if (refreshType === TaskRefreshType.BASIC_INFO_WITH_SINGLE_TASK) {
                if (taskIds && currentTask) {
                    refreshPollingTask(taskIds, {
                        ...currentTask,
                        extParams: {
                            ...(currentTask.extParams ?? {}),
                            refreshInterval: 1000,
                            refreshTimes: 1,
                        },
                    });
                }
            }
            if (refreshType === TaskRefreshType.POLLING_TASK) {
                if (taskIds && currentTask) {
                    refreshPollingTask(taskIds, currentTask);
                }
            }
        },
        [
            resetRefresh,
            preRefresh,
            getPopupParams,
            refreshBasicInfo,
            refreshTask,
            refreshTreasureBox,
            refreshPopup,
            refreshPollingTask,
        ],
    );
    const refreshSingleTaskAfterCountDown = useCallback(
        async (task: UnionMatrixDailyTask) => {
            if (task.taskId === TaskId.AD_PLAY_COIN) {
                refreshSingleTask({ dailyTaskIds: [task.taskId], cardTaskIds: [] });
                return;
            }
            // 其他任务倒计时结束后，刷新 basicInfo + 全量任务，确保冷却态结束后任务列表及时更新
            refresh(TaskRefreshType.BASIC_INFO_WITH_ALL_TASKS);
        },
        [refreshSingleTask, refresh],
    );

    return {
        refreshBasicInfo,
        refreshTask,
        refreshLifecycle,
        refreshSingleTask,
        refreshPopup,
        refreshTreasureBox,
        refresh,
        refreshPollingTask,
        refreshSingleTaskAfterCountDown,
        pxInitialPropsRef,
    };
};

export const useRefresh = () => {
    const actions = useRefreshStoreActions();
    return useRefreshWithStoreActions(actions);
};
