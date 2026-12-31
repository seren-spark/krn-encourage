// eslint-disable-next-line no-restricted-imports
import { Image } from 'react-native';

export const ATTACHED_TASK_HEIGHT = 211;
export const TASK_HEIGHT = 83;
export const HEADER_HEIGHT = 80;
/** 事件 */
export const REWARD_EVENT = 'native_to_rn_live_coin_widget_reward_event';
export const CLOSE_PAGE_EVENT = 'rn_to_rn_encourage_live_task_panel_close_page_event';
export const enum TASK_IDENTIFY {
    VIDEO_TASK = 'growth.encourage.watchVideoExtra',
    SEND_LIVE_GIFT_TASK = 'growth.encourage.sendLiveGiftExtra',
}
export const MiSans = Image.resolveAssetSource(require('@/LiveTaskPanel/fonts/misans.min.ttf'));

export const FONT_BOLD = '500';
export const FONT_BOLDER = '600';
