/* eslint-disable react-hooks/exhaustive-deps, import/no-namespace, import/no-named-as-default-member */
import * as React from 'react';
import { type DependencyList, type MutableRefObject, type Ref } from 'react';

import {
    ReviveContext,
    type ReviveContextValue,
    type ReviveController,
    type ReviveRefEntry,
    isTeardown,
} from './epoch';

/**
 * 复活感知版 React。
 *
 * babel 的 resolvePath 把业务代码里的 `from 'react'` 改写到这里（src/popup 与
 * container/revival/react 自身除外），因此必须与原版 `react` 的导出面保持一致：
 * 命名导入一律原样重导出，只替换需要「重挂语义」的 hooks。
 *
 * 复活语义对齐真卸载 + 真重建，靠两阶段提交实现（详见 ./epoch）：拆解代只跑 cleanup，
 * Provider 复位 ref，挂载代再跑 create。
 *
 * - useEffect / useLayoutEffect / useImperativeHandle：依赖数组末尾追加代际；
 * - useRef：仅在 Provider 子树内登记复位动作，只复位标量守卫与创建时为空的容器；
 * - useState：原样透传，组件实例保留时状态自然留存，setter 不附加代际守卫；
 * - useReviveState：显式选择复活时重新求初值，原版 `react` 没有这个导出，
 *   使用方必须按路径从 `@/pages/Encourage/container/revival/react/shim` 引入，不要写进 `from 'react'` 的导入列表；
 * - useMemo / useCallback / useReducer / useContext / useDebugValue：原样透传，reducer 状态由 store 复位承接。
 *
 * 透传 API 的 deps 由调用方决定，本文件内的 hooks 规则检查不适用。
 */

// ─── 原样透传：非 hook API 与不需要改写的 hook ───
export {
    Children,
    Component,
    Fragment,
    Profiler,
    PureComponent,
    StrictMode,
    Suspense,
    cloneElement,
    createContext,
    createFactory,
    createRef,
    forwardRef,
    isValidElement,
    lazy,
    memo,
    useCallback,
    useContext,
    useDebugValue,
    useMemo,
    useReducer,
    useState,
    version,
} from 'react';

const useReviveContextValue = (): ReviveContextValue => React.useContext(ReviveContext);

/**
 * 复活时重挂「纯文本测量节点」，让原生重新排版并重发 onTextLayout。
 *
 * 复活不重建原生视图，排版输入没变时原生认为「没有变化」、onTextLayout 不再回调，
 * measuredWidth 会永停在初值（看视频大卡标题消失即此因）。判据收紧到「带
 * onTextLayout 且唯一子节点是字符串」：这类节点只负责测量，重挂不携带子树，
 * 也就不重建图片/动画/滚动位置；容器型 onLayout 不在此列。
 *
 * key 用「已完成复活次数」而非代际：一次复活经历 N+1、N+2 两代，用代际会重挂两次。
 * createElement 拿不到 context，故包一层 anchor 组件读本实例的计数；
 * 已有的 ref 不经过包装层（函数组件会吞掉 ref），回退到原生 createElement。
 */
interface ReviveMeasureAnchorProps {
    type: Parameters<typeof React.createElement>[0];
    props: Record<string, unknown>;
    child: React.ReactNode;
}

const ReviveMeasureAnchor = ({ type, props, child }: ReviveMeasureAnchorProps) => {
    const { controller } = useReviveContextValue();
    // anchor 只有这一个子节点，key 只需随复活次数变化即可触发重挂
    return React.createElement(
        type,
        { ...props, key: `revive-${controller?.generation ?? 0}` } as never,
        child,
    );
};

export const createElement = (
    type: Parameters<typeof React.createElement>[0],
    props: Record<string, unknown> | null,
    ...children: React.ReactNode[]
) => {
    const isTextMeasureNode =
        !!props &&
        typeof props.onTextLayout === 'function' &&
        children.length === 1 &&
        typeof children[0] === 'string';

    if (isTextMeasureNode && !props?.ref) {
        // 调用方的 key 留在 anchor 上，兄弟节点间的协调语义不变
        const { key, ...rest } = props;
        return React.createElement(ReviveMeasureAnchor, {
            key: key as React.Key | undefined,
            type,
            props: rest,
            child: children[0],
        });
    }
    return React.createElement(type, props as never, ...children);
};

/** 生成带代际的依赖数组；没有依赖数组时保持「每次渲染都执行」的原生语义。 */
const withEpoch = (deps: DependencyList | undefined, epoch: number): DependencyList | undefined =>
    deps === undefined ? undefined : deps.concat(epoch);

/** 复活感知的 effect：拆解代只让旧 cleanup 跑，不执行新 create。 */
const useReviveEffect = (
    useNativeEffect: typeof React.useEffect,
    create: React.EffectCallback,
    deps: DependencyList | undefined,
    { controller, epoch }: ReviveContextValue,
) => {
    useNativeEffect(
        () => {
            if (isTeardown(controller, epoch)) return undefined;
            return create();
        },
        withEpoch(deps, epoch),
    );
};

export const useEffect = (create: React.EffectCallback, deps?: DependencyList) => {
    useReviveEffect(React.useEffect, create, deps, useReviveContextValue());
};

/**
 * 布局副作用同样要接管：否则布局 create 会在复位前跑，拆解代写进 ref 的值被
 * Provider 复位抹掉、挂载代又写一次，等于执行两遍。
 */
export const useLayoutEffect = (create: React.EffectCallback, deps?: DependencyList) => {
    useReviveEffect(React.useLayoutEffect, create, deps, useReviveContextValue());
};

export const useImperativeHandle = <T, R extends T>(
    ref: Ref<T> | undefined,
    init: () => R,
    deps?: DependencyList,
) => {
    const { controller, epoch } = useReviveContextValue();
    React.useImperativeHandle(
        ref,
        () => {
            // 拆解代不重建命令式句柄，等挂载代再建。
            if (isTeardown(controller, epoch)) return undefined as R;
            return init();
        },
        withEpoch(deps, epoch),
    );
};

const resolveInitial = <S>(initialState: S | (() => S)): S =>
    typeof initialState === 'function' ? (initialState as () => S)() : initialState;

/**
 * 显式选择复活完成时重新求初值的 state；普通 useState 不复位。
 *
 * 只增加初值复位，不包装原生 setter，也不拦截旧异步写入。
 * 复位在 generation 改变的渲染期完成，React 会立即重渲染；拆解代不复位，
 * 避免一次复活按 epoch 复位两次。初值为 null / undefined 时仍可能使业务子树暂时为空，
 * 直到挂载代 effect 或接口重新填充数据。
 */
export const useReviveState = <S>(
    initialState: S | (() => S),
): [S, React.Dispatch<React.SetStateAction<S>>] => {
    const { generation } = useReviveContextValue();
    const [value, setState] = React.useState(initialState);

    const [trackedGeneration, setTrackedGeneration] = React.useState(generation);
    if (trackedGeneration !== generation) {
        setTrackedGeneration(generation);
        // 使用函数 updater，确保函数类型的初值作为值保存而不是再次执行。
        setState(() => resolveInitial(initialState));
    }

    return [value, setState];
};

/**
 * 标量守卫量能否回填初值：判据是初始值每帧相同（`Object.is(origin, initialValue)`），
 * 故 `useRef(false)` / `useRef(0)` 可复位，`useRef(new Animated.Value(0))` 必须跳过
 * （回填会换掉业务正在用的实例）。当前值也须仍是标量；`null` 起始的 ref（转发 ref、
 * 命令式句柄）一律不碰，否则业务丢失原生视图引用且没有机制会重新 attach。
 */
const canResetScalar = (origin: unknown, initialValue: unknown, current: unknown) =>
    origin !== null &&
    origin === initialValue &&
    (typeof current === 'boolean' || typeof current === 'number' || typeof current === 'string');

/**
 * 容器是否由 ref 自身创建、可安全清空：身份未变 + 创建时为空（守卫容器）。
 * `usePrevious(fontStyle)` 会存进调用方的非空样式数组，清空它等于改写业务数据；
 * 冻结容器（RN dev 下的样式数组）跳过，避免 readonly 赋值异常。
 */
const isEmptyContainer = (value: unknown) => {
    if (Array.isArray(value)) return value.length === 0;
    if (value instanceof Set || value instanceof Map) return value.size === 0;
    return false;
};

export const useRef = <T>(initialValue: T): MutableRefObject<T> => {
    const ref = React.useRef(initialValue);
    const { controller } = useReviveContextValue();
    // 初值与「创建时是否为空容器」只能在首次渲染判定一次：后续 render 的 initialValue 可能变。
    const originRef = React.useRef<{ value: unknown; emptyContainer: boolean } | null>(null);
    if (originRef.current === null) {
        originRef.current = {
            value: initialValue,
            emptyContainer: isEmptyContainer(initialValue),
        };
    }

    // 登记复位动作，执行时机由 Provider 掌握；不能在 render 里就地复位，否则本轮 cleanup 读到初值。
    // 同时记下登记方：卸载时按实例反注册，实例销毁后不会在别人的集合里留下悬挂条目。
    type Registered = { controller: ReviveController; entry: ReviveRefEntry };
    const registeredRef = React.useRef<Registered | null>(null);
    if (controller && registeredRef.current === null) {
        const entry: ReviveRefEntry = {
            ref,
            reset() {
                const current: unknown = ref.current;
                const { value: origin, emptyContainer } = originRef.current!;
                // 原地清空以保留 ref 身份（依赖它的 memo 不失效）；
                // ref 里被业务换成调用方数据时绝不能改写，否则会抛 readonly 异常并污染调用方数据。
                const canClear = emptyContainer && origin === current && !Object.isFrozen(current);

                if (canClear && (current instanceof Set || current instanceof Map)) {
                    current.clear();
                } else if (canClear && Array.isArray(current)) {
                    current.length = 0;
                } else if (canResetScalar(origin, origin, current)) {
                    // 每帧同值的守卫量：回填即复位，不会换掉业务已持有过的实例。
                    ref.current = origin as T;
                }
            },
        };
        registeredRef.current = { controller, entry };
        controller.registerRef(entry);
    }

    // 卸载时反注册；用原生 effect 不带 deps，只在真实卸载时清理（复活不卸载组件）。
    React.useEffect(
        () => () => {
            const registered = registeredRef.current;
            if (registered) registered.controller.unregisterRef(registered.entry);
        },
        [],
    );

    return ref;
};

// 命名空间调用（React.memo / React.useState…）走默认导出：铺开原生 React 再覆盖同名 hooks。
const shim = {
    ...React,
    createElement,
    useEffect,
    useLayoutEffect,
    useImperativeHandle,
    useReviveState,
    useRef,
};

export default shim;
