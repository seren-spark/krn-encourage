import { type BasicInfoResponse } from '@/pages/Encourage/apis/basicInfo';
import {
    type TaskCardView,
    type TaskResponseData,
    type TasksResponse,
} from '@/pages/Encourage/apis/tasks';
import { sanitizeBasicInfoForPreRender } from '@/pages/Encourage/container/dataCache/sanitizers/basicInfoWhitelist';
import { sanitizeTasksForPreRender } from '@/pages/Encourage/container/dataCache/sanitizers/tasksSanitizer';
import {
    readPageDataCache,
    writePageDataCache,
} from '@/pages/Encourage/container/dataCache/storage/cacheStorage';
import { logP2 } from '@/utils/krn-recovery-logger';

/* ============================================================================
 * 赚钱页数据缓存：供预渲染与三期 timer 冷启共用的读写、消毒和注入入口
 *
 * - 本地存储与有效性校验由 storage/cacheStorage 负责
 * - 写入前通过 sanitizers 做 basicInfo 白名单过滤与 tasks 动效字段清理
 * - 读取时再次清理 tasks，兼容旧缓存；通过调用方回调注入 basicInfo/tasks
 * - 入口准入、自动保存时机及真实数据优先的注入守卫由调用方负责
 * ============================================================================
 */

/** writePageDataCache 的 beforeWrite 钩子：写入前对两份数据消毒 */
const sanitizePageDataBeforeWrite = (data: {
    basicInfo: unknown;
    tasks: unknown;
}): { basicInfo: unknown; tasks: unknown } => ({
    basicInfo: sanitizeBasicInfoForPreRender(data.basicInfo),
    tasks: sanitizeTasksForPreRender(data.tasks),
});

export interface PreRenderDataResult {
    shouldRender: boolean;
    basicInfo: BasicInfoResponse | null;
    tasks: TasksResponse | null;
}

/** 读取供预渲染或 timer 冷启展示的缓存快照；未命中时返回 shouldRender=false。 */
export const getPreRenderData = async (): Promise<PreRenderDataResult> => {
    const cached = await readPageDataCache<{
        basicInfo: BasicInfoResponse | null;
        tasks: TasksResponse | null;
    }>();

    if (!cached) {
        return { shouldRender: false, basicInfo: null, tasks: null };
    }

    // 读时再过一遍 sanitizer：兼容 sanitizer 加入前写入的旧缓存，保证动效字段已被清空
    const tasks = cached.tasks ? sanitizeTasksForPreRender(cached.tasks) : null;

    return {
        shouldRender: true,
        basicInfo: cached.basicInfo,
        tasks,
    };
};

/**
 * 保存页面接口数据，写入前执行白名单过滤与动效字段清理；保存场景和时机由调用方控制。
 * 调用方不能将 DEFAULT_TASKS_URL 兜底数据当作主接口成功包写入，本模块无法识别其来源。
 * @returns true 写入成功 / false 未写入（开关没开 / 没登录 / 校验不过 / 超 512KB / 写入异常）
 *
 * 内部 try/catch 兜底所有异常（如磁盘 IO 失败、消毒抛错），统一通过 logP2 上报，
 * 避免调用方产生 unhandled promise rejection 导致静默失败且无法定位问题。
 */
export const persistApiData = async (
    basicInfo: BasicInfoResponse | null | undefined,
    tasks: TasksResponse | null | undefined,
): Promise<boolean> => {
    try {
        const ok = await writePageDataCache(
            { basicInfo, tasks },
            { beforeWrite: sanitizePageDataBeforeWrite },
        );
        return ok;
    } catch (err) {
        logP2({
            logType: 'LIFECYCLE',
            eventName: 'GrowthCenterTask',
            modelId: 'lifecycle',
            extra: {
                phase: 'PRE_RENDER_CACHE_PERSIST_ERROR',
                error: err instanceof Error ? err.message : String(err),
                message: '写缓存异常（persistApiData 兜底捕获）',
            },
        });
        return false;
    }
};

/**
 * 读取缓存并通过回调注入页面数据，供预渲染与三期 timer 冷启共用。
 * @param params.onBasicInfoDataLoaded  basicInfo 注入回调
 * @param params.onTaskDataLoaded      tasks 内层 TaskResponseData 注入回调
 * @param params.onTaskCardDataLoaded  保留的兼容参数，当前实现不调用，不单独注入大卡
 * @param params.clientPageIdentifier  用于日志关联
 *
 * timer 冷启时，调用方在 basicInfo/tasks 回调内分别检查 dataSource marker，
 * 该路已为 'real' 则跳过缓存注入，防止较晚读出的缓存覆盖真实接口数据。
 * @returns true 缓存命中且已发起注入（含部分路被调用方守卫跳过）；false 缓存未命中或注入失败
 */
export const injectPreRenderCache = async (params: {
    onBasicInfoDataLoaded: (data: BasicInfoResponse) => void;
    onTaskDataLoaded: (data: TaskResponseData) => void;
    onTaskCardDataLoaded: (data: TaskCardView) => void;
    clientPageIdentifier?: string;
}): Promise<boolean> => {
    const { onBasicInfoDataLoaded, onTaskDataLoaded, clientPageIdentifier } = params;
    try {
        const preRenderData = await getPreRenderData();
        if (!preRenderData?.shouldRender) {
            return false;
        }
        if (preRenderData.basicInfo) {
            onBasicInfoDataLoaded(preRenderData.basicInfo);
        }
        if (preRenderData.tasks) {
            const taskData = preRenderData.tasks.data ?? ({} as TaskResponseData);
            onTaskDataLoaded(taskData);
        }
        logP2({
            logType: 'LIFECYCLE',
            eventName: 'GrowthCenterTask',
            modelId: 'lifecycle',
            extra: {
                phase: 'PRE_RENDER_CACHE_INJECTED',
                hasBasicInfo: !!preRenderData.basicInfo,
                hasTasks: !!preRenderData.tasks,
                clientPageIdentifier,
                message: '预渲染缓存命中，注入 basicInfo/tasks',
            },
        });
        return true;
    } catch (err) {
        logP2({
            logType: 'LIFECYCLE',
            eventName: 'GrowthCenterTask',
            modelId: 'lifecycle',
            extra: {
                phase: 'PRE_RENDER_CACHE_INJECT_ERROR',
                error: err instanceof Error ? err.message : String(err),
                clientPageIdentifier,
                message: '预渲染缓存注入失败，保持loading',
            },
        });
        return false;
    }
};
