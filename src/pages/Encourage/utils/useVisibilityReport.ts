import { useEffect, useRef } from 'react';
import { keyVisibilityBus } from './keyVisibilityBus';

interface UseVisibilityReportOptions {
    /** FlatList 行的可见性 key（缺失时不订阅） */
    key: string | undefined;
    /** 可见时执行的上报回调（内部读取最新引用） */
    report: () => void;
    /** 数据是否满足上报条件（false 时不订阅），默认 true */
    active?: boolean;
    /** 额外触发重新订阅的 key 数组，任一变化立即重报，默认 [] */
    resubscribeKeys?: ReadonlyArray<unknown>;
}

/**
 * 首次可见 + 切底导重报的通用曝光订阅 hook。
 *
 * - 默认只依赖 key / active 变化重新订阅，其余数据变化不重报
 * - report 通过 ref 读取最新值，回调内始终使用最新参数
 * - 切底导回来时通过 keyVisibilityBus.clearReportedKeys + reNotify 触发重报
 * - 若业务侧需要「某字段变化视为新一轮曝光」，通过 resubscribeKeys 传入；
 *   传入的 keys 变化时会主动清除 bus 级 firedKeys，绕过跨订阅去重实现重报。
 */
export function useVisibilityReport(options: UseVisibilityReportOptions) {
    const { key, report, active = true, resubscribeKeys = [] } = options;

    const reportRef = useRef(report);
    reportRef.current = report;

    // 首次订阅走 bus 级 firedKeys 去重（对齐 H5 showLogMap），
    // 之后若因 resubscribeKeys 变化触发重订阅，则主动允许该 key 重报。
    const isFirstSubscribeRef = useRef(true);

    useEffect(() => {
        if (!key || !active) return;

        if (isFirstSubscribeRef.current) {
            isFirstSubscribeRef.current = false;
        } else {
            // resubscribeKeys 变化视为新一轮曝光，清除 bus 级去重标记
            keyVisibilityBus.clearFiredKey(key);
        }

        return keyVisibilityBus.subscribeVisible(key, () => reportRef.current());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, active, ...resubscribeKeys]);
}
