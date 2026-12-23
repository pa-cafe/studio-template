import {APP_ORIGIN,validRequest,validResult,validError,isId} from './protocol.mjs';
let worker, active, timer;
const send=(msg,transfer=[])=>parent.postMessage(msg,APP_ORIGIN,transfer);
function dispose(){clearTimeout(timer);active=null;worker?.terminate();worker=null;}
function start(){
  worker=new Worker('/worker.mjs',{type:'module'});
  worker.onmessage=({data})=>{
    if(!active)return;
    if(validResult(data,active)){
      clearTimeout(timer);active=null;send(data,[data.png]);
    }else if(validError(data,active)){
      const msg=data;dispose();send(msg);
    }else{
      const id=active;dispose();send({type:'error',id,message:'Invalid renderer response'});
    }
  };
  worker.onerror=()=>{
    if(!active)return;
    const id=active;dispose();send({type:'error',id,message:'Renderer failed to start'});
  };
}
window.addEventListener('message',event=>{
  if(event.source!==parent||event.origin!==APP_ORIGIN)return;
  const msg=event.data;
  if(msg?.type==='cancel' && isId(msg.id) && msg.id===active){dispose();return;}
  if(!validRequest(msg)||active)return;
  active=msg.id;
  try{
    if(!worker)start();
    timer=setTimeout(()=>{const id=active;dispose();send({type:'error',id,message:'Time limit exceeded'});},55000);
    worker.postMessage(msg,msg.input?[msg.input]:[]);
    send({type:'started',id:active});
  }catch{const id=active;dispose();send({type:'error',id,message:'Worker could not start'});}
});
window.addEventListener('pagehide',dispose);
send({type:'ready'});
