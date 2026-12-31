import React, { type FC, memo, useCallback, useEffect, useMemo, useRef } from 'react';
import { Animated, type StyleProp, StyleSheet, Text, type TextStyle, View } from 'react-native';
import { usePrevious } from '@/hooks/usePrevious';
import { DIGIT_STRIP_LINE_COUNT, DIGIT_STRIP_TEXT } from '../hooks/useDigitStripLayout';
import useStyles from '../style';

const NUMBERS = Array(DIGIT_STRIP_LINE_COUNT)
    .fill(0)
    .map((_, i) => (i > 9 ? (i > 19 ? i - 20 : i - 10) : i));
// 30 行数字带要从首行开始排，避免 iOS 文本容器按中心对齐裁掉上下行。
const MEASURED_TEXT_STYLE: TextStyle = { textAlignVertical: 'top' };

type RenderNumber = (number: number, index: number, style: StyleProp<TextStyle>) => React.ReactNode;

type NumberProps = {
    /**
     * 30 行数字带的逐行位移（第 i 行数字在数字带内的 y 偏移）。
     * 由调用方逐行测量后传入；缺省时退回「行下标 × height」的逐格路径。
     * 该值只在 Number 挂载时用于初始化 translateY，父组件会等测量结算后再挂载，
     * 因此不要期望它在一个已挂载实例的生命周期内变化，否则会打断进行中的动画。
     */
    lineOffsets?: number[];
    fontStyle: StyleProp<TextStyle>;
    height: number;
    slotIndex: number;
    realIndex: number;
    targetNumber: number;
    /** 仅首次挂载使用的数字起点；传入时首次所有位均滚动，包括同值。 */
    initialDigit?: number;
    duration?: number;
    animateToNumber: string;
    onAnimationReady: (
        slotIndex: number,
        animation: Animated.CompositeAnimation,
        cb: () => void,
    ) => void;
    /**
     * 从最高位向右第一个发生变化的全局下标，该位及右侧才触发滚动，左侧高位静态展示
     */
    firstChangeIndex?: number;
    /**
     * 自定义 gap 计算函数
     * @param preNumber 之前的数字
     * @param targetNumber 目标数字
     * @returns gap 值
     */
    customGap?: (preNumber: number, targetNumber: number) => number;
    /**
     * 固定的 gap 值，优先级高于 customGap
     */
    fixedGap?: number;
    /**
     * 自定义数字渲染函数
     * @param number 要渲染的数字
     * @param index 数字在数组中的索引
     * @param style 样式
     * @returns React Node
     */
    renderNumber?: RenderNumber;
};

type DigitStripProps = {
    height: number;
    numberStyle: StyleProp<TextStyle>;
    renderNumber?: RenderNumber;
};

const areTextStylesEqual = (
    previousStyle: StyleProp<TextStyle>,
    nextStyle: StyleProp<TextStyle>,
) => {
    if (previousStyle === nextStyle) {
        return true;
    }

    const previousFlatStyle = StyleSheet.flatten(previousStyle) ?? {};
    const nextFlatStyle = StyleSheet.flatten(nextStyle) ?? {};
    const previousKeys = Object.keys(previousFlatStyle) as (keyof TextStyle)[];

    return (
        previousKeys.length === Object.keys(nextFlatStyle).length &&
        previousKeys.every(
            key =>
                Object.prototype.hasOwnProperty.call(nextFlatStyle, key) &&
                Object.is(previousFlatStyle[key], nextFlatStyle[key]),
        )
    );
};

const areDigitStripPropsEqual = (previous: DigitStripProps, next: DigitStripProps) =>
    previous.height === next.height &&
    previous.renderNumber === next.renderNumber &&
    areTextStylesEqual(previous.numberStyle, next.numberStyle);

// 容器复活时复用该组件，防止闪烁
export const DigitStrip = memo(({ height, numberStyle, renderNumber }: DigitStripProps) => {
    // 每位数字一个等高格子：多行 Text 的原生行距会逐行取整，累计后与 translateY 的步长错开，
    // 表现为滚到后面的数字整体上/下漂。这里把「格子高度」和「行高」都锁定成同一个 height。
    const digitStyle: StyleProp<TextStyle> = [numberStyle, { height, lineHeight: height }];
    return (
        <>
            {NUMBERS.map((num, idx) => (
                <View key={`${num}-${idx}`} style={{ height }}>
                    {renderNumber ? (
                        renderNumber(num, idx, numberStyle)
                    ) : (
                        <Text style={digitStyle} numberOfLines={1}>
                            {num}
                        </Text>
                    )}
                </View>
            ))}
        </>
    );
}, areDigitStripPropsEqual);

DigitStrip.displayName = 'DigitStrip';

const NumberBase: FC<NumberProps> = props => {
    const styles = useStyles();
    const {
        fontStyle,
        height,
        slotIndex,
        targetNumber,
        initialDigit,
        duration = 1200,
        animateToNumber,
        realIndex,
        firstChangeIndex = 0,
        customGap,
        fixedGap,
        renderNumber,
        onAnimationReady,
        lineOffsets,
    } = props;
    const preTargetNumber = usePrevious<number>(targetNumber, false);
    const preAnimateToNumber = usePrevious<string>(animateToNumber, false);
    const preHeight = usePrevious<number>(height, false);
    // 初始位可能不是 0（如 initialNumber），必须按实测偏移对齐，不能直接乘行高。
    const translateY = useRef(
        new Animated.Value(-(lineOffsets?.[initialDigit ?? 0] ?? (initialDigit ?? 0) * height)),
    ).current;
    const isSeededInitialAnimation = preAnimateToNumber === undefined && initialDigit !== undefined;
    const previousDigit = preTargetNumber ?? initialDigit;
    // 首次渲染且未传 initialDigit 时 previousDigit 为 undefined，自定义 gap 不应收到它。
    const previousNumber = previousDigit ?? 0;
    const gap = useMemo(() => {
        // 如果设置了固定 gap，直接返回
        if (fixedGap !== undefined) {
            return fixedGap;
        }

        // 如果设置了自定义 gap 函数，使用自定义逻辑
        if (customGap) {
            return customGap(previousNumber, targetNumber);
        }

        // 默认逻辑
        return 10 - previousNumber + targetNumber < 9 ? 20 : 10;
    }, [previousNumber, targetNumber, customGap, fixedGap]);

    const animation = useCallback(() => {
        // 整体数字未变化或高度未变化 → 无需动画
        // realIndex < firstChangeIndex → 该位在第一个变化位的左侧（高位），静态展示
        const dontNeedAnimation =
            !isSeededInitialAnimation &&
            ((preAnimateToNumber === animateToNumber && preHeight === height) ||
                realIndex < firstChangeIndex);

        if (dontNeedAnimation) {
            return null;
        }

        const _animation = Animated.timing(translateY, {
            toValue: -(lineOffsets?.[gap + targetNumber] ?? (gap + targetNumber) * height),
            duration,
            useNativeDriver: true,
        });
        return _animation;
    }, [
        preAnimateToNumber,
        animateToNumber,
        preHeight,
        translateY,
        gap,
        targetNumber,
        height,
        duration,
        realIndex,
        firstChangeIndex,
        isSeededInitialAnimation,
        lineOffsets,
    ]);

    useEffect(() => {
        const _animation = animation();
        const cb = () => {
            translateY.setValue(-(lineOffsets?.[targetNumber] ?? targetNumber * height));
        };
        // 无动画时立即 snap 到目标位置，避免 translateY 停在旧位置导致下次出现错位动效
        if (!_animation) {
            cb();
        }
        onAnimationReady(slotIndex, _animation as Animated.CompositeAnimation, cb);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [animateToNumber, height, lineOffsets]);

    const { textOnlyStyle, containerMargin } = useMemo(() => {
        const flatFont = StyleSheet.flatten(fontStyle);
        const { marginLeft, marginRight, marginTop, marginBottom, margin, ...textStyle } =
            flatFont ?? {};
        return {
            textOnlyStyle: textStyle,
            containerMargin: { marginLeft, marginRight, marginTop, marginBottom, margin },
        };
    }, [fontStyle]);
    const numberStyle = useMemo<StyleProp<TextStyle>>(
        () => [styles.realText, textOnlyStyle, { height }],
        [height, styles.realText, textOnlyStyle],
    );
    // 数字带必须显式撑满 30 行：调用点样式里的单行 height 会被 Text 继承，
    // iOS 文本容器按该高度建框后只绘制首行，translateY 滚到后面的数字就整体消失。
    const stripHeight = useMemo(() => {
        if (!lineOffsets?.length) return height * NUMBERS.length;
        return Math.ceil(Math.max(...lineOffsets.map(offset => offset + height)));
    }, [height, lineOffsets]);

    return (
        <View style={[{ height }, styles.overflowHidden, containerMargin]}>
            <Animated.View style={{ height: stripHeight, transform: [{ translateY }] }}>
                {lineOffsets ? (
                    <Text
                        style={[
                            numberStyle,
                            MEASURED_TEXT_STYLE,
                            { height: stripHeight, lineHeight: height },
                        ]}
                    >
                        {DIGIT_STRIP_TEXT}
                    </Text>
                ) : (
                    <DigitStrip
                        height={height}
                        numberStyle={numberStyle}
                        renderNumber={renderNumber}
                    />
                )}
            </Animated.View>
        </View>
    );
};

export const Number = memo(NumberBase);
Number.displayName = 'Number';
