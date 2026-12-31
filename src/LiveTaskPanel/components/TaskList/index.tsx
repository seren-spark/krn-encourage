import React, { useEffect } from 'react';
import { Text, TouchableWithoutFeedback, View } from 'react-native';
import { useLog } from '@/LiveTaskPanel/hooks/useLog';
import { useGuide } from '@/components/@pet/krn-adapt.guide-directive';
import Image from '@/components/@pet/krn-adapt.image';
import { throttle } from '@/utils/baseUtils';
import { invokeBridge } from '@/utils/invokeBridge';
import { useOpenLiveFloatWindow } from '../../hooks/useOpenLiveFloatWindow';
import { type IDailyTaskInfo } from '../../type';
import { TaskItem } from '../TaskItem';
import { useStyles } from './styles';

interface IProps {
    data: IDailyTaskInfo;
}
export const TaskList = (props: IProps) => {
    const { data } = props;
    const { taskInfo, title, cornerButton } = data ?? {};
    const styles = useStyles();
    const { openLiveFloatWindow } = useOpenLiveFloatWindow();
    const { earnMoreEarningLog } = useLog();
    // 跳转到赚钱页
    const handleCoinPress = throttle(() => {
        openLiveFloatWindow();
        invokeBridge('platform.loadUri', {
            url: cornerButton?.linkUrl,
        });
        earnMoreEarningLog();
    }, 500);

    const { startGuide } = useGuide();
    useEffect(() => {
        /** 开启任务列表新手引导 */
        startGuide();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.dailyLife}>{title}</Text>
                {data?.cornerButton ? (
                    <TouchableWithoutFeedback onPress={handleCoinPress}>
                        <View style={styles.right}>
                            <Text style={styles.earn}>{cornerButton?.text}</Text>
                            <Image
                                src={require('../../assets/arrow_right_grey.png')}
                                style={styles.arrow}
                            />
                        </View>
                    </TouchableWithoutFeedback>
                ) : null}
            </View>
            <View>
                {taskInfo?.map((task, index) => (
                    <View key={task.taskId}>
                        <TaskItem task={task} index={index} />
                        {index === taskInfo.length - 1 ? null : <View style={styles.divider} />}
                    </View>
                ))}
            </View>
        </View>
    );
};
