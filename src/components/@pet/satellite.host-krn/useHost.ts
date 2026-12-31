import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, NativeEventEmitter, NativeModules } from 'react-native';
import { invoke } from '@kds/bridge-lite';
import { usePageLifecycle } from '@kds/krn-page-lifecycle';
import { useAppInitialProps } from '@mfe/plus';
import { RadarActionName, useCaptureDebugLog } from '@pet/satellite.utils-krn';
import { Host } from './host';
import {
    type ChannelMessage,
    type Container,
    type ContainerOptions,
    type EventMethods,
} from './types';

export type UseHostOptions = Partial<ContainerOptions> & {
    /**
     * 用 scheme initialProps.data 先渲染；握手失败 / open 空结果时也不清空。
     * 仅适合「业务 data 已完整打进 scheme、展示不依赖通道就绪」的弹窗（如收益排行榜主动打开）。
     * 默认 false，其它弹窗仍等握手成功后再 setData。
     */
    seedFromInitialProps?: boolean;
};

/** scheme / initialProps 里的 data 可能是对象或 JSON 字符串 */
function parseInitialData<Data>(raw: unknown): Data | null {
    if (raw == null || raw === '') {
        return null;
    }
    if (typeof raw === 'object') {
        return raw as Data;
    }
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw) as Data;
        } catch {
            try {
                return JSON.parse(decodeURIComponent(raw)) as Data;
            } catch {
                return null;
            }
        }
    }
    return null;
}

function parseChannelConfig(raw: unknown): { connectTimeout?: number } | null {
    if (raw == null || raw === '') {
        return null;
    }
    if (typeof raw === 'object') {
        return raw as { connectTimeout?: number };
    }
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw) as { connectTimeout?: number };
        } catch {
            try {
                return JSON.parse(decodeURIComponent(raw)) as { connectTimeout?: number };
            } catch {
                return null;
            }
        }
    }
    return null;
}

// 封装 for krn
export const useHost = <Data = any, Message = any>(
    options?: UseHostOptions,
): Container<Data, Message> => {
    const { seedFromInitialProps = false, ...lifecycleOptions } = options ?? {};
    const appInitialProps = useAppInitialProps();
    const { channelId, data = {}, rootTag } = appInitialProps;
    const propsData = useMemo(
        () => (seedFromInitialProps ? parseInitialData<Data>(data) : null),
        [data, seedFromInitialProps],
    );
    const channelConfig = useMemo(
        () =>
            seedFromInitialProps
                ? parseChannelConfig(appInitialProps['channelConfig'])
                : null,
        [appInitialProps, seedFromInitialProps],
    );

    const initData = useRef<Data | null>(propsData);
    // 默认 null：等握手；seed 模式用 scheme data 预渲染
    const [curData, setCurData] = useState<Data | null>(propsData);
    const [closed, setClosed] = useState(false);
    const [showContent, setShowContent] = useState(false);

    useEffect(() => {
        BackHandler.addEventListener('hardwareBackPress', () => true);
    }, []);

    NativeModules.KRNBasic.setSlideBack({
        enabled: false, //  true: 打开滑动返回  false ：关闭滑动返回
        rootTag,
    });

    const eventEmitter = new NativeEventEmitter(NativeModules.KdsEvent);

    const eventMethods: EventMethods<Data, Message> = useMemo(() => {
        return {
            subscribe(params) {
                const { type: eventType, listener } = params;
                eventEmitter?.addListener(eventType, listener);
            },
            dispatch(params) {
                return invoke('event.dispatchGlobalEvent', params);
            },
            remove(params) {
                const { type: eventType, listener } = params;
                eventEmitter?.removeListener(eventType, listener);
            },
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 上报
    const { log, error, warn, info, actionStart, actionEnd } = useCaptureDebugLog(
        rootTag,
        'host-krn',
    );

    const reportMethods = useMemo(() => {
        return {
            log,
            error,
            warn,
            info,
            actionStart,
            actionEnd,
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // host 实例
    const hostInstance = useMemo(() => {
        return new Host<Data, Message>(String(channelId), eventMethods, reportMethods);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [channelId]);

    useEffect(() => {
        (async function init() {
            try {
                if (seedFromInitialProps && channelConfig?.connectTimeout) {
                    hostInstance.setConnectTimeout(channelConfig.connectTimeout);
                }
                actionStart(RadarActionName.safe_channel, { channelId });
                const openPayload = (seedFromInitialProps ? propsData ?? data : data) as Data;
                const d = await hostInstance.open(openPayload);
                if (seedFromInitialProps) {
                    // 勿用空结果覆盖 scheme 预置 data
                    if (d != null) {
                        initData.current = d;
                        setCurData(() => d);
                    } else if (propsData) {
                        initData.current = propsData;
                        setCurData(() => propsData);
                    }
                } else {
                    initData.current = d;
                    setCurData(() => d);
                }
            } catch (e) {
                console.log(e);
                if (seedFromInitialProps && propsData) {
                    initData.current = propsData;
                    setCurData(() => propsData);
                }
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sendMessage = useCallback(
        (message: Message) => {
            hostInstance.sendMessage(message);
        },
        [hostInstance],
    );

    hostInstance.onUpdate((newData: Data) => {
        initData.current = { ...(initData.current as Data), ...newData };
        setCurData(d => ({ ...(d as Data), ...newData }));
    });

    const close = (
        result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result'],
    ) => {
        // 挥手
        hostInstance.close(result);
    };

    hostInstance.onMounted = () => {
        lifecycleOptions?.onMounted?.();
        setShowContent(() => true);
    };

    hostInstance.onUnMounted = () => {
        lifecycleOptions?.onUnMounted?.();
    };

    hostInstance.errorCallback = (e: any) => {
        lifecycleOptions?.onError?.(e);
    };

    hostInstance.closeCallback = () => {
        // 回调
        lifecycleOptions?.beforeClose?.();
        setShowContent(() => false);
        // 关容器
        setClosed(() => true);
        actionEnd(RadarActionName.safe_channel, { channelId });
        NativeModules.KRNBasic.exitPageWithInfo({
            animate: 0,
            viewTag: rootTag,
        });
    };

    // 【废弃 不允许直接修改client传过来的数据】：当前数据发生变化自动发一条更新事件
    // useEffect(() => {
    //   if (!curData) return;
    //   if (JSON.stringify(curData) === JSON.stringify(initData.current)) return;
    //   hostInstance.updateData(curData);
    // }, [curData, hostInstance]);

    usePageLifecycle({
        rootTag,
        onPageShow() {
            hostInstance.reconnect();
        },
        onPageHide() {
            hostInstance.pauseHeartbeat();
        },
        onAppInactive() {},
    });

    const updateData = (d: Data) => {
        hostInstance.updateData(d);
    };

    const onMessage = (callback: (messages: Message[]) => void) => {
        hostInstance.onMessage(callback);
    };

    return {
        closed,
        showContent,
        data: curData,
        close,
        sendMessage,
        updateData,
        onMessage,
    };
};
