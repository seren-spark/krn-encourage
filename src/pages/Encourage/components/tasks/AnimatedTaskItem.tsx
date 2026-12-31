import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, type LayoutChangeEvent, TouchableOpacity } from 'react-native';
import { useScreenSize } from '@mfe/plus-style';
import {
    type UnionMatrixDailyTask,
    type UnionMatrixEasyTask,
} from '@/components/taskList/types/task';
import { ActionName, useRadarLogger } from '@/utils/useRadarLogger';
import useLogin from '../../hooks/useLogin';
import { useLoginStore } from '../../store/login';
import { useAnimatedTaskItemStyles } from './styles';
import { UnionMatrixTaskItem } from './taskItem';

interface IProps {
    task: UnionMatrixDailyTask;
    index: number;
    onPress: (e: UnionMatrixDailyTask | UnionMatrixEasyTask) => void;
    listLength: number;
    onRemove: (task: UnionMatrixDailyTask, removePrevStep: string) => void;
    leaving: boolean;
    refreshSingleTaskAfterCountDown?: (task: UnionMatrixDailyTask) => void;
    /** 供 FlatList onViewableItemsChanged 收集可见性 key */
    visibilityKey?: string;
}
const AnimatedTaskItemBase = ({
    task,
    index,
    listLength,
    onRemove,
    leaving,
    refreshSingleTaskAfterCountDown,
    visibilityKey,
}: IProps) => {
    const { taskStep } = useRadarLogger();
    const isLoggedIn = useLoginStore(state => state.isLoggedIn);
    const { login, enableHalfScreenLogin } = useLogin();
    const screenSize = useScreenSize();
    const [isLeaveAnimating, setIsLeaveAnimating] = useState(false);
    const hasStartedLeaveAnimationRef = useRef(false);
    const hasRemovedRef = useRef(false);
    const removeFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // 1. 为每个动画属性创建 Animated.Value
    const scaleX = useRef(new Animated.Value(1)).current;
    const scaleY = useRef(new Animated.Value(1)).current;
    const opacity = useRef(new Animated.Value(1)).current;
    const translateX = useRef(new Animated.Value(0)).current;
    const [measuredHeight, setMeasuredHeight] = useState(0);
    const height = useRef(new Animated.Value(0)).current;
    const preScreenSize = useRef(screenSize(414));
    const prevTaskExtra = useRef(
        `${task.taskAreaStyleIdentity ?? ''}+${task.extParams?.taskMaterialType ?? ''}`,
    );

    const clearRemoveFallbackTimer = useCallback(() => {
        if (removeFallbackTimerRef.current) {
            clearTimeout(removeFallbackTimerRef.current);
            removeFallbackTimerRef.current = null;
        }
    }, []);

    const finalizeRemove = useCallback(
        (extraInfo: { taskId: number; taskTitle: string; index: number }, removeType: string) => {
            if (hasRemovedRef.current) {
                return;
            }
            hasRemovedRef.current = true;
            clearRemoveFallbackTimer();
            const leaveEndStepName =
                removeType === 'timeout_fallback'
                    ? 'animated_task_item_leave_fallback_remove'
                    : 'animated_task_item_leave_end';
            taskStep({
                task_name: ActionName.TASK_ITEM_REMOVE,
                step_name: leaveEndStepName,
                prev_step: 'animated_task_item_leave_start',
                state: '1',
                extra_info: {
                    ...extraInfo,
                    removeType,
                },
            });
            // 理论上 onRemove 后组件会被移除；若未移除，这里复位避免长期不可点
            setIsLeaveAnimating(false);
            hasStartedLeaveAnimationRef.current = false;
            onRemove(task, leaveEndStepName);
        },
        [clearRemoveFallbackTimer, onRemove, task, taskStep],
    );

    // 只在首次测量或容器宽度变化时设置 Animated.Value
    const onLayout = (e: LayoutChangeEvent) => {
        /** 如果下挂类型发生变化，则重新测量高度 */
        const currentTaskExtra = `${task.taskAreaStyleIdentity ?? ''}+${task.extParams?.taskMaterialType ?? ''}`;
        const hasTaskExtraChanged = prevTaskExtra.current !== currentTaskExtra;
        prevTaskExtra.current = currentTaskExtra;

        // 如果下挂高度发生变化，则重新测量高度
        const h = e.nativeEvent.layout.height;

        if (
            measuredHeight === 0 ||
            preScreenSize.current !== screenSize(414) ||
            hasTaskExtraChanged ||
            h !== measuredHeight
        ) {
            setMeasuredHeight(h);
            height.setValue(h);
            preScreenSize.current = screenSize(414);
        }
    };
    // 动画触发函数
    const triggerLeaveAnimation = useCallback(() => {
        if (hasStartedLeaveAnimationRef.current) {
            return;
        }
        hasStartedLeaveAnimationRef.current = true;
        setIsLeaveAnimating(true);
        const extraInfo = {
            taskId: task.taskId,
            taskTitle: task.title,
            index,
        };
        taskStep({
            task_name: ActionName.TASK_ITEM_REMOVE,
            step_name: 'animated_task_item_leave_start',
            prev_step: 'task_item_leaving',
            state: '1',
            extra_info: extraInfo,
        });
        clearRemoveFallbackTimer();
        // 1500ms 仍未回调则执行兜底移除
        removeFallbackTimerRef.current = setTimeout(() => {
            finalizeRemove(extraInfo, 'timeout_fallback');
        }, 1500);
        // -- Zoom 动画 (分为 X 和 Y 轴) --
        const zoomAnim = Animated.parallel([
            Animated.sequence([
                Animated.timing(scaleX, {
                    toValue: 1.1,
                    duration: 167,
                    easing: Easing.bezier(0.18, 0, 0.38, 1),
                    useNativeDriver: true,
                }),
                Animated.timing(scaleX, {
                    toValue: 0.8,
                    duration: 266, // 433ms - 167ms
                    easing: Easing.bezier(0.6, 0, 0.67, 1),
                    useNativeDriver: true,
                }),
            ]),
            Animated.sequence([
                Animated.timing(scaleY, {
                    toValue: 1.1,
                    duration: 167,
                    easing: Easing.bezier(0.18, 0, 0.38, 1),
                    useNativeDriver: true,
                }),
                Animated.timing(scaleY, {
                    toValue: 0.65,
                    duration: 266, // 433ms - 167ms
                    easing: Easing.bezier(0.6, 0, 0.67, 1),
                    useNativeDriver: true,
                }),
            ]),
        ]);

        // --  高度动画 --
        const heightAnim = Animated.sequence([
            Animated.delay(267),
            Animated.timing(height, {
                toValue: 0,
                duration: 300,
                easing: Easing.linear,
                useNativeDriver: false,
            }),
        ]);

        // -- Disappear (Opacity) 动画 --
        const disappearAnim = Animated.sequence([
            Animated.delay(267),
            Animated.timing(opacity, {
                toValue: 0,
                duration: 148,
                easing: Easing.bezier(0.33, 0, 0.67, 1),
                useNativeDriver: true,
            }),
        ]);

        // -- Leave (TranslateX) 动画 --
        const leaveAnimX = Animated.sequence([
            Animated.delay(267),
            Animated.timing(translateX, {
                toValue: -600,
                duration: 233,
                easing: Easing.bezier(0.54, 0, 0.2, 1),
                useNativeDriver: true,
            }),
        ]);

        Animated.parallel([zoomAnim, leaveAnimX, disappearAnim, heightAnim]).start(
            ({ finished }) => {
                finalizeRemove(extraInfo, finished ? 'animation_end' : 'animation_cancelled');
            },
        );
    }, [
        clearRemoveFallbackTimer,
        finalizeRemove,
        height,
        index,
        opacity,
        scaleX,
        scaleY,
        task,
        taskStep,
        translateX,
    ]);

    useEffect(() => {
        if (leaving) {
            triggerLeaveAnimation();
        }
    }, [leaving, triggerLeaveAnimation]);

    // 当 leaving 结束时复位状态，避免下一次判定无法触发动画或误禁点
    useEffect(() => {
        if (!leaving) {
            setIsLeaveAnimating(false);
            hasStartedLeaveAnimationRef.current = false;
            hasRemovedRef.current = false;
            clearRemoveFallbackTimer();
        }
    }, [clearRemoveFallbackTimer, leaving]);

    useEffect(() => {
        return () => {
            clearRemoveFallbackTimer();
        };
    }, [clearRemoveFallbackTimer]);

    const styles = useAnimatedTaskItemStyles();

    return (
        <TouchableOpacity
            activeOpacity={1}
            style={index === 0 && styles.firstItem}
            accessible={false}
        >
            <Animated.View
                style={{
                    height: measuredHeight > 0 ? height : undefined,
                    overflow: 'hidden',
                }}
            >
                <Animated.View
                    style={{
                        opacity,
                        transform: [{ scaleX }, { scaleY }, { translateX }],
                    }}
                    onLayout={onLayout}
                >
                    <UnionMatrixTaskItem
                        index={index}
                        isLast={index === listLength - 1}
                        task={task}
                        isLoggedIn={isLoggedIn}
                        login={login}
                        enableHalfScreenLogin={enableHalfScreenLogin}
                        refreshTask={refreshSingleTaskAfterCountDown}
                        disableInteraction={leaving || isLeaveAnimating}
                        visibilityKey={visibilityKey}
                    />
                </Animated.View>
            </Animated.View>
        </TouchableOpacity>
    );
};
export const AnimatedTaskItem = memo(AnimatedTaskItemBase);
