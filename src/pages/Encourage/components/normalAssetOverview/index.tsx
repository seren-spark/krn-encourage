/* eslint-disable complexity */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type StyleProp, Text, View, type ViewStyle } from 'react-native';
import { useScreenSize } from '@mfe/plus';
import LinearGradient from 'react-native-linear-gradient';
import withGuide from '@/components/@pet/krn-adapt.guide-directive/withGuide';
import { WIDTH } from '@/constants';
import EffectItem from '@/effects/@effect/effect_1025/EffectItem';
import { useIsTimerColdStart } from '@/pages/Encourage/container/entry/hooks';
import { useReviveState } from '@/pages/Encourage/container/revival/react/shim';
import { getUserInfoSync } from '@/pages/Encourage/hooks/useLogin';
import {
    ASSET_CASH_EVENT_NAME,
    ASSET_COIN_EVENT_NAME,
    TASK_GET_CASH_EVENT_NAME,
} from '@/utils/eventName';
import { useSendLog } from '@/utils/useLog';
import { type BasicInfoData, type GuideItem } from '../../apis/basicInfo';
import { GUIDE_ID } from '../../constants/guideQueue';
import { useIsCurrentGuide } from '../../hooks/useGuideQueue';
import useLoadProfit from '../../hooks/useLoadProfit';
import { useGatedByNoMask } from '../../hooks/usePopupMaskGate';
import { useGuideStore, usePageStore, usePopupStore } from '../../store';
import { useGuideQueueStore } from '../../store/guideQueue';
import { useProfitStore } from '../../store/useProfitStore';
import { HandGuideName } from '../../types/handGuide';
import AssetCard from '../assetCard';
import ConsumeItem from '../consumeItem';
import { HandGuideComponent } from '../handGuide/guideComponent';
import LegacyLadderRedPackEntry from './ladderRedPack/legacyEntry';
import RevampLadderRedPackEntry from './ladderRedPack/revampEntry';
import {
    LADDER_RED_PACK_ENTRY_EVENT_NAME,
    findAdPlayCoinTask,
    useAllDailyTasks,
    useLadderRedPackEntry,
} from './ladderRedPack/useLadderRedPackEntry';
import LadderRedPackGuide from './ladderRedPackGuide';
import { ProfitDispatchBtnWithGuide } from './profitDispatchBtn';
import { useStyles } from './styles';

/** 只取缓存金额的整数位数，现金统一保留两位小数，不展示缓存金额本身。 */
const getAssetZeroText = (value: string, isCash: boolean): string => {
    const amount = Number(value.replace(/,/g, ''));
    const normalized = Number.isFinite(amount) ? Math.abs(amount) : 0;
    const integerPart = (isCash ? normalized.toFixed(2) : String(Math.trunc(normalized))).split(
        '.',
    )[0];
    const zeros = '0'.repeat(integerPart.length);
    return isCash ? `${zeros}.00` : zeros;
};
const WebLoggerEvent = {
    coin: ASSET_COIN_EVENT_NAME,
    cash: ASSET_CASH_EVENT_NAME,
    button: TASK_GET_CASH_EVENT_NAME,
};

const CARD_CONTAINER_HIT_SLOP = { top: 15, left: 15, right: 15, bottom: 15 };
const COIN_CARD_HIT_SLOP = { top: 15, left: 15, right: 5, bottom: 15 };
const CASH_CARD_HIT_SLOP = { top: 15, left: 5, right: 15, bottom: 15 };

/**
 * 收益区金额字号（拷贝自 master 旧口径）：
 * - 三栏布局（情况 1/2）固定 28（对齐 H5 .balance font-size:28px !important）
 * - 情况 3（两开关都 false）在「分水按钮已下发」时按金币 + 现金文本长度从 28 收缩到最小 18，
 *   避免 master 两栏 space-between 布局里长金额挤出卡片
 */
const calcNumberFontSize = (
    enableNewProfitLayout: boolean,
    totalCoin: string,
    allCash: string,
    hasDispatchButton: boolean,
): number => {
    if (enableNewProfitLayout) {
        return 28;
    }
    // 计算实际显示长度：现金需补齐2位小数（与 AnimatedNumber 的 isDecimal/decimalNums=2 对齐）
    let cashStr = `${allCash}`;
    const dotIndex = cashStr.indexOf('.');
    if (dotIndex === -1) {
        cashStr = cashStr + '.00';
    } else if (dotIndex === cashStr.length - 2) {
        cashStr = cashStr + '0';
    }
    const length = `${totalCoin}`.length + cashStr.length;
    if (hasDispatchButton) {
        const minLength = 11;
        const defaultSize = 28;
        const minSize = 18;
        const step = 2;
        if (length < minLength) {
            return defaultSize;
        }
        return Math.max(defaultSize - (length - minLength + 1) * step, minSize);
    }
    return 28;
};

const RenderGuideComponent = ({
    guide,
    handStyle = {},
    tooltipStyle = {},
    containerStyle = {},
    position,
}: {
    guide: GuideItem;
    handStyle?: StyleProp<ViewStyle>;
    tooltipStyle?: StyleProp<ViewStyle>;
    containerStyle?: StyleProp<ViewStyle>;
    position?: string;
}) => {
    const Item = useMemo(() => {
        return withGuide(() => (
            <HandGuideComponent
                text={guide.text}
                handStyle={handStyle}
                tooltipStyle={tooltipStyle}
                containerStyle={containerStyle}
                position={position}
            />
        ));
    }, [guide, handStyle, tooltipStyle, containerStyle, position]);
    return <Item id={String(guide.guideId)} enabled={false} />;
};

const LLcnButtonRender = () => {
    const renderProfitDispatchBtn = usePageStore(
        state => state.data?.data?.accountInfo?.revenueCardDispatchButton,
    );
    const styles = useStyles();
    // 情况 3（两开关都 false）：master 旧收益区按钮位只放分水按钮本体（渐变胶囊 + 小图标），
    // 不做三栏布局的「无按钮时展示 0点自动兑现金」解释文案
    const enableNewProfitLayout = usePageStore(state => {
        const frontEndSwitchMap = state.data?.data?.accountInfo?.frontEndSwitchMap;
        return (
            !!frontEndSwitchMap?.isNewProfitStyle || !!frontEndSwitchMap?.enableLadderRedPackRevamp
        );
    });
    if (!enableNewProfitLayout) {
        return (
            <View style={styles.llcnButtonContainer}>
                {!!renderProfitDispatchBtn && (
                    <ProfitDispatchBtnWithGuide
                        actionName="EARNING_INVITE_ENTRY"
                        appearance="pill"
                    />
                )}
            </View>
        );
    }
    // 无金币瓜分入口时（AB 未命中 / 未下发文案）：新旧版都在原按钮位展示「0点自动兑现金」，
    // 标题也不再带「(0点自动兑)」后缀（见标题分支），避免两处重复表达。
    if (!renderProfitDispatchBtn?.text) {
        // 外层固定 18 高并与按钮同尺寸：lineHeight 大于字号时字形在行盒内偏下，
        // 直接裸 Text 会与「领现金」胶囊中心线差 1~2dp；用居中容器把文字盒对齐到按钮盒。
        return (
            <View style={styles.exchangeHintBox}>
                <Text style={styles.exchangeHint} allowFontScaling={false}>
                    0点自动兑现金
                </Text>
            </View>
        );
    }
    return (
        <View style={styles.llcnButtonContainer}>
            {!!renderProfitDispatchBtn && (
                <ProfitDispatchBtnWithGuide actionName="EARNING_INVITE_ENTRY" />
            )}
        </View>
    );
};

const LLcnTitleRender = () => {
    const styles = useStyles();
    const screenSize = useScreenSize();
    const myLLcnGuide = usePageStore(
        state => state.data?.data?.accountInfo?.firstScreenGuideList,
    )?.find(
        item =>
            item.guidePosition === HandGuideName.LLCN_EXCHANGE_MODE_CHANGE_GUIDE &&
            item.showHandsGuide,
    );
    const showLLcnExchangeAni = useProfitStore(state => state.showLLcnExchangeAni);
    const setShowLLcnExchangeAni = useProfitStore(state => state.setShowLLcnExchangeAni);
    return (
        <View>
            {myLLcnGuide ? (
                <RenderGuideComponent
                    guide={myLLcnGuide}
                    handStyle={styles.myLLcnGuideHand}
                    tooltipStyle={styles.myLLcnGuideTooltip}
                    containerStyle={styles.myLLcnGuideContainer}
                    position={myLLcnGuide.guidePosition}
                />
            ) : null}
            {showLLcnExchangeAni && (
                <View style={styles.exchangeEffectContainer}>
                    <EffectItem
                        screenWidth={screenSize(WIDTH)}
                        onEnded={() => {
                            setShowLLcnExchangeAni(false);
                        }}
                        onError={() => {
                            setShowLLcnExchangeAni(false);
                        }}
                    />
                </View>
            )}
        </View>
    );
};

/**
 * 收益区：按两个实验开关组合成三种渲染（对齐 H5 kwai/nebula 的 profit-area 口径）：
 *   1. isNewProfitStyle=true → 新版收益区（无渐变背景透出页面红包图，罐子 96×96 悬浮第三栏）
 *   2. isNewProfitStyle=false + enableLadderRedPackRevamp=true → 旧版皮肤 + 三栏布局 + 罐子贴卡片右下角
 *   3. 两个开关都为 false → enableNewProfitLayout=false，完全回落 master 的旧收益区：
 *      两栏 space-between 布局、无罐子、白色胶囊「领现金」按钮、底部兑换提示与 48px 消耗专区。
 *
 * 情况 1/2 共用三栏结构（金币 132 / 间距 28 / 现金 73）与同一套卡片内排版（标题 → 金额 +
 * 金额后箭头 → 按钮），见下方 enableNewProfitLayout 分支；情况 3 独立走 master 分支（JSX 中
 * 的 else 侧），kwai / nebula 两端宿主一并生效。旧版设计稿 Figma 1160:104073「收益区」。
 */
const NormalAssetOverview = () => {
    const styles = useStyles();
    const { sendClick, sendShow, sendTask } = useSendLog();
    const {
        accountInfo = {} as BasicInfoData['accountInfo'],
        exchangeInfo = {} as BasicInfoData['exchangeInfo'],
        consumptionArea = {},
    } = usePageStore(state => state.data?.data) ?? {};
    const { revenueCardDispatchButton, ladderRedPackEntry } = accountInfo ?? {};
    const { totalCoin = '0', allCash = '0', withdrawPageUrl } = accountInfo ?? {};
    const dailyTasks = useAllDailyTasks();
    const hasFallbackAdTask = !!findAdPlayCoinTask(dailyTasks);
    // 新收益样式实验门控（对齐 H5 abMap.isNewProfitStyle）：
    // 现在只决定「皮肤」（背景 / 罐子素材 / 气泡样式），不再决定布局
    const isNewProfitStyle = usePageStore(
        state => !!state.data?.data?.accountInfo?.frontEndSwitchMap?.isNewProfitStyle,
    );
    // 阶梯红包罐子实验原始字段：false 时罐子整体不展示（status 0/1/2/3/4 都不展示）；
    // 兜底静态图改由 ladderRedPackEntry.status === 0 判定
    // （对齐 H5 abMap.enableLadderRedPackRevamp）
    const enableLadderRedPackRevamp = usePageStore(
        state => !!state.data?.data?.accountInfo?.frontEndSwitchMap?.enableLadderRedPackRevamp,
    );
    // 情况 2（旧版皮肤 + 三栏布局）：isNewProfitStyle=false 且罐子实验命中（对齐 H5 enableLegacyProfitLayout）
    const enableLegacyProfitLayout = !isNewProfitStyle && enableLadderRedPackRevamp;
    // 情况 1/2 共用的三栏布局总开关（对齐 H5 enableNewProfitLayout）；
    // 情况 3（两开关都 false）为 false，走 master 两栏布局 + 兑换提示 + 消耗专区
    const enableNewProfitLayout = isNewProfitStyle || enableLegacyProfitLayout;
    // 兜底图（status=0）展示门槛：任务列表没有本端看广告任务时，兜底罐子点击无任务可跳，不展示兜底图。
    // ⚠️ 仅兜底态受限：status 1/2/3/4 是真实进度态，即使任务列表暂时没有看广告任务也要正常展示罐子。
    const isLadderFallbackStatus = ladderRedPackEntry?.status === 0;
    const showFallbackJar = !isLadderFallbackStatus || hasFallbackAdTask;
    /** 罐子入口是否展示：新旧版收益区同一套后端门控 */
    const showLadderRedPackEntry =
        enableLadderRedPackRevamp && showFallbackJar && !!ladderRedPackEntry;
    // 分水按钮已下发文案时，箭头从「我的金币 / 现金收益」标题后移到金额后面
    // （对齐 H5 hasDispatchButtonText：两版收益区共用同一套卡片排版）
    const showArrowAfterAmount = !!revenueCardDispatchButton?.text;
    // 罐子新手引导开关：随阶梯红包入口（accountInfo.ladderRedPackEntry）一起下发
    const showNewRedPackGuide = usePageStore(
        state => !!state.data?.data?.accountInfo?.ladderRedPackEntry?.showNewRedPackGuide,
    );
    // 罐子新手引导总展示时长（毫秒，后端配置）：大于动效时长的部分表现为「末帧停留」；
    // 缺省 / 非法时组件内部回落端侧动效真实时长（见 ladderRedPackGuide/resolveGuideDuration）
    const firstGuideDurationMilli = usePageStore(
        state => state.data?.data?.accountInfo?.ladderRedPackEntry?.firstGuideDurationMilli,
    );
    // 首次变化值直接放行，后续更新受弹窗门控，与飞入动效共用 noMask 判断。
    const displayTotalCoin = useGatedByNoMask(totalCoin);
    const displayAllCash = useGatedByNoMask(allCash);

    /**
     * 预渲染/复活阶段（basicInfoDataSource 非 'real'：'cache' 为预渲染缓存帧，'none' 为复活旧快照）：
     * 按缓存金额位数展示零，不执行滚动动效。
     * basicInfo 置 'real' 且展示值就绪后，从零滚到真实值；
     * 即使真实值与缓存值相同也滚动，没有缓存时从 0 开始。
     * 不等 tasks：basic 提交即滚动（assetBar 曝光、ShowBasic end 同为 basic 驱动）。
     */
    const basicInfoDataSource = usePageStore(state => state.basicInfoDataSource);
    const assetPageVisible = usePopupStore(state => state.isPageVisible);
    // 复用已有 HIDE 可见性，在隐藏期间准备下轮零占位，不改全页数据来源。
    const waitingForRealAsset = basicInfoDataSource !== 'real' || !assetPageVisible;

    /** 等待期快照：可能来自磁盘缓存，也可能是上轮真实金额；本轮真实数据到达后冻结。 */
    const waitingCoinSnapshotRef = useRef<string | null>(null);
    const waitingCashSnapshotRef = useRef<string | null>(null);
    useEffect(() => {
        if (waitingForRealAsset) {
            waitingCoinSnapshotRef.current = displayTotalCoin;
            waitingCashSnapshotRef.current = displayAllCash;
        }
    }, [waitingForRealAsset, displayTotalCoin, displayAllCash]);

    // 1. 等待时读当前值，避免缓存刚注入、effect 尚未保存快照时丢失位数；
    // 真实数据到达后读冻结快照，避免用新金额重新计算本轮零起点。
    const initialCoinAsset = getAssetZeroText(
        waitingForRealAsset ? displayTotalCoin : waitingCoinSnapshotRef.current ?? '0',
        false,
    );
    const initialCashAsset = getAssetZeroText(
        waitingForRealAsset ? displayAllCash : waitingCashSnapshotRef.current ?? '0',
        true,
    );

    // 2. 决定是否进入动画模式：首次等两张卡的展示值就绪，后续保持原弹窗门控。
    const assetAnimationStartedRef = useRef(false);
    if (waitingForRealAsset) assetAnimationStartedRef.current = false;
    const displayedAssetsSynced = displayTotalCoin === totalCoin && displayAllCash === allCash;
    // 首次必须等展示值追上接口值，避免先滚到旧金额再滚到新金额；
    // 启动后不再要求相等，否则弹窗冻结展示值时会退回零占位。
    const canContinueOrStartAnimation = assetAnimationStartedRef.current || displayedAssetsSynced;
    const showAssetAnimation = !waitingForRealAsset && canContinueOrStartAnimation;
    if (showAssetAnimation) assetAnimationStartedRef.current = true;

    // 3. 动画启动前显示零占位，启动后从 initialAsset 滚到目标展示金额。
    // 后续更新仍等弹窗门控放行。
    const coinAsset = showAssetAnimation ? displayTotalCoin : initialCoinAsset;
    const cashAsset = showAssetAnimation ? displayAllCash : initialCashAsset;
    // timer 冷启动首帧即可见，但隐藏文本的高度可能晚于缓存、basicInfo 或 tasks 回写。
    // 整个 timer 冷启动实例都允许 height=0 时显示静态滚动起点；该参数不跟 dataSource 变化，
    // 避免 task marker 翻 real 时高度仍未就绪，静态文本被提前撤掉而短暂空白。
    // height 就绪后 AnimatedNumberV2 会自行切回滚动数字，不需要外层关闭兜底。
    const enableTimerHeightFallback = useIsTimerColdStart();

    // 与 H5 nebula 对齐：scale 仅在本侧是飞入目标时才触发
    // 后端下发的 effectType 是 'coin' | 'cash' | 'all'（FlyNav 变体在 hook 内部根据 assetBarStatus 合成，不影响目标侧判断）
    const enhanceEffectType = accountInfo?.awardFeedbackEnhanceInfo?.effectType ?? '';
    const coinScaleEnabled = useMemo(
        () => enhanceEffectType === 'coin' || enhanceEffectType === 'all',
        [enhanceEffectType],
    );
    const cashScaleEnabled = useMemo(
        () => enhanceEffectType === 'cash' || enhanceEffectType === 'all',
        [enhanceEffectType],
    );

    // ── 情况 3：master 旧收益区专属（兑换提示 + 消耗专区），三栏布局（情况 1/2）恒不展示 ──
    const exchangeTips = accountInfo?.exchangeTips ?? exchangeInfo?.exchangeTips;
    const { consumptionList } = consumptionArea || {};
    // 消耗专区最多展示3个项目
    const showConsumptionList = useMemo(
        () => (consumptionList ?? []).slice(0, 3),
        [consumptionList],
    );
    // 对齐 H5（kwai task-header-basic.vue / nebula profit.vue）：消耗专区只看入口数 ≥ 2，
    // 不看 topConsumptionList —— 顶部入口由导航栏独立渲染，两处可同时展示。
    // 再叠加 !enableNewProfitLayout —— 情况 1/2 即使后端仍下发也不渲染（对齐 H5 consumptionList 置空）
    const isShowConsumption = useMemo(
        () => !enableNewProfitLayout && showConsumptionList?.length > 1,
        [enableNewProfitLayout, showConsumptionList?.length],
    );
    const showBubbleIndex = useMemo(
        () => showConsumptionList?.findIndex(item => item.bubble),
        [showConsumptionList],
    );
    // 消耗专区入口曝光：master 原口径是「consumptionList 非空即上报」（不等 isShowConsumption），
    // 情况 3 照抄；外层再补 !enableNewProfitLayout 门 —— 情况 1/2 与改造后现状一致（不上报）
    useEffect(() => {
        if (!enableNewProfitLayout && showConsumptionList?.length > 0) {
            sendTask(
                'ENTRY_ICON_BAR_BUTTON',
                {
                    num: showConsumptionList?.length,
                },
                {
                    type: 'BACKGROUND_TASK_EVENT',
                },
            );
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enableNewProfitLayout, showConsumptionList]);

    const containerRef = useRef<View>();
    const screenSize = useScreenSize();
    const { goToLLchProfit, goToLLcnProfit } = useLoadProfit('card');
    const setWithdrawRedDotDismissed = usePopupStore(state => state.setWithdrawRedDotDismissed);
    const todaySigned = usePopupStore(state => state.todaySigned);
    const withdrawRedDotDismissed = usePopupStore(state => state.withdrawRedDotDismissed);
    const popupsInit = usePopupStore(state => state.popupsInit);
    const showingDialog = usePopupStore(state => state.showingDialog);
    const popupList = usePopupStore(state => state.popupList);
    const hasWithdrawRedDot = todaySigned === false && !withdrawRedDotDismissed;
    // 提现福利弹窗关闭后才确定红点状态；
    // 签到弹窗开启 closePopupAction 时，关闭后可能经接口拉起提现弹窗，这两种情况都视为红点状态未定。
    const hasPendingWithdrawBenefitPopup = useMemo(() => {
        const items = [showingDialog, ...popupList];
        return items.some(
            item =>
                item?.data?.popupName === 'withdrawBenefitPopup' ||
                item?.data?.extParams?.enableClosePopupAction === true,
        );
    }, [showingDialog, popupList]);
    const showLog = useCallback(
        (type: 'coin' | 'cash' | 'button') => {
            const userId = getUserInfoSync()?.userId;
            if (!Number(userId)) {
                return;
            }
            sendShow(
                WebLoggerEvent[type],
                type === 'button' ? { has_red_dot: hasWithdrawRedDot ? 'TRUE' : 'FALSE' } : {},
            );
        },
        [hasWithdrawRedDot, sendShow],
    );

    const clickLog = useCallback(() => {
        sendClick(WebLoggerEvent.button, {
            has_red_dot: hasWithdrawRedDot ? 'TRUE' : 'FALSE',
        });
        // 点击「领现金」后消费红点，本次页面会话内不再展示
        setWithdrawRedDotDismissed(true);
    }, [hasWithdrawRedDot, sendClick, setWithdrawRedDotDismissed]);

    // 罐子入口曝光埋点（对齐 H5 profit.vue v-log.show）：
    // 1) 进入页面拿到入口数据时曝光一次；
    // 2) status 变化后再各曝光一次（同一 status 不重复上报，避免轮询重复曝光）；
    // 3) status 必须存在；兜底态 status=0 也曝光（entry_status=0），
    //    是否真的展示由 showLadderRedPackEntry 保证（兜底态还要求有看广告任务）。
    // 用「上一次已上报的 status」而非布尔量，否则 status 变化会被永久拦住。
    // ⚠️ 依赖里必须带 showLadderRedPackEntry：兜底态依赖的任务接口常晚于 basicInfo 到达，
    //    只按 status 触发会把首次曝光永久丢掉。
    const lastReportedLadderRedPackStatusRef = useRef<number | null>(null);
    useEffect(() => {
        const status: number | undefined = ladderRedPackEntry?.status;
        if (
            !showLadderRedPackEntry ||
            typeof status !== 'number' ||
            lastReportedLadderRedPackStatusRef.current === status
        ) {
            return;
        }
        lastReportedLadderRedPackStatusRef.current = status;
        sendShow(LADDER_RED_PACK_ENTRY_EVENT_NAME, {
            entry_status: status,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ladderRedPackEntry?.status, showLadderRedPackEntry]);

    // ─── 阶梯红包罐子新手引导门控 ───
    // 接入统一引导队列 guideQueue：显隐由 isCurrentGuide(LADDER_RED_PACK_GUIDE) 控制，
    // 队列按 order 自动排队（order 20 在 video-progress-guide(10) 之后）。
    // 展示时 markGuideStarted 锁定，关闭时 markGuideClosed 解除并推进队列。
    // ⚠️ 引导动效（effect_17563）是按新版罐子的 96×96 悬浮形态做的，旧版罐子被卡片裁切、
    //    形态完全不同，故引导仍只在新版收益区展示。
    const isCurrentGuide = useIsCurrentGuide(GUIDE_ID.LADDER_RED_PACK_GUIDE);
    const markGuideStarted = useGuideQueueStore(state => state.markGuideStarted);
    const markGuideClosed = useGuideQueueStore(state => state.markGuideClosed);
    // 仅保留本轮关闭标记；复活进入新 generation 时复位，与重建的引导队列保持一致。
    const [ladderGuideDismissed, setLadderGuideDismissed] = useReviveState(false);
    const ladderRedPackEntryAnchorRef = useRef<View>(null);
    // 引导要求罐子入口可渲染（showLadderRedPackEntry），否则蒙层锚点不存在；
    // 且引导动效按新版罐子形态制作，旧版收益区不展示（见下方渲染分支）
    const showLadderRedPackGuide =
        isNewProfitStyle &&
        showLadderRedPackEntry &&
        !!showNewRedPackGuide &&
        !!isCurrentGuide &&
        !ladderGuideDismissed;

    // 点击拉起进度红包弹窗（对齐 H5 clickLadderRedPackEntry），新旧版收益区共用
    // 兜底态（status=0，活动未开始）：罐子为静态兜底图，点击对齐任务列表看广告任务
    // 第三参传 showLadderRedPackGuide：新手引导展示中点击罐子会被忽略，防止「弹窗+引导+签到弹窗」重叠
    const { clickLadderRedPackEntry } = useLadderRedPackEntry(
        ladderRedPackEntry,
        ladderRedPackEntry?.status === 0,
        showLadderRedPackGuide,
    );
    useEffect(() => {
        if (showLadderRedPackGuide) {
            markGuideStarted(GUIDE_ID.LADDER_RED_PACK_GUIDE);
        }
        return () => {
            if (showLadderRedPackGuide) {
                markGuideClosed(GUIDE_ID.LADDER_RED_PACK_GUIDE);
            }
        };
    }, [showLadderRedPackGuide, markGuideStarted, markGuideClosed]);
    /**
     * 数据自愈：轮到本引导但罐子入口不可渲染时（实验开关关闭 / 兜底态缺少看广告任务 /
     * 入口数据撤回），蒙层永远不会挂载，也就不会 markGuideClosed —— 注册项会一直占着
     * guideQueue，把后续所有引导和弹窗全部阻塞（必须存在必然关闭路径）。
     *
     * 这里直接注销注册（unregisterGuide 不动 closedIds），条件恢复后（如任务接口补上
     * 看广告任务、basicInfo 刷新重新注册）仍可正常展示；不能等 visible 变化，因为
     * visible 恒为 false 时没有任何状态翻转能触发关闭。
     */
    useEffect(() => {
        if (isCurrentGuide && !showLadderRedPackGuide && !ladderGuideDismissed) {
            useGuideQueueStore.getState().unregisterGuide(GUIDE_ID.LADDER_RED_PACK_GUIDE);
        }
    }, [isCurrentGuide, showLadderRedPackGuide, ladderGuideDismissed]);
    const handleLadderGuideClose = useCallback(() => {
        setLadderGuideDismissed(true);
    }, [setLadderGuideDismissed]);

    const setAssetOverviewRect = useGuideStore(store => store.setAssetOverviewRect);

    // 情况 1/2 固定 28；情况 3 回落 master 口径（有分水按钮时按文本长度收缩，见 calcNumberFontSize）
    const numberFontSize = useMemo(
        () =>
            calcNumberFontSize(
                enableNewProfitLayout,
                totalCoin,
                allCash,
                !!revenueCardDispatchButton,
            ),
        [allCash, enableNewProfitLayout, revenueCardDispatchButton, totalCoin],
    );
    const assetNumberFontStyle = useMemo(
        () => ({ fontSize: screenSize(numberFontSize) }),
        [numberFontSize, screenSize],
    );
    const handleCoinCardLayout = useCallback(() => showLog('coin'), [showLog]);
    const handleCashCardLayout = useCallback(() => showLog('cash'), [showLog]);
    // 「领现金」按钮曝光需等红点状态定稿：按钮布局完成 + 弹窗初始化完成 + 提现弹窗链路清空后，才上报一次。
    const [slotLaidOut, setSlotLaidOut] = useState(false);
    // 曝光守卫用 ref 而不是 state：容器复活后组件不重挂，state 会保留「已上报」导致复活轮不再上报；
    // ref 在复活代际重置时同步复位（见 react-revival shim），复活后重新上报一次。
    const hasReportedButtonShowRef = useRef(false);
    const handleSlotLayout = useCallback(() => setSlotLaidOut(true), []);
    useEffect(() => {
        if (
            !slotLaidOut ||
            !popupsInit ||
            hasPendingWithdrawBenefitPopup ||
            hasReportedButtonShowRef.current
        ) {
            return;
        }
        hasReportedButtonShowRef.current = true;
        showLog('button');
    }, [slotLaidOut, popupsInit, hasPendingWithdrawBenefitPopup, showLog]);
    const llcnButtonRender = useMemo(() => <LLcnButtonRender />, []);
    const llcnTitleRender = useMemo(() => <LLcnTitleRender />, []);
    const cashCoinDataError = usePageStore(
        state => !!state.data?.data?.accountInfo?.cashCoinDataError,
    );
    // 收益区底部的「兑换提示文案」与「消耗专区」只在情况 3 渲染（见下方 else 分支），
    // 三栏布局（情况 1/2）卡片固定高度、不展示（对齐 Figma 1160:104073）

    return (
        <View
            style={[
                styles.container,
                // 皮肤差异：新版整个收益区模块下移（罐子/气泡/按钮一起走，纯视觉位移不影响下方行）；
                // 情况 3 不叠加任何皮肤覆盖，保持 master 盒模型（117 高 / padding 24-26）
                enableNewProfitLayout
                    ? isNewProfitStyle
                        ? styles.containerRevamp
                        : styles.containerLegacy
                    : undefined,
                // 情况 3 消耗专区命中时卡片撑高到 164，给绝对定位的 48px 底栏留位
                isShowConsumption && styles.containerWithConsume,
            ]}
            ref={containerRef as React.RefObject<View>}
            onLayout={() => {
                containerRef.current?.measure((...layout) => {
                    const [, , width, height, x, y] = layout;
                    setAssetOverviewRect({ width, height, x, y });
                });
            }}
        >
            {/* 新版收益区移除自身渐变背景，透出页面红包背景图（对齐 H5 .account background:transparent）；
                旧版收益区（含情况 3）保留原有渐变卡片背景（Figma 1160:104074） */}
            {!isNewProfitStyle && (
                <LinearGradient
                    colors={['#FC3E6A', '#FC3F6B', '#FF475F']}
                    locations={[0, 0.6334, 1]}
                    useAngle
                    angle={133.28}
                    style={styles.background}
                />
            )}

            {/* 旧版收益区罐子：贴卡片右下角并被卡片圆角裁切，需要盖在背景之上、卡片内容之下 */}
            {!isNewProfitStyle && showLadderRedPackEntry && ladderRedPackEntry && (
                <LegacyLadderRedPackEntry
                    ladderRedPackEntry={ladderRedPackEntry}
                    onPress={clickLadderRedPackEntry}
                />
            )}

            {enableNewProfitLayout ? (
                <View
                    style={[
                        styles.cardContainer,
                        isNewProfitStyle ? styles.cardContainerRevamp : styles.cardContainerLegacy,
                    ]}
                    hitSlop={CARD_CONTAINER_HIT_SLOP}
                >
                    <AssetCard
                        type="coin"
                        title={
                            // 无金币瓜分入口时只在金额下方展示「0点自动兑现金」，
                            // 标题不再追加「(0点自动兑)」；新旧版一致
                            showArrowAfterAmount ? '我的金币(0点自动兑)' : '我的金币'
                        }
                        asset={coinAsset}
                        cashCoinDataError={cashCoinDataError}
                        onPress={goToLLcnProfit}
                        style={isNewProfitStyle ? styles.llcnCardRevamp : styles.llcnCardLegacy}
                        hitSlop={COIN_CARD_HIT_SLOP}
                        scaleEnabled={coinScaleEnabled}
                        initialAsset={initialCoinAsset}
                        staticNumberText={initialCoinAsset}
                        showAnimation={showAssetAnimation}
                        plainTextOnHeightZero={enableTimerHeightFallback}
                        onCardLayout={handleCoinCardLayout}
                        fontStyle={assetNumberFontStyle}
                        ButtonRender={llcnButtonRender}
                        TitleRender={llcnTitleRender}
                        arrowAfterAmount={showArrowAfterAmount}
                        legacyProfitLayout={!isNewProfitStyle}
                    />

                    <AssetCard
                        type="cash"
                        title="现金收益"
                        asset={cashAsset}
                        harmonyCashSingleLine
                        cashCoinDataError={cashCoinDataError}
                        onPress={goToLLchProfit}
                        style={isNewProfitStyle ? styles.llchCardRevamp : styles.llchCardLegacy}
                        hitSlop={CASH_CARD_HIT_SLOP}
                        withdrawPageUrl={withdrawPageUrl}
                        slot
                        scaleEnabled={cashScaleEnabled}
                        initialAsset={initialCashAsset}
                        staticNumberText={initialCashAsset}
                        showAnimation={showAssetAnimation}
                        plainTextOnHeightZero={enableTimerHeightFallback}
                        onCardLayout={handleCashCardLayout}
                        onSlotLayout={handleSlotLayout}
                        onPressSlot={clickLog}
                        fontStyle={assetNumberFontStyle}
                        arrowAfterAmount={showArrowAfterAmount}
                        legacyProfitLayout={!isNewProfitStyle}
                    />

                    {/* 新版收益区罐子：作为第三栏参与行布局（罐子动效 + 光效 + 按钮文案 + 气泡） */}
                    {isNewProfitStyle && showLadderRedPackEntry && ladderRedPackEntry && (
                        <RevampLadderRedPackEntry
                            ladderRedPackEntry={ladderRedPackEntry}
                            onPress={clickLadderRedPackEntry}
                            anchorRef={ladderRedPackEntryAnchorRef}
                            guideShowing={showLadderRedPackGuide}
                            /* 兜底静态图（fallback2.png）仅 status=0（活动未开始）时展示 */
                            isFallback={ladderRedPackEntry.status === 0}
                        />
                    )}
                    {/* 阶梯红包罐子新手引导：仅新版收益区，effect_17563 播完自关
                        父级一直挂载，由组件内部 visible 控制显隐，避免父组件 re-render 导致引导重新挂载
                        展示时长由后端 firstGuideDurationMilli 控制（动效播完停末帧，多出的时间即末帧停留） */}
                    {isNewProfitStyle && (
                        <LadderRedPackGuide
                            anchorRef={ladderRedPackEntryAnchorRef}
                            visible={showLadderRedPackGuide}
                            durationMilli={firstGuideDurationMilli}
                            onClose={handleLadderGuideClose}
                        />
                    )}
                </View>
            ) : (
                /* 情况 3：master 两栏卡片（space-between、无罐子），
                   标题 / 字号 / 领现金按钮全部回落 master 口径（assetCard 的 masterProfitLayout 分支） */
                <>
                    <View style={styles.cardContainer} hitSlop={CARD_CONTAINER_HIT_SLOP}>
                        <AssetCard
                            type="coin"
                            title="我的金币"
                            asset={coinAsset}
                            cashCoinDataError={cashCoinDataError}
                            onPress={goToLLcnProfit}
                            style={styles.llcnCard}
                            hitSlop={COIN_CARD_HIT_SLOP}
                            scaleEnabled={coinScaleEnabled}
                            initialAsset={initialCoinAsset}
                            staticNumberText={initialCoinAsset}
                            showAnimation={showAssetAnimation}
                            plainTextOnHeightZero={enableTimerHeightFallback}
                            onCardLayout={handleCoinCardLayout}
                            fontStyle={assetNumberFontStyle}
                            ButtonRender={llcnButtonRender}
                            TitleRender={llcnTitleRender}
                            /* 情况 3 箭头保持在「我的金币」标题后（master 位置） */
                            arrowAfterAmount={false}
                            masterProfitLayout
                        />

                        <AssetCard
                            type="cash"
                            title="我的现金"
                            asset={cashAsset}
                            cashCoinDataError={cashCoinDataError}
                            onPress={goToLLchProfit}
                            style={styles.llchCard}
                            hitSlop={CASH_CARD_HIT_SLOP}
                            withdrawPageUrl={withdrawPageUrl}
                            slot
                            scaleEnabled={cashScaleEnabled}
                            initialAsset={initialCashAsset}
                            staticNumberText={initialCashAsset}
                            showAnimation={showAssetAnimation}
                            plainTextOnHeightZero={enableTimerHeightFallback}
                            onCardLayout={handleCashCardLayout}
                            onSlotLayout={handleSlotLayout}
                            onPressSlot={clickLog}
                            fontStyle={assetNumberFontStyle}
                            arrowAfterAmount={false}
                            masterProfitLayout
                        />
                    </View>
                    {/* 收益区底部「兑换提示」文案（master 口径；消耗专区命中时整体下移 2px） */}
                    <Text
                        style={[styles.bottomMessage, isShowConsumption && styles.bottomMessageTop]}
                    >
                        {exchangeTips}
                    </Text>
                    {/* 消耗专区（卡片最下方 48px 入口栏），仅情况 3 展示 */}
                    {isShowConsumption && (
                        <View style={styles.consumeContainer}>
                            {showConsumptionList?.map((item, index) => (
                                <ConsumeItem
                                    style={
                                        index === showConsumptionList?.length - 1
                                            ? styles.noBorderRightWidth
                                            : { justifyContent: 'center' }
                                    }
                                    key={index}
                                    data={item}
                                    index={index}
                                    iconStyle={styles.consumeIcon}
                                    showBubble={showBubbleIndex === index}
                                />
                            ))}
                        </View>
                    )}
                </>
            )}
        </View>
    );
};

export default memo(NormalAssetOverview);
