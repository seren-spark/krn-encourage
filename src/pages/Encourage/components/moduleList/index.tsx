import React, {
    forwardRef,
    memo,
    useCallback,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
} from 'react';
import {
    Animated,
    BackHandler,
    type FlatList,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    Platform,
} from 'react-native';
import KwaiImage from '@kds/image';
import { PlusStyle, useAppInitialProps, useWebLogger } from '@mfe/plus';
import { useGuide } from '@/components/@pet/krn-adapt.guide-directive';
import { ActionName, useRadarLogger } from '@/utils/useRadarLogger';
import useCommonAssist from '../../hooks/assist/useCommonAssist';
import { useFirstScreenGuide } from '../../hooks/handGuide/useFirsetHandGuide';
import { useNoOperationHandGuide } from '../../hooks/handGuide/useNoOperationHandGuide';
import { usePushRewardLandingGuide } from '../../hooks/handGuide/usePushRewardLandingGuide';
import { useEarningSession } from '../../hooks/useEarningSession';
import { BackSource, useHandleBack } from '../../hooks/useHandleBack';
import useLoginAutoToWithdraw from '../../hooks/useLoginAutoToWithdraw';
import { useNavBar } from '../../hooks/useNavBar';
import { useRefresh } from '../../hooks/useRefresh';
import { useRetainPopup } from '../../hooks/useRetainPopup';
import { useTaskData } from '../../hooks/useTaskData';
import {
    usePageStore,
    useRetainPopupStore,
    useShareLLcnExpandPanelStore,
    useTaskStore,
} from '../../store';
import { useHandGuideStore } from '../../store/handGuide';
import AssetBar, { type AssetBarRef } from '../assetBar';
import LoginStickyBar, { type LoginStickyBarRef } from '../loginStickyBar';
import ProfitEnhanceSettingNotify from '../profitEnhance/settingNotify';
import {
    useLLawdFeedbackEnhanceHook,
    useShowSettingNotify,
} from '../profitEnhance/useLLawdFeedbackEnhanceHook';
import ShareLLcnExpandPanel from '../shareLLcnExpandPanel';
import { UnionMatrixTaskItem } from '../tasks';
import { AnimatedTaskItem } from '../tasks/AnimatedTaskItem';
import FoldedTaskTab from '../tasks/FoldedTaskTab';
import DisplayOptimizationController, {
    type DisplayOptimizationControllerRef,
} from './DisplayOptimizationController';
import ScrollFlatList, { type ScrollFlatListRef } from './ScrollFlatList';

/** 阶梯红包改版实验态：顶部红包背景图（对齐 H5 .not-fold background.png） */
const RED_PACKET_BACKGROUND_URL =
    'https://p5-plat.wskwai.com/kos/nlav11477/progressRedPacketPopup/background.png';

/** 背景图设计稿尺寸（宽×高），PlusStyle.create 内置设备尺寸适配 */
const RED_PACKET_BG_WIDTH = 414;
const RED_PACKET_BG_HEIGHT = 460;

/**
 * 背景图向上溢出位移（px）：
 * Android 滚回顶部时 scrollY 不会精确归零（曲面屏机型残留 0.5~2px 浮点值），
 * translateY 带残余位移会导致背景图顶部露出白色缝隙。图片整体上移 20px 兜底，
 * 不拉伸图片、不增加图片高度。
 */
const RED_PACKET_BG_OVERFLOW = 20;

/**
 * 阶梯红包改版实验态：顶部背景图层样式
 * 设计稿 414 宽 × 460 高，PlusStyle.create 内置设备尺寸适配，无需手动算 screenSize
 */
const useRedPacketBgStyles = PlusStyle.create({
    container: {
        height: RED_PACKET_BG_HEIGHT,
        left: 0,
        overflow: 'visible',
        position: 'absolute',
        top: 0,
        width: RED_PACKET_BG_WIDTH,
        zIndex: 0,
    },
    image: {
        height: RED_PACKET_BG_HEIGHT,
        left: 0,
        position: 'absolute',
        top: -RED_PACKET_BG_OVERFLOW,
        width: RED_PACKET_BG_WIDTH,
    },
    placeholder: {
        backgroundColor: '#FC3E6A',
        bottom: 0,
        left: 0,
        position: 'absolute',
        right: 0,
        top: -RED_PACKET_BG_OVERFLOW,
    },
});

interface ModuleListProps {
    onScroll?: (y: number) => void;
    isLoggedIn: boolean;
    onReachEnd?: () => void;
    onAssetBarStatusChange?: (status: 'hide' | 'show') => void;
}

/**
 * 改本文件注意：
 * 1. 尽量不要改 ScrollFlatList 层级，返回值保持 `<>` Fragment，别包外层 `<View>`，否则 iOS 上 AssetBar 会被 NavigationBar 压住、吸顶栏消失。
 * 2. 高频变化的 state / store 订阅尽量下沉到子组件里隔离，避免触发本组件重渲染波及 FlatList；本组件内的回调用空依赖 useCallback 保持引用稳定，别让 memo 的子组件跟着重渲染。
 */
const ModuleList = forwardRef((props: ModuleListProps, ref) => {
    // 合成自 release/20261105（删除 v1 滑动上报回调 prop，改用 useEarningSession）
    const { onScroll, isLoggedIn, onAssetBarStatusChange } = props;
    const { reportValidScroll } = useEarningSession();
    const barRef = useRef<AssetBarRef>(null);
    const loginStickyBarRef = useRef<LoginStickyBarRef>(null);
    const { source, focusTaskId } = useAppInitialProps();
    const autoJumpWithdrawPage = usePageStore(
        state => state.data?.data?.accountInfo?.autoJumpWithdrawPage,
    );
    const frontEndSwitchMap = usePageStore(
        state => state.data?.data?.accountInfo?.frontEndSwitchMap,
    );

    const retainPopupData = useRetainPopupStore(state => state.retainPopupData);

    // 阶梯红包改版实验态：页面顶部覆盖背景图，随 FlatList 滚动一起向上滚出视野
    const enableLadderRedPackRevamp = usePageStore(
        state => !!state.data?.data?.accountInfo?.frontEndSwitchMap?.isNewProfitStyle,
    );
    // 背景图样式：按真实屏幕宽度等比例适配（设计稿 393×430）
    const styles_redPacketBg = useRedPacketBgStyles();

    // scrollY 驱动背景图 translateY，让背景图随列表内容一起向上滚动
    const scrollY = useRef(new Animated.Value(0)).current;

    const { navBarTop, tab4BarHeight, navBarHeightScaled, statusBarHeight } = useNavBar();
    const navBarTopAbnormalReportedRef = useRef(false);
    const weblogger = useWebLogger();

    // AssetBar状态管理
    const [assetBarStatus, setAssetBarStatus] = useState<'hide' | 'show'>('hide');

    // 滚动位置管理（使用 ref 避免滚动时触发重渲染）
    const scrollYRef = useRef<number>(0);

    // 显示优化控制器（资产区折叠/吸附、视频大卡下滑、无操作下滑）
    // 放在独立子组件里隔离 hook 的 store 订阅，避免 noMask/tasks 等高频变化触发 ModuleList 重渲染
    const displayOptimizationRef = useRef<DisplayOptimizationControllerRef>(null);

    // AssetBar状态变化回调
    const handleAssetBarStatusChange = useCallback(
        (status: 'hide' | 'show') => {
            setAssetBarStatus(status);
            onAssetBarStatusChange?.(status);
        },
        [onAssetBarStatusChange],
    );

    const handleScroll = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            const currentScrollY = event.nativeEvent.contentOffset.y;

            const componentRef = isLoggedIn ? barRef : loginStickyBarRef;
            componentRef.current?.animate(currentScrollY);
            onScroll?.(currentScrollY);
            scrollYRef.current = currentScrollY;
            // 阶梯红包改版实验态：scrollY 由 ScrollFlatList 的 Animated.event 原生驱动，这里不再 JS setValue
            // 委托给显示优化控制器：通知 idleAction / assetSticky 更新滚动位置
            displayOptimizationRef.current?.onScroll(currentScrollY);
        },
        [isLoggedIn, onScroll],
    );

    const scrollFlatListRef = useRef<ScrollFlatListRef>(null);
    const flatListRef = useRef<FlatList>(null);
    const matrixUnionTask = useTaskStore(
        store => store.tasks?.dailyTaskView?.unionMatrixDailyTasks || [],
    );
    const flagTaskList = useTaskStore(store => store.tasks?.dailyTaskView?.flagTaskList || []);
    const { hitTaskStyleChange } = useTaskData();
    const setFlatListRef = usePageStore(state => state.setFlatListRef);

    useEffect(() => {
        setFlatListRef(flatListRef);
    }, [setFlatListRef, flatListRef]);

    /* 引导控制组件 */
    const { enqueueGuide, startGuide } = useGuide();
    startGuide();
    const getFocusTask = useCallback(
        (
            taskId: number,
        ): {
            taskIndex?: number;
            tabIndex?: number;
            rowIndex?: number;
            formFolded?: boolean;
        } => {
            if (hitTaskStyleChange && flagTaskList?.length > 0) {
                let result = {};
                for (let tabIndex = 0; tabIndex < flagTaskList.length; tabIndex++) {
                    const item = flagTaskList[tabIndex];
                    const taskIndex = item.taskList?.findIndex(task => task.taskId === taskId);
                    const taskIndexFromFolded = item.foldedTaskList?.findIndex(
                        task => task.taskId === taskId,
                    );
                    if (taskIndexFromFolded > -1) {
                        const rowIndex = (scrollFlatListRef.current?.rows() || []).findIndex(
                            itemV2 => itemV2 && itemV2.type === FoldedTaskTab,
                        );
                        result = {
                            taskIndex: taskIndexFromFolded,
                            tabIndex,
                            rowIndex,
                            formFolded: true,
                        };
                        break; // 找到第一个符合条件的就立即退出
                    }
                    if (taskIndex > -1) {
                        const rowIndex = (scrollFlatListRef.current?.rows() || []).findIndex(
                            itemV2 => itemV2 && itemV2.type === AnimatedTaskItem,
                        );
                        result = { taskIndex, tabIndex, rowIndex };
                        break; // 找到第一个符合条件的就立即退出
                    }
                }
                return result;
            } else {
                const rows = scrollFlatListRef.current?.rows() || [];
                const rowIndex = rows.findIndex(
                    (item: JSX.Element) => item && item.type === UnionMatrixTaskItem,
                );
                const taskIndex = matrixUnionTask?.findIndex(item => item.taskId === taskId);
                // 仅推荐区实际渲染时，补偿推荐任务与日常任务之间的标题行。
                const hasRecommendHeader = rows.some(
                    item => item.key === 'recommendTaskSectionHeader',
                );
                const recommendTaskCount = rows.filter(item =>
                    String(item.key).startsWith('matrixUnionRecommendTaskItem-'),
                ).length;
                const hasDailyHeader = rows.some(
                    (item, index) => index > rowIndex && item.key === 'unifyTaskSectionHeader',
                );
                const headerOffset =
                    hasRecommendHeader && hasDailyHeader && taskIndex >= recommendTaskCount ? 1 : 0;
                return {
                    taskIndex,
                    rowIndex: rowIndex > -1 ? rowIndex + headerOffset : rowIndex,
                };
            }
        },
        [hitTaskStyleChange, flagTaskList, matrixUnionTask],
    );
    // 在组件内部创建一个函数来调用
    const onTabIndexChange = useTaskStore(store => store.onTabIndexChange);
    const setFolded = useTaskStore(store => store.setFolded);
    // 用户首次主动拖动主列表后，页面入口不再自动定位任务或展示短剧提示。
    const hasUserScrolled = useHandGuideStore(state => state.hasUserScrolled);
    const setHasUserScrolled = useHandGuideStore(state => state.setHasUserScrolled);
    const handleScrollToTask = useCallback(
        (guideId: number, showHandGuide: boolean = false, durationMillis?: number) => {
            const taskId = Number(guideId.toString().slice(1));
            const { taskIndex, tabIndex, rowIndex, formFolded = false } = getFocusTask(taskId);
            if (
                taskId &&
                (scrollFlatListRef.current?.rows() || []).length > 0 &&
                taskIndex !== undefined &&
                taskIndex > -1
            ) {
                if (tabIndex) {
                    onTabIndexChange(tabIndex);
                }
                const index =
                    rowIndex !== undefined && rowIndex > -1 ? rowIndex + taskIndex : taskIndex;
                if (formFolded) {
                    setFolded(false);
                }
                const scroll = () => {
                    try {
                        flatListRef.current?.scrollToIndex({
                            index: Math.max(index - 3, 0),
                            animated: true,
                        });
                        showHandGuide &&
                            enqueueGuide({
                                id: `${guideId}`,
                                // 天降红包三连引导传入当前步骤的小手展示时长；
                                // 其他入口未传入时长或传入 0 时，默认展示 3000ms。
                                duration: durationMillis || 3000,
                                important: true,
                                enabled: true,
                                pauseOnBackground: true,
                            });
                    } catch (error) {}
                };
                if (focusTaskId || showHandGuide)
                    scrollFlatListRef.current?.prepareTaskScroll(index, scroll);
                else setTimeout(scroll, 100);
            }
        },
        [getFocusTask, onTabIndexChange, setFolded, enqueueGuide, focusTaskId],
    );

    useImperativeHandle(ref, () => ({
        scrollToTaskById({
            guideId,
            showHandGuide,
            durationMillis,
        }: {
            guideId: number;
            showHandGuide: boolean;
            durationMillis?: number;
        }) {
            handleScrollToTask(guideId, showHandGuide, durationMillis);
        },
    }));

    /** 分享弹窗 */
    const { visible, hide } = useShareLLcnExpandPanelStore(state => ({
        visible: state.visible,
        hide: state.hide,
    }));
    const { refreshBasicInfo } = useRefresh();
    const handleShareLLcnExpandPanelClose = () => {
        hide();
        refreshBasicInfo();
    };
    const { suppressTimer: suppressNoOperationGuideTimer } = useNoOperationHandGuide({
        scrollToTaskById: handleScrollToTask,
    }); // 无操作引导
    useFirstScreenGuide(); // 首屏引导
    const { handleUserScroll: handlePushRewardGuideUserScroll } = usePushRewardLandingGuide({
        scrollToTaskById: handleScrollToTask,
        // 任务行引导可能将列表滚到下方；展示顶部大卡或挂件引导前，
        // 三连引导通过以下回调读取滚动位置并按需回到列表顶部。
        getScrollY: () => scrollYRef.current,
        scrollToTop: () => flatListRef.current?.scrollToOffset({ offset: 0, animated: true }),
    }); // 天降红包承接引导三连（任务行锚点经深滚动定位）

    /**
     * 主列表纵向滑动入口：以 onScrollBeginDrag 触发作为「用户主动拖动」的判定依据。
     * 程序调用 scrollToOffset / scrollToIndex，以及松手后的惯性滚动，不会触发此回调。
     *
     * 1. 通过 useEarningSession 读取模块共享状态 上报 TASK_VALID_SCROLL：
     *    列表和 pageKey 子树重挂载保留去重；底导新会话与挂件缓存重进显式清除去重。
     * 2. 委托给显示优化控制器：标记触摸 + 取消协调器 + 通知 idleAction + 触发吸附折叠。
     */
    const handleScrollBeginDrag = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            // 用户首次主动拖动即置位（入口锚定门控据此放弃本次自动锚定）；
            // 已置位则跳过，不重复写 store。
            if (!hasUserScrolled) {
                setHasUserScrolled(true);
            }
            handlePushRewardGuideUserScroll();
            reportValidScroll();
            return displayOptimizationRef.current?.onScrollBeginDrag(event);
        },
        [handlePushRewardGuideUserScroll, reportValidScroll, setHasUserScrolled, hasUserScrolled],
    );
    const handleTouchStart = useCallback(() => displayOptimizationRef.current?.onTouchStart(), []);

    const handleMomentumScrollEnd = useCallback(
        (event: NativeSyntheticEvent<NativeScrollEvent>) =>
            displayOptimizationRef.current?.onMomentumScrollEnd(event),
        [],
    );

    // 使用奖励反馈增强效果hook - 监听资产变化自动执行增强效果
    useLLawdFeedbackEnhanceHook({ assetBarStatus, scrollYRef });
    // 用于展示提示到设置页的提示条
    const { showSettingNotify, setShowSettingNotify } = useShowSettingNotify();

    // 任务助力
    useCommonAssist();
    const { getRetainPopupData } = useRetainPopup();

    // 首次请求挽留弹窗。守卫 ref 是布尔值，由 shim 在复活时自动复位；
    // 复活代际会注入 deps，复活后本 effect 重新执行一次，按复位后的守卫重新判定。
    const hasRequestRetainPopup = useRef(false);
    useEffect(() => {
        if (frontEndSwitchMap?.enableKrnRetainPopup && !hasRequestRetainPopup.current) {
            hasRequestRetainPopup.current = true;
            getRetainPopupData();
        }
    }, [frontEndSwitchMap, getRetainPopupData, retainPopupData]);
    useLoginAutoToWithdraw();
    /**
     * 监听安卓物理返回键 处理挽留弹窗
     */
    const { backInterceptor } = useHandleBack(BackSource.BACK_INTERCEPTOR);
    useEffect(() => {
        BackHandler.addEventListener('hardwareBackPress', backInterceptor);
        return () => {
            BackHandler.removeEventListener('hardwareBackPress', backInterceptor);
        };
    }, [backInterceptor]);

    const { taskEnd } = useRadarLogger();
    // 原 useMount 的加载上报：复活代际会注入 deps，因此每轮复活重报一次（与整树重建语义一致）。
    useEffect(() => {
        setTimeout(() => {
            // 导航栏高度异常链路：用于排查“收益区顶到头部/导航栏消失”
            // 只上报一次，避免刷屏；阈值用 <= 1 来命中“顶到头”最典型问题
            if (!navBarTopAbnormalReportedRef.current && navBarTop <= 10) {
                navBarTopAbnormalReportedRef.current = true;
                weblogger.radarEvent({
                    name: 'encourage_navbar_top_invalid',
                    extra_info: {
                        // - navBarTop：最终用于 FlatList marginTop 的值（异常时通常 <= 1）
                        navBarTop,
                        // - statusBarHeight：状态栏高度（来自 useNavBar 统一口径）
                        statusBarHeight,
                        // - tab4BarHeight：仅 4Tab 场景叠加项，用于判断 4Tab 高度是否异常
                        tab4BarHeight,
                        // - navBarHeightScaled：screenSize(44) 的结果，用于判断缩放/容器尺寸是否异常
                        navBarHeightScaled,
                        source,
                        isLoggedIn,
                        platform: Platform.OS,
                    },
                });
            }

            taskEnd({
                task_name: ActionName.ENCOURAGE_PAGE_SHOW,
                step_name: 'loaded',
                prev_step: 'init',
                state: '1',
                message: 'module_list_loaded',
            });
        }, 100);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <>
            {/* 阶梯红包改版实验态：页面顶部背景图（对齐 H5 .not-fold background.png）
             * 从屏幕最顶端起，height:430 向下覆盖导航栏+公告栏+收益区+大卡区域
             * pointerEvents:"none" 点击穿透；Animated.View + translateY 跟随 FlatList 滚动一起向上滚出视野 */}
            {enableLadderRedPackRevamp && (
                <Animated.View
                    pointerEvents="none"
                    style={[
                        styles_redPacketBg.container,
                        { transform: [{ translateY: Animated.multiply(scrollY, -1) }] },
                    ]}
                >
                    <KwaiImage
                        source={{ uri: RED_PACKET_BACKGROUND_URL }}
                        style={styles_redPacketBg.image}
                        resizeMode="stretch"
                    />
                </Animated.View>
            )}
            <ScrollFlatList
                ref={scrollFlatListRef}
                flatListRef={flatListRef}
                handleScroll={handleScroll}
                scrollY={scrollY}
                onScrollBeginDrag={handleScrollBeginDrag}
                onMomentumScrollEnd={handleMomentumScrollEnd}
                onTouchStart={handleTouchStart}
            />
            {/* 显示优化控制器：资产区折叠/吸附、视频大卡下滑、无操作下滑
                高频 store 订阅隔离在此组件内，避免触发 ModuleList 重渲染 */}
            <DisplayOptimizationController
                ref={displayOptimizationRef}
                flatListRef={flatListRef}
                assetBarStatus={assetBarStatus}
                suppressNoOperationGuideTimer={suppressNoOperationGuideTimer}
            />
            {isLoggedIn ? (
                <AssetBar ref={barRef} onStatusChange={handleAssetBarStatusChange} />
            ) : (
                <LoginStickyBar
                    ref={loginStickyBarRef}
                    autoJumpWithdrawPage={autoJumpWithdrawPage ?? false}
                />
            )}
            {visible && <ShareLLcnExpandPanel close={handleShareLLcnExpandPanelClose} />}
            {/* 跳转到设置页面 */}
            {showSettingNotify && (
                <ProfitEnhanceSettingNotify onGoToSetting={() => setShowSettingNotify(false)} />
            )}
        </>
    );
});

export default memo(ModuleList);
