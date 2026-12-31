import { useTaskAction } from '@/components/taskList/executors/action';
import { TaskAction } from '@/components/taskList/types/action';
import { TaskRefreshType, type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import {
    add2Plus2QuickEncourageWidget,
    getWidgetStatus,
    refreshEncourageWidget,
    widgetTypeOf2Plus2,
} from '@/components/taskList/utils/desktopWidget';
import { PopupId } from '@/constants';
import { BASIC_URL } from '@/pages/Encourage/apis';
import { type UnionSignInPopup } from '@/pages/Encourage/apis/popups/checkIn';
import { SignReportSource } from '@/pages/Encourage/components/checkIn/types';
import { useEncourageWidgetRetainPopup } from '@/pages/Encourage/hooks/useEncourageWidgetRetainPopup';
import { useRefresh } from '@/pages/Encourage/hooks/useRefresh';
import { useShare } from '@/pages/Encourage/hooks/useShare';
import { usePopupStore } from '@/pages/Encourage/store';
import { getContactAccessStatus } from '@/pages/Encourage/utils/bridge';
import { adaptGameSignInPopup } from '@/popup/popups/limitedTimeBenefitPopup/adapter';
import { type PopupData } from '@/popup/types';
import { isHarmony } from '@/utils/is';
import { logPopupRequestFailed, useRequestAPIWithLog } from '@/utils/krn-recovery-logger';
import { useDebouncedCallback } from '@/utils/useDebouncedCallback';
import { ActionName, useRadarLogger } from '@/utils/useRadarLogger';
import { showToast, sleep } from '@mfe/plus';
import { useCallback, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useDoSignTask } from '../../../hooks/useSignIn';
import { EncourageWidgetPopupType, UserManagePopupType } from '../../../types';
import { useFlipCardTask } from '../../flip-card-list/useFlipCardTask';
import { useRequestLaunchOrderPlace } from '../extra/components/AliPayOrderTaskExtra/hooks/requestLaunchOrderPlace';
import { FissionTaskMaterialType } from '../extra/components/FissionTaskExtra/config';
import { usePidSpecialTask } from './pidSpecialTask';
import { TaskExecuteKey, getTaskAreaStyleIdentity } from './taskExecuteKey';

const executorsMap: Record<string, (task: UnionMatrixDailyTask) => void> = {};

const enum TomorrowBlindBoxStage {
    DAY1_NOT_RESERVE = 1,
    DAY2_NOT_OPEN = 3,
}

type TomorrowBlindBoxOpenData = {
    hasNextRound?: boolean;
    hit?: boolean;
    msg?: string;
    popup?: NonNullable<PopupData>;
    rewardCoin?: number;
    stage?: string;
};

type TomorrowBlindBoxOpenResponse = TomorrowBlindBoxOpenData & {
    data?: TomorrowBlindBoxOpenData;
    result?: number;
};

type TomorrowBlindBoxReserveResponse = {
    data: {
        msg?: string;
        openEndTime?: number;
        openStartTime?: number;
        popup?: NonNullable<PopupData>;
        success: boolean;
    };
    result: number;
    timestamp?: number;
};

export const useCustomExecutors = (getDoTaskFromRoot?: () => any) => {
    const { taskStart } = useRadarLogger();
    const showPopup = usePopupStore(state => state.showPopup);
    const appendPopup = usePopupStore(state => state.appendPopup);
    const { refresh, refreshSingleTask, refreshTask, refreshBasicInfo } = useRefresh();
    const requestWithLog = useRequestAPIWithLog();
    const { showEncourageWidgetRetainPopup } = useEncourageWidgetRetainPopup();
    const { doSignTask, shouldReportAfterAd, shouldReportAfterFeed } =
        useDoSignTask(getDoTaskFromRoot);
    const triggerSeqRef = useRef(0);
    const { getAction } = useTaskAction();
    const { launchOrderPlace } = useRequestLaunchOrderPlace();
    const { goToWechatShare } = useShare();
    const handleFlipCard = useFlipCardTask();
    const handlePidSpecialTask = usePidSpecialTask({
        doTask: task => getDoTaskFromRoot?.()?.(task),
    });

    // 裂变任务：60028
    const handleTask60028 = useCallback(
        (task: UnionMatrixDailyTask) => {
            showPopup({
                id: task.taskId,
                data: {
                    title: '口令已复制',
                    subTitle: {
                        prefix: '邀1名',
                        highlight: '快手极速版',
                        suffix: '的新用户必得',
                    },
                    btnText: '去微信粘贴给好友',
                    awardPrice: task?.extParams?.awardPrice ?? '',
                    coinIcon: task?.extParams?.coinIcon ?? '',
                    unit: '金币',
                    extParams: {
                        popupBundleInfo: {
                            bundleId: 'GrowthLiebianDialog',
                            componentName: 'popups',
                            schemeInfo: {
                                activityName: 'COIN_FISSION',
                                shareSubBiz: 'INVITE_NEW_COIN',
                                popupName: 'missionInviteNewPopup',
                                minBundleVersion: 14,
                            },
                        },
                    },
                },
            });
        },
        [showPopup],
    );

    // 裂变任务：60141
    const handleTask60141 = useCallback(
        async (task: UnionMatrixDailyTask) => {
            const taskMaterialType = task?.extParams?.taskMaterialType as FissionTaskMaterialType;
            const shareSubbiz = task.extParams?.shareSubbiz || 'FISSION_IMPULSE_TASK';
            // 如果是关系链下挂，直接拉起微信
            if (taskMaterialType === FissionTaskMaterialType.RELATION_CHAIN_TASK) {
                goToWechatShare(shareSubbiz, 'task_60141');
                return;
            }
            // 是否有通讯录授权
            const hasContactPermission = await getContactAccessStatus();
            let relationChainInfo = task.extParams?.relationChainInfo ?? [];
            if (!hasContactPermission) {
                relationChainInfo = relationChainInfo.filter(
                    (item: { userId: string | number }) => item.userId,
                );
            }
            // 打开三合一弹窗
            if (taskMaterialType === FissionTaskMaterialType.THREE_IN_ONE_TASK) {
                const taskStrongReminderPopupInfo = task.extParams?.taskStrongReminderPopupInfo;
                showPopup({
                    id: task.taskId,
                    data: {
                        headerTitle: taskStrongReminderPopupInfo.title,
                        title: taskStrongReminderPopupInfo.subTitle,
                        amount: taskStrongReminderPopupInfo.awardAmount ?? 0,
                        unit: taskStrongReminderPopupInfo?.awardUnit ?? '',
                        btnText: taskStrongReminderPopupInfo?.buttonInfo?.text ?? '去微信邀请好友',
                        popupType: 'INVITE_RELATION',
                        relationChainInfo,
                        extParams: {
                            popupBundleInfo: {
                                bundleId: 'GrowthLiebianDialog',
                                componentName: 'popups',
                                schemeInfo: {
                                    popupName: 'impulseRelationChainPopup',
                                    shareSubBiz: shareSubbiz,
                                    assistActivityId: task.extParams?.assistActivityId ?? '',
                                    taskToken: task.extParams?.taskToken ?? '',
                                    timeLimitTaskEndTime: task.extParams?.timeLimitTaskEndTime ?? 0,
                                    minBundleVersion: 14,
                                },
                            },
                        },
                    },
                });
                return;
            }
        },
        [goToWechatShare, showPopup],
    );

    // 处理裂变邀请任务
    const handleFissionInvite = useCallback(
        (task: UnionMatrixDailyTask) => {
            showPopup({
                id: task.taskId,
                data: {
                    headerTitle: '助力口令已复制',
                    title: `邀请${task?.extParams?.userMaxNum ?? '5'}名快手好友必得`,
                    btnText: '去微信粘贴给好友',
                    amount: String(task?.extParams?.broadcastAmount) ?? 1,
                    unit: '金币',
                    extParams: {
                        popupBundleInfo: {
                            bundleId: isHarmony ? 'GrowthLiebianDialog' : 'FissionRelationDialog',
                            componentName: 'main',
                            schemeInfo: {
                                activityName: 'COIN_FISSION',
                                shareSubBiz: 'INVITE_GOLDCOIN',
                            },
                        },
                    },
                },
            });
        },
        [showPopup],
    );
    // 处理签到任务
    const handleSignIn = useCallback(
        async (task: UnionMatrixDailyTask) => {
            const customExecutorTriggerSessionId = `custom_executor_${Date.now()}_${++triggerSeqRef.current}`;
            const extra = task.extParams ?? {};

            /** 命中分水实验时，签到成功后展示签到弹窗 */
            let dispatchPopupShown = false;
            const onShowDispatch = (popupData: UnionSignInPopup | undefined) => {
                if (!popupData) return;
                dispatchPopupShown = true;
                appendPopup({
                    id: PopupId.CHECK_IN_POPUP,
                    data: {
                        popupId: PopupId.CHECK_IN_POPUP,
                        extParams: { ...popupData, fromDispatch: true },
                    },
                });
            };

            /* 如果没有buttonModule，用日历提醒兜底 */
            await doSignTask(
                {
                    button: {
                        ...(extra.buttonModule ?? {
                            jumpType: 'h5',
                            linkUrl: extra.detailPageLinkUrl,
                            text: '查看日历',
                        }),
                        // 签到任务使用最外层eventTrackingLogInfo
                        eventTrackingLogInfo: task?.eventTrackingLogInfo,
                    },
                    calendarEventInfo: extra.calendarEventInfo,
                },
                {
                    triggerSource: 'check_in_custom_executor_click',
                    triggerSessionId: customExecutorTriggerSessionId,
                    triggerContext: {
                        scene: 'check_in_custom_executor',
                        triggerEntry: 'check_in_custom_executor_click',
                        triggerMode: 'manual',
                    },
                },
                undefined,
                undefined,
                { onShowDispatch, reportSource: SignReportSource.TASK_LIST },
            );
            const reEntryFromSign = async (nextAppState: string) => {
                if (nextAppState === 'active' || nextAppState === 'show') {
                    AppState.removeEventListener('change', reEntryFromSign);

                    if (shouldReportAfterAd.current || shouldReportAfterFeed.current) {
                        const timeout = shouldReportAfterAd.current ? 500 : 50;
                        setTimeout(async () => {
                            await doSignTask(
                                {
                                    calendarEventInfo: task.extParams.calendarEventInfo,
                                    button: {
                                        ...task.extParams.buttonModule,
                                        jumpType: 'matrixUnionSignInReport',
                                        eventTrackingLogInfo: task?.eventTrackingLogInfo,
                                    },
                                },
                                {
                                    triggerSource: 'check_in_custom_executor_app_state_auto_report',
                                    triggerSessionId: customExecutorTriggerSessionId,
                                    triggerContext: {
                                        scene: 'check_in_custom_executor',
                                        triggerEntry:
                                            'check_in_custom_executor_app_state_auto_report',
                                        triggerMode: 'auto',
                                    },
                                },
                            );
                            await refresh();
                        }, timeout);
                    }
                }
            };

            if (shouldReportAfterAd.current || shouldReportAfterFeed.current) {
                /* 返回页面，如果有签到弹窗，刷新签到弹窗数据 */
                AppState.addEventListener('change', reEntryFromSign);
            } else if (!dispatchPopupShown) {
                // 直接签到走单任务接口刷新
                // 命中分水弹窗时跳过此处刷新：弹窗关闭时会自动触发刷新，
                // 届时金币飞入动效也会在弹窗关闭后正确时机触发，避免动效与弹窗重叠
                await refresh(
                    TaskRefreshType.BASIC_INFO_WITH_SINGLE_TASK,
                    { dailyTaskIds: [task.taskId], cardTaskIds: [] },
                    {
                        ...task,
                        extParams: {
                            ...(task.extParams ?? {}),
                            refreshBasicWhenSuccess: false,
                        },
                    },
                );
                refreshBasicInfo();
            }
        },
        [
            doSignTask,
            shouldReportAfterAd,
            shouldReportAfterFeed,
            appendPopup,
            refresh,
            refreshBasicInfo,
        ],
    );

    // 处理看视频任务
    const handleWatchVideo = useCallback(
        (task: UnionMatrixDailyTask) => {
            const callback = () => getAction(task.jumpType as TaskAction)(task);
            getAction(TaskAction.matrixOpenTimerWidget)(task, callback);
        },
        [getAction],
    );

    // 处理看视频额外任务
    const handleWatchVideoExtra = useCallback(
        (task: UnionMatrixDailyTask, skipOpenTimerWidget = false) => {
            /* 非开启挂件，走通用逻辑 */
            if (task.jumpType !== TaskAction.matrixOpenTimerWidget) {
                getAction(task.jumpType as TaskAction)(task);
                return;
            }
            /* 未开启挂件，不开启挂件 */
            if (task.jumpType === TaskAction.matrixOpenTimerWidget && skipOpenTimerWidget) {
                getAction(TaskAction.native)(task);
                return;
            }
            /* 开启挂件，之后刷新单任务状态 */
            const callback = () =>
                refreshSingleTask({
                    dailyTaskIds: [task.taskId],
                    cardTaskIds: [],
                });
            getAction(TaskAction.matrixOpenTimerWidget)(task, callback);
        },
        [getAction, refreshSingleTask],
    );

    // 处理桌面组件任务
    const handleDesktopWidget = useCallback(
        async (task: UnionMatrixDailyTask) => {
            if (task.jumpType !== TaskAction.sendGetRequest) {
                const result = await add2Plus2QuickEncourageWidget(
                    'encourage.22.br.btn.encourage_task',
                );
                const reEntryFromGuide = async (nextAppState: string) => {
                    // 安卓 active ios show
                    if (nextAppState === 'active' || nextAppState === 'show') {
                        const installed = await getWidgetStatus(widgetTypeOf2Plus2);
                        if (!installed) {
                            // 挽留弹窗 https://docs.corp.kuaishou.com/k/home/VU4bFOkhlroU/fcAAe_fNZ_IyYvwo158Wuvbdm
                            showEncourageWidgetRetainPopup(task);
                        }
                        AppState.removeEventListener('change', reEntryFromGuide);
                    }
                };
                if (result === 'unSupport') {
                    AppState.addEventListener('change', reEntryFromGuide);
                } else if (result === 'success') {
                    await refreshTask(false);
                    refreshEncourageWidget();
                }
            } else {
                taskStart({
                    task_name: ActionName.WIDGET_POPUP,
                    step_name: 'widget_task_20221_award_click',
                    state: '1',
                    extra_info: task,
                });
                // 接口 /rest/wd/encourage/unionTask/reward
                const res = await getAction(TaskAction.sendGetRequest)(task);
                if (res.data?.data?.popup) {
                    const { popup } = res.data.data;
                    // 点击领奖后弹引导弹窗
                    const logParams = {
                        title: '恭喜成功领取添加奖励',
                        button_name: popup.button.text,
                        popup_type: EncourageWidgetPopupType.REVISIT_POPUP,
                    };
                    const fontWeight = Platform.OS === 'ios' ? '500' : 'bold';
                    appendPopup({
                        id: task.taskId,
                        data: {
                            title: '恭喜成功领取添加奖励',
                            titleStyle: {
                                fontWeight,
                                fontFamily: 'PingFang SC',
                                fontSize: 20,
                            },
                            subTitle: {
                                text: `明天点击金币助手，可再领${popup.title}`,
                                highlightText: popup.title,
                                highlightStyle: {
                                    color: '#fe3666',
                                    fontWeight,
                                },
                                images: [
                                    {
                                        src: 'https://p4-plat.wskwai.com/kos/nlav11477/widget-popup/gold.png',
                                        style: {
                                            width: 16,
                                            height: 16,
                                            marginBottom: 2,
                                            marginLeft: 4,
                                        },
                                        position: 12, // 在第12个字符位置插入图片
                                    },
                                ],
                            },
                            button: {
                                text: popup.button.text,
                            },
                            widgetInfo: {
                                title: '一键领取',
                                subTitle: '组件奖励',
                                button: {
                                    text: '点击领取',
                                },
                            },
                            popupType: EncourageWidgetPopupType.REVISIT_POPUP,
                            scene: 'encourage.22.br.dialog.encourage_retain_popup',
                            logParams,
                            extParams: {
                                popupBundleInfo: {
                                    bundleId: 'UserManagePopup',
                                    componentName: 'main',
                                    popupName: UserManagePopupType.ENCOURAGE_WIDGET_POPUP,
                                },
                            },
                            prev_step: 'widget_task_20221_award_click',
                        },
                    });
                }
                refreshEncourageWidget();
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [getAction, refreshTask, showEncourageWidgetRetainPopup, showPopup],
    );

    // 处理天降红包任务
    const handleSkyFallLeee = useCallback(
        (task: UnionMatrixDailyTask) => {
            const url = BASIC_URL + '/encourage/unionTask/statusRecord/updateStatus';
            const refetchAll = () => refresh();
            const refetchTask = () => refresh(TaskRefreshType.BASIC_INFO_WITH_ALL_TASKS);
            getAction(TaskAction.matrixSkyFallLeee)(task, url, refetchAll, refetchTask);
        },
        [getAction, refresh],
    );
    const handleAliPayOrderTask = useCallback(
        (task: UnionMatrixDailyTask) => {
            if (!task.extParams?.goodsItemList?.[0]) {
                return;
            }
            launchOrderPlace(task.extParams?.goodsItemList?.[0]);
        },
        [launchOrderPlace],
    );

    // 明日惊喜活动
    const handleTomorrowBlindBoxReserve = useDebouncedCallback(
        async (task: UnionMatrixDailyTask) => {
            try {
                const res = await requestWithLog<TomorrowBlindBoxReserveResponse>({
                    method: 'POST',
                    url: `${BASIC_URL}/encourage/unionTask/blindBox/reserve`,
                });
                if (res.validate) {
                    const responseData = res.data.data;
                    if (responseData.success && responseData.popup) {
                        const popup = responseData.popup;
                        showPopup({
                            id: popup.popupId,
                            data: {
                                ...popup,
                                extParams: {
                                    ...popup.extParams,
                                    openStartTime: responseData.openStartTime,
                                    openEndTime: responseData.openEndTime,
                                },
                            },
                        });
                        await refreshSingleTask({
                            dailyTaskIds: [task.taskId],
                            cardTaskIds: [],
                        });
                        return;
                    }
                    logPopupRequestFailed('tomorrow_surprise_reserve', {
                        errorMessage: responseData.msg,
                        failureStage: 'business',
                        hasPopup: !!responseData.popup,
                        success: responseData.success,
                        taskId: task.taskId,
                    });
                    showToast(responseData.msg ?? '预约失败，请稍后再试');
                    return;
                }
                logPopupRequestFailed('tomorrow_surprise_reserve', {
                    code: res.code,
                    errorMessage: res.message,
                    failureStage: 'validate',
                    result: res.raw.data?.result,
                    taskId: task.taskId,
                });
                showToast(res.message ?? '预约失败，请稍后再试');
            } catch (error) {
                logPopupRequestFailed('tomorrow_surprise_reserve', {
                    errorMessage: error instanceof Error ? error.message : String(error),
                    failureStage: 'exception',
                    taskId: task.taskId,
                });
                showToast('预约失败，请稍后再试');
            }
        },
    );

    const handleTomorrowBlindBoxOpen = useDebouncedCallback(async (task: UnionMatrixDailyTask) => {
        try {
            const res = await requestWithLog<TomorrowBlindBoxOpenResponse>({
                method: 'POST',
                url: `${BASIC_URL}/encourage/unionTask/blindBox/open`,
            });
            if (res.validate) {
                const responseData = res.data.data ?? res.data;
                const popup = responseData.popup;
                if (popup?.popupId != null) {
                    appendPopup({
                        id: popup.popupId,
                        data: popup,
                    });
                    await refreshSingleTask({
                        dailyTaskIds: [task.taskId],
                        cardTaskIds: [],
                    });
                    return;
                }
                logPopupRequestFailed('tomorrow_surprise_open', {
                    errorMessage: responseData.msg,
                    failureStage: 'business',
                    hasPopup: false,
                    taskId: task.taskId,
                });
                showToast(responseData.msg ?? '开盒失败，请稍后再试');
                return;
            }
            logPopupRequestFailed('tomorrow_surprise_open', {
                code: res.code,
                errorMessage: res.message,
                failureStage: 'validate',
                result: res.raw.data?.result,
                taskId: task.taskId,
            });
            showToast(res.message ?? '开盒失败，请稍后再试');
        } catch (error) {
            logPopupRequestFailed('tomorrow_surprise_open', {
                errorMessage: error instanceof Error ? error.message : String(error),
                failureStage: 'exception',
                taskId: task.taskId,
            });
            showToast('开盒失败，请稍后再试');
        }
    });

    const handleTomorrowBlindBox = useCallback(
        async (task: UnionMatrixDailyTask) => {
            const { popup, status, styleType } = task.extParams ?? {};
            // 第一天未预约：调用预约接口，成功后展示服务端返回的预约结果弹窗并刷新任务状态。
            if (status === TomorrowBlindBoxStage.DAY1_NOT_RESERVE) {
                await handleTomorrowBlindBoxReserve(task);
                return;
            }
            // 第二天待开盒且为普通样式：直接调用开盒接口，将开奖结果弹窗加入队列。
            if (status === TomorrowBlindBoxStage.DAY2_NOT_OPEN && styleType === 1) {
                await handleTomorrowBlindBoxOpen(task);
                return;
            }
            // 第二天待开盒且为动效样式：先展示任务数据中下发的开盒弹窗，由弹窗触发后续开盒流程。
            if (
                status === TomorrowBlindBoxStage.DAY2_NOT_OPEN &&
                styleType === 2 &&
                popup?.popupId != null
            ) {
                appendPopup({
                    id: popup.popupId,
                    data: popup,
                });
            }
        },
        [appendPopup, handleTomorrowBlindBoxOpen, handleTomorrowBlindBoxReserve],
    );

    /** 限时福利签到（游戏签到）：调用 gamesignin/report 接口，返回弹窗数据后适配并展示弹窗 */
    // 200ms 防抖（默认 leading-edge）：首次点击立即执行，200ms 窗口内重复点击被吞，避免签到接口连发、弹窗队列堆积
    const handleLimitedTimeBenefit = useDebouncedCallback(async (task: UnionMatrixDailyTask) => {
        const signInBizId = task?.extParams?.signInBizId;
        // 点击前下挂数据的签到状态，用于判定弹窗 mount 时是否需要写日历
        // 仅当"点击前未签到 → report 后已签到"时才写日历，避免查看场景重复写入
        const todaySignedBefore = !!(task?.extParams as any)?.todaySigned;
        const res: any = await requestWithLog<{ result: number; data: any }>({
            method: 'GET',
            url: `${BASIC_URL}/encourage/unionTask/gamesignin/report`,
            params: {
                signInBizId,
            },
        });
        if (res.validate && res.data?.data?.popup) {
            const rawPopup = res.data.data.popup;
            // 注入 isFreshSignIn：仅当点击前未签到且当前已签到时为 true
            rawPopup.isFreshSignIn = !todaySignedBefore && !!rawPopup.todaySigned;
            // 适配接口数据为组件消费格式：signInCard.rewardLevel → iconType，顶层字段 → extParams
            const adaptedPopup = adaptGameSignInPopup(rawPopup);
            appendPopup({
                id: PopupId.LIMITED_TIME_BENEFIT_POPUP,
                data: adaptedPopup,
            });
        } else {
            // 接口异常：toast 展示错误信息（对齐 H5 handleTaskClick）
            const errorMsg =
                res?.raw?.data?.msg ||
                res?.raw?.data?.error_msg ||
                res?.message ||
                '签到失败，请稍后重试';
            showToast(errorMsg, { type: 'normal' });
            await sleep(200);
            refreshSingleTask({
                dailyTaskIds: [task?.taskId],
                cardTaskIds: [],
            });
        }
    });

    const executeCustomAction = useCallback(
        async (task: UnionMatrixDailyTask, params?: Record<string, any>) => {
            const { matrixTaskIdentity } = task;

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_FISSION_INVITE) {
                handleFissionInvite(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_FISSION_THREE_IN_ONE_TASK) {
                await handleTask60141(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_FISSION_INVITE_NEW_FRIEND) {
                await handleTask60028(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_SIGN_IN) {
                await handleSignIn(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_WATCH_VIDEO_TASK) {
                handleWatchVideo(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_WATCH_VIDEO_EXTRA_TASK) {
                /* 看视频额外，点击下挂样式，如果没有开启补贴挂件，不开启、只跳转（与按钮交互不一致） */
                handleWatchVideoExtra(task, !!params?.skipOpenTimerWidget);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_DESKTOP_WIDGET) {
                await handleDesktopWidget(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_SKY_FALL_LEEE) {
                handleSkyFallLeee(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_ALIPAY_ORDER_TASK) {
                handleAliPayOrderTask(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_TOMORROW_BLIND_BOX) {
                await handleTomorrowBlindBox(task);
                return;
            }

            if (
                matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_LIMITED_TIME_BENEFIT ||
                (task as any).extParams?.taskAreaStyleIdentity ===
                    TaskExecuteKey.GROWTH_ENCOURAGE_LIMITED_TIME_BENEFIT
            ) {
                await handleLimitedTimeBenefit(task);
                return;
            }

            if (getTaskAreaStyleIdentity(task) === TaskExecuteKey.GROWTH_ENCOURAGE_FLIP_CARD) {
                await handleFlipCard(task);
                return;
            }

            if (matrixTaskIdentity === TaskExecuteKey.GROWTH_ENCOURAGE_PID_SPECIAL_TASK) {
                await handlePidSpecialTask(task);
                return;
            }
            const execute = executorsMap[matrixTaskIdentity];
            execute?.(task);
        },
        [
            handleFissionInvite,
            handleTask60141,
            handleTask60028,
            handleSignIn,
            handleWatchVideo,
            handleWatchVideoExtra,
            handleDesktopWidget,
            handleSkyFallLeee,
            handleAliPayOrderTask,
            handleTomorrowBlindBox,
            handleLimitedTimeBenefit,
            handleFlipCard,
            handlePidSpecialTask,
        ],
    );

    // 构建 customExecutors 对象
    const customExecutors = {
        [TaskExecuteKey.GROWTH_FISSION_INVITE]: handleFissionInvite,
        [TaskExecuteKey.GROWTH_FISSION_THREE_IN_ONE_TASK]: handleTask60141,
        [TaskExecuteKey.GROWTH_FISSION_INVITE_NEW_FRIEND]: handleTask60028,
        [TaskExecuteKey.GROWTH_ENCOURAGE_SIGN_IN]: handleSignIn,
        [TaskExecuteKey.GROWTH_ENCOURAGE_WATCH_VIDEO_TASK]: handleWatchVideo,
        [TaskExecuteKey.GROWTH_ENCOURAGE_WATCH_VIDEO_EXTRA_TASK]: handleWatchVideoExtra,
        [TaskExecuteKey.GROWTH_ENCOURAGE_DESKTOP_WIDGET]: handleDesktopWidget,
        [TaskExecuteKey.GROWTH_ENCOURAGE_SKY_FALL_LEEE]: handleSkyFallLeee,
        [TaskExecuteKey.GROWTH_ENCOURAGE_ALIPAY_ORDER_TASK]: handleAliPayOrderTask,
        [TaskExecuteKey.GROWTH_ENCOURAGE_TOMORROW_BLIND_BOX]: handleTomorrowBlindBox,
        [TaskExecuteKey.GROWTH_ENCOURAGE_LIMITED_TIME_BENEFIT]: handleLimitedTimeBenefit,
        [TaskExecuteKey.GROWTH_ENCOURAGE_PID_SPECIAL_TASK]: handlePidSpecialTask,
    };

    return {
        executeCustomAction,
        customExecutors,
    };
};
