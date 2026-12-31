import React, { memo, useEffect } from 'react';
import {
    type EasingFunction,
    type StyleProp,
    StyleSheet,
    Text,
    type TextStyle,
    View,
} from 'react-native';
import { isHarmony } from '@/utils/is';
import { DigitStrip } from './component/Number';
import NumberRender from './component/NumberRender';
import { useAnimationQueue } from './hooks/useAnimationQueue';
import { DIGIT_STRIP_TEXT, useDigitStripLayout } from './hooks/useDigitStripLayout';
import { useNumberHeight } from './hooks/useNumberHeight';
import useStyles from './style';

export type AnimatedNumberProps = {
    /** 首次滚动的起点；不传时保留从 0 开始的默认行为。 */
    initialNumber?: number;
    /** 仅无动画阶段使用，按逐位轨道展示并保留前导零；不参与数值队列计算。 */
    staticNumberText?: string;
    animateToNumber: number; // 要翻滚的数字
    fontStyle: StyleProp<TextStyle>; // 数字样式
    numberHeight?: number;
    animationDuration?: number; // 动画完成时间, 默认为500ms
    isDecimal?: boolean; // 是否是小数, 默认为false
    showAnimation?: boolean; // 是否使用动效
    decimalNums?: number; // 保留几位小数，默认是2
    easing?: EasingFunction; // 动画函数
    duration?: number; // 动画持续时长
    gapDuration?: number; // 动画间隔时长
    onNumberShow?: () => void; // 数字展示的回调
    onAnimationEnd?: () => void; // 数字滚动动画结束的回调
    /** 首次渲染（0→n）是否跳过动画，默认 false */
    skipInitialAnimation?: boolean;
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
    renderNumber?: (number: number, index: number, style: StyleProp<TextStyle>) => React.ReactNode;
    /**
     * 数字高度未测量完成（height=0）时，用静态文本直接渲染数字而非空。
     * 仅 timer 冷启动等「首帧即可见且无测量缓存」的场景需要；
     * 默认 false（height=0 时渲染空，维持其它场景原有行为）。
     */
    plainTextOnHeightZero?: boolean;
};

// ─────────────────────────────────────────────
// 降级渲染（鸿蒙 / showAnimation=false）
// ─────────────────────────────────────────────

/** height 未测量完成时的静态文本格式化：与 DigitStrip 展示的数字保持一致 */
const formatStaticNumber = (num: number, isDecimal: boolean, decimalNums: number) =>
    isDecimal && decimalNums > 0 ? num.toFixed(decimalNums) : String(num);

/**
 * 将首次滚动起点对齐到目标轨道：整数低位对齐并向左补 0，小数按位对齐并向右补 0。
 * 这样 height=0 的静态帧与 NumberRender 挂载后的首帧完全一致。
 */
const formatRollingInitialFrame = (
    initialNumber: string,
    targetNumber: string,
    isNegative: boolean,
) => {
    const [initialLeft = '', initialRight = ''] = initialNumber.split('.');
    const [targetLeft = '', targetRight = ''] = targetNumber.split('.');
    const alignedLeft = initialLeft.slice(-targetLeft.length).padStart(targetLeft.length, '0');
    const alignedRight = initialRight.slice(0, targetRight.length).padEnd(targetRight.length, '0');
    const sign = isNegative ? '-' : '';

    return `${sign}${alignedLeft}${targetRight ? `.${alignedRight}` : ''}`;
};

type FallbackProps = {
    isDecimal: boolean;
    decimalNums: number;
    renderNumber?: AnimatedNumberProps['renderNumber'];
    fontStyle: StyleProp<TextStyle>;
    numberHeight?: number;
    height: number;
    animateToNumber: number;
    currentNumberLeftArr: number[];
    currentNumberRightArr: number[];
    plainTextOnHeightZero: boolean;
    staticNumberText?: string;
};

/** 保留前导零的逐位展示；未指定时原样使用队列数字，不改变缓存路径。 */
const getStaticDigits = (text: string | undefined, left: number[], right: number[]) => {
    if (text === undefined) return { leftDigits: left, rightDigits: right };
    const [integer = '', fraction = ''] = text.split('.');
    return {
        leftDigits: integer.split('').map(Number),
        rightDigits: fraction.split('').map(Number),
    };
};

/** 未测量首帧按字符横排，避免整段单行 Text 被现金卡片宽度截成省略号。 */
const UnmeasuredNumber = ({
    text,
    fontStyle,
}: {
    text: string;
    fontStyle: StyleProp<TextStyle>;
}) => {
    const styles = useStyles();
    return (
        <View style={[styles.flexDirectionRow, styles.unmeasuredNumberRow]}>
            {Array.from(text).map((character, index) => (
                <Text
                    key={index}
                    style={[styles.realText, fontStyle, styles.unmeasuredCharacter]}
                    numberOfLines={1}
                >
                    {character}
                </Text>
            ))}
        </View>
    );
};

const RenderFallback = ({
    isDecimal,
    decimalNums,
    renderNumber,
    fontStyle,
    numberHeight,
    height,
    animateToNumber,
    currentNumberLeftArr,
    currentNumberRightArr,
    plainTextOnHeightZero,
    staticNumberText,
}: FallbackProps) => {
    const styles = useStyles();
    const { leftDigits, rightDigits } = getStaticDigits(
        staticNumberText,
        currentNumberLeftArr,
        currentNumberRightArr,
    );
    if ((isDecimal && decimalNums > 0) || !renderNumber) {
        // 容器复活时复用数字滚动组件
        // height 未就绪时：按需降级为静态文本（timer 冷启动首帧无测量缓存场景），否则渲染空
        // （fakeText 测量后补上，缓存命中时首帧即有值）。
        if (!height) {
            if (plainTextOnHeightZero || staticNumberText !== undefined) {
                return (
                    <UnmeasuredNumber
                        fontStyle={fontStyle}
                        text={
                            staticNumberText ??
                            formatStaticNumber(animateToNumber, isDecimal, decimalNums)
                        }
                    />
                );
            }
            return null;
        }
        const { marginLeft, marginRight, marginTop, marginBottom, margin, ...textOnlyStyle } =
            StyleSheet.flatten(fontStyle) ?? {};
        const numberStyle: StyleProp<TextStyle> = [styles.realText, textOnlyStyle, { height }];
        const renderDigit = (digit: number, key: string) => (
            <View
                key={key}
                style={[
                    { height },
                    styles.overflowHidden,
                    { marginLeft, marginRight, marginTop, marginBottom, margin },
                ]}
            >
                <View style={{ transform: [{ translateY: -digit * height }] }}>
                    <DigitStrip
                        height={height}
                        numberStyle={numberStyle}
                        renderNumber={renderNumber}
                    />
                </View>
            </View>
        );
        return (
            <View style={[styles.flexDirectionRow, { height: numberHeight }]}>
                {animateToNumber < 0 && (
                    <Text style={[fontStyle, { height: numberHeight }]}>-</Text>
                )}
                {leftDigits.map((num, index) => renderDigit(num, `left-${index}`))}
                {isDecimal && decimalNums > 0 && (
                    <>
                        <Text style={[styles.realText, fontStyle, { height, lineHeight: height }]}>
                            .
                        </Text>
                        {rightDigits.map((num, index) => renderDigit(num, `right-${index}`))}
                    </>
                )}
            </View>
        );
    }

    return (
        <View style={[styles.flexDirectionRow, { height: numberHeight }]}>
            {animateToNumber < 0 && <Text style={[fontStyle, { height: numberHeight }]}>-</Text>}
            {leftDigits.map((num, index) => (
                <View key={`left-${index}`} style={{ height: numberHeight }}>
                    {renderNumber(num, index, fontStyle)}
                </View>
            ))}
        </View>
    );
};

// ─────────────────────────────────────────────
// AnimatedNumber
// ─────────────────────────────────────────────

/** 只有默认渲染路径（非鸿蒙、开动画、无自定义渲染/gap）才走逐行测量。 */
const canMeasureDigitStrip = (
    isHarmonyPlatform: boolean,
    showAnimation: boolean,
    renderNumber: AnimatedNumberProps['renderNumber'],
    customGap: AnimatedNumberProps['customGap'],
    fixedGap: number | undefined,
) => !isHarmonyPlatform && showAnimation && !renderNumber && !customGap && fixedGap === undefined;

/** 高度未就绪或逐行偏移未就绪时，按需用静态文本兜底，避免数字短暂消失。 */
const shouldShowPlaceholder = (
    height: number,
    needsMeasurement: boolean,
    plainTextOnHeightZero: boolean,
) => (!height || needsMeasurement) && plainTextOnHeightZero;

const AnimatedNumberBase: React.FC<AnimatedNumberProps> = ({
    animateToNumber,
    initialNumber,
    staticNumberText,
    fontStyle,
    isDecimal = false,
    decimalNums = 2,
    numberHeight,
    duration = 1200,
    gapDuration = 200,
    showAnimation = true,
    skipInitialAnimation = false,
    onNumberShow = () => {},
    onAnimationEnd,
    customGap,
    fixedGap,
    renderNumber,
    plainTextOnHeightZero = false,
}) => {
    const {
        realNumber,
        currentNumberLeftArr,
        currentNumberRightArr,
        firstChangeIndex,
        onAnimationsReady_left,
        onAnimationsReady_right,
    } = useAnimationQueue({
        animateToNumber,
        isDecimal,
        decimalNums,
        gapDuration,
        onAnimationEnd,
        skipInitialAnimation,
    });
    const styles = useStyles();

    const { height, showFake, fakeTextRef, onFakeLayout } = useNumberHeight({
        fontStyle,
        numberHeight,
        hasCustomRender: !!renderNumber,
        onNumberShow,
    });
    const measuredStripEnabled = canMeasureDigitStrip(
        isHarmony,
        showAnimation,
        renderNumber,
        customGap,
        fixedGap,
    );
    // needsMeasurement 期间只挂隐藏的测量副本，不挂载 NumberRender：
    // 保证 lineOffsets 在 Number 挂载前结算，避免动画进行中被新偏移打断。
    const { measurementStyle, measurementKey, onTextLayout, needsMeasurement, lineOffsets } =
        useDigitStripLayout(fontStyle, height, measuredStripEnabled);

    // 鸿蒙/无动画模式下，立即触发 onAnimationEnd
    useEffect(() => {
        if ((isHarmony || !showAnimation) && onAnimationEnd) {
            const timer = setTimeout(onAnimationEnd, 0);
            return () => clearTimeout(timer);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showAnimation, onAnimationEnd]);

    // 鸿蒙/无动画：降级为纯文本，跳过滚动动效
    // fakeText 保留以触发 onFakeLayout → setMeasuredHeight → onNumberShow，
    // 确保领现金按钮 / ButtonRender 能在鸿蒙上正常展示。
    if (isHarmony || !showAnimation) {
        return (
            <>
                <RenderFallback
                    fontStyle={fontStyle}
                    numberHeight={numberHeight}
                    height={height}
                    animateToNumber={animateToNumber}
                    currentNumberLeftArr={currentNumberLeftArr}
                    currentNumberRightArr={currentNumberRightArr}
                    isDecimal={isDecimal}
                    decimalNums={decimalNums}
                    plainTextOnHeightZero={plainTextOnHeightZero}
                    staticNumberText={!showAnimation ? staticNumberText : undefined}
                />
                {showFake ? (
                    <Text
                        ref={fakeTextRef as React.RefObject<Text>}
                        style={[fontStyle, styles.fakeText]}
                        onLayout={onFakeLayout}
                        numberOfLines={1}
                    >
                        0123456789
                    </Text>
                ) : null}
            </>
        );
    }

    const formattedInitialNumber =
        initialNumber === undefined
            ? undefined
            : formatStaticNumber(Math.abs(initialNumber), isDecimal, decimalNums);
    const rollingInitialFrame = formatRollingInitialFrame(
        formattedInitialNumber ?? formatStaticNumber(0, isDecimal, decimalNums),
        realNumber,
        animateToNumber < 0,
    );
    const sharedNumberRenderProps = {
        fontStyle,
        numberHeight: height,
        duration,
        animateToNumber: realNumber,
        initialNumber: formattedInitialNumber,
        firstChangeIndex,
        customGap,
        fixedGap,
        renderNumber,
        // 缺省表示用「行下标 × 单行高度」兜底，Number 内部会走逐格路径。
        lineOffsets,
    };

    return (
        <>
            {height && !needsMeasurement ? (
                <View style={[styles.flexDirectionRow, { height: numberHeight }]}>
                    {animateToNumber < 0 && (
                        <Text style={[fontStyle, { height: numberHeight }]}>-</Text>
                    )}
                    <NumberRender
                        {...sharedNumberRenderProps}
                        isPre
                        numberArr={currentNumberLeftArr}
                        anotherNumberArr={currentNumberRightArr}
                        onAnimationsReady={onAnimationsReady_left}
                    />
                    {isDecimal && decimalNums > 0 && (
                        <>
                            <Text
                                style={[styles.realText, fontStyle, { height, lineHeight: height }]}
                            >
                                .
                            </Text>
                            <NumberRender
                                {...sharedNumberRenderProps}
                                isPre={false}
                                numberArr={currentNumberRightArr}
                                anotherNumberArr={currentNumberLeftArr}
                                onAnimationsReady={onAnimationsReady_right}
                            />
                        </>
                    )}
                </View>
            ) : shouldShowPlaceholder(height, needsMeasurement, plainTextOnHeightZero) ? (
                <UnmeasuredNumber fontStyle={fontStyle} text={rollingInitialFrame} />
            ) : null}
            {needsMeasurement ? (
                // 30 行隐藏文本，只用于测量：onTextLayout 会一次性给出这 30 行的位置。
                // 唯一子节点必须写成一整段字符串。react-revival 只识别这种
                // 「onTextLayout + 单个字符串子节点」的 Text，并在容器复活时把它重挂一次，
                // 让原生重新排版、重新触发 onTextLayout；拆成多个子节点就不会重挂了。
                <Text
                    key={measurementKey}
                    style={[styles.realText, measurementStyle, styles.fakeText]}
                    onTextLayout={onTextLayout}
                >
                    {DIGIT_STRIP_TEXT}
                </Text>
            ) : null}
            {showFake ? (
                <Text
                    ref={fakeTextRef as React.RefObject<Text>}
                    style={[fontStyle, styles.fakeText]}
                    onLayout={onFakeLayout}
                    numberOfLines={1}
                >
                    0123456789
                </Text>
            ) : null}
        </>
    );
};

export const AnimatedNumber = memo(AnimatedNumberBase);
