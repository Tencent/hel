import errCode from 'at/configs/errCode';
import { isHel } from 'at/utils/deploy';
import regs from 'at/utils/regs';
import { genNonceStr } from 'at/utils/str';
import { checkTimestamp } from 'at/utils/time-check';
import { ISubApp } from 'hel-types';
import { has } from 'lodash';
import * as appSrv from 'services/app';
import * as classInfoSrv from 'services/classInfo';
import * as redisSrv from 'services/redis';
import * as signSrv from 'services/share/sign';

const { HEL_ERR_NONCE_INVALID } = errCode;

export function getNewToken(prefix: string) {
  return `${prefix}-${genNonceStr()}-${Date.now()}`;
}

export function fillSubAppForCreate(subApp: nsModel.SubAppInfoParsed) {
  const isHelPublicServer = isHel();
  const hasProp = (prop: string) => has(subApp, prop);
  const ensureTrueFalse = (prop: string, defaultVal = 0) => {
    if (hasProp(prop)) {
      subApp[prop] = subApp[prop] ? 1 : defaultVal;
    }
  };

  if (!hasProp('extract_mode')) {
    subApp.extract_mode = 'all';
  }
  if (!hasProp('class_key')) {
    subApp.class_key = '';
    subApp.class_name = '';
  }
  ensureTrueFalse('is_top');
  ensureTrueFalse('is_back_render');
  ensureTrueFalse('is_rich');
  ensureTrueFalse('enable_pipeline');
  ensureTrueFalse('is_test');
  ensureTrueFalse('is_local_render');
  ensureTrueFalse('is_in_gray');
  ensureTrueFalse('enable_build_to_online', 1);

  // 来自 openapi 调用
  if (!subApp.token) {
    const prefix = isHelPublicServer ? 'hel' : 'tnews';
    subApp.token = getNewToken(prefix);
  }
  if (!hasProp('platform')) {
    subApp.platform = isHelPublicServer ? 'hel' : 'tnews';
  }
}

export function checkNonce(nonce: any, serverNonce: any) {
  if (nonce !== serverNonce) {
    throw new HelError('nonce invalid', HEL_ERR_NONCE_INVALID);
  }
}

export async function checkApp(appName: string) {
  const app = await appSrv.getAppByName(appName);
  if (!app) {
    throw new Error(`app [${appName}] not exist`);
  }
  return app;
}

export async function getSDKRequestNonce(app: ISubApp, timestamp: number | string) {
  // @ts-ignore
  const classInfo = await classInfoSrv.getByKey(app.class_key, false);
  // 暂时规避可选链写法，容器环境还未支持
  const classToken = (classInfo || {}).class_token || '';
  const serverNonce = appSrv.signAppForSdk(app.name, classToken, timestamp);
  return serverNonce;
}

export function checkCommon(str: string, nonce: string, timestamp: string | number) {
  // 校验时间戳应当未超时
  checkTimestamp(timestamp);
  const serverNonce = appSrv.signStrCommon(str, timestamp);
  checkNonce(nonce, serverNonce);
}

/**
 * 一次性请求校验：验签防伪/防篡改 + Redis NX 占位防重放。
 * 与 checkCommon 的区别是 nonce 由前端随机生成，sig 把 nonce 一并签入，
 * 后端还原的是 sig 而非 nonce，再用 nonce 作 key 占位，时间窗口内重复请求会被拒绝。
 */
export async function checkOnceNonce(
  str: string,
  nonce: string,
  sig: string,
  timestamp: string | number,
  ttl = 10,
) {
  if (!nonce || !sig || typeof nonce !== 'string') {
    throw new HelError('nonce or sig missing', HEL_ERR_NONCE_INVALID);
  }
  // 校验时间戳应当未超时
  checkTimestamp(timestamp);
  // 还原签名，校验请求未被篡改（sig 覆盖 name/timestamp/nonce）
  const serverSig = signSrv.signStrOnce(str, timestamp, nonce);
  checkNonce(sig, serverSig);
  // 用 nonce 作 key 原子占位，SET NX 成功返回 'OK'，重复请求返回 null
  const result = await redisSrv.saveCache(`nonce:${nonce}`, 1, {
    expireValue: ttl,
    expireMode: 'EX',
    setMode: 'NX',
  });
  if (result !== 'OK') {
    throw new HelError('nonce replayed', HEL_ERR_NONCE_INVALID);
  }
}

export function checkAppName(name: string, label = 'sub_app_name') {
  if (!regs.versionIndexReg.test(name)) {
    const tipValid = 'it can only be a combination of these symbols(a~z, 0~9, -, _, @, /, .)';
    const tipValidDemos = 'valid demos: @xx-scope/xx-name (with scope), xx-name (without scope)';
    throw new Error(`name (${name}) is invalid, ${tipValid}, ${tipValidDemos}`);
  }

  const chars = name.split('');
  const atIdx = name.indexOf('@');
  const slashIdx = name.indexOf('/');
  const lastIdx = chars.length - 1;
  const slashCount = chars.filter((v) => v === '/').length;
  const atCount = chars.filter((v) => v === '@').length;
  if (
    // '/a/a'
    slashCount > 1
    // '@a@a'
    || atCount > 1
    // aa@a
    || (atCount === 1 && !name.startsWith('@'))
    // @aa
    || (atCount === 1 && name.startsWith('@') && slashCount === 0)
    // @/aa
    || (atCount === 1 && name.startsWith('@') && slashCount === 1 && slashIdx === atIdx + 1)
    // @aa/
    || (atCount === 1 && name.startsWith('@') && slashCount === 1 && slashIdx === lastIdx)
  ) {
    throw new Error(`${label} value (${name}) is invalid, valid demos: @xx-scope/xx-name (with scope), xx-name (without scope)`);
  }
}

export function checkCommonNonce(query: any) {
  const { timestamp, nonce } = query;
  checkTimestamp(timestamp);
  const serverNonce = appSrv.signCommon(timestamp);
  checkNonce(nonce, serverNonce);
}
