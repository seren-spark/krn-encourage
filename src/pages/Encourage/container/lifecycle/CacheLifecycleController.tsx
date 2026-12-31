import { type FC, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import eventBus from '@kds/react-native-eventbus';
import { type AppInitialProps, useWebLogger } from '@mfe/plus';
import { injectPreRenderCache } from '@/pages/Encourage/container/dataCache/pageDataCache';
import { useAutoSaveCache } from '@/pages/Encourage/container/dataCache/useAutoSaveCache';
import { PvEntryScene, normalizePreMounted } from '@/pages/Encourage/container/entry/entryChecks';
import { useIsTimerColdStart } from '@/pages/Encourage/container/entry/hooks';
import {
    clearCachePageLifecycle,
    closeCacheBusinessPV,
    configureCachePageLifecycle,
    getCacheBusinessPVTraceId,
    markCacheBusinessPVEntered,
    updateCachePageLifecycle,
} from '@/pages/Encourage/container/lifecycle/cachePageLifecycle';
import { setCurrentPageVisible } from '@/pages/Encourage/container/lifecycle/pageVisibility';
import {
    initPvTraceLogger,
    reportPvTraceCheckpoint,
    resetPvTraceLogger,
} from '@/pages/Encourage/container/observability/pvTraceLogger';
import {
    PxStageSourceType,
    PxStageTriggerType,
    armDeferredKrnRealShowRetry,
    beginPxStageTrigger,
    getCancelReportScope,
    getPxStagePageState,
    reportPxStage,
    resetPxStagePageState,
    tryReportKrnRealShow,
} from '@/pages/Encourage/container/observability/pxStageLog';
import {
    beginPreRender,
    clearPreRenderState,
    consumePreRenderPVHold,
    earlyInitPreRenderRequestCancel,
    endPreRender,
    getPreRenderBeginTs,
} from '@/pages/Encourage/container/preRender/state';
import {
    cleanupGlobalSingletons,
    resetGlobalSingletons,
} from '@/pages/Encourage/container/revival/reset/globalSingletons';
import { markCachePageHideCancelReported } from '@/pages/Encourage/hooks/usePageRefresh';
import { type PagePerformanceShowRef } from '@/pages/Encourage/hooks/usePerfEvent';
import { useRefresh } from '@/pages/Encourage/hooks/useRefresh';
import {
    useAnimatedImagePlaybackController,
    usePageStore,
    usePollingStore,
    usePopupStore,
    useSyncAnimatedImageVisibility,
    useTaskCardStore,
    useTaskStore,
} from '@/pages/Encourage/store';
import { useLoginStore } from '@/pages/Encourage/store/login';
import { DataSourcePhase } from '@/pages/Encourage/store/pageStore';
import { RefreshSceneType, useRefreshSceneStore } from '@/pages/Encourage/store/refreshSceneStore';
import { KrnAppState, type PreRenderProps } from '@/pages/Encourage/types';
import { useResetAllStores } from '@/pages/Encourage/container/revival/reset/useResetAllStores';
import { type ReviveController } from '@/pages/Encourage/container/revival/react/epoch';
import { invokeBridge } from '@/utils/invokeBridge';
import { isAndroid } from '@/utils/is';
import { logP0, logP2 } from '@/utils/krn-recovery-logger/core/logger';
import { PVType, useSendLog } from '@/utils/useLog';

type LoadingWrapperProps = AppInitialProps & PreRenderProps;
type CachePageStateEvent = {
    earnPageFunnel?: unknown;
    appState: string;
    clientPageIdentifier: string;
    pxBizId?: string;
};

/** 回传监听器收到的 Native 缓存 SHOW；Native 负责校验快照并生成埋点 eventId。 */
const reportEarnPageShowReceived = (
    value: unknown,
    reason?: 'identifier_mismatch' | 'already_visible',
) => {
    if (!isAndroid || !value || typeof value !== 'object' || Array.isArray(value)) return;
    const context = value as Record<string, unknown>;
    if (typeof context.traceId !== 'string' || typeof context.pageInstanceId !== 'string') return;
    try {
        void invokeBridge('growth.pxStageLogEvent', {
            parameters: {
                ...context,
                bizType: 'UGEPage',
                stage: 'FunnelV2FrontendReceive',
                outcome: 'received',
                triggerType: 'cache_show',
                ...(reason ? { reason } : {}),
            },
        } as any).catch(() => {});
    } catch {
        // 观测异常不影响 SHOW 业务流程。
    }
};

type CacheLifecycleControllerProps = LoadingWrapperProps & {
    onPageShowRef: PagePerformanceShowRef;
    reviveController: ReviveController;
};
/** 缓存生命周期壳层：Provider 外处理 SHOW/HIDE，Provider 内由 V2 代际复位业务 Hook。 */
const CacheLifecycleController: FC<CacheLifecycleControllerProps> = ({
    onPageShowRef,
    reviveController,
    ...props
}) => {
    const resetAllStores = useResetAllStores();
    // preMounted 只在首次挂载读取一次并冻结：后续 props 变化（一般来说不会）不再影响判定
    const preMountedRef = useRef(normalizePreMounted(props.preMounted));
    useAnimatedImagePlaybackController();
    const syncAnimatedImageVisibility = useSyncAnimatedImageVisibility();

    // 注入 PV 链路观测埋点发送函数：useWebLogger().sendImmediately 无业务门控，
    // 观测埋点必须绕过 isPreRendering / pageVisible 门，否则拦截观测本身会被拦截。
    // 同时带上实例标识（clientPageIdentifier / preMounted），每个观测点自动携带，多实例可归属。
    const { sendImmediately: pvTraceSend } = useWebLogger();
    useEffect(() => {
        initPvTraceLogger(
            (action, params) =>
                pvTraceSend('CLICK', { action, params, type: 'BACKGROUND_TASK_EVENT' }),
            {
                clientPageIdentifier: props.clientPageIdentifier,
                preMounted: preMountedRef.current,
            },
        );
        return () => resetPvTraceLogger();
    }, [pvTraceSend]); // eslint-disable-line react-hooks/exhaustive-deps

    /** 页面 SHOW/HIDE 幂等守卫：预渲染实例挂载后从未真正可见，初值为 !preMounted */
    const cachePageVisibleRef = useRef(!preMountedRef.current);
    /** 预渲染后是否展示出来了，SHOW 是否已被消费；非预渲染实例初值即为 true */
    const preRenderConsumedRef = useRef(!preMountedRef.current);

    const setPreRendering = usePageStore(state => state.setPreRendering);
    const basicInfo = usePageStore(state => state.data);
    const tasks = useTaskStore(state => state.tasks);
    const basicInfoRef = useRef(basicInfo);
    basicInfoRef.current = basicInfo;
    const tasksRef = useRef(tasks);
    tasksRef.current = tasks;
    const setCacheReviving = usePageStore(state => state.setCacheReviving);
    // 订阅预渲染状态：PRE_RENDER_END 的 setPreRendering(false) 触发本组件重渲染，
    // 驱动 useSinglePage 重新检查 pvConfig.params，框架自动补发被拦的 auto ENTER
    // const isPreRendering = usePageStore(state => state.isPreRendering);
    // void isPreRendering;
    // 预渲染结束后订阅 basicInfo/tasks 变化，debounce 写入磁盘缓存
    useAutoSaveCache();
    const cancelAllPolling = usePollingStore(state => state.cancelAllPolling);
    const removeAllPopup = usePopupStore(state => state.removeAllPopup);
    const setPageVisible = usePopupStore(state => state.setPageVisible);
    // 缓存 SHOW 的配套 AppState 会被过滤，必须在这里同步页面可见性。
    // 动图模块复用同一权威时序，不重复订阅 krnCachePageState。
    const syncPageVisible = useCallback(
        (visible: boolean) => {
            setCurrentPageVisible(visible);
            setPageVisible(visible);
            syncAnimatedImageVisibility(visible);
        },
        [setPageVisible, syncAnimatedImageVisibility],
    );
    const flatListRef = usePageStore(state => state.flatListRef);

    // 以下 ref 镜像：事件回调不随重渲染更新闭包，执行时需读到最新引用
    const latestFlatListRef = useRef(flatListRef);
    latestFlatListRef.current = flatListRef;
    const { refreshLifecycle, pxInitialPropsRef } = useRefresh();
    const refreshLifecycleRef = useRef(refreshLifecycle);
    refreshLifecycleRef.current = refreshLifecycle;
    // 缓存写入 action（避免事件回调闭包读到旧引用）
    const onBasicInfoDataLoaded = usePageStore(state => state.onBasicInfoDataLoaded);
    const onTaskDataLoaded = useTaskStore(state => state.onTaskDataLoaded);
    const onTaskCardDataLoaded = useTaskCardStore(state => state.onTaskCardDataLoaded);
    // 数据来源标记 setter：缓存注入时置 'cache'，真实接口回写时置 'real'
    const setBasicInfoDataSource = usePageStore(state => state.setBasicInfoDataSource);
    const setTaskDataSource = usePageStore(state => state.setTaskDataSource);
    const setCardDataSource = useTaskCardStore(state => state.setCardDataSource);
    // timer 冷启动：磁盘比接口慢的边界判断——用 ref 追踪最新 dataSource，
    // 供 useLayoutEffect 内的异步闭包在 await 后读到最新值（闭包不捕获后续 state 变化）。
    const basicInfoDataSourceRef = useRef<DataSourcePhase>(DataSourcePhase.NONE);
    const taskDataSourceRef = useRef<DataSourcePhase>(DataSourcePhase.NONE);
    basicInfoDataSourceRef.current = usePageStore(
        state => state.basicInfoDataSource,
    ) as DataSourcePhase;
    taskDataSourceRef.current = usePageStore(state => state.taskDataSource) as DataSourcePhase;
    pxInitialPropsRef.current = props;
    const { clientPageIdentifier } = props;
    const isLoggedIn = useLoginStore(state => state.isLoggedIn);
    const { sendPV } = useSendLog();
    const sendPVRef = useRef(sendPV);
    sendPVRef.current = sendPV;
    const isLoggedInRef = useRef(isLoggedIn);
    isLoggedInRef.current = isLoggedIn;
    const sourceRef = useRef(props.source);
    sourceRef.current = props.source;
    const isTimerColdStart = useIsTimerColdStart();

    // 预渲染态初始化：提前拦截请求 + 置位预渲染态 + 缓存注入，全部在 useLayoutEffect 阶段完成，
    // 保证子组件 useEffect 执行前 isPreRendering() 为 true（拦住 sendShow/sendPerfLog）且 source 已置 'cache'、
    // 缓存注入已发起，消除「缓存数据已渲染但 source 仍为 none」的中间帧（曝光抢跑根因）。
    // async 注入为非阻塞发起，不延迟 layout effect 返回，不阻塞首帧绘制。
    useLayoutEffect(() => {
        const isPreMounted = preMountedRef.current;
        if (isPreMounted && clientPageIdentifier) {
            earlyInitPreRenderRequestCancel();
            beginPreRender(String(clientPageIdentifier));
            setPreRendering(true);
            syncPageVisible(false);
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    phase: 'PRE_RENDER_START',
                    preMounted: true,
                    clientPageIdentifier,
                    rootTag: props.rootTag,
                    message: '预渲染实例挂载，进入预渲染态',
                },
            });
            // 先标记缓存帧，再开始注入。injectPreRenderCache 会通过回调写 store，
            // 若等 Promise resolve 后再标记，会出现缓存数据已渲染但 source 仍为 'none' 的中间帧，
            // 导致曝光 effect 抢先上报。
            setBasicInfoDataSource(DataSourcePhase.CACHE);
            setTaskDataSource(DataSourcePhase.CACHE);
            setCardDataSource(DataSourcePhase.CACHE);
            void (async () => {
                await injectPreRenderCache({
                    onBasicInfoDataLoaded,
                    onTaskDataLoaded,
                    onTaskCardDataLoaded,
                    clientPageIdentifier: String(clientPageIdentifier),
                });
            })();
        } else if (isPreMounted) {
            // 预渲染直接结束（preMounted 缺 clientPageIdentifier 的降级路径）
            preRenderConsumedRef.current = true;
            // 降级也要放行 auto ENTER，否则会一直拦住永远发不出
            consumePreRenderPVHold();
            syncPageVisible(true);
            logP0({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    phase: 'PRE_RENDER_DEGRADED',
                    preMounted: true,
                    message: 'preMounted 缺少 clientPageIdentifier，降级为非预渲染实例',
                },
            });
        } else if (isTimerColdStart) {
            // timer 挂件冷启动（无预渲染容器）：先展示磁盘缓存，真实接口谁先返回谁先写 store
            // （与预渲染/复活链路解耦提交同一方向）。
            // 不拦截 useSinglePage 请求，不开启预渲染门禁；
            // usePageState 返回的 loading = useSinglePage.loading && !state.data?.data，
            // injectPreRenderCache 把 basicInfo 写入 store 后 state.data?.data 有值，loading 自动变 false。
            syncPageVisible(true);
            setBasicInfoDataSource(DataSourcePhase.CACHE);
            setTaskDataSource(DataSourcePhase.CACHE);
            setCardDataSource(DataSourcePhase.CACHE);
            void (async () => {
                // 按路防覆盖守卫：某路 marker 已翻 'real' 说明该路真实数据已写 store，
                // 跳过该路缓存注入，避免磁盘读慢于接口时旧缓存覆盖真实接口数据。
                // task 与大卡同信封同批回写（setCardDataSource('real') 与 tasks store 写入同步），共用 task marker。
                const logInjectSkipped = (route: 'basicInfo' | 'tasks') => {
                    logP2({
                        logType: 'LIFECYCLE',
                        eventName: 'GrowthCenterTask',
                        modelId: 'lifecycle',
                        extra: {
                            phase: 'TIMER_CACHE_INJECT_ROUTE_SKIPPED',
                            route,
                            message: 'timer 缓存注入跳过该路：真实数据已先回写 store',
                        },
                    });
                };
                const hit = await injectPreRenderCache({
                    onBasicInfoDataLoaded(data) {
                        if (basicInfoDataSourceRef.current === DataSourcePhase.REAL) {
                            logInjectSkipped('basicInfo');
                            return;
                        }
                        onBasicInfoDataLoaded(data);
                    },
                    onTaskDataLoaded(data) {
                        if (taskDataSourceRef.current === DataSourcePhase.REAL) {
                            logInjectSkipped('tasks');
                            return;
                        }
                        onTaskDataLoaded(data);
                    },
                    onTaskCardDataLoaded(data) {
                        // 大卡随 tasks 信封注入，真实 tasks 已落定时一并跳过
                        if (taskDataSourceRef.current === DataSourcePhase.REAL) return;
                        onTaskCardDataLoaded(data);
                    },
                });
                if (!hit) {
                    // 磁盘未命中（无缓存）：仍为 'cache' 的路重置 'none'，
                    // 避免守卫（倒计时/曝光等）因 'cache' 标记卡住等待永不到来的 'real'；
                    // 真实数据已落定的路 marker 已是 'real'，不能重置，否则干扰已上屏的真实数据标记。
                    if (basicInfoDataSourceRef.current !== DataSourcePhase.REAL) {
                        setBasicInfoDataSource(DataSourcePhase.NONE);
                    }
                    if (taskDataSourceRef.current !== DataSourcePhase.REAL) {
                        setTaskDataSource(DataSourcePhase.NONE);
                        setCardDataSource(DataSourcePhase.NONE);
                    }
                }
            })();
        } else {
            syncPageVisible(true);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        // page_create 只初始化 trigger 和页面有效渲染状态；预渲染期间仍保持 pageVisible=false。
        resetPxStagePageState();
        beginPxStageTrigger(PxStageTriggerType.PAGE_CREATE, props);

        // 只有缓存容器页面（initialProps 带 clientPageIdentifier）才接管生命周期状态机；
        // 普通首次冷启动等场景不受影响
        configureCachePageLifecycle(Boolean(clientPageIdentifier));

        /**
         * 预渲染实例首次上屏（挂载后的首个 show）：释放预渲染态，并按容器复活语义刷新真实数据。
         * 首次上屏仍使用 mounted_to_visible trigger，不设置 cache_revival 专用 PX 刷新标记。
         */
        const handlePreRenderFirstShow = async (event: CachePageStateEvent) => {
            const { clientPageIdentifier: eventPageId, pxBizId: eventPxBizId } = event;
            reportPvTraceCheckpoint('PRE_RENDER_FIRST_SHOW_ENTERED', {
                event_page_id: eventPageId,
            });
            const mountedToVisiblePxProps = {
                ...pxInitialPropsRef.current,
                pxBizId: eventPxBizId ?? pxInitialPropsRef.current.pxBizId,
            };
            const preRenderFinished =
                getPxStagePageState().validRenderMask === 3 ? (1 as const) : (0 as const);
            // 预渲染设置为完成
            preRenderConsumedRef.current = true;
            // 页面是否可见，设置为可见
            cachePageVisibleRef.current = true;
            // 记录预渲染时机
            const preRenderBeginTs = getPreRenderBeginTs();
            const flipped = endPreRender();
            // 性能 duration 基准换成真实上屏时刻，
            // 不然会从后台预加载创建时刻算起
            onPageShowRef.current?.('pre_render_first_show');
            // 放行 auto ENTER：setPreRendering(false) 触发重渲染，
            // 框架在下次渲染自动补发（不用手动 sendPV，行为与冷启动一致）
            consumePreRenderPVHold();
            syncPageVisible(true);
            beginPxStageTrigger(PxStageTriggerType.MOUNTED_TO_VISIBLE, mountedToVisiblePxProps);
            setPreRendering(false);
            // 保留预渲染缓存已经完成的 BASIC/TASKS 有效渲染：缓存有效时立即上报，
            // 未完成有效渲染时立即尝试失败，并由后续真实渲染入口统一兜底一次。
            armDeferredKrnRealShowRetry(preRenderFinished);
            void tryReportKrnRealShow(mountedToVisiblePxProps, true, preRenderFinished);
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    event: 'SHOW',
                    phase: 'PRE_RENDER_END',
                    flipped,
                    durationMs: preRenderBeginTs ? Date.now() - preRenderBeginTs : null,
                    clientPageIdentifier,
                    eventPageId,
                    pxBizId: mountedToVisiblePxProps.pxBizId,
                    message: '预渲染结束，页面首次真实上屏',
                },
            });
            // 与容器复活保持一致：清理与代际推进收在 revive 里，保证重跑的 effect 读到已清理的 store。
            // 宝箱数据刷新由 TreasureBoxInitializer 的 effect 承接（重跑即真实请求）。
            const firstShowRevival = reviveController.revive(() => {
                resetAllStores();
                // taskCardStore 随 resetAllStores 把 cardDataSource 清成 'none'；此刻展示的仍是
                // 预渲染注入的缓存帧，补回 'cache' 与未重置的 pageStore 两个 source 保持一致，
                // 由紧随的真实 task 请求回写 'real' 放行曝光
                setCardDataSource('cache');
                syncPageVisible(true);
                resetGlobalSingletons();
                useRefreshSceneStore.getState().setRefreshSceneType(RefreshSceneType.INIT);
            });
            if (firstShowRevival === 'merged') {
                // 上一轮复活拆解未收尾，本轮不推进代际；回调已按本轮写入，effect 由在途的挂载代重跑。
                reportPvTraceCheckpoint('REVIVAL_MERGED_INTO_TEARDOWN', {
                    event_page_id: eventPageId,
                    entry: 'pre_render_first_show',
                });
            }
            // 缓存容器 HIDE 后结果丢弃不写 store，预渲染首屏与容器复活链路行为一致。
            void refreshLifecycleRef.current().catch(error => {
                logP2({
                    logType: 'NETWORK',
                    eventName: 'first_show_refresh_error',
                    modelId: 'page',
                    extra: {
                        message: '首次上屏统一刷新失败',
                        error: error instanceof Error ? error.message : String(error),
                    },
                });
            });
            // ENTER 由上方 consumePreRenderPVHold 放行后框架自动补发；真实数据由上方刷新请求回写 store。
        };

        /** 缓存页隐藏（HIDE）：停轮询、收弹窗、关业务 PV，等待下次复活 */
        const handleCachePageHide = (event: CachePageStateEvent) => {
            const { clientPageIdentifier: eventPageId } = event;
            reportPvTraceCheckpoint('HIDE_ENTERED', {
                event_page_id: eventPageId,
            });
            // 状态机必须全程同步：守卫翻转与收尾清理一次执行完，不给事件交错留挂起点。
            // Cancel PX 上报对时序无要求；若放主流程 await（跨 bridge 几十~几百毫秒），
            // 窗口内到达的 SHOW 复活事件会读到过期的 visible=true 被 SHOW 守卫吞掉，
            // 容器已复活而 RN 侧停在隐藏态（ENTER PV 丢失、复活刷新/子树重建不触发），
            // 故抽成 fire-and-forget。
            cachePageVisibleRef.current = false;
            updateCachePageLifecycle(KrnAppState.HIDE);
            // didReportCancel 去重标记在异步尾巴里写：要求「上报成功且仍处于隐藏态」。
            // 后一条件防复活后补写——复活链路 prepareCachePageRevival 已把标记复位，
            // 迟到补写会错误吞掉新一轮 AppState hide/background 的 Cancel。
            const cancelScope = getCancelReportScope();
            const cancelReportPromise = reportPxStage(
                PxStageSourceType.CANCEL,
                pxInitialPropsRef.current,
                {
                    reason: 'cache_hide',
                },
            );
            cancelReportPromise
                .then(didReportCancel => {
                    if (
                        didReportCancel &&
                        cancelScope === getCancelReportScope() &&
                        !cachePageVisibleRef.current
                    ) {
                        markCachePageHideCancelReported();
                    }
                })
                .catch(() => {
                    // Cancel 上报异常不影响缓存页隐藏主流程
                });
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    event: 'HIDE',
                    clientPageIdentifier,
                    eventPageId,
                    cachePVTraceId: getCacheBusinessPVTraceId(),
                    message: '缓存页进入隐藏状态',
                },
            });
            closeCacheBusinessPV();
            cancelAllPolling();
            removeAllPopup();
            syncPageVisible(false);
            // 隐藏时回滚到顶部，下次复活从首屏开始
            latestFlatListRef.current.current?.scrollToOffset({
                offset: 0,
                animated: false,
            });
        };

        /** 容器复活（SHOW）：重置数据、补发 ENTER、重新请求、广播复活代际（宝箱宿主保活） */
        const handleCacheRevivalShow = async (event: CachePageStateEvent) => {
            const { clientPageIdentifier: eventPageId, pxBizId: eventPxBizId } = event;
            reportPvTraceCheckpoint('SHOW_REVIVAL_ENTERED', {
                event_page_id: eventPageId,
                pxbiz_id: eventPxBizId,
            });
            cachePageVisibleRef.current = true;
            updateCachePageLifecycle(KrnAppState.SHOW);
            // 退出时首页会恢复自己的状态栏样式，缓存重进需要按赚钱页首屏重新设置
            if (isAndroid) {
                try {
                    void invokeBridge('ui.setStatusBarStyle', {
                        style: isLoggedInRef.current ? 0 : 1,
                    });
                } catch (e) {
                    console.log(e);
                }
            }
            // 性能 duration 基准换成复活的 SHOW 时刻，
            // 不然会从原实例创建时刻算起，把页面隐藏期也计入
            onPageShowRef.current?.('cache_revival_show');
            const cacheRevivalPxProps = {
                ...pxInitialPropsRef.current,
                pxBizId: eventPxBizId ?? pxInitialPropsRef.current.pxBizId,
            };
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'GrowthCenterTask',
                modelId: 'lifecycle',
                extra: {
                    event: 'SHOW',
                    clientPageIdentifier,
                    eventPageId,
                    pxBizId: cacheRevivalPxProps.pxBizId,
                    cachePVTraceId: getCacheBusinessPVTraceId(),
                    message: '缓存页进入显示状态',
                },
            });
            // cache revival 只开启独立 trigger；KrnRealShow 仍需等待有效 basic/task 渲染和当前可见。
            beginPxStageTrigger(PxStageTriggerType.CACHE_REVIVAL, cacheRevivalPxProps);
            // 本轮的清理与代际推进收在 revive 里：回调同步清理完 store / 全局单例 / dataSource
            // 标记，随后的拆解代与挂载代 effect 才重跑。
            const revival = reviveController.revive(() => {
                // 先标记旧快照非本轮数据，再允许 popupStore.$reset 恢复 visible=true，
                // 避免资产区在可见性恢复与数据来源失效之间短暂展示上轮真实金额。
                setBasicInfoDataSource('none');
                setTaskDataSource('none');
                resetAllStores({ resetTaskLoaded: true });
                // 复活场景重新进入任务 loading 判定；taskStore.$reset 保留旧 tasks 快照不变。
                syncPageVisible(true);
                if (basicInfoRef.current?.data && tasksRef.current) {
                    void tryReportKrnRealShow(cacheRevivalPxProps, true);
                }
                resetGlobalSingletons();
                setCacheReviving(true);
                // pageStore 不随 resetAllStores 重置，dataSource 保留 HIDE 前的 'real' 会让「本轮真实数据
                // 是否已回写」失真：本轮开始前已置 'none' 标记旧快照非本轮数据。资产动画以
                // basicInfoDataSource==='real' 放行（basic 提交即滚动）；useIsPreRenderReviving 以
                // !== 'real' 判定，两路都回写前不落盘缓存。
                // 缓存容器 SHOW 是一次重新上屏：不论此前是否展示过，这一轮都是本轮的首屏请求，
                // 场景必须是 init（refreshLifecycle 本身就按「首次上屏」事务执行）。
                // 用 reentry 会让 bundle 加载阶段按 init 发出的预请求在 initRequest / refreshType
                // （连带 bizParams）上比对失败；预加载实例（earning_preload 等，preMounted=false）
                // 尤其如此——它在后台挂载、用户点击才 SHOW，首个请求就是这里。
                useRefreshSceneStore.getState().setRefreshSceneType(RefreshSceneType.INIT);
                // cache 复活后由此处补发 ENTER（businessOwnsEnter 模式下框架不自动上报）
                sendPVRef.current(
                    'NEW_TASK_CENTER',
                    PVType.ENTER,
                    {
                        pv_entry_scene: PvEntryScene.CACHE_REVIVAL,
                        cache_pv_trace_id: getCacheBusinessPVTraceId(),
                        is_login: isLoggedInRef.current ? 'TRUE' : 'FALSE',
                        source: sourceRef.current || '',
                    },
                    {},
                    'cache_revival_enter',
                );
                markCacheBusinessPVEntered();
            });
            if (revival === 'merged') {
                // 上一轮复活拆解未收尾，本轮不推进代际；回调已按本轮写入，effect 由在途的挂载代重跑。
                reportPvTraceCheckpoint('REVIVAL_MERGED_INTO_TEARDOWN', {
                    event_page_id: eventPageId,
                    entry: 'cache_revival_show',
                });
            }
            // 宝箱数据刷新由 TreasureBoxInitializer 的 effect 承接
            //（treasureBoxStore.$reset 保留旧快照防闪，请求返回后覆盖）。
            void refreshLifecycleRef.current().catch(error => {
                logP2({
                    logType: 'NETWORK',
                    eventName: 'cache_revival_refresh_error',
                    modelId: 'page',
                    extra: {
                        message: '缓存复活统一刷新失败',
                        error: error instanceof Error ? error.message : String(error),
                    },
                });
            });
        };

        /**
         * krnCachePageState 事件入口：先匹配实例，再按状态分发。
         * 预渲染未消费前，首个 show 即首次真实上屏（其余事件含 hide 一律忽略）；
         * 消费后走容器复活的 show/hide 状态机。
         */
        const handleCachePageState = async (event: CachePageStateEvent) => {
            const { appState } = event;
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'handleKrnCachePageState',
                modelId: 'lifecycle',
                extra: {
                    event: 'HIDE',
                    clientPageIdentifier,
                    cachePVTraceId: getCacheBusinessPVTraceId(),
                    appState,
                    message: '缓存页收到KrnCachePageState事件',
                },
            });
            // 观测基准：本实例收到的每条容器事件（含 mismatch 的，用于多实例对账）
            reportPvTraceCheckpoint('KRNCACHE_STATE_EVENT_RECEIVED', {
                event_app_state: appState,
                event_page_id: event.clientPageIdentifier,
                is_identifier_matched: event.clientPageIdentifier === clientPageIdentifier,
            });
            const identifierMatched = event.clientPageIdentifier === clientPageIdentifier;
            if (appState === KrnAppState.SHOW) {
                reportEarnPageShowReceived(
                    event.earnPageFunnel,
                    !identifierMatched
                        ? 'identifier_mismatch'
                        : preRenderConsumedRef.current && cachePageVisibleRef.current
                          ? 'already_visible'
                          : undefined,
                );
            }
            if (!identifierMatched) {
                reportPvTraceCheckpoint('STATE_DROPPED_IDENTIFIER_MISMATCH', {
                    event_app_state: appState,
                    event_page_id: event.clientPageIdentifier,
                    own_page_id: clientPageIdentifier,
                });
                return;
            }

            if (!preRenderConsumedRef.current) {
                if (appState === KrnAppState.SHOW) {
                    await handlePreRenderFirstShow(event);
                }
                return;
            }

            if (appState === KrnAppState.HIDE) {
                if (cachePageVisibleRef.current) {
                    handleCachePageHide(event);
                } else {
                    // 重复 HIDE：上次 HIDE 后未收到过 SHOW，本条不影响状态但需观测
                    reportPvTraceCheckpoint('HIDE_DROPPED_ALREADY_HIDDEN', {
                        event_page_id: event.clientPageIdentifier,
                    });
                }
                return;
            }

            if (appState !== KrnAppState.SHOW || cachePageVisibleRef.current) {
                if (appState === KrnAppState.SHOW) {
                    // 重复 SHOW：上次 SHOW 后未收到过 HIDE，复活流程被静默跳过
                    reportPvTraceCheckpoint('SHOW_DROPPED_ALREADY_VISIBLE', {
                        event_page_id: event.clientPageIdentifier,
                    });
                }
                return;
            }
            await handleCacheRevivalShow(event);
        };

        eventBus.subscribe('krnCachePageState', handleCachePageState);
        if (props.clientPageIdentifier) {
            // 前置门观测：客户端收到此通知后才会下发 krnCachePageState 事件，
            // 若此点缺失则后续所有容器事件都不会到达（PV 全链路断点）
            reportPvTraceCheckpoint('KRN_ROOT_MOUNTED_SENT', {
                client_page_identifier: props.clientPageIdentifier,
                root_tag: props.rootTag,
                session_id: props.SessionId,
            });
            eventBus.sendEvent('growthEncourageKrnRootMounted', {
                rootTag: props.rootTag,
                clientPageIdentifier: props.clientPageIdentifier,
                sessionId: props.SessionId,
            });
        } else {
            reportPvTraceCheckpoint('KRN_ROOT_MOUNTED_SKIPPED', {
                root_tag: props.rootTag,
                reason: 'client_page_identifier_missing',
            });
        }
        return () => {
            eventBus.unSubscribe('krnCachePageState', handleCachePageState);
            clearCachePageLifecycle();
            // 实例卸载时清理预渲染状态，防止模块单例在同 JS 上下文的下个实例中残留
            clearPreRenderState();
            resetPxStagePageState();
            cleanupGlobalSingletons();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        cancelAllPolling,
        clientPageIdentifier,
        removeAllPopup,
        setCacheReviving,
        setPageVisible,
        setPreRendering,
        syncPageVisible,
    ]);

    return null;
};
export default CacheLifecycleController;
