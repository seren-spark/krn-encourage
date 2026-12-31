// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
import React, { type ComponentType } from 'react';
import { AppRegistry } from 'react-native';
import { setGlobalConfig } from '@kds/bridge-lite';
import { KidContext } from '@kid-ui/krn';
import { BridgeWrapper } from '@live/bridge-hook';
import { ErrorBoundaryWrapper } from '@lux/krn-error-boundary';
import {
    type AppInitialProps,
    PlusSingleApp,
    RequestHostMode,
    ResponseWithDataField,
    // debugEnableRequestMock,
    setBundleRequestHost,
    setDefaultResponseValidator,
    setLogRecoveryBundleID,
} from '@mfe/plus';
import { getFinalAdaptWidth } from '@/utils/screen';
import { getLiveTaskPageData } from './api/home';

// 日志标记
setLogRecoveryBundleID('GrowthLiveTaskPanel');

// 设置请求域名
setBundleRequestHost(RequestHostMode.BusinessName, 'api');

// 设置服务端接口字段格式
setDefaultResponseValidator(ResponseWithDataField);

// 启用本地 mock
// __DEV__ && debugEnableRequestMock(require('../../__mocks__'));

const AppWrapper = (App: ComponentType<any>) => {
    return (props: AppInitialProps) => {
        setGlobalConfig({ rootTag: props.rootTag });
        return (
            <KidContext customTheme="light">
                <App {...props}></App>
            </KidContext>
        );
    };
};

AppRegistry.registerComponent(
    'main',
    PlusSingleApp({
        coPage: true,
        getApp: () => require('./index').default,
        Wrapper: ErrorBoundaryWrapper,
        AppWrapper: App => BridgeWrapper(AppWrapper(App)),
        zustandInit: () => require('./store/index').models,
        styleRootConfig: {
            viewportWidthProvider: {
                getViewportWidth: screenSize =>
                    Math.min(getFinalAdaptWidth(screenSize), screenSize.width),
            },
        },
        usePageDataParams: getLiveTaskPageData,
    }),
);
