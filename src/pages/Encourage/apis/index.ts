/* eslint-disable complexity */
import { useCallback } from 'react';
import {
    type ResponseValidator,
    type UsePageDataParams,
    useAppInitialProps,
    useRequestAPI,
    useWebLogger,
} from '@mfe/plus';
import { DEFAULT_UN_LOGIN_CODE, UN_LOGIN_CODE, apiResponseValidate } from '@/api';
import { type PopupId, TaskId } from '@/constants';
import { checkIsPreRenderInstance } from '@/pages/Encourage/container/entry/entryChecks';
import {
    PxStageSourceType,
    PxStageTriggerType,
    getCurrentPxStageTrigger,
    getPxStageFailureReason,
    reportPxStage,
} from '@/pages/Encourage/container/observability/pxStageLog';
import { type WithdrawBenefitPopupData } from '@/popup/popups/withdrawBenefitPopup/type';
import { type PopupParams } from '@/popup/types';
import { isNotNil } from '@/utils/baseUtils';
import { useRequestAPIWithLog } from '@/utils/krn-recovery-logger';
import { getCurrentKrnAppState } from '@/utils/krnAppStateTracker';
import { getStorage } from '@/utils/storage';
import { getBannerLocalStorageKey } from '../components/progressLLbns/utils';
import { useSendPopupPerfLog } from '../hooks/usePerfEvent';
import { usePopupStore } from '../store';
import {
    type AdTaskBarRawData,
    normalizeAdTaskBarData,
    useAdTaskBarStore,
} from '../store/adTaskBarStore';
import { useHandGuideStore } from '../store/handGuide';
import { RefreshSceneType } from '../store/refreshSceneStore';
import { KwaiLinkSourceTypes, type PreRenderProps } from '../types';
import {
    clearNotificationByKeys,
    getContactAccessStatus,
    getDeviceUniqueInfo,
    getNativeFeedParams,
    getNotificationKey,
} from '../utils/bridge';
import { pageVisitDurationTracker } from '../utils/pageVisitDuration';
import { type BasicInfoResponse, type LadderRedPackBottomBarResponse } from './basicInfo';
import {
    type EncouragePopupData,
    type FollowPopupEventType,
    type FollowPopupResponse,
    type PopupResponse,
} from './popups';
import { BASIC_INFO_URL, BASIC_URL } from './urls';

export type NotificationKeyResult = {
    notificationKey?: string;
    notificationBizId?: string;
    taskId?: string;
};

export type PageData = {
    // 响应数据结构
    basicInfo: BasicInfoResponse;
};

export type PageParams = {
    // 请求参数结构
};

export { BASIC_INFO_URL, BASIC_URL } from './urls';
export const TASKS_URL = BASIC_URL + '/encourage/homepage/tasks';
/** 20261104 新增添加桌面组件任务通用领奖接口（响应含 popup 半屏弹窗 + inpush 顶部横幅数据）。
 * ⚠️ 仅为兜底常量：终态 URL 由后端 extParams.rewardUrl 下发（20261105 对齐，
 * 当前下发值 /rest/nebula/encourage/unionTask/reward），后端配置就绪后此常量不再被走到 */
export const WIDGET_TASK_REWARD_URL = '/rest/nebula/encourage/unionTask/reward';
export const DEFAULT_TASKS_URL = BASIC_URL + '/encourage/homepage/defaultTasks';
export const TASKS_BY_IDS_URL = BASIC_URL + '/encourage/homepage/taskByIds';
export const POPUP_URL = BASIC_URL + '/encourage/homepage/popup';
export const TREASURE_BOX_URL = BASIC_URL + '/encourage/unionTask/treasureBox/info';
export const TREASURE_REPORT_URL = BASIC_URL + '/encourage/unionTask/treasureBox/report';
/* 通用领奖接口 */
export const TASK_LLREWD_URL = BASIC_URL + '/encourage/homepage/task/reward';
/* 20221获取挽留弹窗信息 https://docs.corp.kuaishou.com/k/home/VNfkzXmp_Bo4/fcACij4XEwTbrs4E9Ah7Qvul4 */
export const TASK_RETAIN_POPUP_URL = BASIC_URL + '/encourage/unionTask/take';
export const TASK_COMPLETE_URL = BASIC_URL + '/encourage/unionTask/taskCompleteInfo';
// 收益区金币面板信息
export const TASK_REVENUE_ASSISTANT_DETAIL_URL =
    BASIC_URL + '/encourage/unionTask/revenueAssistant/detail';
// 助力接口
export const REPORT_ASSIST_MATCH_URL = BASIC_URL + '/zt/task/report/assist/match';
// 关闭退场通知
export const CLOSE_NOTICE_URL = BASIC_URL + '/encourage/unionTask/closeNotification';
export const LLCH_ASSIST_URL = BASIC_URL + '/encourage/unionTask/withdraw/assist/report';
export const INPUSH_REPORT_SHOW_URL = BASIC_URL + '/encourage/homepage/popup/realShow';
// 前置消费事件上报（短剧任务小手动画播放）
export const FRONT_CONSUME_EVENT_REPORT_URL =
    BASIC_URL + '/encourage/unionTask/frontConsumeEvent/report';
// 页面挽留弹窗
export const RETAIN_POPUP_SHOW_URL = BASIC_URL + '/encourage/unionTask/popup/retain/show';
// 挽留弹窗上报
export const RETAIN_POPUP_REPORT_URL = BASIC_URL + '/encourage/unionTask/popup/retain/report';
// 外部发奖上报
export const EXTERNAL_LLAWD_REPORT_URL = BASIC_URL + '/usergrowth/encourage/matrix/resource/action';
// 跟随弹窗接口
export const FOLLOW_POPUP_URL = BASIC_URL + '/encourage/unionTask/popup/following/info';
// 关闭签到弹窗上报接口
export const CLOSE_POPUP_ACTION_URL = BASIC_URL + '/encourage/unionTask/popup/closePopup';
// 双端打通引导上报
export const MIGRATE_GUIDE_REPORT_URL = BASIC_URL + '/encourage/unionTask/reminderPopup/report';
// 任务退出通知红点/气泡曝光上报
// 任务退出通知红点/气泡曝光上报
export const DISMISS_NOTICE_REPORT_URL = BASIC_URL + '/encourage/unionTask/dismissNoticeReport';
// Feeds 商品查询接口
export const FEED_GOODS_URL = BASIC_URL + '/encourage/game/shoppingWindow/feedGoods';
// Feeds 货架展示接口
export const FEED_SHELF_SHOW_URL = BASIC_URL + '/encourage/game/goodsShelves/show';
// Feeds 浏览上报
export const FEED_BROWSE_REPORT_URL = BASIC_URL + '/encourage/unionTask/report';
// 天降福利弹窗上报
export const LLAWD_BY_SNAP_SHOT_URL = BASIC_URL + '/encourage/homepage/push4coin/rewardBySnapShot';
// 刷新任务状态
export const REFRESH_TASK_STATUS_URL = BASIC_URL + '/zt/task/status';
// 赚钱页任务上报接口
export const ENCOURAGE_ZT_TASK_REPORT_URL = BASIC_URL + '/encourage/homepage/task/report';
// 支付宝下单获取提单页链接 https://docs.corp.kuaishou.com/k/home/VU9H_KtI5wVg/fcACNHIpHUblOtQT_3YAojNbl
export const ALIPAY_ORDER_PAGE_URL = BASIC_URL + '/encourage/unionTask/alipayTask/launchOrderPlace';
// 外部app拉起上报（河马剧场app）
export const TASK_EXTRA_CALL = BASIC_URL + '/ug/encourage/task/extra/call';
export const LEADERBOARD_SHOW_URL = BASIC_URL + '/encourage/homepage/leaderboard/show';
// 弹窗广告任务条
export const AD_TASK_BAR_URL = BASIC_URL + '/encourage/homepage/popup/adTaskBar';
// 看视频大卡引导完成上报
export const TASK_CARD_REPORT_URL = BASIC_URL + '/encourage/homepage/taskCard/report';
// 关闭弹窗上报
export const CLOSE_POPUP_URL = BASIC_URL + '/encourage/unionTask/popup/closePopup';
// 翻卡上报
export const FLIP_CARD_REPORT_URL = BASIC_URL + '/encourage/unionTask/flipCard/report';
// 翻卡展示弹窗
export const FLIP_CARD_SHOW_POPUP_URL = BASIC_URL + '/encourage/unionTask/flipCard/showPopup';

export const getPageData: UsePageDataParams<PageData, PageParams> = ({ initialProps }) => {
    // 预渲染识别：与 src/pages/Encourage/index.tsx 的 LoadingWrapperInner 入口一致，
    // 仅 preMounted && clientPageIdentifier 才视为预渲染实例；缺 clientPageIdentifier 时
    // 客户端会降级为非预渲染（立即可见），此时若拦请求会导致可见页面无数据。
    const isPreRenderInstance = checkIsPreRenderInstance(
        initialProps as {
            preMounted?: PreRenderProps['preMounted'];
            clientPageIdentifier?: string;
        },
    );

    if (getCurrentPxStageTrigger() === PxStageTriggerType.PAGE_CREATE) {
        // 上报时机：冷启动 basicInfo 仍走 useSinglePage 原有请求流，请求配置创建时上报 PrefetchBasicInfo start。
        // cache_revival 的 basicInfo 只允许由缓存 SHOW 分支标记后的 refreshBasicInfo 补齐。
        reportPxStage(PxStageSourceType.PREFETCH_BASIC_INFO, 'start', initialProps, {
            path: BASIC_INFO_URL,
        });
    }
    return {
        // 预渲染期间关闭 useSinglePage 自动请求（basicInfo），由解冻后的 refreshBasicInfo 显式触发；
        // requestOptionsMap 仍保留，以便解冻后调用 refresh() 时可复用该请求配置。
        manual: isPreRenderInstance,
        requestOptionsMap: {
            basicInfo: {
                method: 'GET',
                url: BASIC_INFO_URL,
                headers: {
                    KdsNsr: true,
                },
                params: {
                    source: initialProps.source,
                },
            },
        },
        responseValidator(mapKey: keyof PageData): ResponseValidator {
            if (mapKey !== 'basicInfo') {
                return apiResponseValidate;
            }
            return (response, requestOptions) => {
                const validateResult = apiResponseValidate(response, requestOptions);
                if (getCurrentPxStageTrigger() === PxStageTriggerType.PAGE_CREATE) {
                    // 上报时机：basicInfo responseValidator 完成响应校验后上报 PrefetchBasicInfo end；
                    // 返回原 validateResult，保持 useSinglePage 业务数据流不变。
                    reportPxStage(PxStageSourceType.PREFETCH_BASIC_INFO, 'end', initialProps, {
                        path: BASIC_INFO_URL,
                        status: validateResult.validate ? 'Success' : 'Fail',
                        reason: validateResult.validate
                            ? undefined
                            : getPxStageFailureReason(
                                  validateResult.message ??
                                      validateResult.code ??
                                      validateResult.raw?.data,
                              ),
                    });
                }
                return validateResult;
            };
        },
    };
};

export const usePopupRequest = () => {
    const {
        source,
        token,
        shareObjectId,
        pas,
        step,
        nonEncouragePopup,
        desktopWidgetRedPacketToken,
    } = useAppInitialProps();
    const requestWithLog = useRequestAPIWithLog();
    const sendPopupPerfLog = useSendPopupPerfLog();
    const webLogger = useWebLogger();
    const popupsInitAfterLogin = usePopupStore(state => state.popupsInitAfterLogin);
    const backToEarnPageForPopupApi = usePopupStore(state => state.backToEarnPageForPopupApi);
    const setBackToEarnPageForPopupApi = usePopupStore(state => state.setBackToEarnPageForPopupApi);
    const setLastBackToEarnPageForPopupApi = usePopupStore(
        state => state.setLastBackToEarnPageForPopupApi,
    );
    const setPopupsInitAfterLogin = usePopupStore(state => state.setPopupsInitAfterLogin);
    const popupsInit = usePopupStore(state => state.popupsInit);

    return useCallback(
        // eslint-disable-next-line complexity
        async (params?: PopupParams) => {
            const refreshType = params?.refreshType ?? RefreshSceneType.INIT;
            // 仅底导进入且 INIT/TASK_SELECT 场景才获取底导角标（H5 另有 isCachedWebview 分支，KRN 无此概念）
            // 非底导场景不调用 bridge，也不传 notificationKey
            const isBottomGuide =
                source === KwaiLinkSourceTypes.bottom_guide_first ||
                source === KwaiLinkSourceTypes.bottom_guide_second;
            const shouldFetchNotificationKey =
                isBottomGuide &&
                [RefreshSceneType.INIT, RefreshSceneType.TASK_SELECT].includes(
                    refreshType as RefreshSceneType,
                );

            // 并行发起所有 native bridge 调用，消除串行等待开销
            const [
                contactsPermissionStatus,
                deviceUniqueInfo,
                notificationKeyStatus,
                nativeFeedParams,
                hasShowProgressRedPacketPopup,
            ] = await Promise.all([
                getContactAccessStatus().catch(() => false as const),
                getDeviceUniqueInfo().catch(() => ({ imei: '', idfa: '', oaid: '' })),
                (shouldFetchNotificationKey
                    ? getNotificationKey().catch(() => ({}))
                    : Promise.resolve({})) as Promise<NotificationKeyResult>,
                getNativeFeedParams().catch(() => ''),
                getStorage('growth-encourage', getBannerLocalStorageKey()).catch(() => ''),
            ]);
            const { taskId: notificationTaskId, ...notificationParams } = notificationKeyStatus;
            if (notificationTaskId) {
                // 从通知角标进入，记录 taskId 用于后续任务锚定
                useHandGuideStore.getState().setNotificationTaskId(notificationTaskId);
            }

            const backToEarnPage =
                params?.backToEarnPage !== undefined
                    ? params.backToEarnPage
                    : popupsInitAfterLogin && backToEarnPageForPopupApi;
            const requestParams: Record<string, any> = {
                source: params?.source ?? source,
                refreshType,
                initRequest: refreshType === RefreshSceneType.INIT,
                contactsPermissionStatus,
                token: shareObjectId ? shareObjectId : token,
                ...notificationParams,
                ...deviceUniqueInfo,
                backToEarnPage,
                step,
                nativeFeedParams,
                sessionEarnPageDuration: pageVisitDurationTracker.getDuration(),
                ladderRedPackGuide: !!hasShowProgressRedPacketPopup,
                nonEncouragePopup: nonEncouragePopup === 'true',
                desktopWidgetRedPacketToken: desktopWidgetRedPacketToken ?? undefined,
            };

            /** 登陆态初次请求需要携带pas*/
            if (!popupsInitAfterLogin && pas) {
                requestParams['pas'] = pas as string;
            }

            if (getCurrentKrnAppState() === 'destroy') {
                webLogger.radarEvent({
                    name: 'popup_request_on_destroy',
                    extra_info: { refresh_type: refreshType },
                });
            }

            setLastBackToEarnPageForPopupApi(backToEarnPage);
            sendPopupPerfLog();
            const res = await requestWithLog<PopupResponse<PopupId>>({
                method: 'GET',
                url: POPUP_URL,
                params: {
                    ...requestParams,
                    bizParams: JSON.stringify(requestParams),
                },
            });
            if (!backToEarnPageForPopupApi) {
                setBackToEarnPageForPopupApi(true);
            }
            /** 处理是否登陆 */
            const isLogin =
                !DEFAULT_UN_LOGIN_CODE.includes(res.raw.data?.result) &&
                !UN_LOGIN_CODE.includes(res.raw.data?.result);
            if (isLogin && !popupsInitAfterLogin && popupsInit) {
                const popupsInitSuccess = res.raw.data?.result === 1;
                setPopupsInitAfterLogin(true, popupsInitSuccess);
            }
            if (res.validate) {
                if (isNotNil(res.data?.data?.popups)) {
                    res.data.data.popups.forEach(popup => {
                        // 清除底导角标参数
                        const notificationKeysToBeCleared = (popup as any).extParams
                            ?.navBarNotificationResponse?.notificationKeysToBeCleared;
                        if (
                            isNotNil(notificationKeysToBeCleared) &&
                            notificationKeysToBeCleared.length > 0
                        ) {
                            clearNotificationByKeys(notificationKeysToBeCleared);
                        }
                    });
                }
            }
            return res;
        },
        [
            pas,
            popupsInit,
            popupsInitAfterLogin,
            backToEarnPageForPopupApi,
            requestWithLog,
            sendPopupPerfLog,
            setBackToEarnPageForPopupApi,
            setLastBackToEarnPageForPopupApi,
            setPopupsInitAfterLogin,
            shareObjectId,
            source,
            step,
            token,
            nonEncouragePopup,
            webLogger,
            desktopWidgetRedPacketToken,
        ],
    );
};

export const useCloseNotice = () => {
    const request = useRequestAPI();
    return useCallback(
        async (noticeIds: number[]) => {
            return request({
                url: CLOSE_NOTICE_URL,
                method: 'POST',
                params: { noticeIds },
                headers: { 'Content-Type': 'application/json' },
            });
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    );
};

/**
 * 短剧任务小手动画播放上报：仅当任务 id 命中看短剧任务时请求；
 * fire-and-forget，失败静默，不阻塞小手展示。
 */
export const useReportShortPlayAnimationPlay = () => {
    const request = useRequestAPI();
    return useCallback(
        (taskId: number) => {
            if (taskId !== TaskId.SHORT_PLAY_TASK) {
                return;
            }
            request({
                url: FRONT_CONSUME_EVENT_REPORT_URL,
                method: 'POST',
                params: {
                    frontEventType: 'ANIMATION_PLAY_CONSUME_EVENT',
                    source: 'tasks',
                    taskId,
                },
                headers: { 'Content-Type': 'application/json' },
            }).catch(() => {});
        },
        [request],
    );
};

export const useFollowPopup = () => {
    const request = useRequestAPI();
    return useCallback(
        async (eventType: FollowPopupEventType) => {
            return request<FollowPopupResponse>({
                method: 'GET',
                url: FOLLOW_POPUP_URL,
                params: {
                    eventType,
                },
            });
        },
        [request],
    );
};

export const useClosePopupAction = () => {
    const request = useRequestAPI();
    return useCallback(
        async (taskId: number) => {
            return request<{ data: ClosePopupActionResponseData }>({
                url: CLOSE_POPUP_ACTION_URL,
                method: 'POST',
                params: { taskId },
                headers: { 'Content-Type': 'application/json' },
            });
        },
        [request],
    );
};

export type ClosePopupActionResponseData = {
    /**
     * 多态下发：popupType 为预约弹窗类型（EARN_PAGE_NO_RESERVE_MARK_DATE_COIN 未预约 /
     * EARN_PAGE_TO_AWARD_MARK_DATE_COIN 已预约待领取）时装载的是预约领金币弹窗
     * （reserveCoinPopup）数据，否则为续签弹窗数据
     */
    encouragePopupBO?: EncouragePopupData;
    withdrawBenefitPopupInfo?: WithdrawBenefitPopupData;
};

export const EXTEND_SIGN_IN_PERIOD_URL =
    BASIC_URL + '/encourage/unionTask/signIn/extendSignInPeriod';

export const useExtendSignInPeriod = () => {
    const request = useRequestAPI();
    return useCallback(
        async () =>
            request<Record<string, never>>({
                url: EXTEND_SIGN_IN_PERIOD_URL,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
            }),
        [request],
    );
};

export type TaskByIdsRequestParams = {
    dailyTaskIds: number[];
    cardTaskIds: number[];
};

export type DismissNoticeReportType = 'BUBBLE' | 'RED_DOT';

export const useDismissNoticeReport = () => {
    const request = useRequestAPI();
    return useCallback(
        async (type: DismissNoticeReportType, deviceID: string) => {
            return request({
                url: DISMISS_NOTICE_REPORT_URL,
                method: 'POST',
                params: { deviceID, type },
                headers: { 'Content-Type': 'application/json' },
            });
        },
        [request],
    );
};

export const useAdTaskBarRequest = () => {
    const request = useRequestAPI();
    const { setAdTaskBarData, clearAdTaskBarData } = useAdTaskBarStore(state => ({
        setAdTaskBarData: state.setAdTaskBarData,
        clearAdTaskBarData: state.clearAdTaskBarData,
    }));
    return useCallback(
        async (taskId: number) => {
            try {
                const res = await request<{ data?: AdTaskBarRawData | null }>({
                    method: 'POST',
                    url: AD_TASK_BAR_URL,
                    params: { popupTaskId: taskId },
                    headers: { 'Content-Type': 'application/json' },
                });
                if (res.validate) {
                    // normalizeAdTaskBarData 内部校验必填字段，不完整时返回 null（不展示任务条）
                    setAdTaskBarData(normalizeAdTaskBarData(res.data?.data ?? null));
                } else {
                    clearAdTaskBarData();
                }
            } catch {
                clearAdTaskBarData();
            }
        },
        [request, setAdTaskBarData, clearAdTaskBarData],
    );
};
/** 阶梯红包行为上报（新手引导结束 / 吸底栏删除等，靠 type 区分） */
export const LADDER_RED_PACK_GUIDE_REPORT_URL = BASIC_URL + '/encourage/game/ladderRedPack/report';

/**
 * 吸底栏数据接口（独立于 basicInfo）：
 * 极速版 /rest/nebula/encourage/game/ladderRedPack/bottomBar
 * 主站   /rest/n/encourage/game/ladderRedPack/bottomBar
 */
export const LADDER_RED_PACK_BOTTOM_BAR_URL = BASIC_URL + '/encourage/game/ladderRedPack/bottomBar';

/**
 * 拉取一次吸底栏数据。
 * 响应里的 requestDelayMillis / pollCount 只用于调度下一次请求（见 useLadderRedPackBottomBarRefresh），
 * 由调用方决定何时重试，本函数只负责单次请求。
 */
export const useLadderRedPackBottomBarRequest = () => {
    const request = useRequestAPI();
    return useCallback(async () => {
        return request<LadderRedPackBottomBarResponse>({
            url: LADDER_RED_PACK_BOTTOM_BAR_URL,
            method: 'GET',
        });
    }, [request]);
};

export type LadderRedPackReportType =
    | 'ENTRY_GUIDE'
    | 'POPUP_GUIDE'
    | 'BOTTOM_BAR_CLOSE'
    | 'BOTTOM_BAR_GUIDE';

/**
 * 阶梯红包罐子新手引导结束上报
 * 动效播放完成 / 引导关闭后调用：
 *   - 'POPUP_GUIDE'：引导关闭（动效自然结束、兜底定时器、点击关闭、加载失败）时上报
 *   - 'ENTRY_GUIDE'：入口引导（保留兼容）
 * （吸底栏删除上报走 useLadderRedPackBottomBarCloseReport，同一接口不同 type）
 */
export const useLadderRedPackGuideReport = () => {
    const request = useRequestAPI();
    return useCallback(
        async (type: LadderRedPackReportType = 'POPUP_GUIDE') => {
            return request({
                url: LADDER_RED_PACK_GUIDE_REPORT_URL,
                method: 'POST',
                params: { type },
                headers: { 'Content-Type': 'application/json' },
            });
        },
        [request],
    );
};

/**
 * 吸底栏删除上报（同一 ladderRedPack/report 接口，type = 'BOTTOM_BAR_CLOSE'）：
 * 用户左滑删除吸底栏时上报，由后端控制「删除后不再展示」（前端不再本地持久化）。
 */
export const useLadderRedPackBottomBarCloseReport = () => {
    const request = useRequestAPI();
    return useCallback(async () => {
        return request({
            url: LADDER_RED_PACK_GUIDE_REPORT_URL,
            method: 'POST',
            params: { type: 'BOTTOM_BAR_CLOSE' as LadderRedPackReportType },
            headers: { 'Content-Type': 'application/json' },
        });
    }, [request]);
};

/**
 * 吸底栏新手引导「已展示」上报（同一 ladderRedPack/report 接口，type = 'BOTTOM_BAR_GUIDE'）：
 * 吸底栏新手引导蒙层实际展示时上报一次，供后端记录出过引导、控制后续 showGuide 下发。
 */
export const useLadderRedPackBottomBarGuideReport = () => {
    const request = useRequestAPI();
    return useCallback(async () => {
        return request({
            url: LADDER_RED_PACK_GUIDE_REPORT_URL,
            method: 'POST',
            params: { type: 'BOTTOM_BAR_GUIDE' as LadderRedPackReportType },
            headers: { 'Content-Type': 'application/json' },
        });
    }, [request]);
};
