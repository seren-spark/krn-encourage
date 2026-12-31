/* eslint-disable complexity */
import { default as React, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Text, TouchableOpacity, TouchableWithoutFeedback, View } from 'react-native';
import Image from '@kds/image';
import eventBus from '@kds/react-native-eventbus';
import { showToast, useAppInitialProps, useThresholdFunc, useWebLogger } from '@mfe/plus';
import LinearGradient from 'react-native-linear-gradient';
import { Guide } from '@/components/@pet/krn-adapt.guide';
import { useGuide } from '@/components/@pet/krn-adapt.guide-directive';
import withGuide from '@/components/@pet/krn-adapt.guide-directive/withGuide';
import { Direction } from '@/components/@pet/krn-adapt.marquee-slide/props';
import { EventBusType } from '@/components/taskList/constant';
import { useTaskAction } from '@/components/taskList/executors/action';
import { DspResourceType } from '@/components/taskList/executors/atoms/matrixDspLaunchAppAndReport';
import { TaskAction } from '@/components/taskList/types/action';
import {
    MatrixTaskSubTitleTagType,
    TaskItemCornerType,
    TaskRefreshType,
    type UnionMatrixDailyTask,
    type UnionMatrixEasyTask,
} from '@/components/taskList/types/task';
import { NEED_TRACKING_PARAM_TASK_IDS, TaskId } from '@/constants';
import { useIsPreRenderReviving } from '@/pages/Encourage/container/entry/hooks';
import { getCacheBusinessPVTraceId } from '@/pages/Encourage/container/observability/cachePageTraceId';
import { isPreRendering } from '@/pages/Encourage/container/preRender/state';
import { appendTimeStampAndTrackingToUrl } from '@/pages/Encourage/utils/url';
import { padToLength } from '@/utils/baseUtils';
import { TASK_ITEM_EVENT_NAME, WIDGET_TASK_CLICK_EVENT_NAME } from '@/utils/eventName';
import { useSendLog } from '@/utils/useLog';
import { LinearGradientText } from '@pet/krn-adapt.linear-gradient-text/index';
import { Marquee } from '@pet/krn-adapt.marquee-slide/index';
import { ActionType, useEventTracking } from '../../../../hooks/useEventTracking';
import { TaskItemButtonType } from '../../apis/tasks';
import { ExitPageSource, useExitPage } from '../../hooks/useExitPage';
import { getUserInfoSync, invokeHalfScreenLogin } from '../../hooks/useLogin';
import { useOnPageAppearingEffect } from '../../hooks/usePageRefresh';
import { useRefreshStoreActions, useRefreshWithStoreActions } from '../../hooks/useRefresh';
import { useTaskLLrewdWithStoreActions } from '../../hooks/useTaskLLrewd';
import {
    useLoginStore,
    usePageStore,
    usePopupStore,
    useRefreshStore,
    useTaskStore,
} from '../../store';
import { RefreshSceneType, useRefreshSceneStore } from '../../store/refreshSceneStore';
import {
    getSignInTaskLogParam,
    getUnionMatrixTaskLogParam,
    getWatchVideoExtraTaskLogParam,
} from '../../utils';
import { usePageSource } from '../../utils/getPageSource';
import { getMonitorUrl, sendMonitorLog } from '../../utils/monitor';
import { isTaskFinish, isTaskStatusChange } from '../../utils/task';
import { useVisibilityReport } from '../../utils/useVisibilityReport';
import { ButtonCorner } from './buttonCorner';
import { useCustomExecutorContext } from './customExecutor/CustomExecutorContext';
import { TaskExecuteKey, getTaskAreaStyleIdentity } from './customExecutor/taskExecuteKey';
import TaskExtra from './extra';
import { TaskMaterialType } from './extra/config';
import { useGuideHandStyle, useUnifyStyle } from './styles';

type MatrixTaskItem = {
    index: number;
    isLast: boolean;
    task: UnionMatrixDailyTask;
    isLoggedIn: boolean;
    login: (isOtherLogin: boolean) => void;
    enableHalfScreenLogin?: boolean;
    refreshTask?: (task: UnionMatrixDailyTask) => void; // 刷新任务逻辑
    refreshSingleTask?: (params: { dailyTaskIds: number[]; cardTaskIds: number[] }) => void; // PK任务倒计时刷新
    disableInteraction?: boolean;
    /** 供 FlatList onViewableItemsChanged 收集可见性 key，子组件（如下挂引导）可订阅此 key 判断宿主行是否可见 */
    visibilityKey?: string;
};

/** 看短剧领金币任务，按任务 id 判定，与 H5 双端及小手动画播放上报守卫同源 */
const isShortPlayTask = (task?: Partial<UnionMatrixDailyTask>) =>
    task?.taskId === TaskId.SHORT_PLAY_TASK;

function useTimerCount(millSecondsLeft = 0, finishCallback?: () => void) {
    const [timeLeft, setTimeLeft] = useState(millSecondsLeft / 1000);

    // 使用 useRef 保存回调，避免闭包问题
    const savedCallback = useRef(finishCallback);
    useEffect(() => {
        savedCallback.current = finishCallback;
    }, [finishCallback]);

    // 响应式守卫：预渲染实例 + 缓存数据源时 hold 住不启动倒计时。
    // 替代模块级 isPreRendering()：后者在 SHOW 事件即翻转，但接口可能还没回来；
    // 新条件等到两个接口都不再是 cache 才放行，避免缓存帧倒计时先跑。
    const isCacheReviving = useIsPreRenderReviving();

    useEffect(() => {
        const currentSeconds = millSecondsLeft / 1000;
        setTimeLeft(currentSeconds);

        if (currentSeconds <= 0) {
            return;
        }

        // 预渲染缓存帧：只展示初始剩余时间，不启动计时器。
        // 两个接口都回写 real（isCacheReviving 翻 false）后，
        // effect 重新执行（依赖 isCacheReviving），届时正常计时。
        if (isCacheReviving) {
            return;
        }

        const endTime = Date.now() + millSecondsLeft;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let finished = false;

        const tick = () => {
            if (finished) return;

            const now = Date.now();
            const remainingMillis = Math.max(0, endTime - now);
            const remainingSeconds = remainingMillis / 1000;

            if (remainingMillis <= 0) {
                setTimeLeft(0);
                finished = true;
                if (millSecondsLeft > 0) {
                    savedCallback.current?.();
                }
            } else {
                setTimeLeft(remainingSeconds);
                // 1秒后再次检查
                timer = setTimeout(tick, 1000);
            }
        };

        timer = setTimeout(tick, 1000);

        return () => {
            finished = true;
            if (timer) {
                clearTimeout(timer);
            }
        };
    }, [millSecondsLeft, isCacheReviving]);
    return timeLeft;
}

/**
 * @param seconds 秒数
 * @returns DD天hh:mm:ss 格式化后的时间文案
 */
function formateTime(seconds: number, type?: 'mm:ss' | 'hh:mm:ss' | 'DD天hh:mm:ss' | 'auto') {
    const days = Math.floor(seconds / 60 / 60 / 24);
    const hourStr = Math.floor((seconds / 60 / 60) % 24)
        .toString()
        .padStart(2, '0');
    const minuteStr = (Math.floor(seconds / 60) % 60).toString().padStart(2, '0');
    const secondStr = (Math.floor(seconds) % 60).toString().padStart(2, '0');

    if (type === 'mm:ss') {
        return `${minuteStr}:${secondStr}`;
    } else if (type === 'hh:mm:ss') {
        return `${hourStr}:${minuteStr}:${secondStr}`;
    } else if (type === 'DD天hh:mm:ss') {
        return `${days.toString().padStart(2, '0')}天${hourStr}:${minuteStr}:${secondStr}`;
    } else if (type === 'auto') {
        // 自适应兜底：> 1 天显示 "DD天hh:mm:ss"；> 1 小时显示 "hh:mm:ss"；否则显示 "mm:ss"
        if (days > 0) {
            return `${days.toString().padStart(2, '0')}天${hourStr}:${minuteStr}:${secondStr}`;
        }
        if (seconds >= 3600) {
            return `${hourStr}:${minuteStr}:${secondStr}`;
        }
        return `${minuteStr}:${secondStr}`;
    }

    // 默认逻辑
    if (days > 0) {
        return `${days.toString().padStart(2, '0')}天${hourStr}:${minuteStr}:${secondStr}`;
    }
    return `${hourStr}:${minuteStr}:${secondStr}`;
}

const GuidedComponent = withGuide(() => {
    const style = useGuideHandStyle();
    return (
        <Guide
            handStyle={style.guideHand}
            handContainerStyle={style.handContainerStyle}
            shineInStyle={style.shineInStyle}
        />
    );
});

type relationLinkList = {
    userName: string;
    userId: number;
    avatar: string;
    label: string;
};

/** 看视频任务家族的 taskAreaStyleIdentity 集合 */
const WATCH_VIDEO_TASK_STYLE_IDENTITIES: ReadonlySet<string> = new Set([
    TaskExecuteKey.GROWTH_ENCOURAGE_WATCH_VIDEO_EXTRA_TASK,
    TaskExecuteKey.GROWTH_ENCOURAGE_WATCH_PHOTO_TIMER_WIDGET_TASK,
]);

export const isWatchVideoTask = (task: UnionMatrixDailyTask) =>
    WATCH_VIDEO_TASK_STYLE_IDENTITIES.has(getTaskAreaStyleIdentity(task) ?? '');

/**
 * 看视频任务专属曝光订阅：首次可见 + 切底导重报。
 * ⚠️ 仅为 Reco 埋点定制，非合理长期方案，后续所有任务将统一迁到 useVisibilityReport。
 */
function useWatchVideoTaskItemVisibilityReport(
    visibilityKey: string | undefined,
    task: UnionMatrixDailyTask,
    logParams: ReturnType<typeof getUnionMatrixTaskLogParam>,
) {
    const { sendShow } = useSendLog();

    const taskRef = useRef(task);
    taskRef.current = task;
    const logParamsRef = useRef(logParams);
    logParamsRef.current = logParams;

    useVisibilityReport({
        key: visibilityKey,
        active: isWatchVideoTask(task),
        report() {
            if (isPreRendering()) return;
            const cur = taskRef.current;
            const watchVideoExtraParams = getWatchVideoExtraTaskLogParam(cur);
            sendShow(TASK_ITEM_EVENT_NAME, {
                ...logParamsRef.current,
                ...watchVideoExtraParams,
                tab_name: null,
                cache_pv_trace_id: getCacheBusinessPVTraceId(),
            });
            // 第三方数据检测
            const { exposureMonitorUrl } = getMonitorUrl(cur.extParams);
            exposureMonitorUrl.forEach(sendMonitorLog);
        },
        resubscribeKeys: [task.taskId, task.title],
    });
}

// eslint-disable-next-line complexity
export const UnionMatrixTaskItemBase = (props: MatrixTaskItem) => {
    const styles = useUnifyStyle();
    const { sendClick, sendTask } = useSendLog();
    const webLogger = useWebLogger();
    const { isLoggedIn, login } = props;
    const pageSource = usePageSource();
    const refreshStoreActions = useRefreshStoreActions();
    const { refresh } = useRefreshWithStoreActions(refreshStoreActions);
    const logParams = useMemo(
        () => getUnionMatrixTaskLogParam(props.task, props.index, pageSource),
        [props.task, props.index, pageSource],
    );
    // 当前任务的引导 id（与 GuidedComponent id 保持一致）
    const taskGuideId = `2${padToLength(props.task.taskId, 5)}`;
    // 读取引导队列状态，判断该任务的小手引导是否当前正在展示
    const { state: guideState } = useGuide();

    // 对标 H5 task/item.vue watch(task) + task-list-unify/TaskList.vue handleTaskChange
    // 任务完成态或进度变化时上报 TASK_ITEM_STATUS
    const prevTaskRef = useRef<UnionMatrixDailyTask>(props.task);
    useEffect(() => {
        const prevTask = prevTaskRef.current;
        const curTask = props.task;
        if (isTaskStatusChange(prevTask, curTask)) {
            sendTask('TASK_ITEM_STATUS', logParams);
        }
        prevTaskRef.current = curTask;
    }, [props.task, logParams, sendTask]);

    // 看视频任务专属：接入 keyVisibilityBus 首次可见 + 切底导重报
    useWatchVideoTaskItemVisibilityReport(props.visibilityKey, props.task, logParams);

    const context = useCustomExecutorContext();
    const executeCustomAction = context?.executeCustomAction;
    const doTask = context?.doTask;
    const { getAction } = useTaskAction();

    /** 角标逻辑 */
    const corner = useMemo(() => props.task?.taskCornerInfo, [props.task]);
    const showCorner = useMemo(() => Boolean(corner?.text ?? ''), [corner]);
    const cornerBgColor = corner?.cornerType === TaskItemCornerType.LLCN ? '#FFF6E9' : '#FFF3F3';
    const cornerTextColor = corner?.cornerType === TaskItemCornerType.LLCN ? '#FF9900' : '#FE3666';
    /** 副标题 */
    const subTitleTagContent = props.task.subTitleTagInfo?.text ?? props.task.extParams?.tag;
    const singleTaskTag = props.task.extParams?.singleTaskTag;
    const subTitleTagType = props.task.subTitleTagInfo?.type;
    const highLightDesc = props.task.extParams?.highLightDesc;
    // 与 H5 对齐：当 tag/subTitleTag 存在时，优先展示 tag，不展示 highLightDesc
    const displayHighLightDesc = !subTitleTagContent && !!highLightDesc;
    const subRelationLink = props.task.extParams?.relationLinkList as relationLinkList[];
    // 确保 subTitleCountDown 为有效数字,避免 NaN
    const subTitleCountDown =
        typeof subTitleTagContent === 'string' && !isNaN(Number(subTitleTagContent))
            ? Number(subTitleTagContent)
            : 0;
    const isPkTask = props.task?.taskAreaStyleIdentity === 'growth.encourage.pkTask';

    /** DSP 新用户拉新任务下载状态覆盖文案 */
    const dspDownloadState = useTaskStore(state => state.dspDownloadState);
    const isDspNewUserTask =
        props.task?.jumpType === TaskAction.matrixDspLaunchAppAndReport &&
        props.task?.extParams?.dspResourceType === DspResourceType.NEW_USER_RESOURCE;
    // 用 appIdentifier 作为 key 查找下载状态，避免相同 taskId 的不同 apk 互相干扰
    const dspAppIdentifier = props.task?.extParams?.appIdentifier;
    const dspDownloadItem = dspAppIdentifier ? dspDownloadState.get(dspAppIdentifier) : undefined;
    const isDspDownloading = dspDownloadItem?.status === 'downloading';
    const isDspDownloadCompleted = dspDownloadItem?.status === 'completed';

    /** DSP 任务：下载中副文案（仅对 NEW_USER_RESOURCE 类型生效） */
    const description = useMemo(() => {
        if (isDspNewUserTask && isDspDownloading) {
            return `安装包下载中，进度${Math.floor(dspDownloadItem?.progress ?? 0)}%`;
        }
        // 非 DSP 新用户任务或下载完成/无下载状态，使用后端下发的文案
        return props.task?.description || '';
    }, [isDspNewUserTask, isDspDownloading, dspDownloadItem?.progress, props.task?.description]);

    /** DSP 任务：按钮文案（仅对 NEW_USER_RESOURCE 类型生效） */
    const displayText = useMemo(() => {
        if (isDspNewUserTask && isDspDownloading) {
            return '下载中';
        }
        if (isDspNewUserTask && isDspDownloadCompleted) {
            return '去完成';
        }
        // 正常状态使用后端下发的文案
        return props.task?.displayText;
    }, [isDspNewUserTask, isDspDownloading, isDspDownloadCompleted, props.task?.displayText]);
    // 对标 H5 operate.vue beforeLeave — AD_PLAY_COIN CD态离开页面时上报倒计时
    const timeCount = useTimerCount(Number.isNaN(subTitleCountDown) ? 0 : subTitleCountDown, () => {
        isPkTask
            ? setTimeout(() => {
                  props.refreshSingleTask?.({
                      dailyTaskIds: [props?.task?.taskId],
                      cardTaskIds: [],
                  });
              }, 1000)
            : props.refreshTask?.(props.task);
    });
    const timeCountRef = useRef(timeCount);
    timeCountRef.current = timeCount;
    const isAdPlayCoinTask = props.task.taskId === TaskId.AD_PLAY_COIN;
    const isCdCountingDown = isAdPlayCoinTask && subTitleCountDown > 0;
    useOnPageAppearingEffect(isAppearing => {
        if (!isAppearing && isCdCountingDown) {
            sendTask(
                'LEAVE_PAGE_TASK_ITEM_TIME_COUNTDOWN_RESULT',
                {
                    left_countdown_ms_time: Math.round(timeCountRef.current * 1000),
                    ...logParams,
                    button_name: props.task.displayText ?? '',
                },
                { type: 'STAY_LENGTH_STAT_EVENT' },
            );
        }
    });

    const isLast = props.isLast;
    /** 按钮 */
    // 领取按钮逻辑
    // 游戏签到任务（QIANDAO_YOUXIDAOJUSTAGE_TASK_LIST）在 COMPLETING_TASK 状态下仍可点击
    // 服务端自己配置的，走扩展信息下发，没走统一kconf,目前这俩字段都下发了,https://kconf.corp.kuaishou.com/#/encourage/matrix/taskAreaStyleIdentityMap
    const isGameSignInTask =
        props.task.extParams?.taskAreaStyleIdentity === 'QIANDAO_YOUXIDAOJUSTAGE_TASK_LIST' ||
        props.task.extParams?.taskMaterialType === 'QIANDAO_YOUXIDAOJUSTAGE_TASK_LIST';
    const btnEnable =
        isGameSignInTask ||
        (props.task.buttonStyle != TaskItemButtonType.DISABLE &&
            props.task.buttonStyle != TaskItemButtonType.HIGHLIGHT_DISABLE);
    const singleTaskButtonUnhighLightEnable =
        props.task.extParams?.singleTaskButtonUnhighLightEnable;
    const { btnBgColor, btnTextColor } = useMemo(() => {
        if (!btnEnable) {
            return { btnBgColor: '#F8F8F8', btnTextColor: '#D2D2D2' };
        }
        return singleTaskButtonUnhighLightEnable
            ? { btnBgColor: 'rgba(254, 54, 102, 0.12)', btnTextColor: '#FE3666' }
            : { btnBgColor: '#FE3666', btnTextColor: '#FFFFFF' };
    }, [btnEnable, singleTaskButtonUnhighLightEnable]);

    const { rootTag, shouldDoBack } = useAppInitialProps();
    const { exitPage } = useExitPage();
    const needRefreshWhenTaskNotFinish =
        props.task.extParams?.taskMaterialType === TaskMaterialType.AD_PLAY_PROGRESS;
    const { llrewdTaskById } = useTaskLLrewdWithStoreActions(refreshStoreActions);

    const setRefreshType = useRefreshStore(state => state.setRefreshType);
    const setRefreshTask = useRefreshStore(state => state.setRefreshTask);
    const reportDisabledInteractionClick = useCallback(
        (clickArea: 'button' | 'extra') => {
            webLogger.radarEvent({
                name: 'TASK_ITEM_DISABLED_CLICK',
                extra_info: {
                    click_area: clickArea,
                    task_id: props.task.taskId,
                    task_name: props.task.title,
                },
            });
        },
        [props.task.taskId, props.task.title, webLogger],
    );

    const loginBeforeClick = useCallback(() => {
        if (!isLoggedIn) {
            login?.(false);
            return;
        }
    }, [isLoggedIn, login]);

    // 辅助函数：将复杂分支拆解，降低点击处理的圈复杂度
    const shouldShowButtonToast = () => Boolean(props.task.extParams?.buttonCountDownToast);
    const emitButtonToast = () => {
        const buttonToast = props.task.extParams?.buttonCountDownToast;
        if (buttonToast) {
            showToast(buttonToast, { rootTag });
        }
    };
    const ensureLoggedIn = () => {
        if (!props.isLoggedIn) {
            if (props.enableHalfScreenLogin) {
                invokeHalfScreenLogin()
                    .then(() => {
                        const info = getUserInfoSync();
                        if (Number(info?.userId)) {
                            // 半屏登录成功：与 defaultLogin 成功行为对齐
                            useLoginStore.getState().setIsLoggedIn(true);
                            useRefreshSceneStore
                                .getState()
                                .setRefreshSceneType(RefreshSceneType.RELOAD);
                            // 刷新全部数据（basicInfo + taskList + treasureBox + popup）
                            // 延时等待服务端 session 同步，避免 refresh 返回旧 10007 打回登录态
                            setTimeout(() => {
                                refresh();
                            }, 500);
                        }
                    })
                    .catch(() => {
                        // 取消或失败时保持未登录态，不刷新或执行任务，避免未处理的 Promise 拒绝触发红屏。
                    });
            } else {
                props.login?.(false);
            }
            return false;
        }
        return true;
    };

    const trackThirdPartyClick = () => {
        /* 第三方数据检测：商业化下发监控链接时，点击任务，通过image请求上报给客户，做数据校验 */
        const { clickMonitorUrl } = getMonitorUrl(props.task.extParams);
        clickMonitorUrl.forEach(sendMonitorLog);
    };
    const setupRefresh = () => {
        setRefreshType(props.task.refreshInfo?.taskRefreshType);
        setRefreshTask(props.task);
        const { taskStatus, extParams } = props.task || {};
        if (!isTaskFinish(taskStatus) && extParams?.refreshInterval && extParams?.refreshTimes) {
            setRefreshType(TaskRefreshType.POLLING_TASK);
        }
    };

    const { actionReport } = useEventTracking();
    const addSpecifiedTasksRefreshIdSet = usePopupStore(
        store => store.addSpecifiedTasksRefreshIdSet,
    );
    const basicInfo = usePageStore(store => store.data?.data);
    const enableHideTaskIcon = !!basicInfo?.accountInfo?.frontEndSwitchMap?.enableHideTaskIcon;
    // 记录当前点击的广告引流弹窗任务白名单任务
    const recordSpecifiedClickTask = () => {
        // 特定任务二级页面返回赚钱页，刷新广告引流弹窗任务白名单
        const isInSpecifiedTasksRefreshForDuctFeedPopup =
            basicInfo?.accountInfo?.specifiedTasksRefreshForDuctFeedPopup?.includes(
                props?.task?.taskId,
            );
        if (isInSpecifiedTasksRefreshForDuctFeedPopup) {
            addSpecifiedTasksRefreshIdSet(props.task.taskId);
        }
    };

    const executeTask = (params?: Record<string, any>) => {
        const { task, ...restParams } = params ?? {};
        // 优先使用传入的 task，否则使用 props.task
        const targetTask = task || props.task;

        if (targetTask.jumpType === TaskAction.matrixAdLaunch) {
            getAction(TaskAction.matrixAdLaunch)(targetTask);
            return;
        }
        if (targetTask.jumpType === TaskAction.matrixNeoShopping) {
            getAction(TaskAction.matrixNeoShopping)(targetTask);
            return;
        }
        // 游戏签到任务：通过 extParams.taskAreaStyleIdentity 匹配
        if (
            targetTask.extParams?.taskAreaStyleIdentity ===
            TaskExecuteKey.GROWTH_ENCOURAGE_LIMITED_TIME_BENEFIT
        ) {
            /* 执行任务 */
            if (executeCustomAction) {
                executeCustomAction(targetTask as UnionMatrixDailyTask, restParams);
            }
            return;
        }
        if (getTaskAreaStyleIdentity(targetTask) === TaskExecuteKey.GROWTH_ENCOURAGE_FLIP_CARD) {
            if (executeCustomAction) {
                executeCustomAction(targetTask as UnionMatrixDailyTask, restParams);
            }
            return;
        }
        if (targetTask.matrixTaskIdentity) {
            /* 外部发奖，点击上报 */
            const eventTrackingLogInfo = targetTask.eventTrackingLogInfo;
            if (eventTrackingLogInfo?.extParams?.isServerRecordClickAction) {
                actionReport({
                    actionType: ActionType.CLICK,
                    resourceSlotInfo: eventTrackingLogInfo,
                });
            }

            /* 执行任务 */
            if (executeCustomAction) {
                executeCustomAction(targetTask as UnionMatrixDailyTask, restParams);
            }
            return;
        }

        // 传递 needRefreshWhenTaskNotFinish 参数
        // 拼接 timeStamp、deliverOrderId、eventTrackingTaskId 到跳转 url
        // 适用于：hugeSignIn 下挂领取按钮、长签（60324）、饭补（20008）、睡补（20025）
        if (
            (targetTask.taskAreaStyleIdentity === 'growth.encourage.hugeSignIn' ||
                NEED_TRACKING_PARAM_TASK_IDS.includes(targetTask.taskId)) &&
            targetTask.jumpLink
        ) {
            const urlWithParams = appendTimeStampAndTrackingToUrl(
                targetTask.jumpLink,
                targetTask.eventTrackingLogInfo,
            );
            doTask?.({ ...targetTask, jumpLink: urlWithParams }, true, {
                needRefreshWhenTaskNotFinish,
            });
            return;
        }
        // 看短剧任务：shouldDoBack=true 时直接退出页面回到短剧，不弹挽留、不再走短剧跳转链路
        // shouldDoBack=false 时仍要走 doTask 的点击上报（任务点击恢复日志 / TASK_ITEM_CLICK / 服务端点击记录），只跳过执行器
        if (isShortPlayTask(targetTask) && shouldDoBack === 'true') {
            exitPage(ExitPageSource.SHORT_PLAY_TASK_BACK);
            return;
        }
        doTask?.(targetTask, true, { needRefreshWhenTaskNotFinish });
    };

    const onBtnClick = useThresholdFunc((params?: Record<string, any>) => {
        // 点击来源仅用于埋点，不透传给任务执行器。
        const {
            task,
            clickSource = 'BUTTON',
            clickType = 'BUTTON',
            flipCardClickSource = 'BUTTON',
            ...restParams
        } = params ?? {};
        // 优先使用传入的 task，否则使用 props.task
        const targetTask = task || props.task;

        // 若当前小手引导正在展示于该任务按钮上，对齐 H5 上报 TASK_GUIDE 点击
        if (guideState.currentGuide?.id === taskGuideId) {
            sendClick('TASK_GUIDE', { task_id: Number(taskGuideId) });
            // 三连引导锚点被点击：立即出队该步，不等 3s 到点
            eventBus.sendEvent(EventBusType.ENCOURAGE_GUIDE_TARGET_CLICK, {
                queueId: taskGuideId,
            });
        }
        // 只要点击就上报
        sendClick(TASK_ITEM_EVENT_NAME, {
            ...logParams,
            click_source: clickSource,
            cache_pv_trace_id: getCacheBusinessPVTraceId(),
            // 签到任务追加 coin_amount/cash_amount/task_day/task_period
            ...(props.task.taskAreaStyleIdentity === 'growth.encourage.signIn'
                ? getSignInTaskLogParam(props.task)
                : {}),
            // 看视频额外任务按钮点击 click_type=1，追加 play_time/coin_amount
            ...(props.task.taskAreaStyleIdentity === 'growth.encourage.watchVideoExtra' ||
            props.task.taskAreaStyleIdentity === 'growth.encourage.watchPhotoTimerWidgetTask'
                ? { click_type: 1, ...getWatchVideoExtraTaskLogParam(props.task) }
                : {}),
            ...(targetTask.matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_TOMORROW_BLIND_BOX
                ? { click_type: clickType }
                : {}),
            ...(targetTask.matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_ALIPAY_ORDER_TASK
                ? {
                      click_area: 'BUTTON',
                      item_id: targetTask.extParams?.goodsItemList?.[0]?.itemId,
                  }
                : {}),
            ...(getTaskAreaStyleIdentity(targetTask) === TaskExecuteKey.GROWTH_ENCOURAGE_FLIP_CARD
                ? {
                      button_name: targetTask.displayText,
                      click_type: flipCardClickSource === 'CARD' ? 'CARD' : 'BUTTON',
                  }
                : {}),
        });

        // 添加桌面组件任务（五组件，20261127）专属点击埋点：与 TASK_ITEM 同粒度（只要点击就上报），
        // payload 追加 scene（归因键）/widget（Provider 类名）。识别条件与发奖链路
        // isNewWidgetAddTask 同口径：jumpType=matrixAddDesktopWidget 且 extParams 带
        // rewardUrl（自动领奖专属字段）与 widget 类名
        if (
            targetTask?.jumpType === TaskAction.matrixAddDesktopWidget &&
            !!targetTask.extParams?.rewardUrl &&
            !!targetTask.extParams?.widget
        ) {
            const { scene, widget } = targetTask.extParams ?? {};
            sendClick(WIDGET_TASK_CLICK_EVENT_NAME, {
                ...logParams,
                scene: scene ?? null,
                widget: widget ?? null,
            });
        }

        if (props.disableInteraction) {
            reportDisabledInteractionClick('button');
            return;
        }
        // DSP 新用户任务下载中，禁止重复点击
        if (isDspNewUserTask && isDspDownloading) {
            return;
        }
        if (shouldShowButtonToast()) {
            emitButtonToast();
            return;
        }
        if (!ensureLoggedIn()) return;
        if (!btnEnable) {
            console.log('ID:' + props.task.taskId + '按钮Disable return');
            return;
        }
        trackThirdPartyClick();
        setupRefresh();
        recordSpecifiedClickTask();
        executeTask({ task: targetTask, ...restParams });
    });

    // 下挂通过 click 直接执行任务时，也统一标记为下挂来源。
    const onExtraTaskClick = useCallback(
        (params?: Record<string, any>) => onBtnClick({ ...params, clickSource: 'EXTRA' }),
        [onBtnClick],
    );

    // 处理看视频额外任务
    const handleWatchVideoExtra = () => {
        sendClick(TASK_ITEM_EVENT_NAME, {
            ...logParams,
            button_name: '立即领取',
            click_type: 2,
            ...getWatchVideoExtraTaskLogParam(props.task),
            click_source: 'EXTRA',
            cache_pv_trace_id: getCacheBusinessPVTraceId(),
        });
        trackThirdPartyClick();
        llrewdTaskById(props.task.taskId, {
            ...props.task.extParams,
            rewardSource: 'redPacketCardExtra',
        });
    };

    // 处理鸭子下挂任务
    const handleDuckExtra = () => {
        // 点击鸭子下挂的时候，不执行统一的任务执行，在下挂里去做具体的任务执行逻辑。
        sendClick(TASK_ITEM_EVENT_NAME, {
            ...logParams,
            click_source: 'EXTRA',
            cache_pv_trace_id: getCacheBusinessPVTraceId(),
        });
        return;
    };

    const extraClick = useThresholdFunc((task?: UnionMatrixEasyTask | UnionMatrixDailyTask) => {
        if (props.disableInteraction) {
            reportDisabledInteractionClick('extra');
            return;
        }
        // 优先使用传入的 task，否则使用 props.task
        const targetTask = task || props.task;
        const taskAreaStyleIdentity = getTaskAreaStyleIdentity(targetTask);
        if (
            taskAreaStyleIdentity === 'growth.encourage.watchVideoExtra' ||
            taskAreaStyleIdentity === 'growth.encourage.watchPhotoTimerWidgetTask'
        ) {
            handleWatchVideoExtra();
            return;
        }

        if (taskAreaStyleIdentity === 'growth.encourage.duck') {
            handleDuckExtra();
            return;
        }

        // 合并自 release/20261104（盲盒 banner 埋点 clickType: 'CARD'）与特性分支
        // （下挂点击统一标记 clickSource: 'EXTRA'），一次调用同时携带两侧语义，避免重复触发。
        onExtraTaskClick({ task: targetTask, clickType: 'CARD' });
    });

    const title = props.task.title;
    const showButton = useMemo(() => {
        return (
            props.task.taskAreaStyleIdentity !== 'growth.encourage.creator' &&
            String(props.task.extParams?.hideMainButton) !== '1' // 新增通用的隐藏主按钮的方式，通过在开普勒的拓展参数配置中设置 hideMainButton 为 "1" 即可，其他任务没设置该参数走默认逻辑（显示主按钮）
        );
    }, [props.task.taskAreaStyleIdentity, props.task.extParams?.hideMainButton]);
    const titleObj = useMemo(() => {
        const colorTextMatch = title?.match(/(.*?)<font color='(.*?)'.*>(.*?)<\/font>(.*)/);
        if (!colorTextMatch) {
            return {
                preText: title,
                colorText: '',
                color: '',
                lastText: '',
            };
        }
        const preText = colorTextMatch?.[1] ? colorTextMatch?.[1] : '';
        const colorText = colorTextMatch?.[3] ? colorTextMatch?.[3] : '';
        const color = colorTextMatch?.[2] ? colorTextMatch?.[2] : '';
        const lastText = colorTextMatch?.[4] ? colorTextMatch?.[4] : '';
        return {
            preText,
            colorText,
            color,
            lastText,
        };
    }, [title]);

    const renderCorner = () => {
        if (!showCorner) return null;
        return (
            <View
                style={[styles.taskItemLLrewdContainer, { backgroundColor: cornerBgColor }]}
                accessible={true}
                accessibilityLabel={corner.text}
            >
                {corner.icon && (
                    <Image style={styles.taskItemLLrewdIcon} source={{ uri: corner.icon }} />
                )}
                {corner.text && (
                    <Text
                        style={[styles.taskItemLLawdText, { color: cornerTextColor }]}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                    >
                        {corner.text}
                    </Text>
                )}
            </View>
        );
    };

    const renderTitle = () => (
        <View style={styles.taskItemTitleContainer}>
            <Text
                style={styles.taskItemTitle}
                numberOfLines={1}
                ellipsizeMode="tail"
                accessible={true}
                accessibilityLabel={props.task.title}
            >
                {titleObj.preText}
                {titleObj.colorText ? (
                    <Text
                        style={[styles.taskItemTitle, { color: titleObj.color }]}
                        numberOfLines={1}
                    >
                        {titleObj.colorText}
                    </Text>
                ) : null}
                <Text style={styles.taskItemTitle} numberOfLines={1}>
                    {titleObj.lastText}
                </Text>
            </Text>
            {renderCorner()}
        </View>
    );

    const renderSingleTaskTag = () => {
        if (!singleTaskTag) {
            return null;
        }
        return (
            <LinearGradient
                colors={['#FFEFC0', '#FFD996', '#FFDBAB']}
                end={{ x: 1, y: 0 }}
                locations={[0, 0.5, 1]}
                start={{ x: 0, y: 0 }}
                style={styles.singleTaskTag}
            >
                <Text style={styles.singleTaskTagText} numberOfLines={1}>
                    {singleTaskTag}
                </Text>
            </LinearGradient>
        );
    };

    const renderSubtitle = () => {
        // 任务的关系链数据
        if (subRelationLink && Array.isArray(subRelationLink) && subRelationLink.length > 0) {
            return (
                <View
                    style={styles.taskItemSubtitleContainer}
                    accessible={true}
                    accessibilityLabel={subRelationLink
                        .map((item: relationLinkList) => item.userName || '')
                        .join(' ')}
                >
                    <Marquee
                        direction={Direction.vertical}
                        duration={400}
                        delay={3000}
                        containerStyle={styles.marquee}
                    >
                        {subRelationLink.map((item: relationLinkList) => {
                            return (
                                <View style={styles.marqueeItem} key={item.userId}>
                                    <Image
                                        style={styles.marqueeAvatar}
                                        source={{ uri: item.avatar }}
                                        resizeMode="cover"
                                    />
                                    <Text
                                        style={styles.marqueeUserName}
                                        numberOfLines={1}
                                        ellipsizeMode="tail"
                                    >
                                        {item.userName || ''}
                                    </Text>
                                    {item.label ? (
                                        <View style={styles.marqueeLabelWrap}>
                                            <Text style={styles.marqueeLabel}>{item.label}</Text>
                                        </View>
                                    ) : null}
                                </View>
                            );
                        })}
                    </Marquee>
                </View>
            );
        }

        return (
            <View
                style={styles.taskItemSubtitleContainer}
                accessible={true}
                accessibilityLabel={[
                    displayHighLightDesc ? highLightDesc : '',
                    subTitleTagContent
                        ? subTitleTagType === MatrixTaskSubTitleTagType.COUNTDOWN
                            ? formateTime(timeCount, 'auto')
                            : subTitleTagContent
                        : '',
                    description,
                ]
                    .filter(Boolean)
                    .join(' ')}
            >
                {displayHighLightDesc || subTitleTagContent ? (
                    <View style={styles.highLightContainer}>
                        {displayHighLightDesc ? (
                            <>
                                <LinearGradientText
                                    colors={['#ff9b44', '#ff4a74']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    locations={[0, 1]}
                                    text={highLightDesc}
                                    textStyle={[styles.taskItemSubtitleTag]}
                                />

                                <Text style={[styles.taskItemSubtitleDivide, styles.spaceText]}>
                                    {' | '}
                                </Text>
                            </>
                        ) : null}

                        {subTitleTagContent ? (
                            <>
                                <LinearGradientText
                                    colors={['#ff9b44', '#ff4a74']}
                                    start={{ x: 0, y: 0 }}
                                    end={{ x: 1, y: 0 }}
                                    locations={[0, 1]}
                                    text={
                                        subTitleTagType === MatrixTaskSubTitleTagType.COUNTDOWN
                                            ? formateTime(timeCount, 'auto')
                                            : subTitleTagContent
                                    }
                                    textStyle={[styles.taskItemSubtitleTag]}
                                />
                                <Text style={[styles.taskItemSubtitleDivide, styles.spaceText]}>
                                    {' | '}
                                </Text>
                            </>
                        ) : null}
                    </View>
                ) : null}
                <Text style={styles.taskItemSubtitle} numberOfLines={1} ellipsizeMode="tail">
                    {displayHighLightDesc ? (
                        <>
                            <Text style={[styles.taskItemSubtitleTag, styles.spaceText]}>
                                {highLightDesc}
                            </Text>
                            <Text style={styles.taskItemSubtitleDivide}>{' | '}</Text>
                        </>
                    ) : null}
                    {subTitleTagContent ? (
                        <>
                            <Text style={[styles.taskItemSubtitleTag, styles.spaceText]}>
                                {/* 注意，这里使用了subTitleCountDown，为了防止倒计时变化导致文字UI宽度抖动 */}
                                {subTitleTagType === MatrixTaskSubTitleTagType.COUNTDOWN
                                    ? formateTime(subTitleCountDown / 1000, 'auto')
                                    : subTitleTagContent}
                            </Text>
                            <Text style={styles.taskItemSubtitleDivide}>{' | '}</Text>
                        </>
                    ) : null}
                    <Text
                        style={styles.taskItemSubtitleText}
                        numberOfLines={1}
                        ellipsizeMode="tail"
                    >
                        {description}
                    </Text>
                </Text>
            </View>
        );
    };

    const renderButton = () => {
        if (!showButton) return null;
        return (
            <Animated.View style={styles.taskActionButtonWrapper}>
                <TouchableOpacity
                    disabled={!btnEnable}
                    activeOpacity={1}
                    style={[styles.taskActionButton, { backgroundColor: btnBgColor }]}
                    accessibilityLabel={displayText}
                    onPress={() => {
                        onBtnClick();
                    }}
                >
                    <View style={[styles.taskActionButton, { backgroundColor: btnBgColor }]}>
                        <Text
                            style={[styles.taskActionButtonTitle, { color: btnTextColor }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                        >
                            {displayText}
                        </Text>
                        {!!props.task.buttonCornerText && (
                            <View style={styles.taskButtonCorner}>
                                <ButtonCorner text={props.task.buttonCornerText}></ButtonCorner>
                            </View>
                        )}
                    </View>
                </TouchableOpacity>
            </Animated.View>
        );
    };

    const renderExtra = () => (
        <TaskExtra
            task={props.task}
            index={props.index}
            isLoggedIn={props.isLoggedIn}
            taskClick={onExtraTaskClick}
            extraClick={extraClick}
            loginBeforeClick={loginBeforeClick}
            hideTaskIcon={enableHideTaskIcon}
            visibilityKey={props.visibilityKey}
        ></TaskExtra>
    );

    return (
        <View style={styles.taskItem}>
            <TouchableWithoutFeedback
                disabled={!!props.disableInteraction}
                accessible={false}
                onPress={() => {
                    onBtnClick();
                }}
            >
                <View
                    style={[styles.taskItemContent, enableHideTaskIcon && { marginHorizontal: 20 }]}
                >
                    {!enableHideTaskIcon && (
                        <Image
                            style={styles.taskIcon}
                            source={{ uri: props.task.iconUrls?.[0] ?? '' }}
                        />
                    )}
                    <View style={styles.taskItemLeftContainer}>
                        {renderTitle()}
                        <View style={styles.taskItemSubtitleWrapper}>
                            {/* 标签 */}
                            {renderSingleTaskTag()}
                            {renderSubtitle()}
                        </View>
                    </View>
                    {renderButton()}
                </View>
            </TouchableWithoutFeedback>
            {renderExtra()}
            {/* 如果任务配置了不展示按钮上小手引导，则不展示，有的任务是按钮上小手引导，有的任务是下挂小手引导，如果是下挂需单独处理 */}
            {!props.task?.extParams?.hideHandGuideOnBtn && (
                <GuidedComponent id={`2${padToLength(props.task.taskId, 5)}`} enabled={false} />
            )}
            {!isLast && (
                <View
                    style={[
                        styles.taskItemBottomLine,
                        enableHideTaskIcon && { marginLeft: 22, marginRight: 22 },
                    ]}
                />
            )}
        </View>
    );
};
export const UnionMatrixTaskItem = memo(UnionMatrixTaskItemBase);
