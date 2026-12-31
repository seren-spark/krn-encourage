import {
    ErrorEventName,
    InfoEvenName,
    type LogParams,
    type LoggerMethods,
    RadarActionName,
    RadarEventType,
    WarnEventName,
    sleep,
    throttle,
} from '@pet/satellite.utils-krn';
import { Event } from './event';
import {
    type ChannelMessage,
    CloseStatusEnum,
    type EventMethods,
    type IntervalConfig,
    ReadyStatus,
} from './types';

export class Client<Data = any, Message = any> {
    private _channelId: string; // 通信id
    private _scheme: string; // 容器scheme
    private _eventInstance: Event<Data, Message>; // 事件管理
    private _hostEventName: string; // 监听的事件
    private _clientEventName: string; // 发事件
    private _initData: Data | undefined; // 初始化数据
    private _lastedData: Data | undefined; // 最近一次的数据
    private _intervals: IntervalConfig = {
        maxReconnectAttempts: 3, // 最大重连次数
        reconnectInterval: 0, // 重连间隔
        connectTimeout: 1000, // 连接超时
        throttleInterval: 100, // 节流间隔
        heartbeatInterval: 2000, // 心跳超时检测间隔
        heartbeatTimeout: 4500, // 心跳超时时间
        closeTimeout: 1500, // 关闭超时
    }; // 重连、心跳间隔等配置

    // message 和 update 事件的节流队列
    private _throttleQueue: {
        update: Data[];
        message: Message[];
    } = {
        update: [],
        message: [],
    };

    private _heartbeatTimer: number | null = null; // 心跳计时器
    private _heartbeatLastTime: number | null = null; // 最近一次收到心跳的时间
    private _readyStatus = ReadyStatus.FREE; // 连接状态
    private _closeStatus = CloseStatusEnum.FREE; // 关闭握手状态
    private _closeResult: {
        result: ChannelMessage<Data, Message>['data']['result'] | null;
        createTime: number;
        callTime: number | undefined;
    } = {
        result: null,
        createTime: Date.now(),
        callTime: undefined,
    };
    private _reportMethods: LoggerMethods; // logger
    private _teardownDone = false;

    constructor(
        scheme: string,
        eventMethods: EventMethods<Data, Message>,
        reportMethods: LoggerMethods,
        intervals: Partial<IntervalConfig>,
    ) {
        this._channelId = String(new Date().getTime());
        this._scheme = `${scheme}&channelId=${this._channelId}`;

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

        // 保存配置到实例
        this._intervals = { ...this._intervals, ...intervals };
    }

    /**
     * 弹窗是否已被主动关闭（close 早于握手完成）。如果中途退出页面，只要握手不完成就不会有任何东西上屏。
     * 反之一旦握手做完，host bundle 就会渲染出内容。
     */
    private get _isAborted() {
        return Boolean(this._closeResult.callTime);
    }

    /**
     * 完成事件
     */
    private finalize(
        result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result'],
    ) {
        if (this._teardownDone) {
            return;
        }
        this._teardownDone = true;
        this.beforeUnMounted();
        this.closeCallback(result);
        this.onUnMounted(result);
    }

    public async open(data: Data) {
        this._reportMethods.actionStart(RadarActionName.init, {
            data,
            stats: this._readyStatus,
        });

        if (this._readyStatus !== ReadyStatus.FREE) {
            return;
        }
        // 如果在open之前就调用了close，直接关闭，避免出现闪一下的情况
        if (this._closeResult.callTime) {
            this._reportMethods.info({
                name: InfoEvenName.close_before_open,
                event_type: RadarEventType.InfoEvenType,
                extra_info: {
                    channelId: this._channelId,
                    result: this._closeResult,
                    initData: this._initData,
                    data: this._lastedData,
                    healthTime: this._heartbeatLastTime,
                    status: this._readyStatus,
                    closeStatus: this._closeStatus,
                },
                message: '在client-open之前就调用了close，直接关闭',
            });
            this.finalize(this._closeResult.result!);
            return;
        }
        // 1. 打开容器，进入open阶段，await bridge的结果
        try {
            await this._eventInstance.open(this._scheme);
            this._eventInstance.subscribe();
            this._readyStatus = ReadyStatus.CONNECTING;
            this._reportMethods.log('[send]第一次握手', this._channelId, this._scheme);
            // 2. 打开容器成功，进入init阶段，开始握手
            this._initData = data;
            this._lastedData = data;
            await this.connectWithRetry();
            // 3.握手成功，开始初始化
            this.init();
        } catch {
            this._reportMethods.log('[close] 握手失败，关闭容器');
        }
    }

    private timeoutRace(timeout = 3000, createPromise: () => Promise<any>) {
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
        try {
            await this.timeoutRace(
                this._intervals.connectTimeout,
                () =>
                    new Promise((resolve, reject) => {
                        // 监听握手确认
                        this._eventInstance.on('init', () => {
                            this._reportMethods.log('[receive]第2次握手');
                            if (this._isAborted) {
                                this._reportMethods.log(
                                    '[close] 已调用close，放弃第3次握手',
                                    this._channelId,
                                );
                                reject('aborted');
                                return;
                            }

                            this._eventInstance.dispatch('init', {
                                data: this._initData,
                                intervals: this._intervals,
                            });
                            this._reportMethods.log('[send]第3次握手', {
                                data: this._initData,
                                intervals: this._intervals,
                            });
                            this._readyStatus = ReadyStatus.CONNECTED;
                            resolve('success');
                        });
                    }),
            );
        } catch (e: any) {
            // if res == 'timeout'
            throw new Error(`connect timeout: ${e}`);
        }
    }

    // 初始化
    private init() {
        this._reportMethods.actionEnd(RadarActionName.init, {
            data: this._initData,
            stats: this._readyStatus,
        });

        this.sendThrottle(); // 实例化之前发送的message和update会被存放起来，等到实例化之后再发送
        this.startHeartbeat(); // 开始心跳
        this.onMounted(); // 挂载

        // 各种事件的注册
        this._eventInstance.on('update', data => {
            this._reportMethods.log('[receive] update', data);
            this.updateCallback(data);
        });

        // if res == 'success'
        // 心跳监听
        this._eventInstance.on('health', () => {
            // this._reportMethods.log('[receive]心跳');
            this._heartbeatLastTime = Date.now();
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
                message: `client接收到host的error事件: ${String(err)}`,
            });
            this.onError(err);
        });

        // 如果接收到close
        this._eventInstance.on(
            'close',
            (data: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']) => {
                this._reportMethods.log('[close] 接收到host的close', data);
                if (data.status === CloseStatusEnum.CloseRequest) {
                    this._reportMethods.actionStart(RadarActionName.disconnect, {
                        message: 'host主动关闭',
                        data,
                    });
                }
                this.disconnect(data);
            },
        );

        if (this._closeResult.callTime) {
            this._reportMethods.info(
                {
                    name: InfoEvenName.close_before_init,
                    event_type: RadarEventType.InfoEvenType,
                    extra_info: {
                        channelId: this._channelId,
                        initData: this._initData,
                        data: this._lastedData,
                        healthTime: this._heartbeatLastTime,
                        result: this._closeResult,
                        status: this._readyStatus,
                    },
                    message: '在client-init阶段就调用了close，直接关闭',
                },
                this._closeResult,
            );
            this.onClose(this._closeResult.result);
            return;
        }
    }

    // 发送心跳
    private startHeartbeat() {
        const fn = () => {
            if (
                this._readyStatus === ReadyStatus.CONNECTED ||
                this._readyStatus === ReadyStatus.RECONNECTING
            ) {
                this._eventInstance.dispatch('health', {});
                this._reportMethods.log(
                    '[send]心跳💗',
                    `最近一次心跳时间: ${this._heartbeatLastTime}`,
                );
                this.checkHeartbeat();
            }
            this._heartbeatTimer = setTimeout(fn, this._intervals.heartbeatInterval);
        };
        fn();
        this._heartbeatLastTime = Date.now();
    }

    private checkHeartbeat() {
        // console.warn(`check 😭😭最近一次心跳时间: ${this._heartbeatLastTime}`, this._readyStatus);
        if (!this._heartbeatLastTime) {
            return;
        }
        this._reportMethods.actionStart(RadarActionName.health_check, {});
        // 接收
        const now = Date.now();
        // 如果上次接收的时间和现在的时间超过间隔了，判定超时
        if (now - this._heartbeatLastTime > this._intervals.heartbeatTimeout) {
            // 心跳检测超时了
            // console.warn(`[send]心跳超时❤️,最近一次心跳时间:${this._heartbeatLastTime}`);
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
            this.onError(`[send]心跳超时❤️,最近一次心跳时间:${this._heartbeatLastTime}`);
            return;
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
        this._reportMethods.log('[暂停心跳💗] 进后台或者页面隐藏', this._readyStatus);
        this.clearHeartbeat();
        this._readyStatus = ReadyStatus.PAUSED;
    }

    reconnect() {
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
            // 每轮重试打开弹窗前，先看页面是不是已经被关闭。
            if (this._isAborted) {
                throw new Error('aborted before connect');
            }
            try {
                this._reportMethods.info({
                    name: InfoEvenName.init_retry,
                    event_type: RadarEventType.InfoEvenType,
                    extra_info: {
                        channelId: this._channelId,
                        initData: this._initData,
                        data: this._lastedData,
                        healthTime: this._heartbeatLastTime,
                        status: this._readyStatus,
                        maxCount,
                        delay,
                        attempt: attempt + 1,
                    },
                    message: `connecting (attempt ${attempt + 1})...`,
                });
                return await createPromise();
            } catch (e) {
                attempt++;
                if (attempt >= maxCount) {
                    throw new Error(
                        `Failed to reconnect after ${maxCount} attempts, error: ${String(e)}`,
                    );
                }
                if (delay > 0) {
                    await new Promise(resolve => {
                        setTimeout(resolve, delay);
                    });
                }
            }
        }
    }

    // 握手重试
    private async connectWithRetry() {
        this._heartbeatTimer && clearTimeout(this._heartbeatTimer);
        this._heartbeatTimer = null;
        try {
            await this.retry(() => this.connect(), {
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
                    healthTime: this._heartbeatLastTime,
                    status: this._readyStatus,
                },
                message: String(e),
            });
            this.onError(String(e));
            throw new Error('connect fail');
        }
    }
    private disconnect(data: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']) {
        const { status, result } = data;
        if (status === CloseStatusEnum.CloseRequest) {
            this._closeStatus = CloseStatusEnum.CloseWait;
            this._eventInstance.dispatch('close', { status: CloseStatusEnum.CloseWait, result });
            this._reportMethods.log('[close]status:', 'CloseWait');
        } else if (status === CloseStatusEnum.CloseWait) {
            this._reportMethods.log('[close]host的status:', 'CloseWait', 'so client closed');
            this._eventInstance.dispatch('close', { status: CloseStatusEnum.Closed, result });

            sleep(this._intervals.throttleInterval * 2).then(() => {
                this._reportMethods.log(
                    '[close] client的status: Closed',
                    `延迟${this._intervals.throttleInterval * 2}后关闭`,
                );
                this.finalize(result);
                this._reportMethods.actionEnd(RadarActionName.disconnect, {
                    result,
                });
            });
        } else if (status === CloseStatusEnum.CloseReceived) {
            this._reportMethods.log('[close] host的status: CloseReceived', 'so client  waiting...');
            // 如果 host 处于 received状态，client只需要等待下一次的包就好了
        }
    }

    // message 消息节流发送
    private sendThrottle = throttle(() => {
        if (this._readyStatus !== ReadyStatus.CONNECTED) {
            return;
        }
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

    private beforeUnMounted() {
        this._readyStatus = ReadyStatus.DISCONNECT;
        this._closeStatus = CloseStatusEnum.FREE;
        this._eventInstance.unsubscribeAll();
        this.clearHeartbeat();
    }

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

    // 发送消息 message（会被节流聚合）
    sendMessage(message: Message) {
        this._throttleQueue.message.push(message);
        this.sendThrottle();
    }

    closeCallback(
        result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result'],
    ) {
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
                    result,
                },
                message: '没有注册close回调, 可能无法关闭容器',
            },
            'no close callback, please check the code',
        );
    }

    errorCallback(e: any) {
        console.log(e);
    }
    updateData(data: Data) {
        this._reportMethods.log('updateData', data, this._channelId);
        this._throttleQueue.update.push(data);
        this.sendThrottle();
    }

    onMounted() {}
    onUnMounted(
        result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result'],
    ) {
        console.log('onUnMounted', result);
    }
    private onError(e: any) {
        this.errorCallback(e);
        const result = {
            type: 'error',
            data: this._lastedData,
            message: e,
        } as ChannelMessage<Data, Message>['data']['result'];
        this.finalize(result);
    }

    onUpdate(callback: (data: Data) => void) {
        this.updateCallback = callback;
    }

    private onClose(
        result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result'],
    ) {
        this.disconnect({ status: CloseStatusEnum.CloseRequest, result });
    }

    close(result: Extract<ChannelMessage<Data, Message>, { event: 'close' }>['data']['result']) {
        this._reportMethods.actionStart(RadarActionName.disconnect, {
            result,
            message: 'client主动关闭',
        });
        // 无论当前处于哪个状态，都先把时间戳记下来。避免PAUSED/RECONNECTING（底导切出、页面 hide 后）这些状态下握手照常完成。
        this._closeResult = { ...this._closeResult, result, callTime: Date.now() };
        // 如果已经连接成功，正常执行close
        if (
            [ReadyStatus.CONNECTED, ReadyStatus.RECONNECTING, ReadyStatus.PAUSED].includes(
                this._readyStatus,
            )
        ) {
            this._reportMethods.info({
                name: InfoEvenName.close_normal,
                event_type: RadarEventType.InfoEvenType,
                extra_info: {
                    channelId: this._channelId,
                    initData: this._initData,
                    data: this._lastedData,
                    healthTime: this._heartbeatLastTime,
                    status: this._readyStatus,
                    result,
                },
                message: `client 连接正常的情况下关闭,statue: ${this._readyStatus}`,
            });
            this.onClose(result);
        } else {
            if (this._readyStatus === ReadyStatus.FREE) {
                // 如果在open之前就调用了close，直接关闭，避免出现闪一下的情况
                this._reportMethods.info({
                    name: InfoEvenName.close_before_open,
                    event_type: RadarEventType.InfoEvenType,
                    extra_info: {
                        channelId: this._channelId,
                        initData: this._initData,
                        data: this._lastedData,
                        healthTime: this._heartbeatLastTime,
                        status: this._readyStatus,
                        result,
                    },
                    message: '在调用close的时候client没有open，直接关闭',
                });
                this.finalize(this._closeResult.result);
                return;
            }
            this._reportMethods.log('[close] 握手进行中收到close，将中断握手', {
                channelId: this._channelId,
                status: this._readyStatus,
            });
        }
    }
    onMessage(callback: (messages: Message[]) => void) {
        this._eventInstance.on('message', callback);
    }
}
