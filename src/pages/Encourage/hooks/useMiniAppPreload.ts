import { useEffect, useRef } from 'react';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { canIUseBridge } from '@/utils/bridgeUtils';
import { invokeBridge } from '@/utils/invokeBridge';
import { useIdleMiniAppPreloadEnabled, usePageStore, usePopupStore, useTaskStore } from '../store';
import { taskVisibilityBus } from '../utils/taskVisibilityBus';
import { type TaskListScrollState } from './useTaskListScrollState';

const MINI_APP_URL_PREFIX = ['ksminiapp://miniapp'];

/** 判断链接是否是小程序 URL */
function isMiniAppUrl(url: string): boolean {
    return MINI_APP_URL_PREFIX.some(prefix => url.startsWith(prefix));
}

/** 从单个任务中提取小程序 URL */
function extractMiniAppUrlFromTask(task: UnionMatrixDailyTask): string | null {
    // 优先使用 jumpLink
    if (task.jumpLink && isMiniAppUrl(task.jumpLink)) {
        return task.jumpLink;
    }
    // 兜底使用 extParams.jumpUrl
    const jumpUrl = task.extParams?.jumpUrl;
    if (jumpUrl && isMiniAppUrl(jumpUrl)) {
        return jumpUrl;
    }
    return null;
}

/** 从任务列表中提取小程序 URL（去重） */
function extractMiniAppUrls(tasks: UnionMatrixDailyTask[]): string[] {
    const urlSet = new Set<string>();
    tasks.forEach(task => {
        const url = extractMiniAppUrlFromTask(task);
        if (url) {
            urlSet.add(url);
        }
    });
    return Array.from(urlSet);
}

/** 建立任务 ID 到小程序 URL 的映射，仅供停稳可见任务触发。 */
function buildMiniAppMap(tasks: UnionMatrixDailyTask[]): Map<string, string> {
    const taskUrlMap = new Map<string, string>();
    tasks.forEach(task => {
        const url = extractMiniAppUrlFromTask(task);
        if (url) taskUrlMap.set(String(task.taskId), url);
    });
    return taskUrlMap;
}

type DailyTaskViewForPreload = {
    unionMatrixDailyTasks?: UnionMatrixDailyTask[];
    flagTaskList?: Array<{
        taskList?: UnionMatrixDailyTask[];
        foldedTaskList?: UnionMatrixDailyTask[];
    }>;
};

const collectAllTasks = (dailyTaskView: DailyTaskViewForPreload): UnionMatrixDailyTask[] => {
    const allTasks: UnionMatrixDailyTask[] = [...(dailyTaskView?.unionMatrixDailyTasks ?? [])];
    dailyTaskView?.flagTaskList?.forEach(flagTask => {
        allTasks.push(...(flagTask.taskList ?? []));
        allTasks.push(...(flagTask.foldedTaskList ?? []));
    });
    return allTasks;
};

/**
 * 预加载小程序
 * 小程序 Bridge 调用，触发时机由 useMiniAppPreload 统一控制。
 */
export async function prepareMini(url: string) {
    try {
        const canUse = await canIUseBridge('mini.prepareMini');
        if (!canUse) return;
        // 预加载是 fire-and-forget，不 await 避免 bridge 无回调时卡住
        invokeBridge('mini.prepareMini', {
            action: 'preload',
            data: { url },
        }).catch(() => {});
    } catch {}
}

/**
 * 任务列表小程序预加载 Hook
 * idleMiniAppPreload=true 时等待列表停稳且任务仍可见；false 时保持旧的全量触发范围。
 */
export const useMiniAppPreload = ({ isScrolling, isScrollingNow }: TaskListScrollState) => {
    const dailyTaskView = useTaskStore(state => state.tasks?.dailyTaskView);
    const taskDataSource = usePageStore(state => state.taskDataSource);
    const idleMiniAppPreloadEnabled = useIdleMiniAppPreloadEnabled();
    const isPageVisible = usePopupStore(state => state.isPageVisible);
    const preloadedUrlsRef = useRef(new Set<string>());

    useEffect(() => {
        if (taskDataSource !== 'real' || !dailyTaskView) return;
        if (idleMiniAppPreloadEnabled === undefined) return;
        if (idleMiniAppPreloadEnabled && !isPageVisible) return;

        const allTasks = collectAllTasks(dailyTaskView);
        if (!idleMiniAppPreloadEnabled) {
            const miniAppUrls = extractMiniAppUrls(allTasks);
            if (miniAppUrls.length === 0) return;

            // 关闭新优化时保持旧的全量触发范围；统一按 URL 去重，避免异步配置切换造成重复调用。
            miniAppUrls.forEach(url => {
                if (preloadedUrlsRef.current.has(url)) return;
                preloadedUrlsRef.current.add(url);
                prepareMini(url);
            });
            return;
        }

        const miniAppMap = buildMiniAppMap(allTasks);
        if (miniAppMap.size === 0) return;

        const preloadVisibleMiniApps = (visibleTaskIds: Set<string>) => {
            if (isScrolling || isScrollingNow()) return;
            visibleTaskIds.forEach(taskId => {
                const url = miniAppMap.get(taskId);
                if (!url || preloadedUrlsRef.current.has(url)) return;
                preloadedUrlsRef.current.add(url);
                prepareMini(url);
            });
        };

        preloadVisibleMiniApps(taskVisibilityBus.getVisibleTaskIds());
        return taskVisibilityBus.subscribe(preloadVisibleMiniApps);
    }, [
        dailyTaskView,
        idleMiniAppPreloadEnabled,
        isPageVisible,
        isScrolling,
        isScrollingNow,
        taskDataSource,
    ]);
};
