import { useEffect, useMemo, useRef } from 'react';
import { useAppInitialProps, useSinglePage, useWebLogger } from '@mfe/plus';
import { useIsPreRenderInstance } from '@/pages/Encourage/container/entry/hooks';
import { reportFirstScreenApiStart } from '@/pages/Encourage/container/observability/pvTraceLogger';
import {
    PxStageSourceType,
    PxStageValidRenderBit,
    clearPxStageValidRender,
    reportPxStage,
} from '@/pages/Encourage/container/observability/pxStageLog';
import { logP0, logP2, logPageInitComplete } from '@/utils/krn-recovery-logger';
import { useSendLog } from '@/utils/useLog';
import { BASIC_INFO_URL, type PageData } from '../apis';
import { notifyBasicInfoReady } from '../apis/basicInfo';
import { usePageStore } from '../store';
import { DataSourcePhase } from '../store/pageStore';
import { updateIsLoginInUrlPackage } from '../utils';

import { useRefresh } from './useRefresh';

/** basic 快照是否已落定：成功（带数据）或失败（带错误）。
 *  空快照不算，防止无意义的中间态被误标 real。 */
const isSettledBasicSnapshot = (fields: {
    loading: boolean;
    realReady: boolean;
    hasError: boolean;
    errorInfo: unknown;
}) => !fields.loading && (fields.realReady || fields.hasError || !!fields.errorInfo);

export default function usePageState() {
    const initialProps = useAppInitialProps();
    const { loading, data, refresh, errorInfo, hasError } = useSinglePage<PageData>(undefined, []);
    const { updateCurrentUrlPackage } = useWebLogger();
    const { refreshTask } = useRefresh();
    const { sendTask } = useSendLog();
    const loadTask = useRef(true);
    const prevLoadingRef = useRef<boolean | undefined>(undefined);
    const hasLoggedRequestStartRef = useRef(false);
    const dataRef = useRef(data);
    const errorInfoRef = useRef(errorInfo);
    const hasErrorRef = useRef(hasError);
    const pxInitialPropsRef = useRef(initialProps);
    pxInitialPropsRef.current = initialProps;
    // task 首次同步触发在 render 阶段（早于 useEffect），无法用 isPreRendering() 单例
    // （其在父组件 useEffect 中置位），必须用 initialProps 条件直接判断。
    const isPreRenderInstance = useIsPreRenderInstance();
    if (loadTask.current) {
        if (!isPreRenderInstance) {
            refreshTask(false);
        }
        loadTask.current = false;
    }
    const onPageDataLoaded = usePageStore(store => store.onPageDataLoaded);
    const setBasicInfoDataSource = usePageStore(store => store.setBasicInfoDataSource);
    const onTaskDataLoadError = usePageStore(store => store.onTaskDataLoadError);
    const hasLoggedPageInitComplete = useRef(false);

    // 同步最新的 data、errorInfo、hasError 到 ref
    useEffect(() => {
        dataRef.current = data;
        errorInfoRef.current = errorInfo;
        hasErrorRef.current = hasError;
    }, [data, errorInfo, hasError]);

    // 监听 basicinfo 接口请求开始和完成
    // eslint-disable-next-line complexity
    useEffect(() => {
        const prevLoading = prevLoadingRef.current;

        // 请求开始：loading 从 false/undefined 变为 true
        if (loading && prevLoading !== true && !hasLoggedRequestStartRef.current) {
            hasLoggedRequestStartRef.current = true;
            // PV 链路观测：useSinglePage 框架流 basicInfo 请求发起即打点（不论成败）；
            // pvTraceLogger 集中门只放行每个首屏轮的第一笔，重试等后续轮次静默丢弃。
            reportFirstScreenApiStart('basicInfo', BASIC_INFO_URL);
            logP2({
                logType: 'NETWORK',
                eventName: 'basicinfo_request_start',
                modelId: 'page',
                extra: {
                    message: 'basicinfo 接口请求开始',
                    url: BASIC_INFO_URL,
                },
            });
        }

        // 请求完成：loading 从 true 变为 false
        if (!loading && prevLoading === true && hasLoggedRequestStartRef.current) {
            hasLoggedRequestStartRef.current = false;
            // basicinfo 已就绪，通知 tasks fallback 逻辑可以读取开关数据
            notifyBasicInfoReady();
            const currentData = dataRef.current;
            const currentErrorInfo = errorInfoRef.current;
            const currentHasError = hasErrorRef.current;
            const isSuccess = !currentErrorInfo && !currentHasError && !!currentData?.basicInfo;
            // 对标 H5 useNewBackLockPage.ts — basicInfo 加载完毕后上报新回新用户
            const isNewReflux =
                currentData?.basicInfo?.data?.accountInfo?.newRefluxLandingQualified ?? false;
            sendTask('XINHUI_PEOPLE__RESULT', { is_xinhui: isNewReflux ? 'TRUE' : 'FALSE' });
            const logFunc = isSuccess ? logP2 : logP0;
            logFunc({
                logType: 'NETWORK',
                eventName: 'basicinfo_request_complete',
                modelId: 'page',
                extra: {
                    message: 'basicinfo 接口请求完成',
                    url: BASIC_INFO_URL,
                    status: isSuccess ? 'SUCCESS' : 'FAILED',
                    hasData: !!currentData?.basicInfo,
                    responseData: currentData?.basicInfo?.data,
                    result: currentData?.basicInfo?.result,
                    error: currentErrorInfo || undefined,
                },
            });
            if (!isSuccess) {
                // 页面级错误使 basic/tasks 的旧渲染结果整体失效，避免后续 SHOW 复用旧 valid render 资格。
                clearPxStageValidRender(PxStageValidRenderBit.BASIC | PxStageValidRenderBit.TASKS);
            }
        }

        prevLoadingRef.current = loading;
    }, [loading, sendTask]);
    //方便使用Store管理页面状态
    useEffect(() => {
        const isRealBasicInfoReady = !loading && !errorInfo && !hasError && !!data?.basicInfo;
        const isBasicSettled = isSettledBasicSnapshot({
            loading,
            realReady: isRealBasicInfoReady,
            hasError,
            errorInfo,
        });
        if (isRealBasicInfoReady) {
            // page_create 的真实数据即将写入 pageStore 前，开始统计资产区渲染耗时。
            reportPxStage(PxStageSourceType.SHOW_BASIC, 'start', pxInitialPropsRef.current, {
                path: BASIC_INFO_URL,
            });
        }
        // 在 data 写入 store 之前，先同步更新 currentUrlPackage.params.is_login
        updateIsLoginInUrlPackage(data?.basicInfo?.result, updateCurrentUrlPackage);

        // timer 冷启动解耦提交：basic 谁先返回谁写 store，与预渲染/复活链路同一方向；
        // 磁盘缓存注入的按路防覆盖守卫在 index.tsx 注入回调内（marker 已翻 'real' 的路跳过注入）。
        // 非缓冲路径：成功才翻 'real'（标记 'real' = store 是真实数据），
        // 失败走下方错误落地分支；复活路径的标记由 refreshBasicInfo 处理。
        if (isRealBasicInfoReady) {
            setBasicInfoDataSource(DataSourcePhase.REAL);
        }
        // 错误快照落地：清空缓存数据 + 重置标记 'none'（对齐 preMounted 的 onTaskDataLoadError），
        // 重试轮因 store 无数据展示 Loading → 真实数据直接上屏，消除「缓存资产 + 新任务」混合帧。
        // 两笔写入须同一同步块提交，避免「标记已 'none'、内容仍挂载」的中间帧误报曝光。
        if (isBasicSettled && !isRealBasicInfoReady) {
            setBasicInfoDataSource(DataSourcePhase.NONE);
            onTaskDataLoadError(errorInfo);
            return;
        }
        //更新页面Store（同时包含 hitMigratePopup / enableKrnPopupOrderByServer 开关，
        // 避免额外调用 popupStore.set 触发第二次 React Reconciliation）
        onPageDataLoaded({
            loading,
            data,
            refresh,
            errorInfo,
            hasError,
        });
    }, [
        data,
        errorInfo,
        hasError,
        loading,
        onPageDataLoaded,
        onTaskDataLoadError,
        refresh,
        setBasicInfoDataSource,
        updateCurrentUrlPackage,
    ]);

    // 数据加载完成时，记录页面初始化完成日志（只执行一次）
    useEffect(() => {
        if (!loading && !hasLoggedPageInitComplete.current) {
            hasLoggedPageInitComplete.current = true;
            logPageInitComplete();
        }
    }, [loading]);

    // 独立订阅展示字段，不因 basicInfo 内容或其他 store 字段变化驱动页面根重渲染。
    const hasContent = usePageStore(state => !!state.data?.data);
    const storeHasError = usePageStore(state => state.hasError);
    const storeErrorInfo = usePageStore(state => state.errorInfo);

    return useMemo(
        () => ({
            loading: loading && !hasContent,
            hasError: storeHasError,
            errorInfo: storeErrorInfo,
            refresh,
            hasContent,
        }),
        [hasContent, loading, refresh, storeErrorInfo, storeHasError],
    );
}
