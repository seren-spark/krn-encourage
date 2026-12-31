/**
 * 缓存数据校验，写入前和读取时都过一遍，判断数据能不能用
 */
import { type PageDataCacheEnvelope, SCHEMA_VERSION } from './types';

/**
 * 写入数据完整性校验
 */
export const isCacheablePageData = (data: unknown): boolean => {
    if (!data || typeof data !== 'object') return false;
    const outer = data as { result?: unknown; data?: unknown };
    // result 必须是 1；109/10007 这类未登录数据自然过不来
    if (outer.result !== 1) return false;
    const inner = outer.data;
    if (!inner || typeof inner !== 'object') return false;
    // data 里得有实际内容，全空的不算
    return Object.values(inner).some(v => v !== null && v !== undefined);
};

/** 检查 envelope 字段齐不齐、类型对不对，schemaVersion 也一起对 */
export const isValidCacheEnvelopeShape = (envelope: unknown): boolean => {
    if (!envelope || typeof envelope !== 'object') return false;
    const e = envelope as Partial<PageDataCacheEnvelope>;
    return (
        e.schemaVersion === SCHEMA_VERSION &&
        typeof e.cacheVersion === 'string' &&
        e.cacheVersion.length > 0 &&
        typeof e.uid === 'string' &&
        e.uid.length > 0 &&
        e.isLogin === true &&
        typeof e.writtenAtServerTs === 'number' &&
        e.writtenAtServerTs > 0 &&
        !!e.data &&
        typeof e.data === 'object' &&
        'basicInfo' in e.data &&
        'tasks' in e.data
    );
};
