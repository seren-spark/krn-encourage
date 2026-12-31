import { useCallback, useEffect, useState } from 'react';
import { create } from '@gundam/krn-plugin-zustand';
import { invoke } from '@kds/bridge-lite';
import { useAppInitialProps } from '@mfe/plus';
import { isAndroid } from '@/utils/is';
import { KwaiLinkSourceTypes } from '../types';
import { keyVisibilityBus } from '../utils/keyVisibilityBus';

const EARN_PAGE_OPTIMIZATION_KSWITCH_KEY = 'earnPageOptimizationConfig';

type AnimatedImagePlaybackState = {
    pageVisible: boolean;
    pauseAnimOnScrollEnabled: boolean;
    disableImgAnimEnabled: boolean;
    idleMiniAppPreloadEnabled?: boolean;
    idleMiniGamePredownloadEnabled?: boolean;
};

type AnimatedImagePlaybackActions = {
    reset: () => void;
    setPageVisible: (visible: boolean) => void;
    setPauseAnimOnScrollEnabled: (enabled: boolean) => void;
    setDisableImgAnimEnabled: (enabled: boolean) => void;
    setIdleMiniAppPreloadEnabled: (enabled: boolean) => void;
    setIdleMiniGamePredownloadEnabled: (enabled: boolean) => void;
};

type KswitchResponse = {
    data?: Array<{
        key?: string;
        value?: unknown;
    }>;
};

const [animatedImagePlaybackStoreProvider, useAnimatedImagePlaybackStore] = create<
    AnimatedImagePlaybackState & AnimatedImagePlaybackActions
>()(set => ({
    pageVisible: true,
    pauseAnimOnScrollEnabled: false,
    disableImgAnimEnabled: false,
    idleMiniAppPreloadEnabled: undefined,
    idleMiniGamePredownloadEnabled: undefined,
    reset() {
        set({
            pageVisible: true,
            pauseAnimOnScrollEnabled: false,
            disableImgAnimEnabled: false,
            idleMiniAppPreloadEnabled: undefined,
            idleMiniGamePredownloadEnabled: undefined,
        });
    },
    setPageVisible(visible) {
        set({ pageVisible: visible });
    },
    setPauseAnimOnScrollEnabled(enabled) {
        set({ pauseAnimOnScrollEnabled: enabled });
    },
    setDisableImgAnimEnabled(enabled) {
        set({ disableImgAnimEnabled: enabled });
    },
    setIdleMiniAppPreloadEnabled(enabled) {
        set({ idleMiniAppPreloadEnabled: enabled });
    },
    setIdleMiniGamePredownloadEnabled(enabled) {
        set({ idleMiniGamePredownloadEnabled: enabled });
    },
}));

const canOptimizeAnimatedImage = (source?: string): boolean =>
    isAndroid &&
    (source === KwaiLinkSourceTypes.timer || source === KwaiLinkSourceTypes.bottom_guide_first);

type AnimatedImageOptimizationSwitches = {
    pauseAnimOnScrollEnabled: boolean;
    disableImgAnimEnabled: boolean;
    idleMiniAppPreloadEnabled: boolean;
    idleMiniGamePredownloadEnabled: boolean;
};

type EarnPageOptimizationConfig = {
    pauseAnimOnScroll?: boolean;
    disableImgAnim?: boolean;
    idleMiniAppPreload?: boolean;
    idleMiniGamePredownload?: boolean;
};

const parseEarnPageOptimizationConfig = (value: unknown): EarnPageOptimizationConfig => {
    if (typeof value === 'object' && value !== null) {
        return value as EarnPageOptimizationConfig;
    }
    if (typeof value !== 'string' || !value) return {};
    try {
        return JSON.parse(value) as EarnPageOptimizationConfig;
    } catch {
        return {};
    }
};

const readOptimizationSwitches = async (): Promise<AnimatedImageOptimizationSwitches> => {
    try {
        const result = (await invoke('tool.getKswitchData', {
            keys: [{ key: EARN_PAGE_OPTIMIZATION_KSWITCH_KEY }],
        })) as KswitchResponse;
        const earnPageOptimizationValue = result?.data?.find(
            item => item?.key === EARN_PAGE_OPTIMIZATION_KSWITCH_KEY,
        )?.value;
        const earnPageOptimizationConfig =
            parseEarnPageOptimizationConfig(earnPageOptimizationValue);
        return {
            pauseAnimOnScrollEnabled: earnPageOptimizationConfig.pauseAnimOnScroll === true,
            disableImgAnimEnabled: earnPageOptimizationConfig.disableImgAnim === true,
            idleMiniAppPreloadEnabled: earnPageOptimizationConfig.idleMiniAppPreload === true,
            idleMiniGamePredownloadEnabled:
                earnPageOptimizationConfig.idleMiniGamePredownload === true,
        };
    } catch {
        return {
            pauseAnimOnScrollEnabled: false,
            disableImgAnimEnabled: false,
            idleMiniAppPreloadEnabled: false,
            idleMiniGamePredownloadEnabled: false,
        };
    }
};

/**
 * 赚钱页动图播放控制器。
 *
 * 一个页面实例只需在根组件调用一次。模块只拥有准入、KSwitch 和播放状态，不监听原始事件；
 * 既有普通 appearing 与缓存 syncPageVisible 入口调用返回的语义同步函数，保持原事件时序。
 */
export const useSyncAnimatedImageVisibility = (): ((visible: boolean) => void) => {
    const { source } = useAppInitialProps();
    const eligible = canOptimizeAnimatedImage(source as string | undefined);
    const setPageVisible = useAnimatedImagePlaybackStore(state => state.setPageVisible);

    return useCallback(
        (visible: boolean) => {
            if (eligible) setPageVisible(visible);
        },
        [eligible, setPageVisible],
    );
};

export const useAnimatedImagePlaybackController = (): void => {
    const setPauseAnimOnScrollEnabled = useAnimatedImagePlaybackStore(
        state => state.setPauseAnimOnScrollEnabled,
    );
    const setDisableImgAnimEnabled = useAnimatedImagePlaybackStore(
        state => state.setDisableImgAnimEnabled,
    );
    const setIdleMiniAppPreloadEnabled = useAnimatedImagePlaybackStore(
        state => state.setIdleMiniAppPreloadEnabled,
    );
    const setIdleMiniGamePredownloadEnabled = useAnimatedImagePlaybackStore(
        state => state.setIdleMiniGamePredownloadEnabled,
    );

    useEffect(() => {
        let disposed = false;
        void readOptimizationSwitches().then(
            ({
                pauseAnimOnScrollEnabled,
                disableImgAnimEnabled,
                idleMiniAppPreloadEnabled,
                idleMiniGamePredownloadEnabled,
            }) => {
                if (disposed) return;
                setPauseAnimOnScrollEnabled(pauseAnimOnScrollEnabled);
                setDisableImgAnimEnabled(disableImgAnimEnabled);
                setIdleMiniAppPreloadEnabled(idleMiniAppPreloadEnabled);
                setIdleMiniGamePredownloadEnabled(idleMiniGamePredownloadEnabled);
            },
        );
        return () => {
            disposed = true;
        };
    }, [
        setPauseAnimOnScrollEnabled,
        setDisableImgAnimEnabled,
        setIdleMiniAppPreloadEnabled,
        setIdleMiniGamePredownloadEnabled,
    ]);
};

/** 仅供 Store 聚合层注册；业务代码只使用下方两个 Hook。 */
export { animatedImagePlaybackStoreProvider };

/** 下挂 Banner 是否禁用动图资源映射，仅严格 true 时展示原始静态首帧。 */
export const useDisableImgAnimEnabled = (): boolean =>
    useAnimatedImagePlaybackStore(state => state.disableImgAnimEnabled);

/** 小程序是否等待列表停稳后预加载；undefined 表示配置尚未读取。 */
export const useIdleMiniAppPreloadEnabled = (): boolean | undefined =>
    useAnimatedImagePlaybackStore(state => state.idleMiniAppPreloadEnabled);

/** 小游戏是否等待列表停稳后预下载；undefined 表示配置尚未读取。 */
export const useIdleMiniGamePredownloadEnabled = (): boolean | undefined =>
    useAnimatedImagePlaybackStore(state => state.idleMiniGamePredownloadEnabled);

/**
 * 动图组件只消费最终播放结果：Android 指定入口随页面显隐暂停/恢复；
 * 传入 FlatList 行 visibilityKey 后，pauseAnimOnScroll 开启时离屏暂停、回屏恢复。
 */
export const useAnimatedImagePlayback = (visibilityKey?: string): boolean => {
    // source 在页面实例内固定，准入统一由显隐同步入口控制；非准入实例保持 true。
    const pagePlaybackAllowed = useAnimatedImagePlaybackStore(state => state.pageVisible);
    const pauseAnimOnScrollEnabled = useAnimatedImagePlaybackStore(
        state => state.pauseAnimOnScrollEnabled,
    );
    const [itemVisible, setItemVisible] = useState(
        () => !visibilityKey || keyVisibilityBus.isVisibilityStateVisible(visibilityKey),
    );

    useEffect(() => {
        if (!visibilityKey || !pauseAnimOnScrollEnabled) {
            setItemVisible(true);
            return;
        }
        return keyVisibilityBus.subscribeVisibilityState(visibilityKey, setItemVisible);
    }, [pauseAnimOnScrollEnabled, visibilityKey]);

    const viewportPlaybackAllowed = !pauseAnimOnScrollEnabled || !visibilityKey || itemVisible;
    const playAnimatedImage = pagePlaybackAllowed && viewportPlaybackAllowed;

    return playAnimatedImage;
};
