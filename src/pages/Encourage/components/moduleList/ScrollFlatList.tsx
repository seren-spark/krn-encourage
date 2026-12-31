import React, {
    cloneElement,
    forwardRef,
    memo,
    useCallback,
    useEffect,
    useImperativeHandle,
    useMemo,
    useRef,
} from 'react';
import {
    Animated,
    FlatList,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type StyleProp,
    StyleSheet,
    View,
    type ViewStyle,
} from 'react-native';
import eventBus from '@kds/react-native-eventbus';
import { useAppInitialProps } from '@mfe/plus';
import { ScrollProvider } from '@/components/backToTop/scrollContext';
import { EventBusType } from '@/components/taskList/constant';
import { useMatrixAdLaunchExecutor } from '@/components/taskList/executors/atoms/matrixAdLaunch';
import { TaskAction } from '@/components/taskList/types/action';
import { useAtFourTab } from '@/hooks/use4Tab';
import {
    useIsPreRenderInstance,
    useIsTimerColdStart,
} from '@/pages/Encourage/container/entry/hooks';
import {
    PxStageSourceType,
    PxStageValidRenderBit,
    isPxStageEndPending,
    markPxStageValidRender,
    reportPxStage,
    tryReportKrnRealShow,
} from '@/pages/Encourage/container/observability/pxStageLog';
import { isPreRendering } from '@/pages/Encourage/container/preRender/state';
import { RefreshType } from '@/popup/types';
import { throttle } from '@/utils/baseUtils';
import { scrollLogger } from '@/utils/krn-recovery-logger';
import { useSendLog } from '@/utils/useLog';
import { TASKS_URL } from '../../apis';
import { useLatest } from '../../hooks/useLatest';
import { useMiniAppPreload } from '../../hooks/useMiniAppPreload';
import { useMiniGamePreload } from '../../hooks/useMiniGamePreload';
import { useNavBar } from '../../hooks/useNavBar';
import { useRefresh } from '../../hooks/useRefresh';
import { useTaskListScrollState } from '../../hooks/useTaskListScrollState';
import { useOnDailyTaskShow } from '../../hooks/useTaskShow';
import { useFeedStore, usePageStore, useTaskCardStore, useTaskStore } from '../../store';
import { emptyTasksVisibilityBus } from '../../utils/emptyTasksVisibilityBus';
import { keyVisibilityBus } from '../../utils/keyVisibilityBus';
import { taskVisibilityBus } from '../../utils/taskVisibilityBus';
import { VisibilityKey } from '../../utils/visibilityKey';
import AssetOverview from '../assetOverview';
import CheckInCard from '../checkIn/card';
import HugeSignInTodoList from '../hugeSignInTodoList';
import { WrapMerchantFeed } from '../merchantFeed';
import { PageFooter } from '../pageFooter';
import ReverseNoticeMarquee from '../reverseNoticeMarquee';
import TaskCard from '../taskCard';
import { UnionMatrixTaskItem } from '../tasks';
import { AnimatedTaskItem } from '../tasks/AnimatedTaskItem';
import { EmptyTasks } from '../tasks/FlagTaskList';
import PageAreaBottom from './pageAreaBottom';
import { useProfitCardTopCapStyles, useRevampCardRowStyle } from './revampCardWrapper.styles';
import { useTaskAreaRows } from './taskArea';
import { INITIAL_NUM_TO_RENDER, useTaskAnchorScroll } from './useTaskAnchorScroll';

const styles = StyleSheet.create({
    container: {
        flex: 1,
        zIndex: 1,
    },
});

/**
 * 阶梯红包改版实验态：任务区卡片的顶部圆角条。
 * isNewProfitStyle 时作为独立行插在「常玩区 / 长签待办 / 任务列表」上方，
 * 尺寸随卡片统一走 PlusStyle 适配，白底与卡片下方内容衔接。
 * 模块级定义保持组件类型稳定，避免父 Hook 重执行导致无意义的卸载重挂。
 */
const ProfitCardTopCap = memo(() => {
    const capStyles = useProfitCardTopCapStyles();
    return <View style={capStyles.cap} />;
});

export const usePageAreaRows = (): JSX.Element[] => {
    const taskAreaRows = useTaskAreaRows();
    // 阶梯红包改版实验态：卡片顶部圆角条仅在改版态插入
    const isNewProfitStyle = usePageStore(
        state => !!state.data?.data?.accountInfo?.frontEndSwitchMap?.isNewProfitStyle,
    );
    // 行结构保持扁平：每个任务仍是独立 cell，任务列表虚拟化（windowSize / initialNumToRender /
    // maxToRenderPerBatch）正常 —— 改版态的卡片样式（白底/顶端圆角/间距补偿）改由
    // RowCellRenderer 补在「行」这一层，详见 revampCardWrapper.styles 的 useRevampCardRowStyle。
    // 行 key 跨复活保持稳定：行内状态由 react-revival shim 按代际复位，不需要卸载重挂；
    // 原生视图（大图/动图/Lottie）跨复活连续，避免重新解码闪动。
    return useMemo(
        () => [
            <ReverseNoticeMarquee key={'reverseNoticeMarquee'} />,
            <AssetOverview key={'assetOverview'} visibilityKey={VisibilityKey.AssetOverview} />,
            // 稳定行：看视频大卡不参与复活重建（防闪），key 恒定不带 epoch
            <TaskCard key={'taskCard'} visibilityKey={VisibilityKey.TaskCard} />,
            // 常玩区 + 长签待办 + 任务列表
            <CheckInCard key={'checkInCard'} />,
            <HugeSignInTodoList key={'hugeSignInTodoList'} />,
            // 改版态：卡片的顶部圆角条，插在常玩区 / 任务列表上方
            ...(isNewProfitStyle ? [<ProfitCardTopCap key={'profitCardTopCap'} />] : []),
            ...taskAreaRows.map(row =>
                cloneElement(row, {
                    key: String(row.key),
                }),
            ),
            <PageAreaBottom key={'pageAreaBottom'} />,
        ],
        [taskAreaRows, isNewProfitStyle],
    );
};

/**
 * Animated.event + useNativeDriver:true 要求 VirtualizedList 系组件必须用
 * Animated.createAnimatedComponent 包裹，否则抛 Invariant Violation。
 * （阶梯红包改版实验态：背景图 translateY 原生驱动）
 */
const AnimatedFlatList = Animated.createAnimatedComponent(FlatList) as unknown as typeof FlatList;

const renderItem = ({ item }: { item: JSX.Element }) => {
    return item;
};

const hasFirstScreenTaskAreaRendered = (viewableItems: any[]) =>
    viewableItems.some(
        ({ item }: { item: JSX.Element }) =>
            item?.type === UnionMatrixTaskItem || item?.type === AnimatedTaskItem,
    );
/**
 * 行级绘制层级。
 *
 * RN 的 VirtualizedList 会给每个 item 外层再包一层「不带 zIndex 的 View」
 * （react-native/Libraries/Lists/VirtualizedList.js 的 CellRenderer.render），
 * Android 靠 ViewGroup#getChildDrawingOrder、iOS 靠兄弟节点的 zPosition 决定绘制顺序，
 * 二者都只在「同一父节点的兄弟之间」生效。而 withGuide 是就地渲染（不是 portal），
 * 所以行内部（guideContainer / tooltip）写多大的 zIndex 都无法跨出这层 View，
 * 后面才绘制的行依然会盖住它 —— 只有把 zIndex 加在行容器上才有效。
 *
 * 资产区行需要抬升：分水按钮小手引导（气泡 + 小手）位置贴近行边缘，在阶梯红包改版
 * 实验态下会溢出资产区，压在紧随其后的大卡区行 / 任务列表行上，被它们盖住。
 * 取值必须小于 ScrollViewStickyHeader 的 zIndex: 10，否则会盖住吸顶公告栏。
 */
const ROW_Z_INDEX: Record<string, number> = {
    assetOverview: 2,
};

/**
 * 阶梯红包改版实验态：罐子组（气泡 + 罐子 + 底部文案）整体上移后，气泡在浮动动画峰值时
 * 会越出 FlatList 可视上沿（style.marginTop = navBarTop）约 13px（当前气泡 top -16、罐子 -25）；
 * 滚动容器会把越界内容裁剪掉（Android ViewGroup.clipChildren 默认 true / iOS UIScrollView.clipsToBounds），
 * 表现为气泡顶部被导航栏底边"切掉"。此时提高 zIndex 无效——被裁掉的不是"被盖住"，而是没被绘制。
 *
 * 这里把 FlatList 的 Frame 上沿抬高 TOP_ROOM（marginTop: navBarTop - TOP_ROOM），再用
 * contentContainerStyle.paddingTop 把内容位置补回去（-TOP_ROOM 与 +TOP_ROOM 抵消，内容屏幕位置完全不变），
 * 相当于把可绘制区域向上扩展，让气泡完整落在 Frame 内。
 * 之后如果再调罐子/气泡位移导致气泡被切顶，把该值同步加大即可（≈ 气泡越出量 + 4px 余量）。
 * 仅 isNewProfitStyle 生效，非改版态为 0，行为完全不变。
 */
const LADDER_RED_PACK_TOP_ROOM = 17;

interface RowCellRendererProps {
    children?: React.ReactNode;
    item: JSX.Element;
    onLayout?: (event: LayoutChangeEvent) => void;
    style?: StyleProp<ViewStyle>;
}

/**
 * 自定义 CellRendererComponent：只把 CellRenderer 真正应该落在 View 上的 style / onLayout
 * 透传下去，其余内部 props（cellKey、parentProps、fillRateHelper 等）不能展开到 View 上。
 */
const RowCellRenderer = ({ children, item, onLayout, style }: RowCellRendererProps) => {
    const rowKey = String(item?.key ?? '');
    const zIndex = ROW_Z_INDEX[rowKey] ?? 0;
    // 阶梯红包改版实验态：卡片样式（白底 / 顶端圆角 / 间距补偿）补在「行」这一层，
    // 而不是用 wrapper 包住整块任务区 —— 保证每个任务仍是独立 cell，任务列表虚拟化不失效
    const revampCardStyle = useRevampCardRowStyle(rowKey);
    return (
        <View style={[style, revampCardStyle, { zIndex }]} onLayout={onLayout}>
            {children}
        </View>
    );
};

export interface ScrollFlatListRef {
    rows: () => JSX.Element[];
    prepareTaskScroll: (targetIndex: number, scroll: () => void) => void;
}

export interface ScrollFlatListProps {
    flatListRef: React.RefObject<FlatList>;
    handleScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    /** 阶梯红包改版实验态：原生驱动背景图 translateY 的滚动值（useNativeDriver:true） */
    scrollY: Animated.Value;
    onScrollBeginDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onMomentumScrollEnd?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onTouchStart?: () => void;
}

const ScrollFlatListBase = forwardRef<ScrollFlatListRef, ScrollFlatListProps>(
    (
        {
            flatListRef,
            handleScroll,
            scrollY,
            onScrollBeginDrag,
            onMomentumScrollEnd,
            onTouchStart,
        },
        ref,
    ) => {
        const { navBarTop } = useNavBar();
        const { barBottom } = useAtFourTab();
        const isCacheReviving = usePageStore(state => state.isCacheReviving);
        const cardDataSource = useTaskCardStore(state => state.cardDataSource);
        const initialProps = useAppInitialProps();
        const taskListScrollState = useTaskListScrollState();
        const { markScrolling } = taskListScrollState;
        // 复活/预渲染/timer 冷启动场景首帧已有全量数据，多渲染行避免窗口裁剪露白。
        // 用 ref 冻结，防止后续状态变化影响已挂载的 FlatList。
        // isCacheReviving 与 preMounted 均在第一次 render 前已置位，可安全读取。
        const _isPreRenderInstance = useIsPreRenderInstance();
        const _isTimerColdStart = useIsTimerColdStart();
        const initialNumToRender = useRef(
            isCacheReviving || _isPreRenderInstance || _isTimerColdStart ? 15 : 10,
        ).current;
        const rows = usePageAreaRows();

        const { sendShow } = useSendLog();
        const hasReportedEarningRuleRef = useRef(false);
        const sendShowRef = useRef(sendShow);
        sendShowRef.current = sendShow;
        const pxInitialPropsRef = useRef(initialProps);
        pxInitialPropsRef.current = initialProps;
        const reportFirstScreenTaskAreaRendered = useCallback(
            (viewableItems: any[]) => {
                // 只有首屏任务区域出现真实可见任务项时，才进入 TASKS 有效渲染和页面展示埋点链路。
                if (!hasFirstScreenTaskAreaRendered(viewableItems)) return;
                requestAnimationFrame(() => {
                    // 缓存也是真实渲染结果，先记录 TASKS valid render，再尝试上报 KRN_REAL_SHOW。
                    markPxStageValidRender(PxStageValidRenderBit.TASKS);
                    void tryReportKrnRealShow(pxInitialPropsRef.current, true);
                    if (!isPxStageEndPending(PxStageSourceType.SHOW_TASK)) return;
                    // 只有任务卡片数据来自本轮真实请求时，才上报 SHOW_TASK success end。
                    if (cardDataSource !== 'real') return;
                    reportPxStage(PxStageSourceType.SHOW_TASK, 'end', pxInitialPropsRef.current, {
                        path: TASKS_URL,
                        status: 'Success',
                    });
                });
            },
            [cardDataSource],
        );

        const prevViewableItemsRef = useRef<any[]>([]);
        const tasks = useTaskStore(state => state.tasks);
        useEffect(() => {
            if (!tasks || cardDataSource !== 'real') return;
            if (!isPxStageEndPending(PxStageSourceType.SHOW_TASK)) return;
            // 数据内容相同也会写入新 tasks；提交后复查已有视口，不依赖新的可见回调。
            const frame = requestAnimationFrame(() => {
                if (!isPxStageEndPending(PxStageSourceType.SHOW_TASK)) return;
                const visibleTasks = prevViewableItemsRef.current
                    .filter(
                        ({ index, key, isViewable }) =>
                            isViewable && index != null && String(rows[index]?.key) === key,
                    )
                    .map(({ index }) => ({ item: rows[index] }));
                if (!hasFirstScreenTaskAreaRendered(visibleTasks)) return;
                reportPxStage(PxStageSourceType.SHOW_TASK, 'end', pxInitialPropsRef.current, {
                    path: TASKS_URL,
                    status: 'Success',
                    reason: 'task_data_unchanged',
                });
            });
            return () => cancelAnimationFrame(frame);
        }, [tasks, rows, cardDataSource]);
        const {
            reportShowedDailyTask,
            reportShowDspTask,
            reportDspTasksAfterRefresh,
            reportTasksAfterRefresh,
        } = useOnDailyTaskShow(prevViewableItemsRef.current);
        // 任务接口刷新后，直接根据当前视口 index 和新数据 taskId 匹配来上报 DSP 任务曝光
        const unionMatrixDailyTasks = useTaskStore(
            state => state.tasks?.dailyTaskView?.unionMatrixDailyTasks,
        );
        useEffect(() => {
            if (unionMatrixDailyTasks) {
                reportDspTasksAfterRefresh(unionMatrixDailyTasks);
                reportTasksAfterRefresh(unionMatrixDailyTasks);
            }
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [unionMatrixDailyTasks]);

        // 任务列表加载后，预加载小程序
        useMiniAppPreload(taskListScrollState);
        // 任务列表加载后，曝光驱动预下载小游戏资源
        useMiniGamePreload(taskListScrollState);

        const setIntegrationTaskCardVisible = useTaskStore(
            store => store.setIntegrationTaskCardVisible,
        );
        const setIsIntersecting = useFeedStore(state => state.setIsIntersecting);
        const waterfallRequest = usePageStore(
            state => state.data?.data?.accountInfo?.frontEndSwitchMap?.waterfallRequest,
        );
        const frontEndSwitchMap = usePageStore(
            state => state.data?.data?.accountInfo?.frontEndSwitchMap,
        );
        const frontEndSwitchMapRef = useLatest(frontEndSwitchMap);
        // 阶梯红包改版实验态：抬高 FlatList Frame 上沿，给罐子上方的气泡腾出可绘制空间
        // （contentContainerStyle.paddingTop 会等量抵消，内容屏幕位置不变）
        const ladderRedPackTopRoom = frontEndSwitchMap?.isNewProfitStyle
            ? LADDER_RED_PACK_TOP_ROOM
            : 0;
        const { refreshPopup } = useRefresh();
        const pageAreaBottomVisibleRef = useRef(false);
        const adLaunchPreFetchRef = useRef(false);

        // 运行态守卫 ref（布尔值 / 就地清空的数组）在复活时由 shim 自动复位，
        // 无需再显式按 epoch 清理。

        // 任务区滚动标记 + 外部 onScrollBeginDrag：作为锚定 hook 的「用户触摸」入口，
        // 由 hook 包一层后统一挂到 FlatList（先取消程序锚定，再执行本侧标记与回调）。
        const handleTaskListScrollBeginDrag = useCallback(
            (event: NativeSyntheticEvent<NativeScrollEvent>) => {
                markScrolling();
                onScrollBeginDrag?.(event);
            },
            [markScrolling, onScrollBeginDrag],
        );

        const {
            numToRender,
            prepareTaskScroll,
            onScrollToIndexFailed,
            handleMomentumScrollEnd,
            handleScrollBeginDrag,
        } = useTaskAnchorScroll({
            flatListRef,
            rowCount: rows.length,
            onScrollBeginDrag: handleTaskListScrollBeginDrag,
            onMomentumScrollEnd,
        });
        // 暴露 rows（及任务锚点滚动能力）给父组件（ModuleList），避免父组件再调一次 usePageAreaRows
        useImperativeHandle(
            ref,
            () => ({
                rows: () => rows,
                prepareTaskScroll,
            }),
            [rows, prepareTaskScroll],
        );
        const { preFetchAd } = useMatrixAdLaunchExecutor();

        // 📢：这里面的逻辑避免store or state更新，否则会导致不必要的re-render
        const onViewableItemsChanged = useCallback(
            ({ viewableItems }) => {
                // 如果可见项和上次一致，直接跳过，避免重复计算
                const prevItems = prevViewableItemsRef.current;
                if (
                    prevItems.length === viewableItems.length &&
                    prevItems.every(
                        (prev: any, i: number) =>
                            prev.key === viewableItems[i].key &&
                            prev?.item?.props?.task?.taskId ===
                                viewableItems[i].item?.props?.task?.taskId &&
                            prev?.item?.props?.task?.title ===
                                viewableItems[i].item?.props?.task?.title &&
                            prev.isViewable === viewableItems[i].isViewable,
                    )
                ) {
                    return;
                }

                prevViewableItemsRef.current = viewableItems;

                const hasTaskRendered =
                    viewableItems.findIndex(
                        ({ item }: { item: JSX.Element }) =>
                            item?.type === UnionMatrixTaskItem ||
                            item?.type === AnimatedTaskItem ||
                            item?.type === EmptyTasks,
                    ) > -1;
                reportFirstScreenTaskAreaRendered(viewableItems);

                // 检测 PageAreaBottom 当前是否可见（从 viewableItems 中查找）
                const isPageAreaBottomVisible = viewableItems.some(
                    ({ item }: { item: JSX.Element }) => item?.type === PageAreaBottom,
                );
                // 检测 PageAreaBottom 从隐藏到展示的状态变化
                const pageAreaBottomChanged =
                    isPageAreaBottomVisible && !pageAreaBottomVisibleRef.current;

                // 检测大卡是否可见
                const isIntegrationTaskCardVisible = viewableItems.some(
                    ({ item }: { item: JSX.Element }) => {
                        return item?.type === TaskCard;
                    },
                );
                if (isIntegrationTaskCardVisible) {
                    setIntegrationTaskCardVisible(true);
                } else {
                    setIntegrationTaskCardVisible(false);
                }
                if (pageAreaBottomChanged && hasTaskRendered) {
                    // 使用 ref 中存储的最新值，避免闭包问题
                    const currentFrontEndSwitchMap = frontEndSwitchMapRef.current;
                    setIsIntersecting(true);
                    // 触发滚动到底部的回调
                    if (currentFrontEndSwitchMap?.taskBottomCanRefreshPopup) {
                        refreshPopup({ refreshType: RefreshType.TASK_LIST_END });
                    }
                }

                // 更新 ref 的值，记录当前可见状态
                pageAreaBottomVisibleRef.current = isPageAreaBottomVisible;

                // 使用 PageAreaBottom 可见性作为 EARNING_RULE 的触发条件，同一页面实例只报一次
                if (pageAreaBottomChanged && !hasReportedEarningRuleRef.current) {
                    hasReportedEarningRuleRef.current = true;
                    sendShowRef.current('EARNING_RULE', {});
                }

                // 通知下挂组件当前哪些任务行可见（供 LiveRoomListExtra 等感知竖向可见性）
                const visibleTaskIds = new Set<string>();
                viewableItems.forEach(({ item }: { item: JSX.Element }) => {
                    const taskId = item?.props?.task?.taskId;
                    if (taskId) visibleTaskIds.add(String(taskId));
                });
                taskVisibilityBus.notify(visibleTaskIds);

                // 检测 EmptyTasks（任务完成空态）cell 是否可见
                // 对齐 H5 CompletionPrompt 的 v-log.show（IntersectionObserver threshold 0.1）：
                // 只有空态真正进入视口才触发 TASK_BOTTOM_STYLE 上报，避免 FlatList
                // initialNumToRender 预渲染导致的「挂载即上报」虚假曝光
                const isEmptyTasksVisible = viewableItems.some(
                    ({ item }: { item: JSX.Element }) => item?.type === EmptyTasks,
                );
                if (isEmptyTasksVisible) {
                    emptyTasksVisibilityBus.notify();
                }
                /** 通用可见性item方案 */
                const viewableKeys = new Set<string>();
                viewableItems.forEach(({ item }: { item: JSX.Element }) => {
                    const visibilityKey = item?.props?.visibilityKey;
                    if (visibilityKey) viewableKeys.add(String(visibilityKey));
                });
                keyVisibilityBus.notify(viewableKeys);

                viewableItems.forEach(({ item }: { item: JSX.Element }) => {
                    const { props: propsV2 } = item ?? {};
                    const shouldTriggerWaterfall =
                        waterfallRequest &&
                        waterfallRequest !== -1 &&
                        propsV2?.index >= waterfallRequest;

                    if ([UnionMatrixTaskItem, AnimatedTaskItem].includes(item.type)) {
                        reportShowedDailyTask(propsV2.task, propsV2.index);
                        reportShowDspTask(propsV2.task);
                        if (shouldTriggerWaterfall) {
                            setIsIntersecting(true);
                        }
                        // ZSKTODO 唤端曝光逻辑写在这里，case：跳页后返回赚钱页，唤端任务不会重新请求广告
                        const task = item.props?.task;
                        if (
                            task?.jumpType === TaskAction.matrixAdLaunch &&
                            'autoAdQuery' in task.extParams &&
                            task?.extParams?.autoAdQuery &&
                            !isPreRendering() &&
                            !adLaunchPreFetchRef.current
                        ) {
                            adLaunchPreFetchRef.current = true;
                            preFetchAd(task.extParams?.advanceProductName);
                        }
                    }
                });
            },
            [
                setIntegrationTaskCardVisible,
                frontEndSwitchMapRef,
                setIsIntersecting,
                refreshPopup,
                waterfallRequest,
                reportShowedDailyTask,
                reportShowDspTask,
                reportFirstScreenTaskAreaRendered,
                preFetchAd,
            ],
        );

        const viewabilityConfigCallbackPairs = useRef([
            {
                viewabilityConfig: {
                    itemVisiblePercentThreshold: 1,
                },
                onViewableItemsChanged,
            },
        ]);

        // ENCOURAGE_SCROLL_OFFSET dispatch 侧 throttle：leading 模式，最快 64ms 发一次
        // 避免 JS 线程积压后批量回调导致 listener 侧 debounce 无法正常落地
        const sendScrollOffsetThrottled = useRef(
            throttle(
                (y: number) => eventBus.sendEvent(EventBusType.ENCOURAGE_SCROLL_OFFSET, { y }),
                200,
                true, // leading
            ),
        ).current;

        // 阶梯红包改版实验态：用 Animated.event + useNativeDriver:true 在原生线程驱动 scrollY，
        // 让背景图 translateY 与 FlatList 滚动完美同步，避免 JS 线程 setValue 滞后导致的波纹抖动。
        // listener 仍在 JS 线程执行业务逻辑（handleScroll + 滚动日志 + 偏移量上报）。
        const onScrollHandler = useMemo(
            () =>
                Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
                    useNativeDriver: true,
                    listener(event: NativeSyntheticEvent<NativeScrollEvent>) {
                        handleScroll(event);
                        const currentScrollY = event.nativeEvent.contentOffset.y;

                        // 判断当前滚动位置是在任务区域还是feed区域
                        const positionType: 'task' | 'feed' = pageAreaBottomVisibleRef.current
                            ? 'feed'
                            : 'task';
                        // 上报滚动日志（带防抖）
                        scrollLogger({
                            positionType,
                            scrollY: currentScrollY,
                        });
                        // 发送滚动偏移量，供 merchantFeed 实时计算 TimeStick 可见性
                        // throttle 64ms leading，防止 JS 线程卡顿后积压事件批量 dispatch 导致 listener debounce 失效
                        sendScrollOffsetThrottled(currentScrollY);
                        // 页面滚动期间只更新通用状态；连续 200ms 无滚动后，两个预加载 Hook 重新检查当前视口。
                        markScrolling();
                    },
                }),
            [handleScroll, markScrolling, scrollY, sendScrollOffsetThrottled],
        );

        return (
            <ScrollProvider scrollRef={flatListRef}>
                <AnimatedFlatList
                    stickyHeaderIndices={[0]}
                    ref={flatListRef}
                    style={[styles.container, { marginTop: navBarTop - ladderRedPackTopRoom }]}
                    contentContainerStyle={{
                        paddingBottom: barBottom,
                        paddingTop: ladderRedPackTopRoom,
                    }}
                    data={rows}
                    keyExtractor={(item, index) =>
                        item.key ? String(item.key) : item.type + index
                    }
                    renderItem={renderItem}
                    CellRendererComponent={RowCellRenderer}
                    onScroll={onScrollHandler}
                    onTouchStart={onTouchStart}
                    onScrollBeginDrag={handleScrollBeginDrag}
                    onMomentumScrollEnd={handleMomentumScrollEnd}
                    // 失败重试挂载条件按「深滚动活动期」判定（numToRender 已抬升）而非
                    // 连接参数 focusTaskId：三连等非 focusTaskId 链路经 prepareTaskScroll
                    // 滚动时，250ms 内行未完成测量会导致 scrollToIndex 同步 throw 且无
                    // 重试路径（表现为「偶发不滚、手动滚一点才定位」，2026-11-11 实锤）
                    onScrollToIndexFailed={
                        numToRender > INITIAL_NUM_TO_RENDER ? onScrollToIndexFailed : undefined
                    }
                    scrollEventThrottle={64}
                    onEndReachedThreshold={0.5}
                    viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairs.current}
                    bounces={false}
                    initialNumToRender={Math.max(initialNumToRender, numToRender)}
                    windowSize={3}
                    maxToRenderPerBatch={5}
                    ListFooterComponent={
                        <View>
                            <WrapMerchantFeed />
                            <PageFooter />
                        </View>
                    }
                />
            </ScrollProvider>
        );
    },
);
const ScrollFlatList = memo(ScrollFlatListBase);

export default ScrollFlatList;
