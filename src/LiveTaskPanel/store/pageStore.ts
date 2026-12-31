// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
import { create } from '@gundam/krn-plugin-zustand';
import { type IHomeData } from '../type';

type PageState = {
    data: IHomeData;
    hasError: boolean;
    awardToast: string;
};

type PageActions = {
    setData: (data: IHomeData) => void;
    setHasError: (error: boolean) => void;
};

export const [pageStoreProvider, usePageStore] = create<PageState & PageActions>()(set => ({
    data: undefined, // 添加初始状态
    hasError: false,
    awardToast: '领取成功，奖励已到账',
    setData(value: IHomeData) {
        set({ data: value, awardToast: value?.taskRewardToast });
    },
    setHasError(value: boolean) {
        set({ hasError: value });
    },
}));
