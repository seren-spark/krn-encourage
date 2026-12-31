import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { PixelRatio, type StyleProp, StyleSheet, type TextStyle } from 'react-native';
import { getCurrentPageVisible } from '@/pages/Encourage/container/lifecycle/pageVisibility';

export const DIGIT_STRIP_LINE_COUNT = 30;
export const DIGIT_STRIP_TEXT = Array.from(
    { length: DIGIT_STRIP_LINE_COUNT },
    (_, index) => index % 10,
).join('\n');

type TextLine = { y: number; height: number; text: string };
/** offsets 缺省表示测量窗口已结束但没拿到有效逐行数据，调用方退回行高兜底。 */
type LayoutState = { layoutKey: string; offsets?: number[] };

/**
 * 数字带逐行偏移的模块级缓存。
 *
 * 缓存键与测量键一致（样式 + 行高 + 像素比），因此字体/行高变化不会命中旧值。
 * 容器复活与同 JS 上下文内的重挂可以直接复用，避免每次重新等 onTextLayout；
 * 真冷启是新 JS 上下文，仍会重新测量一次。
 */
const measuredOffsetsCache = new Map<string, number[]>();

const MEASUREMENT_TIMEOUT = 500;

/** 测量副本只保留字形度量，调用点样式里的布局属性必须抹掉。 */
const CALL_SITE_LAYOUT_STYLE_KEYS = [
    'margin',
    'marginLeft',
    'marginRight',
    'marginTop',
    'marginBottom',
    'opacity',
    'position',
    'left',
    'right',
    'top',
    'bottom',
    'zIndex',
] as const;

/** 未拿到实测偏移时的兜底：严格按行高步进，等价于不做偏移补偿。 */
const getFallbackOffsets = (height: number) =>
    Array.from({ length: DIGIT_STRIP_LINE_COUNT }, (_, index) => index * height);

/**
 * 把 onTextLayout 的行盒换算成数字带偏移：
 * 视口高为 height，要让每行居中落在视口内，偏移 = 行顶 + (行高 - 视口高) / 2。
 */
export function getDigitLineOffsets(lines: TextLine[], height: number) {
    if (
        !Array.isArray(lines) ||
        lines.length !== DIGIT_STRIP_LINE_COUNT ||
        lines.some(
            (line, index) =>
                typeof line.text !== 'string' ||
                line.text.trim() !== String(index % 10) ||
                !Number.isFinite(line.y) ||
                !Number.isFinite(line.height) ||
                line.height <= 0 ||
                (index > 0 && line.y <= lines[index - 1].y),
        )
    ) {
        return undefined;
    }
    return lines.map(line => line.y + (line.height - height) / 2);
}

/**
 * 测量 30 行数字带的逐行位移。
 *
 * - measurementStyle / measurementKey / onTextLayout 供调用方渲染「隐藏测量副本」；
 * - needsMeasurement 为 true 时不要挂载实际数字，等偏移结算后再挂，避免中途改偏移；
 * - lineOffsets 已含兜底：测量中返回 undefined，结算后返回实测值或行高步进值。
 */
export function useDigitStripLayout(
    fontStyle: StyleProp<TextStyle>,
    height: number,
    enabled: boolean,
) {
    const measurementStyle = useMemo(() => {
        const textStyle = { ...StyleSheet.flatten(fontStyle) };
        // 测量副本只能贡献字形度量：调用点样式可能带 opacity / position（如 assetCard 的
        // `styles.show` 是 opacity:1 + relative），残留下来会覆盖 fakeText 的隐藏样式，
        // 让这 30 行文本直接绘制并参与布局。
        CALL_SITE_LAYOUT_STYLE_KEYS.forEach(property => delete textStyle[property]);
        return {
            ...textStyle,
            height: undefined,
            lineHeight: height,
            textAlignVertical: 'top' as const,
        };
    }, [fontStyle, height]);
    const layoutKey = JSON.stringify([
        measurementStyle,
        PixelRatio.get(),
        PixelRatio.getFontScale(),
    ]);
    const [layout, setLayout] = useState<LayoutState | undefined>(() => {
        const cached = measuredOffsetsCache.get(layoutKey);
        return cached ? { layoutKey, offsets: cached } : undefined;
    });
    const measurable = enabled && height > 0;
    // settled 表示当前 layoutKey 已结算（实测或超时）；offsets 为空时才会挂测量副本。
    // 每次渲染都读缓存：高度从 0 变到实测值、字体切换等 key 变化后也能直接命中。
    const settled = layout?.layoutKey === layoutKey;
    const offsets = (settled ? layout.offsets : undefined) ?? measuredOffsetsCache.get(layoutKey);
    const needsMeasurement = measurable && !settled && !offsets;
    const fallbackOffsets = useMemo(
        () => (measurable ? getFallbackOffsets(height) : undefined),
        [measurable, height],
    );

    useLayoutEffect(() => {
        if (!needsMeasurement) return;
        let timer: ReturnType<typeof setTimeout>;
        const scheduleSettle = () => {
            timer = setTimeout(() => {
                // 预渲染实例不可见时排版可能尚未发生，此时不落兜底结论，
                // 按 500ms 轮询到页面可见再结算，避免整页缓存帧永久退回未补偿路径。
                if (!getCurrentPageVisible()) {
                    scheduleSettle();
                    return;
                }
                setLayout(current => (current?.layoutKey === layoutKey ? current : { layoutKey }));
            }, MEASUREMENT_TIMEOUT);
        };
        scheduleSettle();
        return () => clearTimeout(timer);
    }, [height, layoutKey, needsMeasurement]);

    const onTextLayout = useCallback(
        (event: { nativeEvent: { lines: TextLine[] } }) => {
            const nextOffsets = getDigitLineOffsets(event.nativeEvent.lines, height);
            if (!nextOffsets) return;
            measuredOffsetsCache.set(layoutKey, nextOffsets);
            setLayout(current =>
                current?.layoutKey === layoutKey ? current : { layoutKey, offsets: nextOffsets },
            );
        },
        [height, layoutKey],
    );

    // 测量结算前返回 undefined，调用方即使漏看 needsMeasurement 也只会走逐格兜底，
    // 不会先按兜底偏移挂载、结算后再改偏移打断动画。
    const lineOffsets = measurable && !needsMeasurement ? offsets ?? fallbackOffsets : undefined;

    return {
        measurementStyle,
        measurementKey: layoutKey,
        onTextLayout,
        needsMeasurement,
        lineOffsets,
    };
}
