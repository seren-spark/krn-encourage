/* eslint-disable @typescript-eslint/no-shadow */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NativeEventEmitter, NativeModules } from 'react-native';
import { invoke } from '@kds/bridge-lite';
import { usePageLifecycle } from '@kds/krn-page-lifecycle';
import { useAppInitialProps } from '@mfe/plus';
import { RadarActionName, useCaptureDebugLog } from '@pet/satellite.utils-krn';
import { Client } from './client';
import { KwaiPrefix, defaultSchemeConfig } from './constant';
import type {
    ChannelMessage,
    Container,
    ContainerOptions,
    ContainerParams,
    EventMethods,
} from './types';
import { usePageState } from './usePageState';

const eventEmitter = new NativeEventEmitter(NativeModules.KdsEvent);
// 封装 for krn
export const useKrnClient = <Data = any, Message = any>() => {
    // 事件
    const eventMethods: EventMethods<Data, Message> = useMemo(() => {
        return {
            open(params) {
                return invoke('platform.loadUri', params);
            },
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
    }, []);

    const { rootTag } = useAppInitialProps();
    // 上报
    const { log, error, warn, info, actionStart, actionEnd } = useCaptureDebugLog(
        rootTag,
        'client-krn',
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

    const [clientData, setClientData] = useState<Data>();
    const [currentClient, setCurrentClient] = useState<Client<Data, Message>>();
    const hostData = useRef(clientData as Data);

    const { visible, setVisible, visibleRef, waitingPageVisible } = usePageState();

    // 在client侧调用 setClientData 导致状态变化，给host发一个 update 事件
    useEffect(() => {
        if (!currentClient || !clientData || !visible) {
            return;
        }
        if (JSON.stringify(hostData.current) === JSON.stringify(clientData)) {
            return;
        }
        currentClient.updateData(clientData);
    }, [currentClient, clientData, visible]);

    usePageLifecycle({
        rootTag,
        onPageShow() {
            if (currentClient) {
                currentClient.reconnect();
            }
            setVisible(true);
        },
        onPageHide() {
            if (currentClient) {
                currentClient.pauseHeartbeat();
            }
            setVisible(false);
        },
        onAppInactive() {},
    });

    useEffect(() => {
        NativeModules.KRNBasic.setSlideBack({
            enabled: !clientData, //  true: 打开滑动返回  false ：关闭滑动返回
            rootTag,
        });
    }, [rootTag, clientData]);

    const createContainer = useCallback(
        (
            params: ContainerParams<Data>,
            options?: Partial<ContainerOptions>,
        ): Container<Data, Message> => {
            const prefix = KwaiPrefix[params.type];
            const schemeParams = {
                ...defaultSchemeConfig,
                ...params.bundleInfo.schemeInfo,
                bundleId: params.bundleInfo.bundleId,
                componentName: params.bundleInfo.componentName,
                miniBundlerVersion: params.bundleInfo.miniBundlerVersion || 0,
                data: `${encodeURIComponent(JSON.stringify(params.data))}`,
            };
            const scheme = `${prefix}?${Object.entries(schemeParams)
                .map(([k, v], index) => `${index === 0 ? '' : '&'}${k}=${String(v)}`)
                .join('')}`;

            let resolve: (value: any) => void;
            // let reject: () => void;
            const closePromise = new Promise<any>(res => {
                resolve = res;
                //   reject = rej;
            });

            const clientInstance = new Client<Data, Message>(scheme, eventMethods, reportMethods, {
                ...(params?.extraInfo?.intervals || {}),
            });
            setCurrentClient(() => clientInstance);
            setClientData(() => ({ ...params.data }));
            // 接收到host传递的update事件，更新状态
            clientInstance.onUpdate((d: Data) => {
                hostData.current = { ...hostData.current, ...d };
                setClientData(state => ({ ...state, ...d }));
            });

            clientInstance.onMounted = () => {
                options?.onMounted?.();
            };

            clientInstance.onUnMounted = result => {
                setClientData(() => undefined);
                setCurrentClient(() => undefined);
                hostData.current = undefined as Data;
                options?.onUnMounted?.();
                actionEnd(RadarActionName.safe_channel, {});
                resolve(result);
            };

            clientInstance.errorCallback = (e: any) => {
                options?.onError?.(e);
            };

            clientInstance.closeCallback = () => {
                options?.beforeClose?.();
            };

            const close = (
                result: Extract<
                    ChannelMessage<Data, Message>,
                    { event: 'close' }
                >['data']['result'],
            ) => {
                clientInstance.close(result);
            };

            const sendMessage = (message: Message) => {
                clientInstance.sendMessage(message);
            };

            const onMessage = (callback: (messages: Message[]) => void) => {
                clientInstance.onMessage(callback);
            };
            const open = () => {
                clientInstance.open(params.data);
                actionStart(RadarActionName.safe_channel, {});
            };
            const createdAt = Date.now();
            // [notice]：ios在pagehide的状态下依旧会执行js，so需要根据页面状态阻塞一下后续逻辑
            waitingPageVisible().then(() => {
                const timer = setTimeout(() => {
                    // 再次校验页面可见性：
                    // 从 resolve 到 open() 实际执行之间，页面可能已经被隐藏，此时不应调起
                    const aborted = options?.shouldAbortOpen?.(createdAt) ?? false;
                    if (visibleRef.current && !aborted) {
                        open();
                    } else {
                        reportMethods.log(
                            '[open] 放弃调起容器',
                            aborted ? '业务侧 shouldAbortOpen 返回 true' : '页面不可见',
                        );
                        clientInstance.close({ type: 'close', data: undefined });
                    }
                    clearTimeout(timer);
                }, 0);
            });

            return {
                closePromise,
                close,
                sendMessage,
                onMessage,
            };
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [eventMethods, reportMethods, visibleRef, waitingPageVisible],
    );

    const openContainer = useCallback(createContainer, [createContainer]);
    return {
        clientData,
        setClientData,
        openContainer,
    };
};
