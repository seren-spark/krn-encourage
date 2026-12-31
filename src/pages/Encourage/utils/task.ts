import { NativeModules } from 'react-native';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { isKwai } from '@/utils/is';
import { RefreshSceneType, useRefreshSceneStore } from '../store/refreshSceneStore';
import {
    getContactAccessStatus,
    getDeviceInfo,
    getDeviceUniqueInfo,
    getEncourageDesktopWidgetNewStatus,
    getPushPermission,
    getWidgetStatus,
} from './bridge';

// ua截取最大长度
const MAX_UA_LENGTH = 2000;

/** 获取任务通用参数（refreshSceneType 从 refreshSceneStore 读取，step / forcedShowTaskId 由调用方传入） */
export async function getTaskCommonParams(
    source: string | undefined,
    step?: string,
    forcedShowTaskId?: string,
) {
    const { refreshSceneType } = useRefreshSceneStore.getState();

    const [
        deviceStatInfo,
        deviceUniqueInfo,
        contactsPermissionStatus,
        encourageDesktopWidgetStatusFromQuick22,
        encourageDesktopWidgetStatus,
        rankWidgetStatus,
        searchWidgetStatus,
        pushNotificationStatus,
    ] = await Promise.all([
        getDeviceInfo(),
        getDeviceUniqueInfo(),
        getContactAccessStatus(),
        getEncourageDesktopWidgetNewStatus(),
        getWidgetStatus('encourage'),
        getWidgetStatus('rank'),
        getWidgetStatus('search'),
        getPushPermission(),
    ]);

    return {
        source,
        ...deviceStatInfo,
        ...deviceUniqueInfo,
        contactsPermissionStatus,
        encourageDesktopWidgetNewStatus: encourageDesktopWidgetStatusFromQuick22,
        encourageDesktopWidgetStatus,
        rankWidgetStatus,
        searchWidgetStatus,
        pushNotificationStatus,
        initRequest: refreshSceneType === RefreshSceneType.INIT,
        refreshType: refreshSceneType as string,
        step: step ?? undefined,
        forcedShowTaskId: forcedShowTaskId ?? undefined,
        // ua 过长会导致请求参数异常，截取前 2000 字符
        ua: NativeModules.Kds?.userAgent?.slice(0, MAX_UA_LENGTH),
    };
}

/** 判断任务是否结束 */
export function isTaskFinish(taskStatus: string) {
    return ['TASK_COMPLETED', 'TASK_NOT_REWARD'].includes(taskStatus);
}

/** 判断任务状态是否更新 */
export function isTaskStatusChange(preTask: UnionMatrixDailyTask, curTask?: UnionMatrixDailyTask) {
    // 主站
    if (isKwai) {
        return preTask && curTask && preTask.takeStatus !== curTask.takeStatus;
    }
    // 极速版
    return (
        preTask &&
        curTask &&
        (isTaskFinish(preTask.taskStatus) !== isTaskFinish(curTask.taskStatus) ||
            preTask.completedTimes !== curTask.completedTimes)
    );
}

export function getTaskById(taskList: UnionMatrixDailyTask[], id: number) {
    return taskList?.find(task => task.taskId === id);
}
