/* eslint-disable complexity */
import {
    default as React,
    cloneElement,
    isValidElement,
    memo,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useAppInitialProps, useRequestAPI, useWebLogger } from '@mfe/plus';
import { useScreenSize } from '@mfe/plus-style';
import { useLoading } from '@/components/@pet/krn-adapt.loading/LoadingProvider';
import {
    type Container,
    type ContainerParams,
    useKrnClient,
} from '@/components/@pet/satellite.client-krn';
import {
    refreshEncourageWidget,
    showEncourageWidgetGuidePopupFromServer,
} from '@/components/taskList/utils/desktopWidget';
import { PopupId } from '@/constants';
import { ActionType, useEventTracking } from '@/hooks/useEventTracking';
import { CheckInPopup } from '@/pages/Encourage/components/checkIn/popup';
import { CheckInPopupStep } from '@/pages/Encourage/components/checkIn/types';
import { EncouragePopup as EncouragePopupComponent } from '@/pages/Encourage/components/encouragePopup';
import { FissionShareTokenPopup } from '@/pages/Encourage/components/fissionShareTokenPopup';
import { AwardResultPopup } from '@/pages/Encourage/components/flip-card-list/AwardResultPopup';
import { getEffectDigitalType } from '@/pages/Encourage/components/flip-card-list/awardResultPopupUtils';
import { type FlipCardAwardPopupQueueData } from '@/pages/Encourage/components/flip-card-list/types';
import { appendSearchParamsToUrl } from '@/pages/Encourage/components/tasks/extra/components/coinBuyerExtra/utils';
import { useEncourageWidgetGuidePopup } from '@/pages/Encourage/hooks/useEncourageWidgetGuidePopup';
import { useCurrentGuideRegistration } from '@/pages/Encourage/hooks/useGuideQueue';
import { UNION_SIGN_TASK_ID } from '@/pages/Encourage/hooks/useSignIn';
import {
    ADD_DESKTOP_WIDGET_SCENE,
    type EncourageWidgetPopupType,
    MatrixActionType,
    UserManagePopupType,
} from '@/pages/Encourage/types';
import { type WatchVideoPopup } from '@/popup/popups/watchVideoPopup/type';
import {
    type ContainerData,
    type ContainerPopupConfig,
    type PopupCloseSource,
    type PopupData,
    PopupHostAction,
    type PopupMessage,
    type RefreshInfo,
    RefreshType,
} from '@/popup/types';
import { pvConfig } from '@/pvConfig';
import { isHarmony, isIOS } from '@/utils/is';
import { logP2, logPopupBundleOpenFailed } from '@/utils/krn-recovery-logger';
import {
    getLastNavigateOutAt,
    hasNavigatedOutSince,
    setNavigateOutHandler,
} from '@/utils/navigationTracker';
import {
    buildKrnPopupId,
    extractPopupReportInfo,
    reportPopupClickById,
    reportPopupShow,
} from '@/utils/popupBridgeReport';
import { CONTAINER_POPUP_CLICK_RULES } from '@/utils/popupClickConfig';
import { useSendLog } from '@/utils/useLog';
import { ActionName, useRadarLogger } from '@/utils/useRadarLogger';
import { usePKTaskExecutor } from '../../../../components/taskList/executors/atoms/pkTask';
import { useAdTaskBarRequest } from '../../apis';
import { type AccountRollbackPopup } from '../../apis/basicInfo';
import {
    type CommonLLawdPopupData,
    type CommonPopupField,
    type DTKPopup,
    type EncouragePopup,
    FollowPopupEventType,
    type Migrate2PopupGuidePopup,
    type PickOneBounsTaskPopupType,
    type SignPopup,
    type SkyDropPopupData,
    isTaskCardSuprisePopupName,
    type TreasureBoxPopupType,
    type WidgetGuidePopup,
} from '../../apis/popups';
import { GUIDE_ID, GUIDE_ORDER } from '../../constants/guideQueue';
import { LADDER_RED_PACK_POPUP_BUNDLE_INFO } from '../../constants/popup';
import { useLatest } from '../../hooks/useLatest';
import useLogin from '../../hooks/useLogin';
import { usePopupShow } from '../../hooks/usePopupShow';
import { useRefresh } from '../../hooks/useRefresh';
import { useRetainPopup } from '../../hooks/useRetainPopup';
import { useShowFollowPopup } from '../../hooks/useShowFollowPopup';
import { useGuideStore, usePageStore, usePopupStore, useTaskStore } from '../../store';
import { useAdTaskBarStore } from '../../store/adTaskBarStore';
import { useGuideQueueStore } from '../../store/guideQueue';
import { useHandGuideStore } from '../../store/handGuide';
import {
    type FissionShareTokenPopupPopup,
    type PopupItem,
    registerContainerPopupClose,
} from '../../store/popupStore';
import { surpriseAnchorRefHolder, useTaskCardStore } from '../../store/taskCardStore';
import {
    type PopupOperationType,
    getPopupId,
    handlePopupAction,
    isPopupTitle,
    transformPopupData,
} from '../../utils/popup';
import FeedPopup from '../merchantFeed/feedPopup';
import AccountRollbackGuide from '../migrate2PopupGuide/accountRollbackGuide';
import ProfitMigrateGuide from '../migrate2PopupGuide/profitMigrateGuide';
import TreasureMigrateGuide from '../migrate2PopupGuide/treasureMigrateGuide';
import PickOneBounsTaskPopup from '../pendant/popup/pickOneBounsTask';
import { TreasureBoxPopup } from '../pendant/popup/treasure';
import { TreasurePopupType } from '../pendant/types';
import RetainTaskPopup from '../retainPopup';
import { type TaskRetainPopup } from '../retainPopup/type';
import SkyDropPopup from '../skyDropPopup';
import { TaskCardSupriseCompleteAnimation } from '../taskCardSupriseCompleteAnimation';
import { useCustomExecutorContext } from '../tasks/customExecutor/CustomExecutorContext';
import CreatorTaskPopup from '../tasks/extra/components/PhotoVideoExtra/creatorTaskPopup';
import { type CreatorTaskPopUp } from '../tasks/extra/components/PhotoVideoExtra/type';
import { TodoListCompleteAnimation } from '../todoListCompleteAnimation';
import { ENVELOPE_NORMAL_WIDTH, ENVELOPE_UNIT_SPACE } from '../videoProgressCard/types';
import { createBlindBoxHostActionHandler, isBlindBoxHostAction } from './blindBoxHostActions';
import FreeDramaPopup from './freeDramaPopup';
import { type FreeDramaPopupData } from './freeDramaPopup/types';

function createPopupTypeGuard<T extends PopupData>(popupId: PopupId) {
    return (popup: PopupData): popup is T => {
        return getPopupId(popup) === popupId;
    };
}

const isCommonLLawdPopup = createPopupTypeGuard<CommonLLawdPopupData>(PopupId.COMMON_LLAWD_POPUP);
const isSignPopup = createPopupTypeGuard<SignPopup>(PopupId.CHECK_IN_POPUP);
const isWidgetGuidePopup = createPopupTypeGuard<WidgetGuidePopup>(PopupId.WIDGET_GUIDE_POPUP);
const isTreasureBoxPopup = createPopupTypeGuard<TreasureBoxPopupType>(PopupId.TREASURE_BOX_POPUP);
const isFissionShareTokenPopupPopup = createPopupTypeGuard<FissionShareTokenPopupPopup>(
    PopupId.C2C_TOKEN_SHARE_POPUP,
);
const isHugeSignInTodoListPopup = createPopupTypeGuard<CommonPopupField>(
    PopupId.HUGE_SIGN_IN_TODO_LIST_POPUP,
);
const isUploadTaskCompletePopup = createPopupTypeGuard<CreatorTaskPopUp>(
    PopupId.UPLOAD_TASK_COMPLETE_POPUP,
);
const isRetainPopup = createPopupTypeGuard<TaskRetainPopup>(PopupId.RETAIN_POPUP);
const isTreasureBoxMigratePopup = createPopupTypeGuard<Migrate2PopupGuidePopup>(
    PopupId.TREASURE_BOX_MIGRATE_POPUP,
);
const isAccountMigrateStrongReminderPopup = createPopupTypeGuard<Migrate2PopupGuidePopup>(
    PopupId.ACCOUNT_MIGRATE_STRONG_REMINDER_POPUP,
);
const isAccountRollbackPopup = createPopupTypeGuard<AccountRollbackPopup>(
    PopupId.ACCOUNT_ROLLBACK_POPUP,
);
const isWidgetAwardPopup = createPopupTypeGuard<WidgetGuidePopup>(PopupId.WIDGET_AWARD_POPUP);
const isEncouragePopup = createPopupTypeGuard<EncouragePopup>(PopupId.ENCOURAGE_POPUP_BO);
const isFlipCardAwardPopup = createPopupTypeGuard<FlipCardAwardPopupQueueData>(
    PopupId.FLIP_CARD_AWARD_POPUP,
);
const isPickOneBounsTaskPopup = createPopupTypeGuard<PickOneBounsTaskPopupType>(
    PopupId.PICK_ONE_BOUNS_TASK_POPUP,
);

function isDTKPopup(popup: PopupData): popup is DTKPopup {
    return popup !== undefined && 'dtkProtocol' in popup && popup?.dtkProtocol;
}

function getContainerPopupConfig(popup: PopupData) {
    if (popup?.popupName === 'freeDramaPopup') {
        return null;
    }
    // 桌面组件引导弹窗特殊处理，根据scene区分是否支持一键添加
    if (getPopupId(popup) === PopupId.WIDGET_GUIDE_POPUP) {
        const scene = popup?.extParams?.scene;
        //支持一键添加，scene 为 ENTER_EARN_PAGE_V2，不走容器渲染，返回 null
        if (scene === ADD_DESKTOP_WIDGET_SCENE.ENTER_EARN_PAGE_V2) {
            return null;
        }
    }

    if (getPopupId(popup) === PopupId.WIDGET_CLICK_REWARD_POPUP) {
        return {
            bundleId: 'UserManagePopup',
            componentName: 'main',
            popupName: UserManagePopupType.COMPONENT_CLICK_POPUP,
        };
    }

    const extBundleInfo = popup?.extParams?.popupBundleInfo;

    // 如果没有，则排除不是激励页 GrowthUGEPage 的 bundleInfo
    const bundleInfo =
        popup?.bundleInfo?.bundleId &&
        popup?.bundleInfo?.bundleId !== 'GrowthUGEPage' &&
        !isDTKPopup(popup)
            ? popup.bundleInfo
            : null;

    const popupBundleInfo = extBundleInfo ?? bundleInfo;

    // 如果存在有效的 bundleInfo，返回配置
    if (popupBundleInfo && typeof popupBundleInfo === 'object') {
        return {
            popupName: popup?.popupName ?? '',
            ...popupBundleInfo,
        };
    }

    // 如果是dtk弹窗，不用返回bundle信息，matrixDtkPopup里自带，只需要返回数据走openContainer逻辑打开弹窗即可
    if (isDTKPopup(popup)) {
        return {
            isDtkPopup: true,
        };
    }

    return null;
}

function isVideoExtraAwardPopup(popup: PopupData) {
    return getContainerPopupConfig(popup)?.popupName === 'commonAwardNewStylePopup';
}

const useClosePopupRefresh = () => {
    const enableNebulaEarnPageCanRefreshPopup = usePageStore(
        state =>
            state.data?.data?.accountInfo?.frontEndSwitchMap?.enableNebulaEarnPageCanRefreshPopup,
    );
    // 使用 useLatest 获取最新的值，避免闭包问题
    const enableNebulaEarnPageCanRefreshPopupRef = useLatest(enableNebulaEarnPageCanRefreshPopup);

    const { refreshBasicInfo, refreshTask, refreshTreasureBox, refreshSingleTask, refreshPopup } =
        useRefresh();
    return {
        refresh: useCallback(
            (refreshInfo: RefreshInfo) => {
                switch (refreshInfo.type) {
                    case RefreshType.BASIC_INFO:
                        refreshBasicInfo();
                        break;
                    case RefreshType.TASK:
                        refreshTask();
                        break;
                    case RefreshType.ALL:
                        refreshBasicInfo();
                        refreshTask();
                        break;
                    case RefreshType.TREASURE_BOX: {
                        refreshBasicInfo();
                        refreshTreasureBox();
                        // refreshTask是为了与h5对齐，关闭宝箱弹窗时，刷新tasks接口
                        refreshTask();
                        // 使用 ref 中存储的最新值，避免闭包问题
                        const currentEnableRefresh = enableNebulaEarnPageCanRefreshPopupRef.current;
                        console.log(
                            '关闭宝箱弹窗enableNebulaEarnPageCanRefreshPopup',
                            currentEnableRefresh,
                        );
                        if (currentEnableRefresh) {
                            refreshPopup({ refreshType: RefreshType.CLOSE_TREASURE_BOX_POPUP });
                        }
                        break;
                    }
                    case RefreshType.TASK_BY_ID:
                        refreshBasicInfo();
                        // TypeScript 知道在这个分支中 payloads 是必需的且类型正确
                        refreshSingleTask(refreshInfo.payloads);
                        break;
                    case RefreshType.POPUP:
                        refreshPopup();
                        break;
                    case RefreshType.VIDEO_EXTRA_MANUAL_AWARD:
                        refreshPopup({ refreshType: RefreshType.VIDEO_EXTRA_MANUAL_AWARD });
                        break;
                    case RefreshType.NONE:
                        // 不执行任何刷新
                        break;
                    default:
                        break;
                }
            },
            // ref 对象本身是稳定的，不需要放在依赖数组中
            // eslint-disable-next-line react-hooks/exhaustive-deps
            [refreshBasicInfo, refreshTask, refreshTreasureBox, refreshSingleTask],
        ),
    };
};

type ContainerPopupContext = {
    closeByMainButton: boolean;
    /**
     * 弹窗关闭来源（见 [[PopupCloseSource]]）：优先取弹窗 close 时显式声明的值；
     * 宿主自己关容器（收到 buttonInfo 消息后直接 close）拿不到弹窗声明，
     * 由 closeByMainButton 兜底推导为 MAIN_BUTTON_JUMP，其余情况为 undefined。
     */
    closeSource?: PopupCloseSource;
};

interface PopupInfo extends PopupMessage {
    type: EncourageWidgetPopupType;
    actionType?: MatrixActionType;
    message: PopupOperationType;
}

export const ContainerPopup = ({
    popup,
    onClose,
    config,
    scrollToTaskById,
}: {
    popup: PopupItem;
    config: ContainerPopupConfig;
    onClose?: (popup: PopupItem, context: ContainerPopupContext) => void;
    scrollToTaskById?: (taskId: number, showHandGuide?: boolean) => void;
}) => {
    const pkTaskExecutor = usePKTaskExecutor();
    const { sendClick } = useSendLog();
    const { openContainer } = useKrnClient<ContainerData, PopupInfo | PopupMessage>();
    const request = useRequestAPI();
    const { login } = useLogin();
    const setPendingLoginGuide = useHandGuideStore(state => state.setPendingLoginGuide);
    const appendPopup = usePopupStore(state => state.appendPopup);
    const weblogger = useWebLogger();
    const { setLoading } = useLoading();
    const initialProps = useAppInitialProps();
    const setDisableLoading = usePageStore(state => state.setDisableLoading);
    const withdrawFlyToTarget = usePopupStore(state => state.withdrawFlyToTarget);
    const setWithdrawPopupResult = usePopupStore(state => state.setWithdrawPopupResult);
    const setRewardToast = usePopupStore(state => state.setRewardToast);
    const scheduleWithdrawBenefitArrivalAnimation = usePopupStore(
        state => state.scheduleWithdrawBenefitArrivalAnimation,
    );
    const frontEndShowConfig = usePageStore(
        state => state.data?.data?.accountInfo?.frontEndShowConfig,
    );
    const { taskStep, taskEnd } = useRadarLogger();

    const trackInfo = useRef({});
    // 保存 containerConfig 以便在 closePromise 中使用
    const containerConfigRef = useRef<any>(null);
    const autoClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const popupRecoveryExtra = {
        popupId: popup.id,
        queueId: popup.queueId,
        popupName: config.popupName,
        bundleId: config.bundleId,
        componentName: config.componentName,
    };

    const context = useCustomExecutorContext();
    const doTask = context?.doTask;
    const { refresh } = useClosePopupRefresh();
    const { postRetainPopup } = useRetainPopup();
    const { actionReport } = useEventTracking();

    // KRN 赚钱页的提现入口坐标由页面测量；H5 打开此 Popup 时则沿用 H5 传入的数据。
    const containerPopupData =
        config.popupName === 'withdrawBenefitPopup' && withdrawFlyToTarget
            ? {
                  ...popup?.data,
                  closeAnimation: { type: 'benefit', target: withdrawFlyToTarget },
              }
            : popup?.data;

    useEffect(() => {
        trackInfo.current = {
            trackPageCode: pvConfig.disable !== true ? pvConfig.page : '',
            trackPageParams:
                pvConfig.disable !== true
                    ? encodeURIComponent(JSON.stringify(pvConfig?.params?.({ initialProps })))
                    : '',
        };
    }, [initialProps]);

    const containerRef = useRef<Container<any, any> | null>();
    // 任务条数据变化时，通过 sendMessage 发给容器 bundle
    const adTaskBarData = useAdTaskBarStore(state => state.adTaskBarData);
    useEffect(() => {
        if (containerRef.current && adTaskBarData) {
            containerRef.current.sendMessage({ adTaskBarData });
        }
    }, [adTaskBarData]);
    // 保存最新关闭回调，避免容器异步回调引用旧的 onClose
    const onCloseRef = useRef(onClose);
    const closeByMainButtonRef = useRef(false);
    // 当前 effect 周期已收敛（正常关闭、失败回收或 cleanup），用于阻止迟到回调重复释放队列；
    // 不代表底层容器已经卸载，迟到挂载仍需走关闭保护。
    const popupSettledRef = useRef(false);
    const popupMountedRef = useRef(false);
    const popupFailureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const popupUnmountedCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /** open effect 内部定义的失败收敛函数，供组件级“抢占回收”订阅调用 */
    const settleContainerFailureRef = useRef<((reason: string) => void) | null>(null);
    // 全屏新手引导展示中时，延迟打开容器弹窗（对齐旧 videoProgressGuideShowing 门控，现统一为 guideBlocking）
    const guideBlocking = usePopupStore(state => state.guideBlocking);
    // 用户点击触发的弹窗入队时写入的“抢占回收”信号（见 popupStore.showPopup）
    const containerReapQueueId = usePopupStore(state => state.containerReapQueueId);
    const clearContainerReapQueueId = usePopupStore(state => state.clearContainerReapQueueId);
    const pendingContainerReapQueueIdRef = useRef<number | null>(null);
    // 当前 settleContainerFailure 归属的 queueId：快速切换队头时，只有归属当前弹窗的收敛函数才会被调用
    const settleOwnerQueueIdRef = useRef<number | null>(null);

    // 同步最新关闭回调，不因此重新打开容器
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    // 容器卸载时兜底消费属于自身的回收信号，避免迟到信号残留到下一次弹窗。store
    // 的清理函数会再次校验 queueId，因此不会误清理后续弹窗的新信号。
    useEffect(() => {
        return () => {
            if (popup.queueId !== undefined) {
                clearContainerReapQueueId(popup.queueId);
            }
        };
    }, [clearContainerReapQueueId, popup.queueId]);

    // 用户点击触发的弹窗入队时的“抢占回收”：若当前队头容器弹窗尚未 mount（屏幕上不可见，
    // 回收无展示成本），立即收敛放行，让用户意图的弹窗立刻展示，而不是等 open 超时兜底
    // （默认配置下约 17.5s，实际由重试次数和握手超时配置决定）。已 mount 的可见弹窗不受影响。
    useEffect(() => {
        if (containerReapQueueId !== undefined && containerReapQueueId === popup.queueId) {
            const reapQueueId = containerReapQueueId;
            // 已收敛或已可见的弹窗不再回收，但仍需消费信号，避免残留。
            if (popupSettledRef.current || popupMountedRef.current) {
                clearContainerReapQueueId(reapQueueId);
                return;
            }
            // 收敛函数尚未就绪时保留信号，待 open effect 完成初始化后重放。
            pendingContainerReapQueueIdRef.current = reapQueueId;
            const settle = settleContainerFailureRef.current;
            if (
                settle &&
                settleOwnerQueueIdRef.current === popup.queueId &&
                pendingContainerReapQueueIdRef.current === popup.queueId
            ) {
                pendingContainerReapQueueIdRef.current = null;
                clearContainerReapQueueId(reapQueueId);
                settle('container_reaped_by_user_popup');
            }
        }
    }, [clearContainerReapQueueId, containerReapQueueId, popup.queueId]);

    useEffect(() => {
        const intervals = {
            maxReconnectAttempts: frontEndShowConfig?.popupMaxReconnectAttemptTimes ?? 10, // 最大重连次数
            connectTimeout: frontEndShowConfig?.popupConnectTimeoutMs ?? 1500, // 每次的连接超时时间
        };
        // 覆盖首次握手和配置的重试等待，再留 1s 缓冲；这是未挂载兜底，不限制已展示时长。
        const containerOpenTimeout =
            (intervals.maxReconnectAttempts + 1) * intervals.connectTimeout + 1000;
        popupSettledRef.current = false;
        popupMountedRef.current = false;
        if (popupUnmountedCheckTimerRef.current) {
            clearTimeout(popupUnmountedCheckTimerRef.current);
            popupUnmountedCheckTimerRef.current = null;
        }
        if (popupFailureTimerRef.current) {
            clearTimeout(popupFailureTimerRef.current);
            popupFailureTimerRef.current = null;
        }

        // 主动关闭容器的唯一入口，幂等（hasClose）保证 settle、cleanup、迟到挂载自闭
        // 多条路径不重复调用底层 container.close。声明上移至 settleContainerFailure 之前：
        // 失败收敛需要直接关闭底层容器，避免容器实例悬挂（资源泄漏/迟到挂载与新弹窗叠层）；
        // 容器尚未打开（如 reap 预收敛早退）时 close 仍为 no-op，安全无害
        let hasClose = false;
        let close: (radarTaskInfo: any) => void = () => undefined;

        const settleContainerFailure = (reason: string) => {
            if (popupSettledRef.current) return;
            popupSettledRef.current = true;
            if (popupUnmountedCheckTimerRef.current) {
                clearTimeout(popupUnmountedCheckTimerRef.current);
                popupUnmountedCheckTimerRef.current = null;
            }
            if (popupFailureTimerRef.current) {
                clearTimeout(popupFailureTimerRef.current);
                popupFailureTimerRef.current = null;
            }
            weblogger.radarEvent({
                name: 'popup_container_open_failed',
                extra_info: {
                    popupId: popup.id,
                    queueId: popup.queueId,
                    popupName: config.popupName,
                    bundleId: config.isDtkPopup
                        ? (popup.data as DTKPopup)?.matrixDtkPopup?.bundleInfo?.bundleId
                        : config.bundleId,
                    reason,
                },
            });
            // 失败收敛时同步关闭底层容器：hasClose 幂等保证与 cleanup、迟到挂载自闭不重复；
            // 容器未打开时 close 为 no-op
            try {
                close(undefined);
            } catch (e) {
                console.warn('🐯 settle close container failed:', e);
            }
            containerRef.current = null;
            // 容器打开失败时不能只返回 null，否则当前 showingDialog 会永久占位。
            onCloseRef.current?.(popup, { closeByMainButton: false });
        };
        settleContainerFailureRef.current = settleContainerFailure;
        settleOwnerQueueIdRef.current = popup.queueId ?? null;
        if (pendingContainerReapQueueIdRef.current === popup.queueId) {
            // codeflicker-fix: LOGIC-Issue-002/llb7li019h09akmbes8b
            pendingContainerReapQueueIdRef.current = null;
            settleContainerFailure('container_reaped_by_user_popup');
            return;
        }

        // 通用弹窗配置
        const commonContainerConfig = {
            type: config.type ?? 'popup',
            data: transformPopupData(containerPopupData),
            bundleInfo: {
                type: config.bundleType ?? 'krn',
                bundleId: config.bundleId, // host 的 bundle id
                componentName: config.componentName, // host 的 componentName
                miniBundlerVersion: 2,
                schemeInfo: {
                    // 扩展一些快链上的参数
                    themeStyle: 1,
                    maskOpacity: 0,
                    bgColor: '%2300000000',
                    height: '1h',
                    popupName: config.popupName,
                    useDialogV2: 1,
                    gravity: 'top',
                    ...trackInfo.current,
                    ...Object.fromEntries(
                        Object.entries(config.schemeInfo ?? {}).map(([k, v]) => {
                            return [k, encodeURIComponent(v)];
                        }),
                    ),

                    // trackPageParams
                },
            },
            extraInfo: {
                intervals,
            },
        };
        // DTK 弹窗配置
        const dtkContainerConfig = {
            data: {
                templateData: (popup?.data as DTKPopup)?.matrixDtkPopup?.templateData,
            },
            ...(popup?.data as DTKPopup)?.matrixDtkPopup?.bundleInfo,
            extraInfo: {
                ...(popup?.data as DTKPopup)?.matrixDtkPopup?.bundleInfo?.extraInfo,
                intervals: {
                    ...intervals,
                    ...(popup?.data as DTKPopup)?.matrixDtkPopup?.bundleInfo?.extraInfo?.intervals,
                },
            },
        } as ContainerParams<DTKPopup['matrixDtkPopup']>;

        const containerConfig = config?.isDtkPopup ? dtkContainerConfig : commonContainerConfig;

        // 保存 containerConfig 以便在 closePromise 中使用
        containerConfigRef.current = containerConfig;

        // 全屏新手引导展示中，等待引导结束再打开容器弹窗
        if (guideBlocking) {
            return;
        }

        const container = openContainer(containerConfig, {
            // 前置门禁：在弹窗打开之前的最后一道检查。
            // 但是用户点任务跳转后，原生 hide 事件抵达 JS 会滞后一段时间，
            // 用跳转时间戳判断"其他新页面展示"。
            shouldAbortOpen(createdAt) {
                const navigatedOut = hasNavigatedOutSince(createdAt);
                if (navigatedOut) {
                    logP2({
                        logType: 'LIFECYCLE',
                        eventName: 'container_popup_open_aborted',
                        modelId: 'popup',
                        extra: {
                            ...popupRecoveryExtra,
                            createdAt,
                            lastNavigateOutAt: getLastNavigateOutAt(),
                            message: '等待页面可见期间用户已发起跳转，放弃调起容器',
                        },
                    });
                }
                return navigatedOut;
            },
            onMounted() {
                logP2({
                    logType: 'LIFECYCLE',
                    eventName: 'container_popup_mounted',
                    modelId: 'popup',
                    extra: {
                        ...popupRecoveryExtra,
                        message: 'KRN 容器弹窗已真实挂载',
                    },
                });
                popupMountedRef.current = true;
                // 已被抢占回收/超时收敛后才迟到打开的容器：立即自闭，
                // 避免与已放行的下一个弹窗叠层（用户已看到下一个弹窗）
                if (popupSettledRef.current) {
                    console.log('dialog 迟到挂载，已被收敛，立即自闭');
                    close(undefined);
                    return;
                }
                console.log('🐯 dialog 挂载完成');
                // 容器弹窗真正展示成功后上报曝光埋点
                // 拿不到 bundleId/componentName/popupType 时不上报，数据宁缺毋滥
                const info = extractPopupReportInfo(popup?.data);
                if (info.bundleId && info.componentName && info.popupType) {
                    reportPopupShow({
                        bundleId: info.bundleId,
                        componentName: info.componentName,
                        popupType: info.popupType,
                        onError(err) {
                            weblogger.radarEvent({
                                name: 'popup_bridge_show_report_error',
                                extra_info: {
                                    bundleId: info.bundleId,
                                    componentName: info.componentName,
                                    popupType: info.popupType,
                                    error: err instanceof Error ? err.message : String(err),
                                },
                            });
                        },
                    });
                }
                // DTK 弹窗展示时上报埋点
                if (config?.isDtkPopup) {
                    actionReport({
                        actionType: ActionType.SHOW,
                        resourceSlotInfo:
                            (popup?.data as DTKPopup)?.matrixDtkPopup?.templateData?.data
                                ?.eventTrackingLogInfo || {},
                    });
                }
            },
            onUnMounted() {
                console.log('🐯 dialog 卸载完成');
                // satellite 约定（见 useKrnClient.onUnMounted → resolve）：正常关闭会同步先触发本回调、
                // 之后才 resolve closePromise。立即判定会把正常关闭误判为失败（误报雷达 + 跳过 closePromise
                // 内的全部关闭副作用），因此延后到宏任务再判定：正常关闭时 closePromise.then 已置 settled
                // 并取消本定时器；只有 closePromise 悬挂的异常卸载才会在此收敛。
                if (popupUnmountedCheckTimerRef.current) {
                    clearTimeout(popupUnmountedCheckTimerRef.current);
                    popupUnmountedCheckTimerRef.current = null;
                }
                popupUnmountedCheckTimerRef.current = setTimeout(() => {
                    popupUnmountedCheckTimerRef.current = null;
                    if (!popupSettledRef.current) {
                        settleContainerFailure(
                            popupMountedRef.current
                                ? 'container_unmounted_after_mount'
                                : 'container_unmounted_before_mount',
                        );
                    }
                }, 0);
            },
            onError(e) {
                console.log('🐯 dialog 错误', e);
                logPopupBundleOpenFailed(popup?.id, e);
                settleContainerFailure('container_error');
            },
        });
        popupFailureTimerRef.current = setTimeout(() => {
            if (!popupMountedRef.current && !popupSettledRef.current) {
                settleContainerFailure('container_open_timeout');
            }
        }, containerOpenTimeout);

        containerRef.current = container;
        logP2({
            logType: 'LIFECYCLE',
            eventName: 'container_popup_open_requested',
            modelId: 'popup',
            extra: {
                ...popupRecoveryExtra,
                message: '请求打开 KRN 容器弹窗，等待页面可见后调起',
            },
        });

        // 导航离开即时拦截：用户在容器打开期间点跳转时，触发这里
        setNavigateOutHandler(() => {
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'container_popup_closed_on_navigate_out',
                modelId: 'popup',
                extra: {
                    ...popupRecoveryExtra,
                    message: '容器装载期间用户发起跳转，中断握手，弹窗不会上屏',
                },
            });
            container.close({ type: 'close', data: undefined });
        });

        close = (radarTaskInfo: any) => {
            if (hasClose) {
                return;
            }
            hasClose = true;
            container.close({
                type: 'close',
                data: radarTaskInfo,
            });
        };

        // 供页面离开时直接关闭容器
        registerContainerPopupClose(() => {
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'container_popup_closed_on_page_hide',
                modelId: 'popup',
                extra: {
                    ...popupRecoveryExtra,
                    message: '页面隐藏时同步关闭 KRN 容器弹窗',
                },
            });
            close(undefined);
        });
        const handleBlindBoxHostAction = createBlindBoxHostActionHandler({
            appendPopup,
            close: () => close(undefined),
            refresh,
            request,
            sendMessage: message => container.sendMessage(message),
        });

        // 执行 Matrix 任务的通用逻辑
        const executeMatrixTask = () => {
            const mainButton =
                (popup?.data as DTKPopup)?.matrixDtkPopup?.templateData?.data?.mainButton || {};
            setTimeout(() => {
                if (mainButton?.jumpLink && mainButton?.jumpType) {
                    doTask?.({
                        jumpLink: mainButton.jumpLink,
                        jumpType: mainButton.jumpType,
                        eventTrackingLogInfo: mainButton.eventTrackingLogInfo,
                        extParams: mainButton.extParams,
                    });
                }
            }, 200);
        };

        // DTK 弹窗自动跳转逻辑
        if (config?.isDtkPopup) {
            const mainButtonData = (popup?.data as DTKPopup)?.matrixDtkPopup?.templateData?.data
                ?.mainButton;
            const autoClickTime =
                (popup?.data as DTKPopup)?.matrixDtkPopup?.extParams?.autoClickTime ||
                (popup?.data as DTKPopup)?.matrixDtkPopup?.templateData?.data?.autoClickTime;

            if (mainButtonData && autoClickTime) {
                autoClickTimerRef.current = setTimeout(() => {
                    // 直接执行跳转任务，不通过 executeMatrixTask 避免重复
                    if (mainButtonData?.jumpLink && mainButtonData?.jumpType) {
                        doTask?.({
                            jumpLink: mainButtonData.jumpLink,
                            jumpType: mainButtonData.jumpType,
                            eventTrackingLogInfo: mainButtonData.eventTrackingLogInfo,
                            extParams: mainButtonData.extParams,
                        });
                    }
                    // 自动关闭弹窗，不传递 actionType 避免触发 closePromise 中的重复执行
                    close(undefined);
                }, autoClickTime * 1000);
            }
        }

        // 处理按钮跳转逻辑
        const handleButtonInfo = (message: any) => {
            const popupName = getContainerPopupConfig(popup?.data)?.popupName;
            closeByMainButtonRef.current = true;
            close(undefined);
            const { prev_step, taskStepTraceStr, task_name } = message?.radarTaskInfo || {};
            actionReport({
                actionType: ActionType.CLICK,
                resourceSlotInfo:
                    (popup?.data as DTKPopup)?.matrixDtkPopup?.templateData?.data
                        ?.eventTrackingLogInfo || {},
            });
            if (prev_step) {
                taskEnd({
                    task_name: task_name || ActionName.POPUP,
                    step_name: 'popup_close',
                    prev_step,
                    taskStepTraceStr,
                });
            }
            if (!message.buttonInfo?.jumpType) {
                return;
            }

            // 继续看视频赚钱弹窗在安卓上点击跳转主页，会上报两次PV导致客户端挂件不展示，平台测不好解决，所以这里需要延迟400ms
            const needDelay =
                popupName === 'commonAwardNewStylePopup' &&
                message.buttonInfo?.jumpType === 'native' &&
                !isIOS;
            const duration = needDelay ? 400 : 200;
            if (needDelay) {
                setDisableLoading(true);
            }
            // 延迟关闭弹窗 防止上报两次PV导致客户端挂件不展示 以及 其他场景需要延迟关闭弹窗
            setTimeout(() => {
                setDisableLoading(false);
                if (message.buttonInfo?.jumpType && message.buttonInfo?.jumpLink && doTask) {
                    // h5 类型跳转拼接 timeStamp、deliverOrderId、eventTrackingTaskId 参数
                    const etInfo = (popup?.data as any)?.eventTrackingLogInfo;
                    let jumpLink = message.buttonInfo.jumpLink;
                    if (message.buttonInfo.jumpType === 'h5' && etInfo) {
                        jumpLink = appendSearchParamsToUrl(jumpLink, {
                            timeStamp: Date.now(),
                            ...(etInfo.deliverOrderId
                                ? { deliverOrderId: etInfo.deliverOrderId }
                                : {}),
                            ...(etInfo.eventTrackingTaskId
                                ? { eventTrackingTaskId: etInfo.eventTrackingTaskId }
                                : {}),
                        });
                    }
                    doTask(
                        {
                            jumpLink,
                            jumpType: message.buttonInfo?.jumpType,
                            eventTrackingLogInfo: (popup?.data as any)?.eventTrackingLogInfo,
                            extParams: message.buttonInfo?.extParams,
                        },
                        false,
                    );
                }
            }, duration);
            if (!popup?.data?.bundleInfo) {
                weblogger.radarEvent({
                    name: '弹窗外层没有下发bundleInfo',
                    extra_info: {
                        popupData: JSON.stringify(popup?.data),
                    },
                });
            }
        };

        // DTK 弹窗关闭时上报 bridge 有效点击
        const handleDtkCloseBridgeReport = (closeData: any) => {
            const closeInfo = extractPopupReportInfo(popup?.data);
            const closeBridgeId =
                closeInfo.bundleId && closeInfo.componentName && closeInfo.popupType
                    ? buildKrnPopupId(
                          closeInfo.bundleId,
                          closeInfo.componentName,
                          closeInfo.popupType,
                      )
                    : null;
            if (closeBridgeId) {
                reportPopupClickById(
                    closeBridgeId,
                    'button',
                    CONTAINER_POPUP_CLICK_RULES.matrixTask.getBtnName(
                        closeData,
                        popup?.data as Pick<DTKPopup, 'matrixDtkPopup'>,
                    ),
                    CONTAINER_POPUP_CLICK_RULES.matrixTask.allowedBtnNameEmpty,
                );
            }
        };

        const handleHostAction = async (hostAction: PopupHostAction, message: PopupMessage) => {
            if (hostAction === PopupHostAction.LOGIN_GUIDE) {
                setPendingLoginGuide(true);
            }
            closeByMainButtonRef.current = hostAction === PopupHostAction.LOGIN;
            if (hostAction === PopupHostAction.LOGIN) {
                login(false);
            }

            if (isBlindBoxHostAction(hostAction)) {
                handleBlindBoxHostAction(hostAction, message);
            }
        };

        // 处理单个消息
        // eslint-disable-next-line complexity
        const handleSingleMessage = (message: any) => {
            console.log('🪟 onmessage', message, popup);
            if (message.withdrawPopupTargetAnimation?.type === 'benefit') {
                // 提现弹窗飞入开始：同步调度入口到达动效；未提现时红点随动效出现
                scheduleWithdrawBenefitArrivalAnimation({
                    startAt: message.withdrawPopupTargetAnimation.startAt,
                    shouldShowRedDot:
                        popup?.data?.extParams?.enableShowWithdrawSignRedPoint === true &&
                        popup?.data?.extParams?.todaySigned !== true,
                });
            }
            if (message.hostAction) {
                handleHostAction(message.hostAction, message);
                return;
            }
            // 刷新通信
            if (message.refreshInfo) {
                refresh(message.refreshInfo);
            }
            // 容器弹窗的 bridgePopupId 直接从 popup 数据生成
            // 不使用 getPopupStoreApi().bridgePopupId（getStore 每次创建新实例，读不到值）
            const info = extractPopupReportInfo(popup?.data);
            const containerBridgeId =
                info.bundleId && info.componentName && info.popupType
                    ? buildKrnPopupId(info.bundleId, info.componentName, info.popupType)
                    : null;
            // 处理用管弹窗
            if (isPopupTitle(message.type)) {
                // ── 容器弹窗有效点击上报：用管弹窗确认 ──
                if (
                    CONTAINER_POPUP_CLICK_RULES.popupTitle.isEffective(message) &&
                    containerBridgeId
                ) {
                    reportPopupClickById(
                        containerBridgeId,
                        'button',
                        CONTAINER_POPUP_CLICK_RULES.popupTitle.getBtnName(message),
                        CONTAINER_POPUP_CLICK_RULES.popupTitle.allowedBtnNameEmpty,
                    );
                }
                handlePopupAction({
                    message,
                    popup,
                    sendClick,
                    postRetainPopup,
                    taskStep,
                });
                return;
            }
            // 处理跳转逻辑
            if (message.buttonInfo) {
                // ── 容器弹窗有效点击上报：主按钮有跳转目标 ──
                if (
                    CONTAINER_POPUP_CLICK_RULES.buttonInfo.isEffective(message) &&
                    containerBridgeId
                ) {
                    reportPopupClickById(
                        containerBridgeId,
                        'button',
                        CONTAINER_POPUP_CLICK_RULES.buttonInfo.getBtnName(message),
                        true, // allowedBtnNameEmpty：容器弹窗主按钮文案可能为空
                    );
                }
                handleButtonInfo(message);
                return;
            }
            // matrix 弹窗任务
            if (config?.isDtkPopup && message.actionType === MatrixActionType.DO_MATRIX_TASK) {
                // ── 容器弹窗有效点击上报：DTK 矩阵任务 ──
                if (containerBridgeId) {
                    reportPopupClickById(
                        containerBridgeId,
                        'button',
                        CONTAINER_POPUP_CLICK_RULES.matrixTask.getBtnName(
                            message,
                            popup?.data as Pick<DTKPopup, 'matrixDtkPopup'>,
                        ),
                        CONTAINER_POPUP_CLICK_RULES.matrixTask.allowedBtnNameEmpty,
                    );
                }
                executeMatrixTask();
            }
        };

        container.onMessage(messages => {
            messages.forEach(handleSingleMessage);
        });
        // eslint-disable-next-line complexity
        container.closePromise.then(res => {
            if (popupSettledRef.current) return;
            popupSettledRef.current = true;
            if (popupUnmountedCheckTimerRef.current) {
                clearTimeout(popupUnmountedCheckTimerRef.current);
                popupUnmountedCheckTimerRef.current = null;
            }
            if (popupFailureTimerRef.current) {
                clearTimeout(popupFailureTimerRef.current);
                popupFailureTimerRef.current = null;
            }
            // 发奖反馈 inpush：与 H5 宿主统一，从弹窗 close 携带的 data 读取（关闭握手是可靠通道）。
            // 不用消息通道：satellite sendMessage 有节流 flush，容器关闭过快时会丢消息。
            const forwardedRewardToast = (res?.data as any)?.rewardToast;
            if (forwardedRewardToast !== undefined) {
                setRewardToast(forwardedRewardToast);
            }
            if (
                config.popupName === 'withdrawBenefitPopup' &&
                (res?.type === 'close' || res?.type === 'confirm')
            ) {
                // 提现弹窗关闭：按关闭类型、todaySigned 与红点实验开关同步状态
                setWithdrawPopupResult(
                    res.type,
                    popup?.data?.extParams?.todaySigned === true,
                    popup?.data?.extParams?.enableShowWithdrawSignRedPoint === true,
                );
            }
            const pkTaskId = 60390;
            // 关闭来源：优先用弹窗 close 时声明的 closeSource（经 satellite result 原样回传）；
            // 宿主自己关容器（handleButtonInfo 收到 buttonInfo 消息后直接 close）时弹窗来不及声明，
            // 用已有的 closeByMainButton 兜底推导，保证「主按钮跳转」这条路径始终可识别。
            const closeSource: PopupCloseSource | undefined =
                res?.closeSource ?? (closeByMainButtonRef.current ? 'MAIN_BUTTON_JUMP' : undefined);
            onCloseRef.current?.(popup, {
                closeByMainButton: closeByMainButtonRef.current,
                closeSource,
            });
            if (res?.data?.type === 'PK') {
                // 执行PK弹窗逻辑
                const popupData: any = containerConfigRef.current;
                if (popupData?.bundleInfo?.schemeInfo?.popupName === 'pk') {
                    // 显示灰色遮罩，避免弹窗切换时的真空期
                    setLoading(true);
                    setTimeout(() => {
                        setLoading(false);
                    }, 200);
                    // 打开PK弹窗
                    const task = {
                        taskId: popupData?.extraInfo?.taskId || pkTaskId,
                        extParams: {
                            bundleInfo: {
                                bundleId: popupData?.extraInfo?.bundleId,
                                componentName: popupData?.extraInfo?.componentName,
                                minBundleVersion: popupData?.extraInfo?.minBundleVersion,
                            },
                        },
                    };
                    pkTaskExecutor(task, true, scrollToTaskById);
                }
            } else if (popup?.data?.bundleInfo?.popupName === 'pk') {
                scrollToTaskById?.(pkTaskId, false);
            }
            if (config?.isDtkPopup && res?.data?.actionType === MatrixActionType.DO_MATRIX_TASK) {
                handleDtkCloseBridgeReport(res?.data);
                executeMatrixTask();
            }
            const { prev_step, taskStepTraceStr, task_name } = res?.data?.radarTaskInfo || {};
            if (prev_step && taskStepTraceStr) {
                taskEnd({
                    task_name: task_name || ActionName.POPUP,
                    step_name: 'popup_close',
                    prev_step,
                    taskStepTraceStr,
                });
            }
        });

        return () => {
            logP2({
                logType: 'LIFECYCLE',
                eventName: 'container_popup_component_unmounted',
                modelId: 'popup',
                extra: {
                    ...popupRecoveryExtra,
                    message: 'KRN 容器弹窗 React 组件卸载',
                },
            });
            console.log('🪟 popup destroy', popup);
            // 清除导航离开处理器，避免卸载后还能被触发产生野指针
            setNavigateOutHandler(null);
            // 清除 popupStore 里的同步关闭引用，避免野指针（页面 HIDE 同步关闭入口误关旧容器）
            registerContainerPopupClose(null);
            // 清理自动点击定时器
            if (autoClickTimerRef.current) {
                clearTimeout(autoClickTimerRef.current);
                autoClickTimerRef.current = null;
            }
            // 标记本 effect 周期已收敛：阻断卸载后迟到的异步回调（closePromise resolve、
            // onUnMounted 延迟判定定时器）继续触发 settleContainerFailure 或消费回收信号，
            // 误影响重建后的下一个弹窗
            const shouldCloseContainer = !popupSettledRef.current;
            popupSettledRef.current = true;
            if (popupUnmountedCheckTimerRef.current) {
                clearTimeout(popupUnmountedCheckTimerRef.current);
                popupUnmountedCheckTimerRef.current = null;
            }
            if (popupFailureTimerRef.current) {
                clearTimeout(popupFailureTimerRef.current);
                popupFailureTimerRef.current = null;
            }
            settleContainerFailureRef.current = null;
            settleOwnerQueueIdRef.current = null;
            pendingContainerReapQueueIdRef.current = null;
            // cleanup 会在卸载或依赖变化时执行：只有在组件真正卸载时才关闭，
            // 避免依赖变化导致的重复关闭；
            // close 内的 hasClose 保证与其他主动关闭路径不重复调用底层关闭。
            if (shouldCloseContainer && containerRef.current) {
                close(undefined);
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [popup?.queueId, onCloseRef, config?.isDtkPopup, openContainer, guideBlocking]);

    return null;
};

const FlipCardAwardPopupInQueue: React.FC<{
    data: FlipCardAwardPopupQueueData;
    onDismiss: () => void;
}> = ({ data, onDismiss }) => {
    const {
        awardPopup: initialAwardPopup,
        coinAmount: initialCoinAmount,
        rewardAmount: initialRewardAmount,
        effectDigitalType: initialEffectDigitalType,
        flipCardAbValue,
        eventTrackingLogInfo,
        onClose,
        onFlipCard,
        onAdClick,
        onAdResult,
        onMainAdClick,
        onAdCancel,
        onAdComplete,
        onSubBtnPress,
    } = data.extParams;
    const [awardPopup, setAwardPopup] = useState(initialAwardPopup);
    const [coinAmount, setCoinAmount] = useState(initialCoinAmount);
    const [rewardAmount, setRewardAmount] = useState(initialRewardAmount);
    const [effectDigitalType, setEffectDigitalType] = useState(initialEffectDigitalType ?? null);

    const handleClose = useCallback(
        (options?: { skipRefresh?: boolean }) => {
            onClose?.(options);
            onDismiss();
        },
        [onClose, onDismiss],
    );

    const handleFlipCard = useCallback(
        async (digitalType: number) => {
            const result = await onFlipCard?.(digitalType);
            if (!result?.awardPopup) {
                return;
            }
            setAwardPopup(result.awardPopup);
            setCoinAmount(result.coinAmount);
            setRewardAmount(result.rewardAmount);
            setEffectDigitalType(getEffectDigitalType(result.awardPopup, digitalType));
        },
        [onFlipCard],
    );

    const handleAdResult = useCallback(
        async (adCompleted: boolean) => {
            const result = await onAdResult?.(adCompleted);
            const response = result?.response;
            if (!response?.awardPopup) {
                return;
            }
            setAwardPopup(response.awardPopup);
            setCoinAmount(response.coinAmount);
            setRewardAmount(response.rewardAmount);
            setEffectDigitalType(getEffectDigitalType(response.awardPopup, result?.digitalType));
        },
        [onAdResult],
    );

    return (
        <AwardResultPopup
            coinAmount={coinAmount}
            data={awardPopup}
            effectDigitalType={effectDigitalType}
            eventTrackingLogInfo={eventTrackingLogInfo}
            flipCardAbValue={flipCardAbValue}
            rewardAmount={rewardAmount}
            onAdClick={onAdClick}
            onAdCancel={onAdCancel}
            onAdComplete={onAdComplete}
            onAdResult={handleAdResult}
            onClose={handleClose}
            onFlipCard={handleFlipCard}
            onMainAdClick={onMainAdClick}
            onSubBtnPress={onSubBtnPress}
            visible
        />
    );
};

const DialogManagerBase = ({
    scrollToTaskById,
}: {
    scrollToTaskById: (taskId: number, showHandGuide?: boolean) => void;
}) => {
    const { taskEnd, taskStep } = useRadarLogger();
    const weblogger = useWebLogger();
    const showingDialog = usePopupStore(state => state.showingDialog);
    const hide = usePopupStore(state => state.hidePopup);
    const removeAllPopup = usePopupStore(state => state.removeAllPopup);
    const withdrawFlyToTarget = usePopupStore(state => state.withdrawFlyToTarget);
    const setTodaySigned = usePopupStore(state => state.setTodaySigned);
    const setEncouragePopupClosed = usePopupStore(state => state.setEncouragePopupClosed);
    const triggerSignTaskAnimation = useTaskStore(state => state.triggerSignTaskAnimation);
    const { refresh } = useClosePopupRefresh();
    const { refreshBasicInfo, refreshTask, refreshTreasureBox, refreshSingleTask } = useRefresh();
    const { showEncourageWidgetGuidePopup } = useEncourageWidgetGuidePopup();
    const showFollowPopup = useShowFollowPopup();
    const clearAccountRollbackPopup = usePageStore(state => state.clearAccountRollbackPopup);
    const setAccountRollbackGuideClosed = useGuideStore(
        state => state.setAccountRollbackGuideClosed,
    );
    // 统一引导队列：当前应展示的引导注册信息（弹窗型迁移引导由 guideQueue 统一管理，不再走 popupStore 队列）
    const currentGuideReg = useCurrentGuideRegistration();
    const [showTaskCardSupriseEffect, setShowTaskCardSupriseEffect] = useState(false);

    /**
     * 关闭弹窗型迁移引导：调 markGuideClosed 推进队列，并执行与 close 等价的刷新副作用。
     * 不调 hidePopup（引导不在 popupStore.showingDialog 中），队列解除阻塞后由
     * popupStore.setGuideBlocking(false) 主动触发出队。
     */
    const closeGuide = useCallback(
        (id: string, refreshInfo: RefreshInfo) => {
            refresh(refreshInfo);
            useGuideQueueStore.getState().markGuideClosed(id);
        },
        [refresh],
    );

    const screenSize = useScreenSize();
    const surpriseBoxInsertIndex = useTaskCardStore(state => state.surpriseBoxInsertIndex);
    const envelopeScrollOffset = useTaskCardStore(state => state.envelopeScrollOffset);
    const setTriggerSurpriseInsert = useTaskCardStore(state => state.setTriggerSurpriseInsert);
    const setTriggerSurpriseScroll = useTaskCardStore(state => state.setTriggerSurpriseScroll);

    // 动效落点：惊喜节点空槽在大卡内的视觉位置
    // 空槽绝对位置 = ENVELOPE_NORMAL_WIDTH + (surpriseInsertIndex-1)*SLOT_WIDTH_PT（从列表最左侧算）
    //   即第 N 个红包节点的右边缘；SLOT_WIDTH_PT = ENVELOPE_NORMAL_WIDTH + ENVELOPE_UNIT_SPACE（节点宽度 + 间距，复用大卡红包布局常量）
    // 视觉位置 = 绝对位置 - 列表滚动偏移（envelopeScrollOffset，已按屏幕缩放）
    // targetLeft = 空槽视觉位置 - effectWidth/2（使容器中心对准空槽中心）
    // -LOTTIE_DROP_CORRECTION_PT 校正：lottie 红包落点在内容中偏右约 24pt，整体左移补偿
    const SLOT_WIDTH_PT = ENVELOPE_NORMAL_WIDTH + ENVELOPE_UNIT_SPACE; // 相邻空槽间距 = 节点宽度 + 间距 = 68
    const LOTTIE_DROP_CORRECTION_PT = 7; // lottie 红包落点偏右校正量（对应 414pt 屏幕）
    const EFFECT_WIDTH_PT = 271.5; // 效果设计稿宽度（对应 414pt 屏幕）
    const surpriseTargetLeft =
        surpriseBoxInsertIndex != null
            ? screenSize(
                  ENVELOPE_NORMAL_WIDTH +
                      (surpriseBoxInsertIndex - 1) * SLOT_WIDTH_PT -
                      EFFECT_WIDTH_PT / 2 -
                      LOTTIE_DROP_CORRECTION_PT,
              ) - envelopeScrollOffset
            : 0;

    const close = useCallback(
        (refreshInfo: RefreshInfo) => {
            refresh(refreshInfo);
            hide();
        },
        [hide, refresh],
    );

    const { fetchAndShow } = usePopupShow();
    const { clientPageIdentifier } = useAppInitialProps();
    const setClientPageIdentifier = usePopupStore(state => state.setClientPageIdentifier);

    // 挂载时将 clientPageIdentifier 写入 popupStore，用于区分容器保活/预渲染用户。
    // 使用 useLayoutEffect 确保在子组件 useEffect（如 fetchAndShow）执行前已写入。
    useLayoutEffect(() => {
        setClientPageIdentifier(clientPageIdentifier);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (showingDialog && isEncouragePopup(showingDialog.data)) {
            setEncouragePopupClosed(false);
        }
    }, [setEncouragePopupClosed, showingDialog, showingDialog?.queueId]);

    useEffect(() => {
        if (!showingDialog) {
            fetchAndShow();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        // 提现弹窗展示时校正红点状态：服务端已提现则立即清红点
        if (
            !showingDialog ||
            getContainerPopupConfig(showingDialog.data)?.popupName !== 'withdrawBenefitPopup'
        ) {
            return;
        }
        const signed = showingDialog?.data?.extParams?.todaySigned === true;
        if (signed) {
            setTodaySigned(true);
        }
    }, [setTodaySigned, showingDialog]);

    // 本 bundle 弹窗展示前，调用 tryShowPopupItemWithId 查询是否允许展示
    useEffect(() => {
        // 容器弹窗（其它 bundle / DTK）不在这里处理
        const isContainerPopup = !!(showingDialog && getContainerPopupConfig(showingDialog.data));
        if (
            !showingDialog ||
            isContainerPopup ||
            showingDialog.data?.popupName === 'freeDramaPopup'
        ) {
            return;
        }

        // id 不在已知的本 bundle 渲染器集合中时跳过
        if (showingDialog.id == null) {
            return;
        }

        reportPopupShow({
            bundleId: 'GrowthUGEPage',
            componentName: 'main',
            popupType: String(showingDialog.id),
            onError(err) {
                weblogger.radarEvent({
                    name: 'popup_bridge_show_report_error',
                    extra_info: {
                        bundleId: 'GrowthUGEPage',
                        componentName: 'main',
                        popupType: String(showingDialog.id),
                        error: err instanceof Error ? err.message : String(err),
                    },
                });
            },
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showingDialog?.queueId]);

    // 监听 showingDialog 变化，按需请求弹窗广告任务条
    const fetchAdTaskBar = useAdTaskBarRequest();
    const hasPopupAdTask = usePageStore(state => state.hasPopupAdTask);
    const clearAdTaskBarData = useAdTaskBarStore(state => state.clearAdTaskBarData);
    useEffect(() => {
        const taskId = showingDialog?.data?.eventTrackingLogInfo?.eventTrackingTaskId as
            | number
            | null;
        if (showingDialog && hasPopupAdTask && taskId) {
            fetchAdTaskBar(taskId);
        } else {
            clearAdTaskBarData();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showingDialog?.queueId]);

    // 吸底栏展示与引导只读独立接口写回的 ladderRedPackBottomBar / bottomBarShowGuide，
    // 不再消费 basicInfo 里的 bottomBar（避免双源）。
    const bottomBarShowGuide = usePageStore(state => state.bottomBarShowGuide);
    const hasStickyBarData = usePageStore(state => !!state.ladderRedPackBottomBar?.text);
    /**
     * 吸底栏数据落地序号：bottomBar 已拆成独立接口（ladderRedPack/bottomBar），
     * 其响应晚于 basicInfo。吸底栏引导必须等「本次刷新后的 bottomBar」落地再评估，
     * 否则会拿着拆分接口之前/为空的 showGuide 提前消费 pending。
     */
    const bottomBarRefreshSeq = usePageStore(state => state.bottomBarRefreshSeq);
    /**
     * 吸底栏引导 pending 三态：
     *   null            没有待处理的关闭事件；
     *   'awaiting-data' 用户主动关闭进度红包弹窗，等待吸底栏独立接口数据落地 ——
     *                   若不等数据就直接评估，会拿到关闭前的旧数据，
     *                   表现为「第一次关弹窗引导不展示、第二次才展示」；
     *                   ⚠️ 仅弹窗声明 closeSource='MANUAL'（用户主动关闭）时写入本状态，
     *                   其余来源不写入（见 onClose 分支），否则用户做完任务返回时
     *                   会看到「刚刚的任务在这里查看」引导；
     *   'ready'         吸底栏数据已落地，等弹窗队列走空后做这一次评估。
     */
    const pendingStickyBarGuideRef = useRef<null | 'awaiting-data' | 'ready'>(null);
    /** 吸底栏引导本会话是否已展示过（只会展示一次） */
    const stickyBarGuideShownRef = useRef(false);
    /** 弹窗队列是否已走空：无展示中弹窗（含占位）且待出队 popupList 已清空 */
    const isPopupQueueIdle = usePopupStore(state => {
        const noShowing =
            !state.showingDialog ||
            state.showingDialog.id === null ||
            state.showingDialog.id === undefined;
        return noShowing && state.popupList.length === 0;
    });
    /**
     * 数据落地闸门：关闭进度红包弹窗后，第一次「吸底栏数据写入 store（bottomBarRefreshSeq 递增）」
     * 时把 pending 从 awaiting-data 翻成 ready。
     * 用吸底栏独立接口的落地信号而不是 basicInfo data 引用 —— showGuide 现在随吸底栏接口下发，
     * 而它的响应晚于 basicInfo；否则评估会拿旧/空的 showGuide 提前消费 pending。
     * 跟评估 effect 拆成两个并声明在它前面 —— 数据到达与状态翻转发生在同一次 commit，
     * 保证评估用的是本次刷新后的最新值；弹窗关闭引发的 isPopupQueueIdle 变化不会翻闸门
     * （bottomBarRefreshSeq 没变，本 effect 不执行），评估不会再被旧数据抢跑。
     */
    useEffect(() => {
        if (pendingStickyBarGuideRef.current === 'awaiting-data') {
            pendingStickyBarGuideRef.current = 'ready';
        }
    }, [bottomBarRefreshSeq]);
    /**
     * 吸底栏新手引导注册（仅用户主动关闭进度红包弹窗时尝试，全会话最多展示一次）：
     *   1. 弹窗关闭并声明 closeSource='MANUAL'（用户主动关闭）→ 记 pending=awaiting-data
     *      （此刻不读 bottomBar，因为接口数据可能要等关闭触发的请求返回才更新）；
     *      其余 closeSource 不记 pending，并清空上一次遗留的 pending，让引导不进队列；
     *   2. 吸底栏接口数据落地（bottomBarRefreshSeq 递增）→ 翻 pending=ready；
     *   3. 弹窗队列走空（引导先于弹窗展示，队列未空不能注册）→ 做唯一一次评估：
     *      按「最新吸底栏独立接口数据」判断 bottomBar 有效性 + showGuide，满足才写入 guideQueue；
     *   4. 评估无论结果如何都消费 pending —— 尝试只绑定这次关闭后的刷新，
     *      与关闭弹窗无关的 basicInfo 刷新不会触发引导。
     */
    useEffect(() => {
        if (!isPopupQueueIdle || pendingStickyBarGuideRef.current !== 'ready') {
            return;
        }
        pendingStickyBarGuideRef.current = null;
        if (stickyBarGuideShownRef.current) {
            // 本会话已展示过：再次关闭弹窗也不再展示
            return;
        }
        if (!bottomBarShowGuide || !hasStickyBarData) {
            // 本次刷新未下发引导（bottomBar 撤回 / showGuide=false / 主文案为空）
            return;
        }
        stickyBarGuideShownRef.current = true;
        useGuideQueueStore.getState().registerGuide({
            id: GUIDE_ID.EARN_STICKY_BAR_GUIDE,
            shouldShow: () => true,
            order: GUIDE_ORDER[GUIDE_ID.EARN_STICKY_BAR_GUIDE],
        });
    }, [bottomBarRefreshSeq, bottomBarShowGuide, hasStickyBarData, isPopupQueueIdle]);

    const renderPopup = useMemo(() => {
        if (showingDialog?.id === null || showingDialog?.id === undefined) {
            return null;
        }
        const containerPopupConfig = getContainerPopupConfig(showingDialog.data);
        if (showingDialog.data?.popupName === 'freeDramaPopup') {
            return (
                <FreeDramaPopup
                    key={showingDialog.queueId ?? showingDialog.id}
                    data={showingDialog.data as FreeDramaPopupData}
                    onClose={hide}
                />
            );
        }
        if (containerPopupConfig) {
            // 提现弹窗需飞向「领现金」入口；落点未测量前先不渲染，待测量写入后自动补渲染
            if (containerPopupConfig.popupName === 'withdrawBenefitPopup' && !withdrawFlyToTarget) {
                return null;
            }

            return (
                <ContainerPopup
                    key={showingDialog.queueId ?? showingDialog.id}
                    popup={showingDialog}
                    scrollToTaskById={scrollToTaskById}
                    onClose={(popup, context) => {
                        if (popup !== showingDialog) {
                            return;
                        }
                        // 任务卡片惊喜红包弹窗（含新场景 taskCardSuprisePopupNew）关闭后触发动效
                        const popupName = getContainerPopupConfig(popup?.data)?.popupName;
                        if (isTaskCardSuprisePopupName(popupName)) {
                            setShowTaskCardSupriseEffect(true);
                        }
                        // 进度红包弹窗（阶梯红包罐子入口）：关闭后刷新资产与任务。
                        // refreshBasicInfo 成功后会同步触发吸底栏独立接口刷新（useRefresh 内统一处理），
                        // 所有 basicInfo 刷新点共用同一套吸底栏刷新语义。
                        // 吸底栏新手引导的注册见上方 effect 注释 —— 按弹窗声明的 closeSource 区分，
                        // 仅「用户主动关闭」记 pending；主按钮派发任务跳转（MAIN_BUTTON_JUMP）、
                        // 领完最后一个节点自动关闭（CLAIM_REWARD）、接口异常兜底（ABNORMAL）都不注册，
                        // 避免用户从任务返回后仍看到「刚刚的任务在这里查看」。
                        // 记 pending 后等吸底栏接口数据落地（bottomBarRefreshSeq 递增）+
                        // 弹窗队列走空后评估一次；引导全会话最多展示一次（stickyBarGuideShownRef）。
                        const isProgressRedPacketPopup =
                            popupName === LADDER_RED_PACK_POPUP_BUNDLE_INFO.popupName;
                        if (isProgressRedPacketPopup) {
                            refreshBasicInfo();
                            refreshTask(false);
                            // 关闭触发的 basicInfo 刷新会连带触发吸底栏请求（延迟 1s 落地）；
                            // 仅主动关闭记 pending=awaiting-data，其余来源必须置空
                            //（顺带清掉上一次主动关闭遗留的 pending），等接口响应落地后再评估
                            pendingStickyBarGuideRef.current =
                                context.closeSource === 'MANUAL' ? 'awaiting-data' : null;
                        }
                        hide({
                            beforeLastPopupClose() {
                                if (
                                    isCommonLLawdPopup(showingDialog.data) &&
                                    showingDialog.data?.extParams
                                ) {
                                    const { taskId, enableShowGuide, refreshType } =
                                        showingDialog.data.extParams;
                                    if (taskId && enableShowGuide) {
                                        scrollToTaskById(taskId);
                                    }
                                    if (refreshType) {
                                        refresh({ type: refreshType } as RefreshInfo);
                                    }
                                    /* 对齐 H5 handleMainBtnClick：仅主按钮点击时刷新桌面组件 */
                                    if (context.closeByMainButton) {
                                        refreshEncourageWidget();
                                    }
                                }
                                // 桌面组件连签奖励，领取完后需要定位到对应的任务，并执行消失动画
                                if (isWidgetAwardPopup(showingDialog.data)) {
                                    try {
                                        const taskId = showingDialog?.data?.extParams?.taskId;

                                        if (taskId) {
                                            scrollToTaskById(taskId, false);
                                            setTimeout(() => {
                                                refresh({ type: RefreshType.ALL });
                                            }, 100);
                                        }
                                    } catch (error) {}
                                }
                                // 看视频额外领奖弹窗关闭后，请求跟随弹窗

                                if (
                                    isVideoExtraAwardPopup(showingDialog.data) &&
                                    !context.closeByMainButton &&
                                    (showingDialog.data as WatchVideoPopup)?.extParams
                                        ?.showFollowingPopup
                                ) {
                                    const followEventType =
                                        (showingDialog.data as WatchVideoPopup)?.extParams
                                            ?.eventType ?? FollowPopupEventType.VIDEO_REWARD;
                                    showFollowPopup({
                                        eventType: followEventType,
                                        followScene: 'video_llawd_popup',
                                    });
                                }
                            },
                        });
                    }}
                    config={containerPopupConfig}
                />
            );
        }

        const renderers: Record<number, (data: PopupData) => React.ReactNode> = {
            [PopupId.CHECK_IN_POPUP](data) {
                // 如果 extParams 中存在 earnPagePopup 且不为空，
                // 则解析 encouragePopupBO 并渲染 EncouragePopup（679+681 动效弹窗）
                const earnPagePopupStr = data?.extParams?.earnPagePopup;
                if (earnPagePopupStr) {
                    try {
                        const earnPagePopup = JSON.parse(earnPagePopupStr);
                        const encouragePopupBO = earnPagePopup?.encouragePopupBO;
                        if (encouragePopupBO) {
                            const encourageData = {
                                ...data,
                                popupId: PopupId.ENCOURAGE_POPUP_BO,
                                extParams: encouragePopupBO,
                            } as unknown as EncouragePopup;
                            const handleEarnPageEncourageClose = async (
                                animationType: 'RENEWAL' | 'NEW_CYCLE',
                            ) => {
                                scrollToTaskById?.(UNION_SIGN_TASK_ID, false);
                                setEncouragePopupClosed(true);
                                close({ type: RefreshType.NONE });
                                refreshBasicInfo();
                                triggerSignTaskAnimation(UNION_SIGN_TASK_ID, animationType);
                                try {
                                    await refreshSingleTask({
                                        dailyTaskIds: [UNION_SIGN_TASK_ID],
                                        cardTaskIds: [],
                                    });
                                } catch {}
                            };
                            return (
                                <EncouragePopupComponent
                                    data={encourageData}
                                    onMainButtonPress={() =>
                                        handleEarnPageEncourageClose('RENEWAL')
                                    }
                                    onClose={() => handleEarnPageEncourageClose('NEW_CYCLE')}
                                />
                            );
                        }
                    } catch {
                        // JSON 解析失败，降级渲染签到弹窗
                    }
                }

                const taskStepTraceStr = data?.taskStepTraceStr;
                if (taskStepTraceStr) {
                    taskStep({
                        task_name: ActionName.POPUP,
                        step_name: CheckInPopupStep.Render,
                        prev_step: 'popup_request',
                        taskStepTraceStr,
                        extra_info: {
                            isHarmony,
                            isSignPopup: isSignPopup(data),
                        },
                    });
                }
                if (!isSignPopup(data)) return null;
                return (
                    <CheckInPopup
                        data={data}
                        scrollToSignTask={() => scrollToTaskById?.(UNION_SIGN_TASK_ID, false)}
                        onClose={async ({ radarTaskInfo, prevStep, taskStepTraceStrRef } = {}) => {
                            // enableClosePopupAction=true 时关闭弹窗不刷新任务列表
                            const enableClosePopupAction = data.extParams?.enableClosePopupAction;
                            close({
                                type: enableClosePopupAction
                                    ? RefreshType.BASIC_INFO
                                    : RefreshType.ALL,
                            });
                            setTimeout(() => {
                                showEncourageWidgetGuidePopup(
                                    data.extParams?.todaySigned,
                                    'encourage.22.br.passive.sign_in',
                                );
                            }, 2000);
                            const prevStepValue = radarTaskInfo?.prev_step;
                            if (prevStepValue) {
                                const stepParams = {
                                    task_name: ActionName.POPUP,
                                    step_name: 'checkIn_popup_close',
                                    prev_step: prevStepValue,
                                    taskStepTraceStr: radarTaskInfo?.taskStepTraceStr,
                                };
                                const isEnd = radarTaskInfo.isEnd ?? true;
                                let newTaskStepTraceStr = null;
                                if (isEnd) {
                                    newTaskStepTraceStr = await taskEnd(stepParams);
                                } else {
                                    newTaskStepTraceStr = await taskStep(stepParams);
                                }
                                if (prevStep) {
                                    prevStep.current = 'checkIn_popup_close';
                                }
                                if (taskStepTraceStrRef && newTaskStepTraceStr) {
                                    taskStepTraceStrRef.current = newTaskStepTraceStr;
                                }
                            }
                        }}
                    />
                );
            },
            [PopupId.TREASURE_BOX_POPUP](data) {
                if (!isTreasureBoxPopup(data)) return null;
                return (
                    <TreasureBoxPopup
                        data={{
                            ...data.extParams,
                            eventTrackingLogInfo: data.eventTrackingLogInfo,
                        }}
                        onMount={() => {
                            // 对齐 report 路径：弹窗展示后 500ms 刷新宝箱 info，更新挂件状态
                            setTimeout(() => {
                                refreshTreasureBox();
                            }, 500);
                        }}
                        onClose={() => {
                            close({ type: RefreshType.TREASURE_BOX });
                            const isDirectTreasureBox =
                                TreasurePopupType.OPEN === data?.extParams?.type;
                            if (isDirectTreasureBox) {
                                setTimeout(() => {
                                    showEncourageWidgetGuidePopup(
                                        true,
                                        'encourage.22.br.passive.treasure_box',
                                    );
                                }, 4000);
                            }
                        }}
                    />
                );
            },
            [PopupId.PICK_ONE_BOUNS_TASK_POPUP](data) {
                if (!isPickOneBounsTaskPopup(data)) return null;
                // 兼容两种数据来源：
                // - 开宝箱接口触发：data.extParams 直接是 pickOneBonusTaskPopup 内容
                // - popup 接口下发：data.extParams.pickOneBonusTaskPopup 才是真正数据
                // 20260923 迭代，上报埋点需携带该参数 deliverOrderId
                const extParams = data.extParams as any;
                const deliverOrderId = data?.eventTrackingLogInfo?.deliverOrderId;
                const popupData = {
                    ...(extParams?.pickOneBonusTaskPopup ?? extParams),
                    deliverOrderId,
                };
                return <PickOneBounsTaskPopup data={popupData} onClose={() => hide()} />;
            },
            [PopupId.C2C_TOKEN_SHARE_POPUP](data) {
                if (!isFissionShareTokenPopupPopup(data)) return null;
                return (
                    <FissionShareTokenPopup
                        data={data}
                        onClose={() => {
                            close({ type: RefreshType.ALL });
                        }}
                    />
                );
            },
            [PopupId.HUGE_SIGN_IN_TODO_LIST_POPUP](data) {
                if (!isHugeSignInTodoListPopup(data)) return null;
                return (
                    <TodoListCompleteAnimation
                        onClose={() => {
                            close({ type: RefreshType.ALL });
                        }}
                    />
                );
            },
            [PopupId.UPLOAD_TASK_COMPLETE_POPUP](data) {
                if (!isUploadTaskCompletePopup(data)) return null;
                return (
                    <CreatorTaskPopup
                        data={data}
                        onClose={() => {
                            close({ type: RefreshType.NONE });
                        }}
                    />
                );
            },
            [PopupId.RETAIN_POPUP](data) {
                if (!isRetainPopup(data)) return null;
                return (
                    <RetainTaskPopup
                        popup={data}
                        onClose={() => {
                            close({ type: RefreshType.BASIC_INFO });
                        }}
                    />
                );
            },
            [PopupId.TREASURE_BOX_MIGRATE_POPUP](data) {
                if (!isTreasureBoxMigratePopup(data)) return null;
                return (
                    <TreasureMigrateGuide
                        data={data}
                        onClose={() => {
                            // 双保险：正常弹窗路径关闭（hide 清空 showingDialog）+ 推进引导队列
                            closeGuide(GUIDE_ID.TREASURE_BOX_MIGRATE, { type: RefreshType.NONE });
                            hide();
                        }}
                    />
                );
            },
            [PopupId.ACCOUNT_MIGRATE_STRONG_REMINDER_POPUP](data) {
                if (!isAccountMigrateStrongReminderPopup(data)) return null;
                return (
                    <ProfitMigrateGuide
                        data={data}
                        onClose={() => {
                            closeGuide(GUIDE_ID.ACCOUNT_MIGRATE_STRONG, { type: RefreshType.NONE });
                            hide();
                        }}
                    />
                );
            },
            [PopupId.ACCOUNT_ROLLBACK_POPUP](data) {
                if (!isAccountRollbackPopup(data)) return null;
                return (
                    <AccountRollbackGuide
                        data={data}
                        onClose={() => {
                            clearAccountRollbackPopup();
                            // 标记账户整合弹窗已关闭，放行 1007 大卡新手引导
                            setAccountRollbackGuideClosed(true);
                            // 双保险：正常弹窗路径关闭（hide 清空 showingDialog）+ 推进引导队列
                            closeGuide(GUIDE_ID.ACCOUNT_ROLLBACK, { type: RefreshType.NONE });
                            hide();
                        }}
                    />
                );
            },
            [PopupId.FEED_POPUP]() {
                // 不需要类型守卫，不需要验证 data，直接返回组件
                return (
                    <FeedPopup
                        onClose={() => {
                            close({ type: RefreshType.NONE });
                        }}
                    />
                );
            },
            [PopupId.SKY_DROP_POPUP](data) {
                return (
                    <SkyDropPopup
                        data={data as SkyDropPopupData}
                        onClose={() => {
                            close({ type: RefreshType.BASIC_INFO });
                        }}
                    />
                );
            },
            [PopupId.ENCOURAGE_POPUP_BO](data) {
                if (!isEncouragePopup(data)) return null;
                // 三种关闭方式（主按钮/副按钮/关闭×）行为一致：先锚定并关闭弹窗，再刷单任务触发动效
                const handleEncourageClose = async (animationType: 'RENEWAL' | 'NEW_CYCLE') => {
                    scrollToTaskById?.(UNION_SIGN_TASK_ID, false);
                    setEncouragePopupClosed(true);
                    close({ type: RefreshType.NONE });
                    refreshBasicInfo();
                    triggerSignTaskAnimation(UNION_SIGN_TASK_ID, animationType);
                    try {
                        await refreshSingleTask({
                            dailyTaskIds: [UNION_SIGN_TASK_ID],
                            cardTaskIds: [],
                        });
                    } catch {
                        // 刷新失败不影响弹窗关闭主流程
                    }
                };
                return (
                    <EncouragePopupComponent
                        data={data}
                        onMainButtonPress={() => handleEncourageClose('RENEWAL')}
                        onClose={() => handleEncourageClose('NEW_CYCLE')}
                    />
                );
            },
            [PopupId.FLIP_CARD_AWARD_POPUP](data) {
                if (!isFlipCardAwardPopup(data)) return null;
                return <FlipCardAwardPopupInQueue data={data} onDismiss={hide} />;
            },
            [PopupId.WIDGET_GUIDE_POPUP](data) {
                if (!isWidgetGuidePopup(data)) return null;
                const scene = data.extParams?.scene;
                // 根据 scene 区分处理
                // V1: 支持一键添加，scene 为 ENTER_EARN_PAGE_V2，调用 showEncourageWidgetGuidePopupFromServer
                if (
                    (scene as ADD_DESKTOP_WIDGET_SCENE) ===
                    ADD_DESKTOP_WIDGET_SCENE.ENTER_EARN_PAGE_V2
                ) {
                    setTimeout(() => {
                        showEncourageWidgetGuidePopupFromServer({
                            scene: data.extParams?.scene,
                            widgetType: data.extParams?.desktopWidgetType,
                        });
                    }, 1000);
                    removeAllPopup();
                    return null;
                }
                if (
                    (scene as ADD_DESKTOP_WIDGET_SCENE) === ADD_DESKTOP_WIDGET_SCENE.ENTER_EARN_PAGE
                ) {
                    return null;
                }
            },
        };

        const renderer = renderers[showingDialog?.id as number];
        const node = renderer ? renderer(showingDialog.data) : null;
        return isValidElement(node)
            ? cloneElement(node, { key: showingDialog.queueId ?? showingDialog.id })
            : node;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        showingDialog,
        hide,
        scrollToTaskById,
        close,
        withdrawFlyToTarget,
        refreshTreasureBox,
        refreshBasicInfo,
        refreshTask,
    ]);

    /**
     * 渲染弹窗型迁移引导（account-rollback / account-migrate-strong / treasure-box-migrate）：
     * 这些引导由 guideQueue 统一排队，数据来自注册时的 popupData，不再经过 popupStore.showingDialog。
     * 仅当 currentGuideReg 为弹窗型（携带 popupId）时渲染；组件型引导（profit-migrate/1007/阶梯红包）
     * 由各自挂载的组件基于 isCurrentGuide 自行渲染。
     */
    const renderGuidePopup = useMemo(() => {
        const reg = currentGuideReg;
        console.log('[GuideQueue][DialogManager] currentGuideReg =>', reg?.id, reg?.popupId);
        if (!reg || reg.popupId == null) {
            return null;
        }
        switch (reg.popupId) {
            case PopupId.ACCOUNT_ROLLBACK_POPUP:
                if (!isAccountRollbackPopup(reg.popupData)) return null;
                return (
                    <AccountRollbackGuide
                        key={reg.id}
                        data={reg.popupData}
                        onClose={() => {
                            clearAccountRollbackPopup();
                            setAccountRollbackGuideClosed(true);
                            closeGuide(GUIDE_ID.ACCOUNT_ROLLBACK, { type: RefreshType.NONE });
                        }}
                    />
                );
            case PopupId.ACCOUNT_MIGRATE_STRONG_REMINDER_POPUP:
                if (!isAccountMigrateStrongReminderPopup(reg.popupData)) return null;
                return (
                    <ProfitMigrateGuide
                        key={reg.id}
                        data={reg.popupData}
                        onClose={() => {
                            closeGuide(GUIDE_ID.ACCOUNT_MIGRATE_STRONG, {
                                type: RefreshType.NONE,
                            });
                        }}
                    />
                );
            case PopupId.TREASURE_BOX_MIGRATE_POPUP:
                if (!isTreasureBoxMigratePopup(reg.popupData)) return null;
                return (
                    <TreasureMigrateGuide
                        key={reg.id}
                        data={reg.popupData}
                        onClose={() => {
                            closeGuide(GUIDE_ID.TREASURE_BOX_MIGRATE, { type: RefreshType.NONE });
                        }}
                    />
                );
            default:
                return null;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentGuideReg, closeGuide, clearAccountRollbackPopup, setAccountRollbackGuideClosed]);

    return (
        <>
            {renderGuidePopup}
            {renderPopup}
            {/* 有 surpriseBoxInsertIndex 时就挂载（预加载资源），play=true 时才实际播放 */}
            {surpriseBoxInsertIndex != null && (
                <TaskCardSupriseCompleteAnimation
                    targetLeft={surpriseTargetLeft}
                    anchorRef={surpriseAnchorRefHolder}
                    topOffset={screenSize(-23)}
                    play={showTaskCardSupriseEffect}
                    onStartMove={() => {
                        // 飞入动效开始时，左侧已展示节点同步左移，为真实节点插入腾出一个 slot。
                        setTriggerSurpriseScroll(true);
                    }}
                    onStartMoveEnded={() => {
                        // startMove 结束：节点滑到位，插回惊喜节点与动效落点重合
                        setTriggerSurpriseInsert(true);
                    }}
                    onEnded={() => {
                        setShowTaskCardSupriseEffect(false);
                    }}
                />
            )}
        </>
    );
};
export const DialogManager = memo(DialogManagerBase);
