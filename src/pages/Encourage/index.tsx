import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { type AppInitialProps } from '@mfe/plus';
import { GuideProvider } from '@/components/@pet/krn-adapt.guide-directive';
import LoadingProvider from '@/components/@pet/krn-adapt.loading/LoadingProvider';
import Loading from '@/components/loading';
import NavigationBar from '@/components/navigationBar';
import RuleNoticeBubble from '@/components/navigationBar/RuleNoticeBubble';
import NetError from '@/components/netError';
import { useTask } from '@/components/taskList/useTask';
import { ErrorCode } from '@/constants';

import { shouldUseCacheManagedWrapper } from '@/pages/Encourage/container/entry/entryChecks';
import CacheLifecycleController from '@/pages/Encourage/container/lifecycle/CacheLifecycleController';
import { isLifecycleRefreshActive } from '@/pages/Encourage/container/lifecycle/lifecycleRefreshState';
import {
    shouldShowNetworkError,
    shouldShowPageContent,
    shouldShowPageLoading,
} from '@/pages/Encourage/container/lifecycle/pageErrorVisibility';
import PagePerformanceLogic from '@/pages/Encourage/container/observability/PagePerformanceLogic';
import { shouldReportAutomaticPageCancel } from '@/pages/Encourage/container/observability/pageCancelPolicy';
import {
    PxStageSourceType,
    PxStageTriggerType,
    beginPxStageTrigger,
    getCurrentPxStageTrigger,
    reportPxStage,
} from '@/pages/Encourage/container/observability/pxStageLog';
import {
    ReviveEpochProvider,
    useReviveController,
} from '@/pages/Encourage/container/revival/react/epoch';
import { padToLength } from '@/utils/baseUtils';

import { ErrorPage } from '../../components/errorPage';
import IndexAdditionalLogic from './components/AdditionalLogic/IndexAdditionalLogic';
import { type PageListRef, TaskFocusAnchor } from './components/AdditionalLogic/TaskFocusAnchor';
import { DialogManager } from './components/dialogManager';
import DisableLoading from './components/disableLoading';

// 吸底栏及其新手引导：内容与显隐由独立接口 ladderRedPack/bottomBar 驱动
// （basicInfo 的 ladderRedPackEntry.bottomBar 不再消费；数据落在 pageStore.ladderRedPackBottomBar，
//  新手引导按该接口下发的 showGuide 在关闭进度红包弹窗后注册）
import EarnStickyBar from './components/earnStickyBar';
import EarnStickyBarGuide from './components/earnStickyBarGuide';

import { InPush } from './components/inpush';
import ModuleList from './components/moduleList';
import TreasureBox from './components/pendant/box';
import ProfitEnhanceProvider from './components/profitEnhance/effect';
import { RewardToastInPushHost } from './components/rewardToastInPush';
import { CustomExecutorProvider } from './components/tasks/customExecutor/CustomExecutorContext';
import { useCustomExecutors } from './components/tasks/customExecutor/useCustomExecutors';
import { MigrateGuides } from './components/unifyGuide/MigrateGuides';
import { TASK_GUIDE_PREFIX } from './hooks/handGuide/useNoOperationHandGuide';
import { useEarningSessionLifecycle } from './hooks/useEarningSession';
import { useSyncGuideBlockingToPopup } from './hooks/useGuideQueue';
import useLogin from './hooks/useLogin';

import usePageState from './hooks/usePageState';
import { type PagePerformanceShowRef } from './hooks/usePerfEvent';

import { useRefresh } from './hooks/useRefresh';
import { useDspCompletionTimer } from './hooks/useTaskReport';
import {
    useAnimatedImagePlaybackController,
    useGuideStore,
    usePageStore,
    usePopupStore,
} from './store';
import { useHandGuideStore } from './store/handGuide';
import { useLoginStore } from './store/login';

import { useStyles } from './styles';
import { type PreRenderProps } from './types';

type PageStateProps = ReturnType<typeof usePageState>;

type EncouragePageProps = AppInitialProps & PageStateProps & PreRenderProps;

const EncouragePageBase = (props: EncouragePageProps) => {
    // 页面级会话由 LoadingWrapperInner 的 useEarningSessionLifecycle 管理（Provider 之上，复活不轮换）。
    useDspCompletionTimer();
    const { loggedOutRefresh, login, enableHalfScreenLogin } = useLogin();
    const isLoggedIn = useLoginStore(state => state.isLoggedIn);
    const isDefaultUnLogin = useLoginStore(state => state.isDefaultUnLogin);
    const { focusTaskId: rawFocusTaskId, focusAndHighlightTaskId, rootTag } = props;
    const focusTaskId = rawFocusTaskId ?? focusAndHighlightTaskId;
    const styles = useStyles();
    const { loading, hasError, refresh, errorInfo, hasContent } = props;
    const { refresh: refreshAll, refreshTask, refreshTreasureBox } = useRefresh();
    // 在根组件实例化自定义执行器和任务执行器
    const doTaskRef = useRef<any>(null);
    const executeCustomActionRef = useRef<any>(null);
    const { executeCustomAction: _executeCustomAction, customExecutors } = useCustomExecutors(
        () => doTaskRef.current,
    );
    const { doTask: _doTask } = useTask({ customExecutors });
    doTaskRef.current = _doTask;
    executeCustomActionRef.current = _executeCustomAction;

    const executeCustomAction = useCallback(
        (...args: Parameters<typeof _executeCustomAction>) =>
            executeCustomActionRef.current(...args),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    );

    const doTask = useCallback(
        (...args: Parameters<typeof _doTask>) => doTaskRef.current(...args),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    );

    const setGuideStatus = useGuideStore(state => state.setGuideStatus);

    // 将统一引导队列 guideQueueStore 的 guideBlocking 同步写入 popupStore，
    // 使 noMask / showPopup / hidePopup 等能感知全屏引导阻塞状态（替代旧的 videoProgressGuideShowing / ladderRedPackGuideShowing）
    useSyncGuideBlockingToPopup();

    const toRefresh = useCallback(() => {
        // 点击网络错误页的重试按钮时，需要同时刷新basicInfo、tasks、宝箱挂件
        refresh();
        refreshTask(false);
        refreshTreasureBox();
    }, [refreshTreasureBox, refresh, refreshTask]);

    const errorHandler = useCallback(() => {
        if (
            errorInfo &&
            'code' in errorInfo &&
            Object.keys(ErrorCode).includes(errorInfo?.code?.toString())
        ) {
            return <ErrorPage errorCode={errorInfo.code} errorMessage={errorInfo.message} />;
        }
        return <NetError onPress={toRefresh} />;
    }, [errorInfo, toRefresh]);

    const handleGuideFinish = useCallback(() => {
        setGuideStatus(true);
    }, [setGuideStatus]);

    const pageListRef = useRef<PageListRef | null>(null);
    const setHasFinishedNoOperationGuide = useHandGuideStore(
        state => state.setHasFinishedNoOperationGuide,
    );
    const scrollToTaskById = useCallback(
        (taskId: number, showHandGuide: boolean = true) => {
            const guideId = Number(`${TASK_GUIDE_PREFIX}${padToLength(taskId, 5)}`);
            pageListRef.current?.scrollToTaskById?.({
                guideId: Number(guideId),
                showHandGuide,
            });
            setHasFinishedNoOperationGuide(true);
        },
        [setHasFinishedNoOperationGuide],
    );

    const popupsInitSuccess = usePopupStore(state => state.popupsInitSuccess);
    const popupInitAfterLogin = usePopupStore(state => state.popupsInitAfterLogin);
    // hitMigratePopup 直接从 pageStore 顶层字段读取（onPageDataLoaded 时已写入），
    // 避免深层 selector 在每次 data 更新时重新计算
    const hitMigratePopup = usePageStore(state => state.hitMigratePopup);
    const showError = useMemo(() => {
        if (!isLoggedIn && isDefaultUnLogin && !enableHalfScreenLogin) {
            return true;
        }
        /** 命中双端打通实验且弹窗未初始化成功，则显示错误页 */
        if (hitMigratePopup && !popupsInitSuccess && popupInitAfterLogin) {
            return true;
        }
        return false;
    }, [
        isLoggedIn,
        isDefaultUnLogin,
        enableHalfScreenLogin,
        popupsInitSuccess,
        popupInitAfterLogin,
        hitMigratePopup,
    ]);
    const errorDesc = hitMigratePopup ? '加载异常，请重试' : undefined;
    const isCacheReviving = usePageStore(state => state.isCacheReviving);
    const showNetworkError = shouldShowNetworkError(hasError, loading, isCacheReviving);
    const showPageLoading = shouldShowPageLoading(loading, isCacheReviving, hasContent);
    const showPageContent = shouldShowPageContent(
        showPageLoading,
        hasError,
        isCacheReviving,
        hasContent,
    );

    const pxInitialPropsRef = useRef(props);
    pxInitialPropsRef.current = props;
    const pageErrorVisible = showError || hasError;
    useEffect(() => {
        if (
            !shouldReportAutomaticPageCancel(
                pageErrorVisible,
                isLifecycleRefreshActive(),
                getCurrentPxStageTrigger() === PxStageTriggerType.CACHE_REVIVAL,
            )
        )
            return;
        reportPxStage(PxStageSourceType.CANCEL, pxInitialPropsRef.current, {
            reason: showError ? 'show_error' : 'has_error',
        });
    }, [pageErrorVisible, showError]);

    const [assetBarStatus, setAssetBarStatus] = useState<'hide' | 'show'>('hide');
    const handleAssetBarStatusChange = useCallback((status: 'hide' | 'show') => {
        setAssetBarStatus(status);
    }, []);

    return (
        <CustomExecutorProvider executeCustomAction={executeCustomAction} doTask={doTask}>
            <View style={[styles.container, styles.nsrRootBackground]}>
                {/* GuideProvider 整体稳定：不随复活重挂（宝箱宿主/ModuleList 需要其 context，
                 * 旧样式宝箱的 withGuide 离开 Provider 会抛错）。
                 * 复活语义由 shim 统一接管：effect 重跑、memo 重算、守卫 ref 复位，
                 * 整棵树保持挂载，不再需要 keyed 分块重建。 */}
                {/* 锚定条件由独立子组件订阅，不驱动页面根重渲染。 */}
                <TaskFocusAnchor
                    focusTaskId={focusTaskId}
                    pageListRef={pageListRef}
                    scrollToTaskById={scrollToTaskById}
                    loading={loading}
                    hasError={hasError}
                    rootTag={rootTag}
                />
                <GuideProvider namespace="encourage">
                    <MigrateGuides onFinish={handleGuideFinish} />
                    <DisableLoading />
                    <NavigationBar isLoggedIn={isLoggedIn} />
                    <RuleNoticeBubble isLoggedIn={isLoggedIn} assetBarStatus={assetBarStatus} />
                    {!showError ? (
                        <>
                            {showNetworkError && errorHandler()}
                            {showPageLoading && <Loading />}
                            {showPageContent && (
                                <>
                                    {/* ModuleList 容器不重建——FlatList 及看视频大卡行
                                     * 跨复活保留（防闪）；其余行的复活语义由 react-revival shim
                                     * 按代际接管（effect 重跑/memo 重算/守卫复位，ScrollFlatList.tsx）。 */}
                                    <ModuleList
                                        ref={pageListRef}
                                        isLoggedIn={isLoggedIn}
                                        onAssetBarStatusChange={handleAssetBarStatusChange}
                                    />
                                    <InPush />
                                    {/* 发奖反馈 inpush（进度红包弹窗 take/popupDetail 下发）：
                                        由宿主层级渲染，弹窗关闭（领完最后一个节点）不会中断展示 */}
                                    <RewardToastInPushHost />
                                    {/* DialogManager 常驻挂载：弹窗型迁移引导由
                                        guideQueue currentGuideReg 订阅驱动，普通弹窗由
                                        popupStore.showingDialog 驱动，均不依赖旧版
                                        guideFinished 门控（避免 profit 被频控/rect 缺失
                                        卡住时弹窗型引导与队列后续全部锁死） */}
                                    <DialogManager scrollToTaskById={scrollToTaskById} />
                                    {/* 吸底栏：内容由独立接口 ladderRedPack/bottomBar 驱动，
                                        数据落在 pageStore.ladderRedPackBottomBar；
                                        未下发（不展示）时组件内部自行渲染 null；
                                        删除时上报 BOTTOM_BAR_CLOSE，「不再展示」由后端控制 */}
                                    <EarnStickyBar />
                                    {/* 吸底栏新手引导（guideQueue order 30）：
                                        用户主动关闭进度红包弹窗后记 pending，
                                        等吸底栏接口数据落地且弹窗队列走空后注册；
                                        展示再按 isCurrentGuide + 接口数据
                                        在场控制显隐 */}
                                    <EarnStickyBarGuide />
                                </>
                            )}
                            {/* 宝箱宿主跨复活保留，保住原生图片视图/拖拽坐标/Lottie 解码进度
                             * 防止闪动；数据由复活链路显式补拉
                             * （LoadingWrapperInner 的 handleCacheRevivalShow /
                             * handlePreRenderFirstShow）。
                             * 层级约束：iOS zIndex:2 语义（高于任务列表 zIndex:1、低于吸顶栏
                             * 999/置顶 1000）依赖与本页内容的兄弟关系，保持在本页分块结构内、
                             * 内容之后渲染即可成立。 */}
                            <TreasureBox
                                isLoggedIn={isLoggedIn}
                                login={login}
                                useHistoryPosition={!hitMigratePopup}
                            />
                            {/* 收益增益动效（RootSiblingPortal 挂根级别） */}
                            <ProfitEnhanceProvider />
                        </>
                    ) : (
                        <NetError onPress={loggedOutRefresh} title={errorDesc} />
                    )}
                    {/*
                     * 首页跟渲染没关系的逻辑，不放在index，避免不必要的rerender
                     * 注意：这不是一个好的方案，但有一定的原因：
                     *      1. 当前组件逻辑太多比较乱，抽出IndexAdditionalLogic正好做代码分块
                     *      2. 子组件基本没有memo，改动有一定的风险
                     */}
                    <IndexAdditionalLogic
                        rootTag={rootTag}
                        refresh={refreshAll}
                        refreshTask={refreshTask}
                    />
                </GuideProvider>
            </View>
        </CustomExecutorProvider>
    );
};
const EncouragePage = memo<EncouragePageProps>(EncouragePageBase);

type LoadingWrapperProps = AppInitialProps & PreRenderProps;

/** 普通入口每次新建实例，不配置缓存生命周期。 */
const NormalPageLifecycleController: React.FC<LoadingWrapperProps> = props => {
    useAnimatedImagePlaybackController();
    useEffect(() => {
        beginPxStageTrigger(PxStageTriggerType.PAGE_CREATE, props);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
};
const NormalLoadingWrapperInner: React.FC<LoadingWrapperProps> = props => {
    useEarningSessionLifecycle();
    const pageState = usePageState();
    return (
        <>
            <EncouragePage {...props} {...pageState} />
            <NormalPageLifecycleController {...props} />
            <PagePerformanceLogic />
        </>
    );
};
const CacheManagedLoadingWrapperInner: React.FC<LoadingWrapperProps> = props => {
    // 会话、请求和性能宿主位于 Provider 外，不随业务复活重跑。
    useEarningSessionLifecycle();
    const pageState = usePageState();
    const reviveController = useReviveController();
    const onPageShowRef = useRef<PagePerformanceShowRef['current']>(null);
    return (
        <>
            <ReviveEpochProvider controller={reviveController}>
                <EncouragePage {...props} {...pageState} />
            </ReviveEpochProvider>
            <CacheLifecycleController
                {...props}
                reviveController={reviveController}
                onPageShowRef={onPageShowRef}
            />
            <PagePerformanceLogic onPageShowRef={onPageShowRef} />
        </>
    );
};
const LoadingWrapperInner: React.FC<LoadingWrapperProps> = props =>
    shouldUseCacheManagedWrapper(props) ? (
        <CacheManagedLoadingWrapperInner {...props} />
    ) : (
        <NormalLoadingWrapperInner {...props} />
    );
const LoadingWrapper: React.FC<LoadingWrapperProps> = props => (
    <LoadingProvider>
        <LoadingWrapperInner {...props} />
    </LoadingProvider>
);
export default LoadingWrapper;
