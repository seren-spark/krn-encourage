import React, { forwardRef, memo, useImperativeHandle, useRef } from 'react';
import {
    type FlatList,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    Platform,
    Text,
    View,
} from 'react-native';
import { PlusStyle } from '@mfe/plus';
import HandUpEffectItem from '@/effects/@effect/effect_17345/EffectItem';
import { type IAdapterMethods } from '@pet/vision-krn.EffectRuntime';
import { useAssetAutoFold } from '../../hooks/fold/useAssetAutoFold';
import { useAssetStickyFold } from '../../hooks/fold/useAssetStickyFold';
import { useAutoScrollCoordinator } from '../../hooks/fold/useAutoScrollCoordinator';
import { useIdleActionAutoFold } from '../../hooks/fold/useIdleActionAutoFold';
import { useVideoCardAutoScroll } from '../../hooks/fold/useVideoCardAutoScroll';
import { usePageStore } from '../../store';
import BackToTopButton from '../backToTopButton';

const useDisplayOptimizationStyles = PlusStyle.create({
    idleActionEffect: {
        alignSelf: 'center',
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
        height: '100%',
        justifyContent: 'center',
        position: 'absolute',
        width: '100%',
        zIndex: 2000,
    },
    idleActionEffectInner: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    idleActionEffectText: {
        color: '#FFFCFC',
        fontSize: 18,
        fontWeight: Platform.OS === 'ios' ? '500' : 'bold',
        marginTop: 30,
    },
});

/** DisplayOptimizationController 对外暴露的方法 */
export interface DisplayOptimizationControllerRef {
    /** 滚动时调用（来自 FlatList onScroll），通知 idleAction 和 assetSticky 更新位置 */
    onScroll: (scrollY: number) => void;
    /** FlatList 触摸开始调用，取消自动队列并通知 idleAction */
    onTouchStart: () => void;
    /** 用户开始拖动时调用（来自 FlatList onScrollBeginDrag），标记触摸 + 取消协调器 + 通知 idleAction + 触发吸附折叠 */
    onScrollBeginDrag: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    /** 滚动惯性结束调用（来自 FlatList onMomentumScrollEnd），触发吸附折叠 */
    onMomentumScrollEnd: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

interface DisplayOptimizationControllerProps {
    /** FlatList ref，自动折叠/下滑通过它调 scrollToOffset */
    flatListRef: React.RefObject<FlatList>;
    /** AssetBar 状态，决定置顶按钮显隐 */
    assetBarStatus: 'hide' | 'show';
    /** 来自 useNoOperationHandGuide 的 suppressTimer，idleAction 首屏触发后屏蔽 8s 无操作引导 */
    suppressNoOperationGuideTimer: () => void;
}

/**
 * 显示优化控制器（feat/display-optimization 分支新增）
 *
 * 把"资产区自动折叠 / 资产区吸附折叠 / 视频大卡自动下滑 / 页面无操作自动下滑"四个自动行为
 * 的 hook 调用从 ModuleList 里抽出来，放到这个独立子组件中。
 *
 * 原因：这些 hook 内部 subscribe 了 noMask / tasks / popupsInit 等高频 store 字段，
 * 如果放在 ModuleList 里，每次 store 变化都会触发 ModuleList 重渲染（含 ScrollFlatList 父级）。
 * 抽到独立子组件后，这些重渲染被隔离在 Controller 内部，不会波及 ModuleList。
 *
 * 对外通过 forwardRef 暴露 FlatList 滚动/触摸事件处理方法，
 * ModuleList 在对应事件处理中委托调用。
 *
 * idleActionEffect 遮罩（zIndex: 2000, absolute）和 BackToTopButton（zIndex: 1000, absolute）
 * 也在本组件内渲染，通过 Fragment 返回，保证它们在 ModuleList Fragment 中的层级关系不变。
 */
const DisplayOptimizationControllerBase = forwardRef<
    DisplayOptimizationControllerRef,
    DisplayOptimizationControllerProps
>(({ flatListRef, assetBarStatus, suppressNoOperationGuideTimer }, ref) => {
    const styles = useDisplayOptimizationStyles();

    /* ============ 用户触摸标记 ============ */
    // 用户主动拖动 FlatList 时置 true，自动滚动（代码触发 scrollToOffset）不会触发
    const hasUserTouchedRef = useRef(false);

    /* ============ 间接调用 ref ============ */
    // 缓存 hook 暴露的方法，供下方 imperative handlers 稳定委托滚动和用户活动。
    const idleActionRef = useRef<{
        handleScroll: (y: number) => void;
        handleUserActivity: () => void;
    } | null>(null);
    const assetStickyRef = useRef<{
        handleScroll: (y: number) => void;
    } | null>(null);
    const idleEffectRef = useRef<IAdapterMethods>(null);

    /* ============ 置顶按钮显隐 ============ */
    const assetAutoFoldUpFlag = usePageStore(
        state => state.data?.data?.earnPageShowOptimize?.assetAutoFoldUpFlag === true,
    );
    const showBackToTopButton = assetBarStatus === 'show' && assetAutoFoldUpFlag;

    /* ============ 自动滚动/折叠协调器 ============ */
    const { register, cancel, setOnQueueComplete } = useAutoScrollCoordinator();

    /* ============ 页面无操作自动下滑 ============ */
    const {
        effectVisible,
        handleEffectEnded,
        handleScroll: handleIdleActionScroll,
        handleUserActivity,
    } = useIdleActionAutoFold({
        flatListRef,
        suppressNoOperationGuideTimer,
        registerToCoordinator: register,
        setOnQueueComplete,
    });
    idleActionRef.current = {
        handleScroll: handleIdleActionScroll,
        handleUserActivity,
    };

    /* ============ 视频大卡自动下滑 ============ */
    useVideoCardAutoScroll({
        flatListRef,
        hasUserTouchedRef,
        registerToCoordinator: register,
    });

    /* ============ 资产区自动折叠 ============ */
    useAssetAutoFold({
        flatListRef,
        hasUserTouchedRef,
        registerToCoordinator: register,
    });

    /* ============ 资产区吸附折叠 ============ */
    const {
        onScrollBeginDrag: onAssetStickyScrollBeginDrag,
        onMomentumScrollEnd: onAssetStickyMomentumScrollEnd,
        handleScroll: handleAssetStickyScroll,
    } = useAssetStickyFold({ flatListRef });
    assetStickyRef.current = {
        handleScroll: handleAssetStickyScroll,
    };

    /* ============ 对外暴露的方法 ============ */
    useImperativeHandle(
        ref,
        () => ({
            onScroll(scrollY: number) {
                // 只更新 idle 滚动位置，不重启 timer（自动滚动也会经过这里，用 isAutoScrollingRef 屏蔽）
                idleActionRef.current?.handleScroll(scrollY);
                // 资产区吸附折叠：debounce 检测滚动停止，iOS 上 onMomentumScrollEnd 不触发，靠这条路径兜底
                assetStickyRef.current?.handleScroll(scrollY);
            },
            onTouchStart() {
                hasUserTouchedRef.current = true;
                // FlatList 区域发生用户触摸时，立即取消首屏自动行为。
                // 不放在外层 View，避免改变 AssetBar 与 NavigationBar 的层级关系。
                cancel();
                idleActionRef.current?.handleUserActivity();
            },
            onScrollBeginDrag(event: NativeSyntheticEvent<NativeScrollEvent>) {
                hasUserTouchedRef.current = true;
                // 用户触摸 → 取消整个协调器队列，剩余 action 不再触发
                cancel();
                idleActionRef.current?.handleUserActivity();
                onAssetStickyScrollBeginDrag(event);
            },
            onMomentumScrollEnd: onAssetStickyMomentumScrollEnd,
        }),
        [cancel, onAssetStickyScrollBeginDrag, onAssetStickyMomentumScrollEnd],
    );

    return (
        <>
            {/* 页面无操作自动下滑动效 */}
            {effectVisible ? (
                <View style={styles.idleActionEffect} pointerEvents="none">
                    <View style={styles.idleActionEffectInner}>
                        <HandUpEffectItem
                            ref={idleEffectRef}
                            onEnded={handleEffectEnded}
                            onError={handleEffectEnded}
                        />
                        <Text style={styles.idleActionEffectText}>上滑查看更多</Text>
                    </View>
                </View>
            ) : null}
            {/* 置顶按钮 */}
            {showBackToTopButton ? <BackToTopButton flatListRef={flatListRef} /> : null}
        </>
    );
});

const DisplayOptimizationController = memo(DisplayOptimizationControllerBase);

export default DisplayOptimizationController;
