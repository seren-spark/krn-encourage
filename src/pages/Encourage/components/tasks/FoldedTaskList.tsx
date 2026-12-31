import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { type FlagTask } from '../../apis/tasks';
import FlagTaskList from './FlagTaskList';

interface IProps {
    folded: boolean;
    taskList: FlagTask[];
    tabIndex: number;
    handleIndexChange: (index: number) => void;
    onRemove: (task: UnionMatrixDailyTask, removePrevStep: string) => void;
    doTask: (task: UnionMatrixDailyTask) => void;
    leaving: (task: UnionMatrixDailyTask) => boolean;
    displayedTaskList: FlagTask[];
    refreshSingleTaskAfterCountDown?: (task: UnionMatrixDailyTask) => void;
}

const FoldedTaskList = (props: IProps) => {
    const {
        tabIndex,
        taskList,
        folded,
        displayedTaskList,
        onRemove,
        leaving,
        doTask,
        refreshSingleTaskAfterCountDown,
    } = props;
    const currentTaskList = taskList[tabIndex]?.foldedTaskList;
    const displayedTasks = displayedTaskList?.[tabIndex]?.foldedTaskList;
    if (!currentTaskList?.length || folded) {
        return [];
    }
    return [
        ...FlagTaskList({
            index: tabIndex,
            displayedTasks,
            onRemove,
            leaving,
            doTask,
            refreshSingleTaskAfterCountDown,
        }),
    ];
};

export default FoldedTaskList;
