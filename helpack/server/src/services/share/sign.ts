import * as rainbowConf from 'at/configs/rainbowConf';
import * as sign from 'at/utils/sign';

const { getSignSecStr } = rainbowConf;

/**
 * 计算含随机 nonce 的一次性请求签名（配合 Redis NX 占位防重放）
 */
export function signStrOnce(str: string, timestamp: number | string, nonce: string) {
  const secStr = getSignSecStr();
  const content = `${str}_${timestamp}_${nonce}_${secStr}`;
  return sign.signByMd5(content);
}
