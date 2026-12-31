/**
 * ScrollFlatList 可见性上报使用的统一 key 枚举。
 * 所有传给 keyVisibilityBus / visibilityKey prop 的字面量都从这里取，
 * 避免调用端与订阅端拼写不一致导致的漏报。
 */
export const enum VisibilityKey {
    /** 顶部倒序通知跑马灯 ReverseNoticeMarquee */
    ReverseNoticeMarquee = 'reverseNoticeMarquee',
    /** 资产总览 AssetOverview（普通资产区） */
    AssetOverview = 'assetOverview',
    /** 大卡容器 TaskCard（看视频/连签/新客大卡等） */
    TaskCard = 'taskCard',
    /** 签到卡 CheckInCard */
    CheckInCard = 'checkInCard',
    /** 巨型签到待办清单 HugeSignInTodoList */
    HugeSignInTodoList = 'hugeSignInTodoList',
    /** 折叠任务 tab（未展开态，位于折叠任务上方） */
    FoldedTaskTab = 'foldedTaskTab',
    /** 折叠任务 tab（展开态，位于折叠任务下方，用于"收起"入口） */
    FoldedTaskTabFold = 'foldedTaskTab-fold',
}

/** 单个任务行的动态 visibilityKey。
 *  与 React key（`matrixUnionTaskItem-${taskId}-${title}`）保持同源，
 *  title 变化即视为新任务：组件重挂 + bus firedKeys 天然区分，避免同 taskId
 *  下 title 切换后被 bus 级去重漏报。 */
export const getTaskVisibilityKey = (taskId: string | number, title: string | undefined) =>
    `task_${taskId}_${title ?? ''}`;
