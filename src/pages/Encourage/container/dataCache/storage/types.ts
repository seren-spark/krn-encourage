/**
 * 数据缓存模块公共类型与结构常量。
 *
 * !!!重要，前端代码里维护一个 SCHEMA_VERSION 版本，kswitch 里维护一个 encourageKrnPageDataCacheVersion
 * 每次取缓存都会分别对比这两个值是否符合，任意一个不符合都不命中缓存
 */

/** envelope 结构版本，改了结构就 +1，旧缓存直接作废 */
export const SCHEMA_VERSION = 1;

export type PageDataCacheEnvelope = {
    /** 写入时，前端代码版本里写的 schemaVersion */
    schemaVersion: number;
    /** 写入时 kswitch 的版本号，读取时和 kswitch 当前值比对 */
    cacheVersion: string;
    uid: string;
    isLogin: boolean;
    /** 写入时的服务器时间，用来判断缓存过期没有 */
    writtenAtServerTs: number;
    data: {
        basicInfo: unknown;
        tasks: unknown;
    };
};

export type PageDataCacheWritePayload = {
    basicInfo: unknown;
    tasks: unknown;
};

export type PageDataCacheWriteOptions = {
    /** 预留：写进缓存前先处理一下数据（比如倒计时转绝对时间） */
    beforeWrite?: (data: PageDataCacheEnvelope['data']) => PageDataCacheEnvelope['data'];
};

export type PageDataCacheReadOptions = {
    /** 预留：读出缓存后先处理一下数据（比如恢复倒计时） */
    afterRead?: (data: PageDataCacheEnvelope['data']) => PageDataCacheEnvelope['data'];
};
