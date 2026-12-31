import { guideStoreProvider, useGuideStore } from './guideStore';
import { pageStoreProvider, usePageStore } from './pageStore';
import { popupStoreProvider, usePopupStore } from './popupStore';
import { signInProvider, useSignInStore } from './signInStore';

export const models = [popupStoreProvider, pageStoreProvider, signInProvider, guideStoreProvider];

export { usePopupStore, usePageStore, useSignInStore, useGuideStore };
