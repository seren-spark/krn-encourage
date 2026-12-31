// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
import React, { useCallback, useEffect, useRef } from 'react';
import { Text, View } from 'react-native';

import useLiveBridge from '@live/bridge-hook/macro';
import { showToast, useAppInitialProps, useRequestAPI } from '@mfe/plus';
import { TASK_IDENTIFY } from '@/LiveTaskPanel/constants';
import { useLog } from '@/LiveTaskPanel/hooks/useLog';
import { useRefresh } from '@/LiveTaskPanel/hooks/useRefresh';
import { usePageStore } from '@/LiveTaskPanel/store';
import Image from '@/components/@pet/krn-adapt.image';
import { type UnionMatrixDailyTask } from '@/components/taskList/types/task';
import { useTask } from '@/components/taskList/useTask';
import { Card } from './Card';
import { VideoTaskExtra } from './VideoTaskExtra';
import { useStyles } from './styles';

interface IProps {
    task: UnionMatrixDailyTask;
    index: number;
}
function formatSeconds(value: number) {
    if (value < 60) {
        return `${value}秒`;
    }
    return `${Math.ceil(value / 60)}分钟`;
}
function formatGift(value: number) {
    return `${value}个礼物`;
}

const useManualReward = () => {
    const request = useRequestAPI();
    const { rootTag } = useAppInitialProps();
    const errorToast = useCallback(
        () =>
            showToast('出错啦，稍后再试试吧！', {
                rootTag,
            }),
        [rootTag],
    );
    return {
        reward: useCallback(
            async (task: UnionMatrixDailyTask, taskId?: number) => {
                const rewardPath = task.extParams?.reportPath;
                const { taskToken } = task;
                if (!rewardPath) {
                    errorToast();
                }
                try {
                    const data = await request({
                        url: rewardPath,
                        method: 'POST',
                        params: {
                            taskToken,
                            taskId: taskId ?? task.taskId,
                        },
                        headers: {
                            'Content-Type': 'application/json',
                        },
                    });
                    if (data.raw.data.result === 1) {
                        return true;
                    } else {
                        errorToast();
                    }
                } catch (e) {
                    errorToast();
                }
            },
            [errorToast, request],
        ),
    };
};

export const TaskItem = (props: IProps) => {
    const { task, index } = props;
    const { displayText, description, title } = task;
    const { rootTag } = useAppInitialProps();

    const taskRewardToast = usePageStore(state => state.awardToast);
    const { doTask } = useTask({});
    const styles = useStyles();
    const { refreshHome } = useRefresh();
    const bridge = useLiveBridge();
    const { taskItemLog } = useLog();

    const { reward } = useManualReward();
    const timer = useRef<number>();

    const successToast = useCallback(
        () =>
            showToast(taskRewardToast, {
                rootTag,
                type: 'normal',
                isAddToWindow: true,
            }),
        [rootTag, taskRewardToast],
    );
    const handleAward = async () => {
        taskItemLog(task, index + 1, 'CLICK', {
            button_name: '立即领取',
            task_bubble_title: '立即领取',
        });
        const res = await reward(task, task?.extParams?.taskId);
        if (res) {
            successToast();
        }
        const refreshMillisAfterReward = task?.extParams?.refreshMillisAfterReward ?? 500;
        // 刷主接口
        timer.current = setTimeout(() => {
            refreshHome();
        }, refreshMillisAfterReward);
    };
    const onPressButton = async () => {
        taskItemLog(task, index + 1, 'CLICK');
        // 待领奖
        if (task.taskStatus === 'TASK_NOT_REWARD') {
            const res = await reward(props.task);
            if (res) {
                successToast();
            }
            refreshHome();
        } else {
            doTask(props.task);
            bridge.closePage();
        }
    };
    const isTaskDisabled = task.taskStatus === 'TASK_COMPLETED';

    const showExtra = [TASK_IDENTIFY.SEND_LIVE_GIFT_TASK, TASK_IDENTIFY.VIDEO_TASK].includes(
        task.taskAreaStyleIdentity as TASK_IDENTIFY,
    );
    const isVideoTask = task.taskAreaStyleIdentity === TASK_IDENTIFY.VIDEO_TASK;
    const showGuide = !showExtra;

    const Corner = () => {
        if (!task.taskCornerInfo) {
            return null;
        }
        return (
            <View style={styles.taskCorner}>
                <Image src={task.taskCornerInfo.icon} style={styles.taskCornerIcon} />
                <Text style={styles.taskCornerText}>{task.taskCornerInfo.text}</Text>
            </View>
        );
    };
    useEffect(() => {
        return () => {
            clearTimeout(timer.current);
        };
    }, []);
    return (
        <View style={styles.container}>
            <Card
                title={title}
                desc={description}
                avatar={task.iconUrls?.[0]}
                buttonText={displayText}
                renderTitleSuffix={() => <Corner />}
                onPressButton={onPressButton}
                isDisabled={isTaskDisabled}
                id={task.taskId}
                showGuide={showGuide}
            />
            <View style={styles.attached}>
                {showExtra && (
                    <VideoTaskExtra
                        task={task}
                        format={isVideoTask ? formatSeconds : formatGift}
                        award={handleAward}
                    />
                )}
            </View>
        </View>
    );
};
