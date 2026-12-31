import React, { useEffect, useRef } from 'react';
import { Text, View } from 'react-native';
import Image from '@/components/@pet/krn-adapt.image';
import {
    type UnionMatrixDailyTask,
    type UnionMatrixEasyTask,
} from '@/components/taskList/types/task';
import { useSendLog } from '@/utils/useLog';
import { emptyTasksVisibilityBus } from '../../utils/emptyTasksVisibilityBus';
import { getTaskVisibilityKey } from '../../utils/visibilityKey';
import { AnimatedTaskItem } from './AnimatedTaskItem';
import { useFlagTaskListStyles } from './styles';

interface IProps {
    index: number;
    displayedTasks: UnionMatrixDailyTask[];
    onRemove: (task: UnionMatrixDailyTask, removePrevStep: string) => void;
    leaving: (task: UnionMatrixDailyTask) => boolean;
    doTask: (task: UnionMatrixDailyTask) => void;
    refreshSingleTaskAfterCountDown?: (task: UnionMatrixDailyTask) => void;
}

/**
 * 任务完成空态组件
 *
 * 上报口径对齐 H5 CompletionPrompt（v-log.show = IntersectionObserver threshold 0.1 + isDone）：
 * - 只在 EmptyTasks cell 真正进入 FlatList 视口时触发上报（由 ScrollFlatList
 *   的 onViewableItemsChanged 通过 emptyTasksVisibilityBus 通知），避免 FlatList
 *   initialNumToRender 预渲染导致的「挂载即上报」虚假曝光
 * - 生命周期内只上报一次（isDoneRef 守卫，对齐 H5 isDone）
 *
 * 注意：不要在此处用 useEffect 在挂载时直接 sendShow，否则 FlatList 虚拟化卸载/重新挂载
 * 会导致同一设备反复上报（去重设备数不变但浪费上报，且语义不对齐 H5）。
 */
export const EmptyTasks = () => {
    const styles = useFlagTaskListStyles();
    const { sendShow } = useSendLog();
    // 对齐 H5 isDone：生命周期内只上报一次
    const isDoneRef = useRef(false);

    useEffect(() => {
        // 订阅可见性总线：只有 ScrollFlatList 检测到本 cell 进入视口时才上报
        const unsubscribe = emptyTasksVisibilityBus.subscribe(() => {
            if (isDoneRef.current) return;
            isDoneRef.current = true;
            sendShow('TASK_BOTTOM_STYLE', {});
        });
        return unsubscribe;
    }, [sendShow]);

    return (
        <View style={styles.emptyContainer}>
            <Image src={require('../../../../assets/expression.png')} style={styles.emptyIcon} />
            <Text style={styles.emptyTitle}>太厉害啦，任务都做完了</Text>
            <Text style={styles.emptySubtitle}>去其他分区看看更多精彩内容吧</Text>
        </View>
    );
};
const FlagTaskList = (props: IProps) => {
    const { displayedTasks, onRemove, leaving, doTask, index, refreshSingleTaskAfterCountDown } =
        props;
    if (displayedTasks?.length > 0) {
        return displayedTasks.map((task, idx) => {
            return (
                <AnimatedTaskItem
                    key={`${index}-${task.taskId}`}
                    task={task}
                    index={idx}
                    onPress={doTask as (e: UnionMatrixDailyTask | UnionMatrixEasyTask) => void}
                    listLength={displayedTasks?.length}
                    onRemove={onRemove}
                    leaving={leaving(task)}
                    refreshSingleTaskAfterCountDown={refreshSingleTaskAfterCountDown}
                    visibilityKey={getTaskVisibilityKey(task.taskId, task.title)}
                />
            );
        });
    } else if (displayedTasks !== undefined) {
        // 对齐 H5：taskModel.taskData && !flagTasks.length
        // 只有数据已到（displayedTasks 为 [] 而非 undefined）时才渲染空态
        // 上报由 ScrollFlatList 的 onViewableItemsChanged 通过 emptyTasksVisibilityBus 触发
        return [<EmptyTasks key="emptyTasks" />];
    } else {
        // 数据尚未加载，不渲染空态
        return [];
    }
};

export default FlagTaskList;
