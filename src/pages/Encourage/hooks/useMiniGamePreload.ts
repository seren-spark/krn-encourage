import { useEffect, useRef } from 'react';
import { NativeModules } from 'react-native';
import { invokeSync } from '@kds/bridge-lite';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { compareVersion } from '@/utils/baseUtils';
import { canIUseBridge } from '@/utils/bridgeUtils';
import { invokeBridge } from '@/utils/invokeBridge';
import {
    useIdleMiniGamePredownloadEnabled,
    usePageStore,
    usePopupStore,
    useTaskStore,
} from '../store';
import { taskVisibilityBus } from '../utils/taskVisibilityBus';
import { type TaskListScrollState } from './useTaskListScrollState';

const MINI_GAME_URL_PREFIXES = ['kwai://sogame/', 'ksnebula://sogame/'];
const BRIDGE_NAME = 'ksmg.preloadZapis';
const MIN_NATIVE_VERSION = '14.8.20';
const KSWITCH_KEY = 'zapisGrowthResourcePreload';

/** 判断是否是小游戏 URL */
function isMiniGameUrl(url: string | null | undefined): boolean {
    return !!url && MINI_GAME_URL_PREFIXES.some(prefix => url.startsWith(prefix));
}

/** 通过 KSwitch 获取预下载开关 */
function isPreloadEnabled(): boolean {
    try {
        const res = invokeSync('tool.getKswitchData', { keys: [{ key: KSWITCH_KEY }] });
        const switchData = res?.data?.find(item => item.key === KSWITCH_KEY);
        return !!switchData?.value;
    } catch {
        return false;
    }
}

/** 判断 native 版本是否满足最低要求 */
function isNativeVersionSupported(): boolean {
    const appVersion = NativeModules.KSRCTBridge?.deviceInfo?.data?.appVersion ?? '0';
    if (!appVersion || appVersion === '0') return false;
    return compareVersion(appVersion, MIN_NATIVE_VERSION) !== 'lt';
}

/**
 * 调用 ksmg.preloadZapis bridge 预下载小游戏资源
 * fire-and-forget，不等待回调
 */
async function preloadZapis(params: {
    moduleId: string;
    moduleTitle: string;
    games: { scheme: string; position: number }[];
    isParallel: boolean;
}): Promise<void> {
    try {
        const canUse = await canIUseBridge(BRIDGE_NAME);
        if (!canUse) return;
        invokeBridge(BRIDGE_NAME, { value: { bizType: 'growth_preload', ...params } }).catch(
            () => {},
        );
    } catch {}
}

/**
 * 从任务列表中建立两张预下载映射表：
 * - singleGameMap：单条小游戏任务 taskId → jumpLink
 * - activityGameMap：综合入口任务 taskId → activityList 中所有小游戏 URL
 */
function buildGameMaps(tasks: UnionMatrixDailyTask[]): {
    singleGameMap: Map<string, string>;
    activityGameMap: Map<string, string[]>;
} {
    const singleGameMap = new Map<string, string>();
    const activityGameMap = new Map<string, string[]>();

    tasks.forEach(task => {
        const tid = String(task.taskId);
        if (task.taskAreaStyleIdentity === 'growth.encourage.game') {
            // 综合入口：游戏 URL 在 extParams.activityList
            const activityList: Array<{ link?: { linkUrl?: string } }> =
                task.extParams?.activityList ?? [];
            const urls = activityList.map(item => item.link?.linkUrl ?? '').filter(isMiniGameUrl);
            if (urls.length > 0) activityGameMap.set(tid, urls);
        } else {
            // 单条任务：jumpLink 直接为小游戏 URL
            if (isMiniGameUrl(task.jumpLink)) singleGameMap.set(tid, task.jumpLink);
        }
    });

    return { singleGameMap, activityGameMap };
}

/**
 * 小游戏曝光预下载 Hook
 *
 * 覆盖两种场景：
 * - 单条任务（jumpLink 为 kwai://sogame/）：首次曝光时预下载单个游戏
 * - 综合入口（taskAreaStyleIdentity === 'growth.encourage.game'）：
 *   首次曝光时并行预下载 extParams.activityList 中所有游戏
 *
 * 通过 taskVisibilityBus 感知曝光，一次性触发，不感知移出。
 * 在 ScrollFlatList 中调用，与 useMiniAppPreload 并列。
 *
 * 开关：KSwitch key=zapisGrowthResourcePreload；空闲门控：earnPageOptimizationConfig.idleMiniGamePredownload
 * 版控：native >= 14.8.20
 */
export const useMiniGamePreload = ({ isScrolling, isScrollingNow }: TaskListScrollState) => {
    const dailyTaskView = useTaskStore(state => state.tasks?.dailyTaskView);
    const taskDataSource = usePageStore(state => state.taskDataSource);
    const idleMiniGamePredownloadEnabled = useIdleMiniGamePredownloadEnabled();
    const isPageVisible = usePopupStore(state => state.isPageVisible);
    const preloadedTaskIds = useRef(new Set<string>());

    useEffect(() => {
        if (!isPreloadEnabled()) return;
        if (!isNativeVersionSupported()) return;
        if (taskDataSource !== 'real' || !dailyTaskView) return;
        if (idleMiniGamePredownloadEnabled === true && !isPageVisible) return;

        const allTasks: UnionMatrixDailyTask[] = [...(dailyTaskView.unionMatrixDailyTasks ?? [])];
        dailyTaskView.flagTaskList?.forEach(flagTask => {
            allTasks.push(...(flagTask.taskList ?? []));
            allTasks.push(...(flagTask.foldedTaskList ?? []));
        });

        const { singleGameMap, activityGameMap } = buildGameMaps(allTasks);
        if (singleGameMap.size === 0 && activityGameMap.size === 0) return;

        const preloadVisibleTasks = (visibleIds: Set<string>) => {
            visibleIds.forEach(taskId => {
                if (preloadedTaskIds.current.has(taskId)) return;

                const singleUrl = singleGameMap.get(taskId);
                if (singleUrl) {
                    preloadedTaskIds.current.add(taskId);
                    preloadZapis({
                        moduleId: taskId,
                        moduleTitle: '单条任务',
                        games: [{ scheme: singleUrl, position: 1 }],
                        isParallel: true,
                    });
                    return;
                }

                const activityUrls = activityGameMap.get(taskId);
                if (activityUrls) {
                    preloadedTaskIds.current.add(taskId);
                    preloadZapis({
                        moduleId: taskId,
                        moduleTitle: '综合入口',
                        games: activityUrls.map((scheme, i) => ({ scheme, position: i + 1 })),
                        isParallel: true,
                    });
                }
            });
        };

        const handleVisibleTasks = (visibleTaskIds: Set<string>) => {
            if (idleMiniGamePredownloadEnabled && (isScrolling || isScrollingNow())) return;
            preloadVisibleTasks(visibleTaskIds);
        };

        handleVisibleTasks(taskVisibilityBus.getVisibleTaskIds());
        // 新优化关闭时保持旧行为；开启时滚动中的通知被忽略，停稳后 effect 重跑并检查当前快照。
        return taskVisibilityBus.subscribe(handleVisibleTasks);
    }, [
        dailyTaskView,
        idleMiniGamePredownloadEnabled,
        isPageVisible,
        isScrolling,
        isScrollingNow,
        taskDataSource,
    ]);
};
