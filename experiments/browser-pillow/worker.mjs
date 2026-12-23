import {loadPyodide} from '/runtime/pyodide.mjs';
import {MAX_OUTPUT,validRequest} from './protocol.mjs';
let py, busy=false;
async function read(path){
  const r=await fetch(path,{credentials:'omit',redirect:'error'});
  if(!r.ok)throw Error('Unable to load local asset');
  return new Uint8Array(await r.arrayBuffer());
}
async function init(){
  const start=performance.now();
  py=await loadPyodide({indexURL:location.origin+'/runtime/'});
  await py.loadPackage('pillow');
  for(const dir of ['/assets','/brands','/tools'])py.FS.mkdir(dir);
  for(const path of ['/assets/window.png','/assets/window-study.ttf','/assets/mark.png','/assets/brand.json','/brands/components.py','/tools/timing.py','/render.py']){
    py.FS.writeFile(path,await read(path));
  }
  py.FS.writeFile('/brands/__init__.py','');
  py.FS.writeFile('/tools/__init__.py','');
  py.runPython("import sys; sys.path.insert(0, '/'); from render import render_request");
  return performance.now()-start;
}
self.onmessage=async({data:msg})=>{
  if(busy||!validRequest(msg))return;
  busy=true;
  let fn,result;
  try{
    const initMs=py?0:await init();
    if(msg.input)py.FS.writeFile('/input.img',new Uint8Array(msg.input));
    const spec=JSON.stringify({aspect:msg.aspect,frame:msg.frame,caption:msg.caption});
    const t=performance.now();
    fn=py.globals.get('render_request');
    result=fn(spec,msg.input?'/input.img':'/assets/window.png');
    const bytes=Uint8Array.from(result.toJs());
    if(bytes.length>MAX_OUTPUT)throw Error('Output too large');
    const [width,height]=msg.aspect==='16:9'?[1280,720]:[720,1280];
    postMessage({type:'result',id:msg.id,png:bytes.buffer,initMs,renderMs:performance.now()-t,width,height},[bytes.buffer]);
  }catch{
    postMessage({type:'error',id:msg.id,message:'素材無法處理、超過限制，或 Python 載入失敗'});
  }finally{
    fn?.destroy();result?.destroy();
    if(msg.input && py){try{py.FS.unlink('/input.img');}catch{}}
    busy=false;
  }
};
