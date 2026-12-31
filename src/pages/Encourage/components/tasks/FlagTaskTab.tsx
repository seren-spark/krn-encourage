import React, { memo, useEffect } from 'react';
import { Text, TouchableWithoutFeedback, View } from 'react-native';

import LinearGradient from 'react-native-linear-gradient';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { useSendLog } from '@/utils/useLog';
import { LinearGradientText } from '@pet/krn-adapt.linear-gradient-text/index';
import { type FlagTask, type RecentTask } from '../../apis/tasks';
import FlagTaskList from './FlagTaskList';
import { RecentTaskList } from './RecentTaskList';
import { useFlagTaskListStyles } from './styles';

// 自定义tab样式
const RenderTitle = ({
    route,
    focused,
    onPress,
    _index,
}: {
    route: { key: string; text: string };
    focused: boolean;
    onPress: () => void;
    _index: number;
}) => {
    const { sendShow } = useSendLog();
    const styles = useFlagTaskListStyles();
    useEffect(() => {
        sendShow('TASK_MODUEL_TAB', {
            title: route.text,
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <TouchableWithoutFeedback onPress={onPress} accessibilityLabel={route.text}>
            <View style={styles.tabTitle}>
                <View style={[styles.tabWidth, _index === 0 && styles.firstTab]}>
                    {focused ? (
                        <LinearGradientText
                            colors={['#921111', '#4a0b0b', '#0e0101']}
                            textStyle={styles.tabActiveText}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            locations={[0.0008, 0.333, 0.999]}
                            text={route.text}
                        />
                    ) : (
                        <Text style={styles.tabText}>{route.text}</Text>
                    )}
                </View>
                {focused ? (
                    <LinearGradient
                        locations={[0.0008, 0.333, 0.999]}
                        colors={['#921111', '#4a0b0b', '#0e0101']}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.tabBar}
                    />
                ) : null}
            </View>
        </TouchableWithoutFeedback>
    );
};
const CustomTabBarBase = ({
    routes,
    index,
    handleIndexChange,
    shouldReportTaskChangeButton,
}: {
    routes: { key: string; text: string }[];
    index: number;
    handleIndexChange: (index: number) => void;
    shouldReportTaskChangeButton: boolean;
}) => {
    const styles = useFlagTaskListStyles();
    const { sendShow } = useSendLog();
    useEffect(() => {
        if (!shouldReportTaskChangeButton) return;
        sendShow('TASK_CHANGE_BUTTON', {});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shouldReportTaskChangeButton]);
    return (
        <View style={styles.tabHeader}>
            <View style={styles.tabList}>
                {routes.map((item, idx) => {
                    return (
                        <RenderTitle
                            _index={idx}
                            route={item}
                            key={item.key}
                            focused={idx === index}
                            onPress={() => handleIndexChange(idx)}
                        />
                    );
                })}
            </View>
        </View>
    );
};
const CustomTabBar = memo(CustomTabBarBase);

export const FlagTaskTab = ({
    taskList,
    recentTask,
    tabIndex,
    handleIndexChange,
    onRemove,
    doTask,
    leaving,
    displayedTaskList,
    refreshSingleTaskAfterCountDown,
}: {
    taskList: FlagTask[];
    recentTask: RecentTask[];
    tabIndex: number;
    handleIndexChange: (index: number) => void;
    onRemove: (task: UnionMatrixDailyTask, removePrevStep: string) => void;
    doTask: (task: UnionMatrixDailyTask) => void;
    leaving: (task: UnionMatrixDailyTask) => boolean;
    displayedTaskList: FlagTask[];
    refreshSingleTaskAfterCountDown?: (task: UnionMatrixDailyTask) => void;
}) => {
    const routes =
        taskList?.map(item => {
            return {
                key: item.tagKey,
                text: item.tagShowText,
            };
        }) || [];
    const showRecentTaskList = routes?.[tabIndex]?.key === 'GUESS_YOU_LIKE';
    const displayedTasks = displayedTaskList?.[tabIndex]?.taskList;
    // 对齐 H5：只有存在 tab 且当前 tab 未禁用“换一下”按钮时，才允许上报该 action。
    const shouldReportTaskChangeButton =
        routes.length > 0 && !taskList[tabIndex]?.disableTaskChangeButton;
    return [
        <CustomTabBar
            key="CustomTabBar"
            routes={routes}
            index={tabIndex}
            handleIndexChange={handleIndexChange}
            shouldReportTaskChangeButton={shouldReportTaskChangeButton}
        />,

        <RecentTaskList key="RecentTaskList" taskList={recentTask} show={showRecentTaskList} />,
        ...taskList
            .filter((_, idx) => tabIndex === idx)
            .map(() =>
                FlagTaskList({
                    index: tabIndex,
                    displayedTasks,
                    onRemove,
                    leaving,
                    doTask,
                    refreshSingleTaskAfterCountDown,
                }),
            )
            .flat(),
    ].filter(Boolean);
};
