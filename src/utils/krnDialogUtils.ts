/**
 * KRN弹窗通用工具方法
 * 提供打开KRN弹窗的公共方法，可在任何地方复用
 */

/**
 * KRN弹窗类型前缀
 */
export const KwaiPrefix = {
    popup: 'kwai://kds/react/dialog',
    sheet: 'kwai://kds/react/bottom_sheet',
    widget: 'kwai://kds/react',
} as const;

/**
 * KRN弹窗类型
 */
export type KRNDialogType = keyof typeof KwaiPrefix;

/**
 * KRN弹窗配置参数
 */
export interface KRNDialogConfig {
    /** 弹窗类型，默认 'popup' */
    type?: KRNDialogType;
    /** bundle信息 */
    bundleInfo?: {
        /** bundleId */
        bundleId: string;
        /** 组件名称 */
        componentName?: string;
        /** 最小bundle版本 */
        minBundleVersion?: string;
    };
    /** 弹窗名称 */
    popupName?: string;
    /** 主题样式 */
    themeStyle?: number;
    /** 遮罩透明度 */
    maskOpacity?: number;
    /** 背景颜色 */
    bgColor?: string;
    /** 高度 */
    height?: string;
    /** 是否使用DialogV2 */
    useDialogV2?: number;
    /** 位置 */
    gravity?: 'top' | 'bottom' | 'center';
}

/**
 * KRN弹窗回调配置
 */
export interface KRNDialogCallbacks {
    /** 挂载完成回调 */
    onMounted?: () => void;
    /** 卸载完成回调 */
    onUnMounted?: (data?: any) => void;
    /** 弹窗错误回调（客户端 onError / 容器异常） */
    onError?: (error: any) => void;
    /** 关闭前回调 */
    beforeClose?: () => void;
    /** 消息处理回调 */
    onMessage?: (messages: any[]) => void;
}

/**
 * 打开KRN弹窗的参数
 */
export interface OpenKRNDialogParams {
    /** KRN客户端的openContainer方法 */
    openContainer: any;
    /** KRN弹窗配置 */
    config: KRNDialogConfig;
    /** 回调配置 */
    callbacks?: KRNDialogCallbacks;
    /** 页面埋点配置 */
    pvConfig?: {
        pageCode?: string;
        params?: Record<string, any>;
    };
    /** 额外信息 */
    extraInfo?: Record<string, any>;
}

/**
 * 创建KRN弹窗配置
 */
const createKRNConfig = (config: KRNDialogConfig, pvConfig?: any, extraInfo?: any) => {
    const dialogType = config.type || 'popup';

    return {
        type: dialogType,
        bundleInfo: {
            type: 'krn',
            schemeInfo: {
                popupName: config.popupName || 'default',
                themeStyle: config.themeStyle ?? 0,
                maskOpacity: config.maskOpacity ?? 0,
                bgColor: config.bgColor || '%2300000000',
                height: config.height || '1h',
                useDialogV2: config.useDialogV2 ?? 1,
                gravity: config.gravity || 'top',
            },
            bundleId: config.bundleInfo?.bundleId || '',
            componentName: config.bundleInfo?.componentName || 'main',
            minBundleVersion: config.bundleInfo?.minBundleVersion,
        },
        // 如果 extraInfo 有 data，将其传递下去，否则传空对象
        data: extraInfo?.data ?? {},
        extraInfo: extraInfo || {
            intervals: {},
        },
        pvConfig: pvConfig || {
            pageCode: 'NEW_TASK_CENTER',
            params: {
                is_login: true,
            },
        },
    };
};

/**
 * 创建KRN弹窗选项
 */
const createKRNOptions = (callbacks?: KRNDialogCallbacks) => {
    return {
        onMounted() {
            callbacks?.onMounted?.();
        },
        onUnMounted(data?: any) {
            callbacks?.onUnMounted?.(data);
        },
        onError(e: any) {
            callbacks?.onError?.(e);
        },
        beforeClose() {
            callbacks?.beforeClose?.();
        },
    };
};

/**
 * 打开KRN弹窗的通用方法
 * @param params 弹窗参数配置
 * @returns Promise，包含弹窗控制方法（close、sendMessage、onMessage等）
 */
export const openKRNDialog = async (params: OpenKRNDialogParams) => {
    const { openContainer, config, callbacks, pvConfig, extraInfo } = params;

    if (!openContainer) {
        throw new Error('openContainer is required');
    }

    if (!config.bundleInfo?.bundleId) {
        throw new Error('bundleId is required');
    }

    // 创建弹窗配置
    const krnConfig = createKRNConfig(config, pvConfig, extraInfo);
    const krnOptions = createKRNOptions(callbacks);

    // 打开KRN弹窗
    const { closePromise, close, sendMessage, onMessage } = await openContainer(
        krnConfig,
        krnOptions,
    );

    // 如果有消息处理回调，注册消息监听
    if (callbacks?.onMessage && onMessage) {
        onMessage((messages: any[]) => {
            callbacks.onMessage?.(messages);
        });
    }

    return {
        closePromise,
        close,
        sendMessage,
        onMessage,
    };
};

/**
 * 从linkUrl解析KRN参数
 * @param linkUrl 链接地址
 * @param extParams 额外参数
 * @returns KRN配置对象
 */
export const parseKRNConfigFromUrl = (
    linkUrl?: string,
    extParams?: any,
): KRNDialogConfig | undefined => {
    if (!linkUrl) {
        return undefined;
    }

    try {
        const url = new URL(linkUrl);
        const bundleId = url.searchParams.get('bundleId');
        const componentName = url.searchParams.get('componentName');
        const minBundleVersion = url.searchParams.get('minBundleVersion');
        const popupName = url.searchParams.get('popupName');

        if (!bundleId) {
            return undefined;
        }

        return {
            bundleInfo: {
                bundleId,
                componentName: componentName || extParams?.bundleInfo?.componentName || 'main',
                minBundleVersion: minBundleVersion || extParams?.bundleInfo?.minBundleVersion || '',
            },
            popupName: popupName || 'default',
        };
    } catch (e) {
        console.warn('Failed to parse KRN config from linkUrl:', e);
        return undefined;
    }
};

/**
 * KRN 弹窗通信 intervals 配置（对齐 satellite.client-krn 的 IntervalConfig）
 * 用于控制弹窗 bundle 与主 bundle 握手重试/心跳等行为
 */
export interface KRNDialogIntervals {
    /** 最大重连次数，默认 10（对齐 dialogManager） */
    maxReconnectAttempts?: number;
    /** 重连间隔（ms） */
    reconnectInterval?: number;
    /** 每次握手超时（ms），默认 1500（对齐 dialogManager） */
    connectTimeout?: number;
    /** 节流间隔（ms） */
    throttleInterval?: number;
    /** 心跳检测间隔（ms） */
    heartbeatInterval?: number;
    /** 心跳超时（ms） */
    heartbeatTimeout?: number;
    /** 关闭超时（ms） */
    closeTimeout?: number;
}

/**
 * KRN 弹窗控制器，由 createSimpleKRNDialog 在 onMessage 回调中注入
 * 让调用方收到消息后能主动关弹窗 / 回发消息，对齐 dialogManager 的 container 能力
 */
export interface KRNDialogController {
    /** 关闭弹窗，result 会作为 closePromise 的 resolve 值 */
    close: (result?: any) => void;
    /** 向弹窗（host）发送消息 */
    sendMessage: (message: any) => void;
}

/**
 * 简化参数的 KRN 弹窗配置
 */
export interface SimpleKRNDialogParams {
    /** 弹窗类型，默认 'popup' */
    type?: KRNDialogType;
    /** bundleId（必填） */
    bundleId: string;
    /** 组件名称，默认 'main' */
    componentName?: string;
    /** 最小bundle版本 */
    minBundleVersion?: string;
    /** 弹窗名称，默认 'default' */
    popupName?: string;
    /** 传递给弹窗的数据，会在 useHost 的 data 中获取 */
    data?: any;
    /** 通信 intervals 配置，覆盖 Client 默认值（默认 maxReconnectAttempts=3, connectTimeout=1000，本地 dev 易握手失败） */
    intervals?: KRNDialogIntervals;
    /** 挂载完成回调 */
    onMounted?: () => void;
    /** 卸载完成回调 */
    onUnMounted?: (data?: any) => void;
    /** 弹窗错误回调（客户端 onError / 容器异常） */
    onError?: (message?: any) => void;
    /** 容器 onError 时不回调 onUnMounted/openContainer，必须自动关闭弹窗，否则队列占位 */
    autoCloseOnError?: boolean;
    /**
     * 消息处理回调。收到弹窗 sendMessage 发来的消息时触发。
     * @param messages 批量消息数组
     * @param controller 弹窗控制器，用于在处理过程中关弹窗/回发消息
     */
    onMessage?: (messages: any[], controller: KRNDialogController) => void;
}

/**
 * 创建简化的 KRN 弹窗打开函数
 * @param openContainer KRN客户端的openContainer方法
 * @returns 简化的打开弹窗方法
 */
export const createSimpleKRNDialog = (openContainer: any) => {
    /**
     * 简化版打开KRN弹窗方法
     * @param params 简化参数
     */
    return async (params: SimpleKRNDialogParams) => {
        const {
            type = 'popup',
            bundleId,
            componentName = 'main',
            minBundleVersion,
            popupName = 'default',
            data,
            intervals,
            onMounted,
            onUnMounted,
            onError,
            autoCloseOnError = true,
            onMessage,
        } = params;

        // ---- 失败收敛状态（对齐 ContainerPopup 的统一处理）----
        type DialogSettlementStatus =
            | 'idle'
            | 'mounted'
            | 'error-settled'
            | 'unmounted-settled'
            | 'promise-settled';
        let settlementStatus: DialogSettlementStatus = 'idle';
        let closeRef: ((result?: any) => void) | null = null;
        let pendingCloseResult: any = undefined;
        let hasPendingClose = false;
        let closeRequested = false;
        let rawCloseCalled = false;
        let failureTimer: ReturnType<typeof setTimeout> | null = null;
        let unmountedTimer: ReturnType<typeof setTimeout> | null = null;
        let closeSettlementTimer: ReturnType<typeof setTimeout> | null = null;
        let resolveCloseFallback: ((result: any) => void) | null = null;
        const closeFallbackPromise = new Promise<any>(resolve => {
            resolveCloseFallback = resolve;
        });

        const clearFailureTimer = () => {
            if (failureTimer) {
                clearTimeout(failureTimer);
                failureTimer = null;
            }
        };

        const clearUnmountedTimer = () => {
            if (unmountedTimer) {
                clearTimeout(unmountedTimer);
                unmountedTimer = null;
            }
        };

        const clearCloseSettlementTimer = () => {
            if (closeSettlementTimer) {
                clearTimeout(closeSettlementTimer);
                closeSettlementTimer = null;
            }
        };

        const clearLifecycleTimers = () => {
            clearFailureTimer();
            clearUnmountedTimer();
            clearCloseSettlementTimer();
        };

        // 主动关闭后宿主可能不回包，超时仅兜底结束调用方等待，不代表底层容器已卸载。
        const scheduleCloseSettlementFallback = () => {
            if (closeSettlementTimer) return;
            closeSettlementTimer = setTimeout(() => {
                closeSettlementTimer = null;
                resolveCloseFallback?.({ krnDialogFailure: 'close_timeout' });
            }, intervals?.closeTimeout ?? 1500);
        };

        const requestClose = (result?: any, force = false) => {
            if (settlementStatus === 'promise-settled') return;
            // settle 入口与外部 close() 统一幂等：发起过 close 请求后，后续 requestClose 不再重复触发；
            // 仅强制重放（openContainer 返回后冲销 pending close）可绕过该守卫。
            // 真正的底层 rawClose 是否已执行由 close() 内的 rawCloseCalled 兜底，二者语义分离：
            // “已请求”不等于“底层已调用”，避免 requestClose 置位 closeRequested 后被 close() 的守卫拦截
            if (closeRequested && !force) return;
            if (!closeRef) {
                pendingCloseResult = result;
                hasPendingClose = true;
                return;
            }
            closeRequested = true;
            try {
                closeRef(result);
            } catch (e) {
                console.warn('krn dialog settle close failed:', e);
            }
            scheduleCloseSettlementFallback();
        };

        /** 失败统一收敛：通知调用方；开启自动关闭且取得容器控制器后，通过关闭回包或超时兜底结束等待。 */
        const settleByError = (reason: string, error?: any) => {
            if (settlementStatus === 'error-settled' || settlementStatus === 'promise-settled')
                return;
            if (settlementStatus === 'unmounted-settled') {
                // 卸载收敛后到达的迟到错误：不再改写收敛状态或二次 close
                return;
            }
            settlementStatus = 'error-settled';
            clearLifecycleTimers();
            onError?.(error);
            if (autoCloseOnError) {
                requestClose({ krnDialogFailure: reason });
            }
        };

        const krnConfig = createKRNConfig(
            {
                type,
                bundleInfo: {
                    bundleId,
                    componentName,
                    minBundleVersion,
                },
                popupName,
            },
            undefined,
            { intervals, data },
        );
        const krnOptions = createKRNOptions({
            onMounted() {
                clearFailureTimer();
                // codeflicker-fix: LOGIC-Issue-001/llb7li019h09akmbes8b
                if (settlementStatus === 'error-settled') {
                    requestClose();
                    return;
                }
                settlementStatus = 'mounted';
                onMounted?.();
            },
            onUnMounted(unmountData?: any) {
                settlementStatus = 'unmounted-settled';
                clearFailureTimer();
                // satellite 约定（见 useKrnClient.onUnMounted → resolve）：正常关闭会同步先触发本回调、
                // 之后才 resolve closePromise。立即补 close 会与关闭中的握手竞争，
                // 因此延后到宏任务判断：正常关闭时 settlementStatus 已被 .then 置为 promise-settled 则跳过，
                // 仅 closePromise 悬挂的异常卸载才兜底补 close，防止调用方等待方永久占位
                unmountedTimer = setTimeout(() => {
                    unmountedTimer = null;
                    if (settlementStatus === 'unmounted-settled' && autoCloseOnError) {
                        requestClose({ krnDialogFailure: 'container_unmounted' });
                    }
                }, 0);
                onUnMounted?.(unmountData);
            },
            onError(e: any) {
                console.log('🐯 simple krn dialog error', e);
                settleByError(
                    settlementStatus === 'mounted'
                        ? 'container_error_after_mount'
                        : 'container_error',
                    e,
                );
            },
        });

        // 打开KRN弹窗
        const {
            closePromise,
            close: rawClose,
            sendMessage,
            onMessage: registerOnMessage,
        } = await openContainer(krnConfig, krnOptions);
        const close = (result?: any) => {
            // 幂等以“底层 rawClose 是否已真正执行”为准，而非 closeRequested：
            // 否则 requestClose 先置位 closeRequested 再调 closeRef 会被此守卫拦截，
            // 导致失败收敛路径的 rawClose 永不执行（P0 互锁）
            if (rawCloseCalled || settlementStatus === 'promise-settled') return;
            rawCloseCalled = true;
            try {
                rawClose(result);
            } catch (e) {
                console.warn('krn dialog close failed:', e);
            }
            scheduleCloseSettlementFallback();
        };
        closeRef = close;
        if (hasPendingClose) {
            const closeResult = pendingCloseResult;
            pendingCloseResult = undefined;
            hasPendingClose = false;
            // 重放取得控制器前暂存的关闭请求，确保早到的错误不会丢失关闭动作。
            requestClose(closeResult, true);
        }

        // 打开超时兜底：与 ContainerPopup 对齐，(重试次数+1)*单次握手超时+缓冲，未 mount 且未收敛时强制收敛
        const effIntervals = intervals ?? {};
        const maxAttempts = effIntervals.maxReconnectAttempts ?? 3;
        const connectTimeoutMs = effIntervals.connectTimeout ?? 1000;
        failureTimer = setTimeout(
            () => {
                if (settlementStatus === 'idle') {
                    settleByError('open_timeout');
                }
            },
            (maxAttempts + 1) * connectTimeoutMs + 1000,
        );

        const settledClosePromise = Promise.race([
            Promise.resolve(closePromise),
            closeFallbackPromise,
        ]);

        const markPromiseSettled = () => {
            settlementStatus = 'promise-settled';
            closeRequested = true;
            clearLifecycleTimers();
        };

        // closePromise 一旦 resolve（用户正常关闭等），标记收敛；主动 close 后若宿主不回包，
        // closeFallbackPromise 会在 closeTimeout 后兜底，避免调用方永久 pending。
        settledClosePromise.then(markPromiseSettled, markPromiseSettled);

        // 构造控制器，注入到 onMessage 回调，让调用方能关弹窗/回发消息
        const controller: KRNDialogController = { close, sendMessage };

        // 注册消息监听：弹窗 host 侧 sendMessage 发来的消息会走这里
        // 如果不注册，client.ts 的 _defaultListener 会静默吞掉，导致主 bundle 永远收不到消息
        if (onMessage && registerOnMessage) {
            registerOnMessage((messages: any[]) => {
                onMessage(messages, controller);
            });
        }

        return {
            closePromise: settledClosePromise,
            close,
            sendMessage,
            onMessage: registerOnMessage,
        };
    };
};
