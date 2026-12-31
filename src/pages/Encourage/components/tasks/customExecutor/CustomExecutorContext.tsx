import React, { type ReactNode, createContext, useContext, useMemo } from 'react';
import { type UseTaskOptions } from '@/components/taskList/types';
import {
    type UnionMatrixDailyTask,
    type UnionMatrixEasyTask,
} from '@/components/taskList/types/task';

interface CustomExecutorContextValue {
    executeCustomAction: (
        task: UnionMatrixDailyTask,
        params?: Record<string, any>,
    ) => Promise<void>;
    doTask: (
        task: UnionMatrixDailyTask | UnionMatrixEasyTask,
        isTaskReport?: boolean,
        taskOptions?: Pick<UseTaskOptions, 'needRefreshWhenTaskNotFinish'>,
    ) => void;
}

const CustomExecutorContext = createContext<CustomExecutorContextValue | null>(null);

export const CustomExecutorProvider = ({
    children,
    executeCustomAction,
    doTask,
}: {
    children: ReactNode;
    executeCustomAction: (
        task: UnionMatrixDailyTask,
        params?: Record<string, any>,
    ) => Promise<void>;
    doTask: (
        task: UnionMatrixDailyTask | UnionMatrixEasyTask,
        isTaskReport?: boolean,
        taskOptions?: Pick<UseTaskOptions, 'needRefreshWhenTaskNotFinish'>,
    ) => void;
}) => {
    const contextValue = useMemo(
        () => ({ executeCustomAction, doTask }),
        [executeCustomAction, doTask],
    );
    return (
        <CustomExecutorContext.Provider value={contextValue}>
            {children}
        </CustomExecutorContext.Provider>
    );
};

export const useCustomExecutorContext = () => {
    const context = useContext(CustomExecutorContext);
    if (!context) {
        // 返回 null 而不是抛出错误，允许在 Provider 外使用
        return null;
    }
    return context;
};
