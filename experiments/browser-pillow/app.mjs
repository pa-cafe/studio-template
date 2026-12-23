import {RUNNER_ORIGIN, MAX_INPUT, validRequest, validResult, validError} from './protocol.mjs';
const el=id=>document.getElementById(id);
const frame=el('runner');
const status=el('status'), render=el('render'), cancel=el('cancel'), preview=el('preview'), download=el('download');
let ready=false, pending=null, timer, url;
function resetStatus(text) { render.disabled=false; cancel.disabled=true; status.textContent=text; }
function halt(text) {
  clearTimeout(timer);
  const id=pending;
  pending=null;
  if (id) frame.contentWindow.postMessage({type:'cancel',id}, RUNNER_ORIGIN);
  resetStatus(text);
}
function clearPreview() {
  if (url) URL.revokeObjectURL(url);
  url=undefined; preview.hidden=true; preview.removeAttribute('src');
  download.hidden=true; download.removeAttribute('href'); el('empty').hidden=false; el('metrics').textContent='';
}
window.addEventListener('message', event=>{
  if(event.source!==frame.contentWindow || event.origin!==RUNNER_ORIGIN) return;
  const msg=event.data;
  if(msg?.type==='ready'){ready=true;document.documentElement.dataset.runnerReady='true';return;}
  if(!pending) return;
  if(msg?.type==="started" && msg.id===pending && Object.keys(msg).length===2){status.textContent="已交給瀏覽器製作端…";return;}
  if(validResult(msg,pending)){
    clearTimeout(timer);pending=null;
    clearPreview();
    url=URL.createObjectURL(new Blob([msg.png],{type:'image/png'}));
    preview.src=url;preview.hidden=false;download.href=url;download.hidden=false;el('empty').hidden=true;
    el('metrics').textContent=msg.width+'×'+msg.height+' · 冷啟動 '+Math.round(msg.initMs)+' ms · 渲染 '+Math.round(msg.renderMs)+' ms · '+Math.round(msg.png.byteLength/1024)+' KiB';
    resetStatus('完成，PNG 留在這台電腦。');
  } else if(validError(msg,pending)){halt('無法產生：'+msg.message);}
});
frame.src=RUNNER_ORIGIN+'/runner.html';
el('recipe').addEventListener('submit',async e=>{
  e.preventDefault();
  if(pending) return;
  if(!ready){status.textContent='隔離製作端尚未就緒，請稍後再試。';return;}
  const f=el('source').files[0];
  if(f && (f.size===0 || f.size>MAX_INPUT)){status.textContent='素材超過 8 MB 或為空檔。';return;}
  // Set a single pending job before awaiting file reads.
  const id=crypto.randomUUID();pending=id;render.disabled=true;cancel.disabled=false;clearPreview();
  status.textContent='本機載入／製作中…';
  timer=setTimeout(()=>halt('逾時，已停止本次製作。'),60000);
  try{
    const input=f?await f.arrayBuffer():null;
    if(pending!==id) return;
    const msg={type:'render',id,aspect:el('aspect').value,frame:el('frame').value,caption:el('caption').value,input};
    if(!validRequest(msg)) throw Error('不支援的製作參數');
    frame.contentWindow.postMessage(msg,RUNNER_ORIGIN,input?[input]:[]);
  }catch{if(pending===id)halt('無法取得素材或製作參數。');}
});
cancel.addEventListener('click',()=>halt('已取消，尚未輸出。'));
window.addEventListener('pagehide',()=>{if(url)URL.revokeObjectURL(url);});
