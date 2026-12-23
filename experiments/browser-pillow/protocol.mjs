export const MAX_INPUT = 8 * 1024 * 1024;
export const MAX_OUTPUT = 8 * 1024 * 1024;
export const CAPTIONS = ['先找主角', '直接置中', '框往右移', '主角回到畫面'];
export const ASPECTS = ['16:9', '9:16'];
export const FRAMES = ['center', 'right'];
export const APP_ORIGIN = 'http://localhost:3197';
export const RUNNER_ORIGIN = 'http://127.0.0.1:3198';
export const isId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const exact = (obj, keys) => !!obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key => keys.includes(key)) && keys.every(key => Object.hasOwn(obj, key));
export function validRequest(msg) {
  return exact(msg, ['type', 'id', 'aspect', 'frame', 'caption', 'input']) &&
    msg.type === 'render' && isId(msg.id) && ASPECTS.includes(msg.aspect) &&
    FRAMES.includes(msg.frame) && CAPTIONS.includes(msg.caption) &&
    (msg.input === null || (msg.input instanceof ArrayBuffer && msg.input.byteLength > 0 && msg.input.byteLength <= MAX_INPUT));
}
export function validResult(msg, id) {
  return exact(msg, ['type', 'id', 'png', 'initMs', 'renderMs', 'width', 'height']) &&
    msg.type === 'result' && msg.id === id && msg.png instanceof ArrayBuffer &&
    msg.png.byteLength >= 33 && msg.png.byteLength <= MAX_OUTPUT &&
    [msg.initMs,msg.renderMs].every(n=>Number.isFinite(n)&&n>=0) &&
    ((msg.width===1280&&msg.height===720)||(msg.width===720&&msg.height===1280)) &&
    [137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((b,i)=>new Uint8Array(msg.png)[i]===b) &&
    new DataView(msg.png).getUint32(16)===msg.width && new DataView(msg.png).getUint32(20)===msg.height;
}
export function validError(msg, id) {
  return exact(msg, ['type','id','message']) && msg.type==='error'&&msg.id===id &&
    typeof msg.message==='string'&&msg.message.length<=250;
}
