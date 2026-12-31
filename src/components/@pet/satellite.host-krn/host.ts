import { sleep } from '@mfe/plus';
import { type IntervalConfig } from '@pet/satellite.client-krn';
import {
    ErrorEventName,
    InfoEvenName,
    type LogParams,
    type LoggerMethods,
    RadarActionName,
    RadarEventType,
    WarnEventName,
    throttle,
} from '@pet/satellite.utils-krn';
import { Event } from './event';
import { type ChannelMessage, CloseStatusEnum, type EventMethods, ReadyStatus } from './types';

export class Host<Data, Message> {
    private _channelId: string; // 通信id
    private _eventInstance: Event<Data, Message>; // 事件管理
    private _hostEventName: string; // 监听的事件
    private _clientEventName: string; // 发事件
    private _initData: Data | undefined; // 初始化数据
    private _lastedData: Data | undefined; // 最近一次的数据

    // message 和 update 事件的节流队列
    private _throttleQueue: {
        update: Data[];
        message: Message[];
    } = {
        update: [],
        message: [],
    };
    private _intervals: IntervalConfig = {
        maxReconnectAttempts: 3, // 最大重连次数
        reconnectInterval: 0, // 重连间隔
        connectTimeout: 1000, // 连接超时（seedFromInitialProps 场景可读 channelConfig 覆盖）
        throttleInterval: 100, // 节流间隔
        heartbeatInterval: 2000, // 心跳超时检测间隔
        heartbeatTimeout: 4500, // 心跳超时时间
        closeTimeout: 1500, // 关闭超时
    }; // 重连、心跳间隔等配置

    private _heartbeatLastTime: number | null = null; // 最近一次收到心跳的时间
    private _heartbeatTimer: number | null = null; // 心跳计时器
    private _closeTimer: number | null = null;
    private _readyStatus = ReadyStatus.FREE; // 连接状态
    private _closeStatus = CloseStatusEnum.FREE; // 关闭握手状态
    private _reportMethods: LoggerMethods; // logger

    constructor(
        channelId: string,
        eventMethods: EventMethods<Data, Message>,
        reportMethods: LoggerMethods,
    ) {
        this._channelId = channelId;
        this._hostEventName = `container-host-${this._channelId}`;
        this._clientEventName = `container-client-${this._channelId}`;

        this._reportMethods = Object.keys(reportMethods).reduce((res, cur) => {
            return {
                [cur]: ['error', 'warn', 'info'].includes(cur)
                    ? (params: LogParams, ...args: any[]) => {
                          reportMethods[cur as keyof LoggerMethods](
                              { ...params, category: this._channelId },
                              [...args],
                              `[channelId📶]: ${this._channelId}`,
                          );
                      }
                    : ['actionStart', 'actionEnd'].includes(cur)
                      ? (name: RadarEventType, extra: object) => {
                            reportMethods[cur as keyof LoggerMethods](name, {
                                ...extra,
                                channelId: this._channelId,
                            });
                        }
                      : (...args: any[]) => {
                            reportMethods['log'](...args, `[channelId📶]: ${this._channelId}`);
                        },
                ...res,
            };
        }, {}) as LoggerMethods;

        this._eventInstance = new Event<Data, Message>(
            this._clientEventName,
            this._hostEventName,
            eventMethods,
            this._reportMethods,
        );
    }

    /** 打开前覆盖连接超时（来自 scheme channelConfig） */
    public setConnectTimeout(ms: number) {
        if (typeof ms === 'number' && ms > 0) {
            this._intervals.connectTimeout = ms;
        }
    }

    public async open(data: Data) {
        this._reportMethods.actionStart(RadarActionName.init, {
            data,
            stats: this._readyStatus,
        });
        if (this._readyStatus !== ReadyStatus.FREE) {
            return;
        }
        this._readyStatus = ReadyStatus.CONNECTING;
        this._reportMethods.log('[recevie] 第1次握手', data, this._channelId);
        // 1. 打开容器成功，进入init阶段，开始握手
        this._eventInstance.subscribe();
        this._initData = data;
        return await this.connectWithRetry();
    }

    private timeoutRace(timeout: number = 3000, createPromise: () => Promise<any>) {
        return Promise.race([
            new Promise((_, reject) => {
                setTimeout(() => {
                    reject('timeout');
                }, timeout);
            }),
            createPromise(),
        ]);
    }
    // 连接服务端
    private async connect() {
        this._reportMethods.log('[send]第2次握手');
        this._eventInstance.dispatch('init', {});

        try {
            const res = await this.timeoutRace(
                this._intervals.connectTimeout,
                () =>
                    new Promise(resolve => {
                        this._eventInstance.on(
                            'init',
                            (data: { data: Data; intervals: IntervalConfig }) => {
                                this._readyStatus = ReadyStatus.CONNECTED; // 连接成功了
                                this._initData = data.data; // 更新数据并挂载
                                this._intervals = { ...this._intervals, ...data.intervals };
                                this._reportMethods.log('[receive]第3次握手', data);
                                this._reportMethods.actionEnd(RadarActionName.init, {
                                    data,
                                    stats: this._readyStatus,
                                });
                                this.startHeartbeat();
                                this.onMounted();
                                resolve(data.data);
                            },
                        );
                    }),
            );
            // 监听握手确认

            // if res == 'success'
            // 心跳监听
            this._eventInstance.on('health', () => {
                this._heartbeatLastTime = Date.now();
                this._eventInstance.dispatch('health', {});

                // this._reportMethods.log('[recevie]心跳', `最近一次心跳时间：${this._heartbeatLastTime}`);
            });

            this._eventInstance.on('update', data => {
                this._reportMethods.log('[recevie]update', data);
                this.updateCallback(data);
            });

            // 错误和断开处理
            this._eventInstance.on('error', err => {
                this._reportMethods.error({
                    name: ErrorEventName.receive_error,
                    event_type: RadarEventType.ErrorEventType,
                    extra_info: {
                        channelId: this._channelId,
                        initData: this._initData,
                        data: this._lastedData,
                        healthTime: this._heartbeatLastTime,
                        status: this._readyStatus,
                        message: String(err),
                    },
                    message: `host接收到client的error事件${String(err)}`,
                });
                this.onError(err);
            });

            // [容器被动关闭] 如果接收到close，传递默认关闭数据
            this._eventInstance.on(
                'close',
                (data: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']) => {
                    this._reportMethods.log('[recevie]close', data);
                    this.disconnect(data);
                },
            );
            return res;
        } catch (e) {
            // if res == 'timeout'
            throw new Error(`connect timeout: ${e}`);
        }
    }

    // 接收心跳
    private startHeartbeat() {
        const fn = () => {
            if (
                this._readyStatus === ReadyStatus.CONNECTED ||
                this._readyStatus === ReadyStatus.RECONNECTING
            ) {
                this.checkHeartbeat();
            }
            this._heartbeatTimer = setTimeout(fn, this._intervals.heartbeatInterval);
        };

        this._heartbeatTimer = setTimeout(() => {
            fn();
            this._heartbeatLastTime = Date.now();
        }, this._intervals.heartbeatInterval);
    }

    private checkHeartbeat() {
        if (!this._heartbeatLastTime) {
            return;
        }
        this._reportMethods.actionStart(RadarActionName.health_check, {});

        // 接收
        const now = Date.now();

        // 如果上次接收的时间和现在的时间超过间隔了，判定超时，return
        if (now - this._heartbeatLastTime > this._intervals.heartbeatTimeout) {
            this._reportMethods.error({
                name: ErrorEventName.health_timeout,
                event_type: RadarEventType.ErrorEventType,
                extra_info: {
                    channelId: this._channelId,
                    status: this._readyStatus,
                    healthTime: this._heartbeatLastTime,
                    initData: this._initData,
                    data: this._lastedData,
                },
                message: `[send]心跳超时❤️,最近一次心跳时间:${this._heartbeatLastTime}`,
            });

            // 心跳检测超时了
            this.onError(`[send]心跳超时❤️,最近一次心跳时间:${this._heartbeatLastTime}`);
            // close
            this.beforeUnMounted();
            this.closeCallback();
            this.onUnMounted();
            return;

            /** 上报一下这条数据 */
            // {
            //   type: 'error',
            //   data: this._lastedData,
            //   message: 'heartbeat timeout',
            // }
        }
        // 为了前后台切换重连的时候更新状态
        this._readyStatus = ReadyStatus.CONNECTED;
        this._reportMethods.actionEnd(RadarActionName.health_check, {});
    }

    private clearHeartbeat() {
        this._heartbeatLastTime = null;
        this._heartbeatTimer && clearTimeout(this._heartbeatTimer);
        this._heartbeatTimer = null;
    }

    pauseHeartbeat() {
        this.clearHeartbeat();
        this._readyStatus = ReadyStatus.PAUSED;
        this._reportMethods.log(
            '[暂停心跳💗] 进后台或者页面隐藏 ',
            this._readyStatus,
            this._heartbeatTimer,
        );
    }

    reconnect() {
        this._reportMethods.log(
            '[krn show]💗',
            `[重启心跳💗]? :${
                this._readyStatus === ReadyStatus.PAUSED ||
                this._readyStatus === ReadyStatus.RECONNECTING ||
                this._readyStatus === ReadyStatus.CONNECTED
            }, status: ${this._readyStatus}, timer: ${this._heartbeatTimer}`,
        );
        this.clearHeartbeat();
        if (
            this._readyStatus === ReadyStatus.PAUSED ||
            this._readyStatus === ReadyStatus.RECONNECTING ||
            this._readyStatus === ReadyStatus.CONNECTED
        ) {
            this._reportMethods.log('[重启心跳💗]');
            this._readyStatus = ReadyStatus.RECONNECTING;
            this.startHeartbeat();
        }
    }

    private _disconnectWithTimeout(timeout: number = 1500) {
        this._closeTimer = setTimeout(() => {
            this.errorCallback('[close] 超时没有收到close回调，主动关闭');
            this._reportMethods.error({
                name: ErrorEventName.close_timeout,
                event_type: RadarEventType.ErrorEventType,
                extra_info: {
                    channelId: this._channelId,
                    status: this._readyStatus,
                    initData: this._initData,
                    data: this._lastedData,
                    timeout,
                },
                message: `超时没有收到close回调，主动关闭timeout = ${timeout}`,
            });
            this.beforeUnMounted();
            this.closeCallback();
            this.onUnMounted();
            this._closeTimer && clearTimeout(this._closeTimer);
            this._closeTimer = null;
        }, timeout);
    }

    private async retry(
        createPromise: () => Promise<any>,
        options: {
            maxCount?: number;
            delay?: number;
        },
    ) {
        const { maxCount = 3, delay = 200 } = options;
        let attempt = 0;
        while (true) {
            try {
                this._reportMethods.info({
                    name: InfoEvenName.init_retry,
                    event_type: RadarEventType.InfoEvenType,
                    extra_info: {
                        channelId: this._channelId,
                        initData: this._initData,
                        data: this._lastedData,
                        status: this._readyStatus,
                        maxCount,
                        delay,
                        attempt: attempt + 1,
                    },
                    message: `connecting (attempt ${attempt + 1})...`,
                });
                return await createPromise();
            } catch (e: any) {
                attempt++;

                if (attempt >= maxCount) {
                    throw new Error(
                        `Failed to reconnect after ${maxCount} attempts, error: ${String(e)}`,
                    );
                }

                if (delay > 0) {
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        }
    }

    // 断线重连
    private async connectWithRetry() {
        this._heartbeatTimer && clearTimeout(this._heartbeatTimer);
        this._heartbeatTimer = null;
        try {
            return await this.retry(() => this.connect(), {
                maxCount: this._intervals.maxReconnectAttempts,
                delay: this._intervals.reconnectInterval,
            });
        } catch (e) {
            this._reportMethods.error({
                name: ErrorEventName.init_fail,
                event_type: RadarEventType.ErrorEventType,
                extra_info: {
                    channelId: this._channelId,
                    initData: this._initData,
                    data: this._lastedData,
                    status: this._readyStatus,
                },
                message: String(e),
            });
            this.onError(e);
            this.beforeUnMounted(); // 给自己关喽
            this.closeCallback();
            this.onUnMounted();
        }
    }

    private disconnect(data: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']) {
        const { status, result } = data;
        if (status === CloseStatusEnum.CloseRequest) {
            this._reportMethods.log('[close] 发了一个close 请求，status: CloseRequest');
            this._disconnectWithTimeout(this._intervals.closeTimeout);
            this._eventInstance.dispatch('close', { status: CloseStatusEnum.CloseRequest, result });
        } else if (status === CloseStatusEnum.CloseWait) {
            sleep(0).then(() => {
                if (
                    data.status === CloseStatusEnum.CloseWait &&
                    this._closeStatus === CloseStatusEnum.FREE
                ) {
                    this._reportMethods.actionStart(RadarActionName.disconnect, {
                        message: 'client主动关闭',
                        data,
                        status: this._closeStatus,
                    });
                }
            });
            this._reportMethods.log('[close] 收到了回调，status: CloseReceived');
            this._closeStatus = CloseStatusEnum.CloseReceived;
            sleep(this._intervals.throttleInterval).then(() => {
                this._reportMethods.log('[close] 等待300ms中后，status: CloseWait ');
                this._eventInstance.dispatch('close', {
                    status: CloseStatusEnum.CloseWait,
                    result,
                });
            });
        } else if (status === CloseStatusEnum.Closed) {
            this._closeTimer && clearTimeout(this._closeTimer);
            this._closeTimer = null;
            this._closeStatus = CloseStatusEnum.Closed;
            this._reportMethods.log('[close] 状态变成closed了');
            sleep(this._intervals.throttleInterval).then(() => {
                this._reportMethods.log('[close] 状态变成closed了，等待300ms之后开始关闭 ');
                this.beforeUnMounted();
                this.closeCallback();
                this.onUnMounted();
                this._reportMethods.actionEnd(RadarActionName.disconnect, {
                    message: '四次挥手结束，进入卸载阶段',
                    data,
                });
            });
        }
    }

    // 消息节流发送
    private sendThrottle = throttle(() => {
        const update = this._throttleQueue.update.reduce((res, cur) => {
            return Object.assign(res, cur);
        }, {});
        this._lastedData = update as Data;
        this._eventInstance.dispatch('update', update);
        this._reportMethods.log('[send] update', update);

        const messages = this._throttleQueue.message;
        if (messages.length > 0) {
            const batchData = messages.splice(0, messages.length);
            this._reportMethods.log('[send] message', batchData);
            this._eventInstance.dispatch('message', batchData);
        }

        this._throttleQueue.update = [];
        this._throttleQueue.message = [];
    }, this._intervals.throttleInterval);

    private updateCallback(data: Data) {
        this._reportMethods.warn(
            {
                name: WarnEventName.no_update_callback,
                event_type: RadarEventType.WarnEventType,
                extra_info: {
                    channelId: this._channelId,
                    initData: this._initData,
                    healthTime: this._heartbeatLastTime,
                    status: this._readyStatus,
                    data,
                },
                message: `接收到update事件，但没有注册update回调,data = ${JSON.stringify(data)}`,
            },
            'no update callback, please check the code',
            data,
        );
    }

    private beforeUnMounted() {
        this._readyStatus = ReadyStatus.DISCONNECT;
        this._closeStatus = CloseStatusEnum.FREE;
        this._eventInstance.unsubscribeAll();
        this.clearHeartbeat();
    }

    // 发送消息 message（会被节流聚合）
    sendMessage(message: Message) {
        this._throttleQueue.message.push(message);
        this.sendThrottle();
    }

    updateData(data: Data) {
        this._throttleQueue.update.push(data);
        this.sendThrottle();
    }

    // 【容器主动关闭】，携带关闭数据
    closeCallback() {
        this._reportMethods.warn(
            {
                name: WarnEventName.no_close_callback,
                event_type: RadarEventType.WarnEventType,
                extra_info: {
                    channelId: this._channelId,
                    initData: this._initData,
                    data: this._lastedData,
                    healthTime: this._heartbeatLastTime,
                    status: this._readyStatus,
                },
                message: '没有注册close回调, 可能无法关闭容器',
            },
            'no close callback, please check the code',
        );
    }

    errorCallback(e: any) {
        console.log('❌error', e);
    }
    // 发送 update 事件
    onUpdate(callback: (data: Data) => void) {
        this.updateCallback = callback;
    }

    onMounted() {}
    onUnMounted() {}
    private onError(e: any) {
        this._eventInstance.dispatch('error', e);
        this.errorCallback(e);
    }
    onMessage(callback: (messages: Message[]) => void) {
        this._eventInstance.on('message', callback);
    }

    close(result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result']) {
        this.disconnect({ status: CloseStatusEnum.CloseRequest, result });
        this._reportMethods.actionStart(RadarActionName.disconnect, {
            message: 'host主动关闭',
        });
    }
}
