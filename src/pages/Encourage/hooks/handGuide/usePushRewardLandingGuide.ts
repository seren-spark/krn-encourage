import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import eventBus from '@kds/react-native-eventbus';
import { useAppInitialProps } from '@mfe/plus';
import { useGuide } from '@/components/@pet/krn-adapt.guide-directive';
import { EventBusType } from '@/components/taskList/constant';
import { padToLength } from '@/utils/baseUtils';
import type { PushRewardLandingGuideItem } from '../../apis/basicInfo';
import { type TaskCardDetails, TaskCardId } from '../../apis/tasks';
import { TreasureBoxStatus } from '../../components/pendant/types';
import {
    useGuideStore,
    usePageStore,
    usePopupStore,
    useTaskStore,
    useTreasureBoxStore,
} from '../../store';
import { useHandGuideStore } from '../../store/handGuide';
import { useTaskCardStore } from '../../store/taskCardStore';
import { HandGuideId, PUSH_REWARD_GUIDE_KEY } from '../../types/handGuide';

/** 单步展示时长兜底（协议 durationMillis 缺省/为 0 时） */
const DEFAULT_STEP_DURATION = 3000;

/** 主列表看视频额外奖励任务标识（taskAreaStyleIdentity，与 8s 引导/taskItem 同口径） */
const WATCH_VIDEO_EXTRA_IDENTITY = 'growth.encourage.watchVideoExtra';

/** 主列表签到任务标识（taskAreaStyleIdentity）——签到步优先任务行锚点（2026-11-11 用户拍板） */
const SIGN_IN_TASK_IDENTITY = 'growth.encourage.signIn';

/** guideKey → 引导队列 id：签到/看视频用 guideKey 自身；宝箱复用挂件既有占位 id（220035） */
const QUEUE_ID_BY_KEY: Record<string, string> = {
    [PUSH_REWARD_GUIDE_KEY.SIGN_IN]: PUSH_REWARD_GUIDE_KEY.SIGN_IN,
    [PUSH_REWARD_GUIDE_KEY.TREASURE_BOX]: String(HandGuideId.TREASURE_BOX_ID),
    [PUSH_REWARD_GUIDE_KEY.WATCH_PHOTO_EXTRA]: PUSH_REWARD_GUIDE_KEY.WATCH_PHOTO_EXTRA,
};

/**
 * 天降红包承接引导三连（2026-11-10 协议迁移）
 *
 * 数据：basicInfo accountInfo.firstScreenGuideList 中的**聚合条目**——
 * 带 pushRewardCommonLandingInfo 字段的 GuideItem（guideId 100009、priority 10）。
 * 与其余首屏条目同列表互斥：服务端下发时该条目为唯一候选（或 priority 最小被选中），
 * 三连整组生效；未下发该条目则其他首屏小手正常出。
 *
 * 复用共享引导队列（krn-adapt.guide-directive）的执行机制（单槽展示 / duration 到点自动出队），
 * 但单条驱动：队列内任意时刻只有当前一步，规避共享层 dequeueGuide 的全局出队语义。
 *
 * 完成态过滤经 selector 订阅实时值，步进前判定；全过滤/走完 → 本页面实例不再启动。
 *
 * MVP 范围（2026-11-04 对齐）：不做打断（touch/跳出）；storage 消费标记（退出重进
 * 不恢复）暂缓，当前为页面实例级。后台暂停经共享层 pauseOnBackground 参数已实现。
 */
/** 滚动定位入口（moduleList 挂载处传入 handleScrollToTask）：滚动到目标任务行并
 *  到位后 enqueue 同 id 小手，深行由 prepareTaskScroll 兜底（先渲染测量再滚）。
 *  getScrollY/scrollToTop：任务行步把列表带到下方后，后续大卡/挂件锚点步
 *  （页面顶部区域，屏幕外）回顶用——enqueue 与回滚动画并行（滚动 ~300ms，
 *  手 3s 计时剩 ~2.7s 可见），不等待滚动完成，避免挂起复杂度 */
export interface UsePushRewardLandingGuideParams {
    scrollToTaskById?: (guideId: number, showHandGuide?: boolean, durationMillis?: number) => void;
    getScrollY?: () => number;
    scrollToTop?: () => void;
}

/** 判定「列表已被带离首屏、顶部锚点不可见」的滚动偏移阈值（px） */
const SCROLL_BACK_TOP_THRESHOLD = 300;

export const usePushRewardLandingGuide = ({
    scrollToTaskById,
    getScrollY,
    scrollToTop,
}: UsePushRewardLandingGuideParams = {}) => {
    const { focusTaskId } = useAppInitialProps();
    // 新协议：三连挂在 firstScreenGuideList 聚合条目下
    const guideItems = usePageStore(
        state =>
            state.data?.data?.accountInfo?.firstScreenGuideList?.find(
                item => item?.pushRewardCommonLandingInfo?.guideItems?.length,
            )?.pushRewardCommonLandingInfo?.guideItems,
    );
    /**
     * 页面实例内冻结首次非空三连剧本：后续 basicInfo 刷新可能不再下发该聚合条目，
     * 但已启动的承接流程仍应按首次剧本继续执行。
     */
    const [frozenGuideItems, setFrozenGuideItems] = useState<PushRewardLandingGuideItem[]>([]);
    // 三连接管承接引导后，整页不再允许 8s 无操作引导另起链路——
    // 礼物弹窗关闭后 8s 定时器重新起算，会与三连签到步撞场，二次入队 220035 形成误导性重复宝箱手
    const setHasFinishedNoOperationGuide = useHandGuideStore(
        state => state.setHasFinishedNoOperationGuide,
    );
    useEffect(() => {
        if (!frozenGuideItems.length && guideItems?.length) {
            setFrozenGuideItems(guideItems);
            setHasFinishedNoOperationGuide(true);
        }
    }, [guideItems, frozenGuideItems.length, setHasFinishedNoOperationGuide]);

    const isGuideFinished = useGuideStore(state => state.guideFinished);
    const noMask = usePopupStore(state => state.noMask(state));
    const tasks = useTaskStore(state => state.tasks);
    const { state: guideState, enqueueGuide, dequeueGuide } = useGuide();
    const currentGuide = guideState.currentGuide;

    // —— 完成态谓词（selector 订阅，步进时取最新值）——
    // 判定含两个维度：任务已完成、或锚点数据不存在（锚点组件不渲染 → 共享层 3s timer
    // 永不启动 → currentGuide 永久占用槽位，整条链卡死）——任一命中即跳过该步。
    // 签到：优先任务行锚点（2026-11-11 用户拍板）——大卡与任务行双形态。
    // 大卡判定：已签（todaySigned）或签到卡不存在 → 大卡形态视为不可引导
    const signInCardDone = useTaskStore(state => {
        const card = state.tasks?.cardTaskView?.cardTasks?.find(
            (item): item is TaskCardDetails<TaskCardId.SIGN_CARD> =>
                item?.taskCardId === TaskCardId.SIGN_CARD,
        );
        return !card || !!card?.taskCardShowDetail?.todaySigned;
    });
    // 签到任务行：存在且未完成（TASK_COMPLETED = 今日已签）才可引导；
    // 队列 id 复用 8s 体系任务行占位公式。优先级：任务行可用 → 锚任务行；
    // 任务行不可用（不存在/已签）→ 落回大卡（CheckInCard 内占位，guideKey 作 id）
    const signInTaskRow = useTaskStore(state => {
        const dailyView = state.tasks?.dailyTaskView;
        const task =
            dailyView?.unionMatrixDailyTasks?.find(
                item => item?.taskAreaStyleIdentity === SIGN_IN_TASK_IDENTITY,
            ) ??
            dailyView?.flagTaskList
                ?.flatMap(flag => flag?.taskList ?? [])
                ?.find(item => item?.taskAreaStyleIdentity === SIGN_IN_TASK_IDENTITY);
        if (!task) return null;
        const available = task.taskStatus !== 'TASK_COMPLETED' && task.taskStatus !== 'TASK_ENDED';
        return {
            taskId: task.taskId,
            available,
            queueId: `2${padToLength(task.taskId, 5)}`,
        };
    });
    // 签到步完成态 = 两形态都不可引导（任务行不可用 且 大卡不可引导）
    const signInDone = signInCardDone && !signInTaskRow?.available;
    // 宝箱：不可领取（status !== UN_LLAWD）或挂件数据未就绪 → 跳过，可开才引导
    const treasureClaimable = useTreasureBoxStore(
        state => state.treasureBoxInfoData?.status === TreasureBoxStatus.UN_LLAWD,
    );
    // 看视频：双形态锚点（2026-11-11 用户确认大卡与任务行**互斥下发**，与宿主无关）——
    // 1007 大卡 / 看视频任务行，哪个形态在数据里就锚哪个。
    // 大卡锚点：任务没有/已下线 → 大卡区不渲染、占位未挂载 → 该形态视为不可用
    const watchCardExists = useTaskCardStore(state => !!state.watchVideoCardData());
    // 任务行锚点：看视频任务存在且未完成（完成/结束后按钮无引导意义）才可引导；
    // 队列 id 复用 8s 无操作引导的任务行占位公式（taskItem GuidedComponent 同款）。
    // 双形态互斥（大卡在时锚点走 guideKey 不用任务行 id），无双锚点冲突
    const watchTaskRow = useTaskStore(state => {
        const dailyView = state.tasks?.dailyTaskView;
        const task =
            dailyView?.unionMatrixDailyTasks?.find(
                item => item?.taskAreaStyleIdentity === WATCH_VIDEO_EXTRA_IDENTITY,
            ) ??
            dailyView?.flagTaskList
                ?.flatMap(flag => flag?.taskList ?? [])
                ?.find(item => item?.taskAreaStyleIdentity === WATCH_VIDEO_EXTRA_IDENTITY);
        if (!task) return null;
        const available = task.taskStatus !== 'TASK_COMPLETED' && task.taskStatus !== 'TASK_ENDED';
        return {
            taskId: task.taskId,
            available,
            queueId: `2${padToLength(task.taskId, 5)}`,
        };
    });

    const steps = useMemo<PushRewardLandingGuideItem[]>(() => frozenGuideItems, [frozenGuideItems]);

    const stepRef = useRef(0);
    /** 全部步走完或被完成态全过滤：本页面实例不再启动 */
    const doneRef = useRef(false);
    /** 当前步是否已入队展示过（区分「初始空槽」与「步结束」） */
    const wasShowingRef = useRef(false);

    const handleUserScroll = useCallback(() => {
        doneRef.current = true;
        stepRef.current = steps.length;
        if (wasShowingRef.current) {
            wasShowingRef.current = false;
            dequeueGuide();
        }
    }, [dequeueGuide, steps.length]);

    const isStepDone = useCallback(
        (guideKey: string): boolean => {
            switch (guideKey) {
                case PUSH_REWARD_GUIDE_KEY.SIGN_IN:
                    return signInDone;
                case PUSH_REWARD_GUIDE_KEY.TREASURE_BOX:
                    return !treasureClaimable;
                case PUSH_REWARD_GUIDE_KEY.WATCH_PHOTO_EXTRA:
                    // 双形态任一可用即可：1007 大卡在 / 看视频任务行可用（互斥下发）
                    return !watchCardExists && !watchTaskRow?.available;
                default:
                    // 未知 guideKey：无对应占位组件可渲染，视为跳过
                    return true;
            }
        },
        [signInDone, treasureClaimable, watchCardExists, watchTaskRow],
    );

    /** 任务行锚点步解析：返回该步应滚动定位的队列 id（签到行优先，其次看视频行），
     *  非任务行锚点步或行不可用返回 null */
    const resolveTaskRowQueueId = useCallback(
        (item: PushRewardLandingGuideItem): string | null => {
            const signInRow =
                item.guideKey === PUSH_REWARD_GUIDE_KEY.SIGN_IN &&
                signInTaskRow?.available &&
                !!signInTaskRow.queueId;
            if (signInRow) return signInTaskRow.queueId;
            const watchRow =
                !watchCardExists &&
                item.guideKey === PUSH_REWARD_GUIDE_KEY.WATCH_PHOTO_EXTRA &&
                !!watchTaskRow?.queueId;
            return watchRow ? watchTaskRow.queueId : null;
        },
        [signInTaskRow, watchCardExists, watchTaskRow],
    );

    /** 直接入队路径（滚动路径未命中时的兜底）的队列 id 解析：签到行兜底（无滚动
     *  入参时直接锚任务行，避免落回不存在的大卡锚点死锁）；看视频步按形态互斥
     *  （大卡在走 guideKey 大卡锚点，不在走任务行 id）；其余走既有映射（宝箱挂件 220035）。
     *  不按下发的 guidePosition 字符串判锚点：锚点名属服务端配置自由，变更会让锚点
     *  静默错位 → 占位不存在 → 整链死锁 */
    const resolveQueueId = useCallback(
        (item: PushRewardLandingGuideItem): string => {
            if (item.guideKey === PUSH_REWARD_GUIDE_KEY.SIGN_IN && signInTaskRow?.queueId) {
                return signInTaskRow.queueId;
            }
            const watchRow =
                !watchCardExists && item.guideKey === PUSH_REWARD_GUIDE_KEY.WATCH_PHOTO_EXTRA;
            if (watchRow && watchTaskRow?.queueId) {
                return watchTaskRow.queueId;
            }
            return QUEUE_ID_BY_KEY[item.guideKey] ?? item.guideKey;
        },
        [signInTaskRow, watchCardExists, watchTaskRow],
    );

    /** 用户点击当前步锚点：立即结束本步，弹窗/跳转关闭后由门控 effect 续播下一步 */
    const handleGuideTargetClick = useCallback(
        (queueId?: string) => {
            if (!queueId || !wasShowingRef.current || doneRef.current) return;
            const item = steps[stepRef.current];
            if (!item) return;
            const currentQueueId = resolveTaskRowQueueId(item) ?? resolveQueueId(item);
            if (currentQueueId !== queueId) return;
            wasShowingRef.current = false;
            stepRef.current += 1;
            dequeueGuide();
        },
        [dequeueGuide, resolveQueueId, resolveTaskRowQueueId, steps],
    );
    const handleGuideTargetClickRef = useRef(handleGuideTargetClick);
    handleGuideTargetClickRef.current = handleGuideTargetClick;

    useEffect(() => {
        const listenerId = eventBus.subscribe(
            EventBusType.ENCOURAGE_GUIDE_TARGET_CLICK,
            ({ queueId }: { queueId?: string }) => {
                handleGuideTargetClickRef.current(queueId);
            },
        );
        return () => {
            eventBus.unSubscribeByCallbackId(EventBusType.ENCOURAGE_GUIDE_TARGET_CLICK, listenerId);
        };
    }, []);

    /** 推进：从当前步找第一个「未完成」的入队；noMask=false（弹窗占用）时挂起，由门控 effect 重触发 */
    const advance = useCallback(() => {
        if (doneRef.current || !noMask) {
            return;
        }
        while (stepRef.current < steps.length) {
            const item = steps[stepRef.current];
            const stepDone = isStepDone(item.guideKey);
            if (stepDone) {
                stepRef.current += 1;
                continue;
            }
            // 任务行锚点步（签到行 / 看视频行）经 handleScrollToTask 滚动定位（深滚动
            // 兜底由其内部 prepareTaskScroll 提供：numToRender 抬升 + 真实测量 + 重试），
            // 到位后由其 enqueue 同 id 小手（2${taskId} 体系）——同时根治任务行在
            // FlatList 渲染窗口外时占位未挂载、enqueue 后 timer 不跑的死锁
            const rowQueueId = resolveTaskRowQueueId(item);
            if (rowQueueId && scrollToTaskById) {
                // 步骤展示时长全量透传：三连所有路径（滚动定位 / 直接入队）统一读协议
                // durationMillis（缺省/0 由入队侧 3000ms 兜底），任务行步不再写死 3s
                scrollToTaskById(Number(rowQueueId), true, item.durationMillis);
                wasShowingRef.current = true;
                return;
            }
            // 签到步锚点优先任务行（2026-11-11 用户拍板）与看视频步形态互斥，统一
            // 经 resolveQueueId 解析（滚动路径未命中时的直接入队兜底）
            const queueId = resolveQueueId(item);
            // 回顶仅对「页面顶部区域、随列表滚出视野」的**大卡锚点步**生效（2026-11-12
            // 真机反馈修正：宝箱挂件悬浮常驻不依赖滚动位置，宝箱步回顶是无意义的滚动
            // 干扰——曾因挂在通用 enqueue 路径上导致签到行后紧跟的宝箱步就把列表带回顶部）
            const isTopAreaCardStep =
                item.guideKey === PUSH_REWARD_GUIDE_KEY.WATCH_PHOTO_EXTRA && watchCardExists;
            const scrolledAway = (getScrollY?.() ?? 0) > SCROLL_BACK_TOP_THRESHOLD;
            if (isTopAreaCardStep && scrolledAway && scrollToTop) {
                scrollToTop();
            }
            enqueueGuide({
                id: queueId,
                duration: item.durationMillis || DEFAULT_STEP_DURATION,
                enabled: true,
                // 进后台暂停 duration 倒计时、回前台从剩余时长继续（Android 后台 timer
                // 照跑的修正）；其余小手不传此参，保持共享层原有行为
                pauseOnBackground: true,
            });
            wasShowingRef.current = true;
            return;
        }
        doneRef.current = true;
    }, [
        enqueueGuide,
        getScrollY,
        isStepDone,
        noMask,
        resolveQueueId,
        resolveTaskRowQueueId,
        scrollToTaskById,
        scrollToTop,
        steps,
        watchCardExists,
    ]);

    /**
     * 步结束结算：currentGuide 从非空变空（duration 到点自动出队）→ 步序 +1；
     * 只记账不推进，由下方门控 effect 统一触发 advance，避免同帧双入队。
     */
    useEffect(() => {
        if (currentGuide || !wasShowingRef.current) return;
        wasShowingRef.current = false;
        if (doneRef.current) return;
        stepRef.current += 1;
    }, [currentGuide]);

    /**
     * 启动门控（与 useFirstScreenGuide 六条件同构）：列表非空、未消费、新手引导完成、
     * 无遮罩（noMask：弹窗/全屏引导/inpush 全清空）、无聚焦任务、tasks 已返回、槽位空闲。
     * 兼任「步间弹窗关闭后恢复」：noMask 变 true 时重新触发 advance。
     */
    useEffect(() => {
        if (!steps.length) return; // 无配置不打点，避免普通页面刷屏
        if (
            steps.length &&
            !doneRef.current &&
            isGuideFinished &&
            noMask &&
            !focusTaskId &&
            tasks &&
            !currentGuide
        ) {
            advance();
        }
    }, [steps.length, isGuideFinished, noMask, focusTaskId, tasks, currentGuide, advance]);

    return { handleUserScroll };
};
