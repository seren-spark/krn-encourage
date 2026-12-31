/**
 * 赚钱页数据缓存模块（pageDataCache）主逻辑：读、写、清理。
 * ⚠️ refreshTask 走 fallback（DEFAULT_TASKS_URL）拿到的是兜底数据，不要拿来写缓存
 */
import { getUserInfoSync } from '@/pages/Encourage/utils/userInfo';
import { invokeBridge } from '@/utils/invokeBridge';
import { logP2 } from '@/utils/krn-recovery-logger/core/logger';
import { ENCOURAGE_NAMESPACE, getStorage, removeStorage, setStorage } from '@/utils/storage';
import { type PageDataCacheKswitchConfig, readPageDataCacheKswitchConfig } from './kswitchConfig';
import {
    type PageDataCacheEnvelope,
    type PageDataCacheReadOptions,
    type PageDataCacheWriteOptions,
    type PageDataCacheWritePayload,
    SCHEMA_VERSION,
} from './types';
import { isCacheablePageData, isValidCacheEnvelopeShape } from './validators';

// ============================== 常量 ==============================

/** 缓存最大 512KB，超过不写 */
const MAX_CACHE_BYTES = 512 * 1024;
/** 缓存 key 带 uid，换了账号就读不到上个账号的缓存 */
const buildEnvelopeStorageKey = (uid: string) => `page_data_cache__${uid}`;
/** 记录最后写缓存的 uid，换账号时用它清旧缓存 */
const OWNER_STORAGE_KEY = 'page_data_cache_owner';

// ============================== 日志 ==============================

const logCache = (phase: string, extra?: Record<string, any>) => {
    logP2({
        logType: 'LIFECYCLE',
        eventName: 'GrowthCenterTask',
        modelId: 'lifecycle',
        extra: {
            phase,
            ...(extra ?? {}),
        },
    });
};

const logReadMiss = (reason: string, extra?: Record<string, any>) => {
    logCache('CACHE_READ_MISS', { reason, ...(extra ?? {}) });
};

// ============================== 身份解析 ==============================

/** 当前登录 uid，没登录返回 null（没登录不读不写） */
const resolveCacheUid = (): string | null => {
    const userId = getUserInfoSync()?.userId;
    return userId || null;
};

/** 当前是否登录 */
const resolveCacheLoginState = (): boolean => getUserInfoSync()?.isLogin === true;

// ============================== 基础能力 ==============================

/** 取服务器时间（毫秒）；失败返回 null */
const getServerTimeMs = async (): Promise<number | null> => {
    try {
        const { serverTimeStamp } = await invokeBridge('system.getServerTime', {});
        return typeof serverTimeStamp === 'number' && serverTimeStamp > 0 ? serverTimeStamp : null;
    } catch {
        return null;
    }
};

/** 两个时间戳是否同一天（按设备本地时区，写入 23:59 读 0:01 也算跨天） */
const isSameLocalDay = (a: number, b: number): boolean => {
    const da = new Date(a);
    const db = new Date(b);
    return (
        da.getFullYear() === db.getFullYear() &&
        da.getMonth() === db.getMonth() &&
        da.getDate() === db.getDate()
    );
};

/** 从 storage 读出并解析 envelope，没有返回 null，解析失败返回 'parse_error' */
const loadEnvelopeFromStorage = async (
    uid: string,
): Promise<PageDataCacheEnvelope | null | 'parse_error'> => {
    const raw = await getStorage(ENCOURAGE_NAMESPACE, buildEnvelopeStorageKey(uid));
    if (!raw) {
        return null;
    }
    try {
        return JSON.parse(raw) as PageDataCacheEnvelope;
    } catch {
        return 'parse_error';
    }
};

// ============================== 清理 ==============================

/** 删掉某个 uid 的缓存和 owner 记录 */
const removeCacheKeys = async (uid: string) => {
    await removeStorage(ENCOURAGE_NAMESPACE, buildEnvelopeStorageKey(uid));
    await removeStorage(ENCOURAGE_NAMESPACE, OWNER_STORAGE_KEY);
};

/** 清指定 uid（默认当前 uid）的缓存 */
export const clearPageDataCache = async (uid?: string): Promise<void> => {
    const targetUid = uid ?? resolveCacheUid();
    if (!targetUid) return;
    await removeCacheKeys(targetUid);
    logCache('CACHE_CLEARED', { reason: 'manual', uid: targetUid });
};

/** 换账号后，清掉上一个账号的缓存 */
export const clearStaleOwnerCache = async (): Promise<void> => {
    const currentUid = resolveCacheUid();
    if (!currentUid) return;
    const ownerUid = await getStorage(ENCOURAGE_NAMESPACE, OWNER_STORAGE_KEY);
    if (!ownerUid || ownerUid === currentUid) return;
    await removeCacheKeys(ownerUid);
    logCache('CACHE_CLEARED', { reason: 'stale_owner', ownerUid, currentUid });
};

// ============================== 写入 ==============================

/**
 * 双域写入：请求成功后由调用方调。
 * 两份数据都校验通过才整体写入，有一个不过本次就不写
 */
export const writePageDataCache = async (
    payload: PageDataCacheWritePayload,
    options?: PageDataCacheWriteOptions,
): Promise<boolean> => {
    // 1. kswitch 配置拿不到就不写
    const config = await readPageDataCacheKswitchConfig();
    if (!config) {
        logCache('CACHE_WRITE_REJECTED', { reason: 'kswitch_unavailable' });
        return false;
    }
    // 2. 开关没开就不写（常态，不打日志）
    if (!config.enabled) return false;

    // 3. 没登录不缓存
    const uid = resolveCacheUid();
    if (!uid || !resolveCacheLoginState()) {
        return false;
    }

    // 4. 两份数据都校验，有一个不过就不写（旧缓存原样保留）
    if (!isCacheablePageData(payload.basicInfo)) {
        logCache('CACHE_WRITE_REJECTED', { reason: 'invalid_basicInfo' });
        return false;
    }
    if (!isCacheablePageData(payload.tasks)) {
        logCache('CACHE_WRITE_REJECTED', { reason: 'invalid_tasks' });
        return false;
    }

    // 5. 预留：写前先处理一下数据（比如倒计时转绝对时间）
    let data: PageDataCacheEnvelope['data'] = {
        basicInfo: payload.basicInfo,
        tasks: payload.tasks,
    };
    if (options?.beforeWrite) {
        data = options.beforeWrite(data);
    }

    // 6. 拿不到服务器时间就不写，免得写出错误的过期时间
    const serverTs = await getServerTimeMs();
    if (!serverTs) {
        logCache('CACHE_WRITE_REJECTED', { reason: 'server_time_error' });
        return false;
    }

    // 7. 拼整包 envelope
    const envelope: PageDataCacheEnvelope = {
        schemaVersion: SCHEMA_VERSION,
        cacheVersion: config.cacheVersion,
        uid,
        isLogin: true,
        writtenAtServerTs: serverTs,
        data,
    };

    // 8. 超过大小上限不写
    const serialized = JSON.stringify(envelope);
    if (serialized.length > MAX_CACHE_BYTES) {
        logCache('CACHE_WRITE_REJECTED', { reason: 'oversize', bytes: serialized.length });
        return false;
    }

    // 9. 写入 storage
    const writeOk = await setStorage(ENCOURAGE_NAMESPACE, buildEnvelopeStorageKey(uid), serialized);
    if (!writeOk) {
        logCache('CACHE_WRITE_REJECTED', { reason: 'storage_error' });
        return false;
    }
    // 记录这次是谁写的缓存，换账号时好清理
    await setStorage(ENCOURAGE_NAMESPACE, OWNER_STORAGE_KEY, uid);

    logCache('CACHE_WRITE_SUCCESS', {
        bytes: serialized.length,
        cacheVersion: config.cacheVersion,
    });
    return true;
};

// ============================== 读取 ==============================

/** 校验不过：清掉缓存，记一条 miss 日志 */
const failReadValidation = async (uid: string, reason: string, extra?: Record<string, any>) => {
    await removeCacheKeys(uid);
    logReadMiss(reason, extra);
};

/**
 * 读取的几项校验，全过返回缓存已经放了多久。
 * nowServerTs 由外部并发预取后传入，内部不再发 bridge。
 */
const validateReadCache = async (
    envelope: PageDataCacheEnvelope,
    config: PageDataCacheKswitchConfig,
    uid: string,
    nowServerTs: number | null,
): Promise<{ ok: true; ageMs: number } | { ok: false }> => {
    // ① 结构和版本：envelope 的结构版本、写入时的 kswitch 版本都要对上
    if (!isValidCacheEnvelopeShape(envelope)) {
        await failReadValidation(uid, 'schema_mismatch');
        return { ok: false };
    }
    if (envelope.cacheVersion !== config.cacheVersion) {
        await failReadValidation(uid, 'version_mismatch', {
            cacheVersion: envelope.cacheVersion,
            kswitchVersion: config.cacheVersion,
        });
        return { ok: false };
    }

    // ② 登录态：现在还登录着，且还是写缓存那个账号
    if (!resolveCacheLoginState() || envelope.uid !== uid) {
        await failReadValidation(uid, 'login_state_mismatch');
        return { ok: false };
    }

    // ③ 过期检查：使用外部并发预取的 serverTs，不再自己发 bridge
    if (!nowServerTs) {
        await failReadValidation(uid, 'server_time_error');
        return { ok: false };
    }
    const ageMs = nowServerTs - envelope.writtenAtServerTs;
    if (ageMs > config.ttlMs) {
        await failReadValidation(uid, 'expired', { ageMs, ttlMs: config.ttlMs });
        return { ok: false };
    }

    // ③ 跨天检查：开关不允许时，写入那天必须和今天同一天
    if (!config.crossDayEnable && !isSameLocalDay(envelope.writtenAtServerTs, nowServerTs)) {
        await failReadValidation(uid, 'cross_day', { ageMs });
        return { ok: false };
    }

    // ④ 数据完整性：两份数据再各校验一遍
    if (!isCacheablePageData(envelope.data.basicInfo)) {
        await failReadValidation(uid, 'invalid_basicInfo');
        return { ok: false };
    }
    if (!isCacheablePageData(envelope.data.tasks)) {
        await failReadValidation(uid, 'invalid_tasks');
        return { ok: false };
    }
    return { ok: true, ageMs };
};

/**
 * 读取缓存，预渲染实例启动时调用。
 * 校验全过返回 { basicInfo, tasks }，有一个不过就清掉缓存返回 null。
 *
 * 优化：uid 同步获取后，kswitch(①②) / storage(③) / serverTime(④) 三路并发发起，
 * 等全部返回后再集中做校验，消除串行等待。
 */
export const readPageDataCache = async <T = PageDataCacheEnvelope['data']>(
    options?: PageDataCacheReadOptions,
): Promise<T | null> => {
    // 1. uid 纯同步获取，不走 bridge；没登录直接返回
    const uid = resolveCacheUid();
    if (!uid) {
        return null;
    }

    // 2. 并发发起全部 bridge：kswitch(①②) + storage(③) + serverTime(④)
    //    等最慢的那个返回后，再集中做校验
    const [config, loaded, serverTs] = await Promise.all([
        readPageDataCacheKswitchConfig(),
        loadEnvelopeFromStorage(uid),
        getServerTimeMs(),
    ]);

    // 3. kswitch 配置校验（拿不到就没法比版本；不清缓存，配置恢复后自然处理）
    if (!config) {
        logReadMiss('kswitch_unavailable');
        return null;
    }
    // 4. 开关关着：返回 null，但不清缓存（开关再开还能用）
    if (!config.enabled) {
        return null;
    }

    // 5. storage 结果校验
    if (loaded === null) {
        logReadMiss('no_cache');
        return null;
    }
    if (loaded === 'parse_error') {
        await failReadValidation(uid, 'parse_error');
        return null;
    }

    // 6. 综合校验（serverTs 已并发预取，validateReadCache 内部不再发 bridge）
    const validation = await validateReadCache(loaded, config, uid, serverTs);
    if (!validation.ok) {
        return null;
    }

    // 7. 预留：读出后先处理一下数据，然后返回
    let data = loaded.data;
    if (options?.afterRead) {
        data = options.afterRead(data);
    }
    logCache('CACHE_READ_HIT', { ageMs: validation.ageMs, cacheVersion: config.cacheVersion });
    return data as T;
};

export { readPageDataCacheKswitchConfig } from './kswitchConfig';
export { isCacheablePageData, isValidCacheEnvelopeShape } from './validators';
export type { PageDataCacheKswitchConfig } from './kswitchConfig';
export type {
    PageDataCacheEnvelope,
    PageDataCacheReadOptions,
    PageDataCacheWriteOptions,
    PageDataCacheWritePayload,
} from './types';
