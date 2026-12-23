import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,mkdtemp} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';
import {startServers} from './server.mjs';
import {APP_ORIGIN,RUNNER_ORIGIN} from './protocol.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const results=resolve(root,'test-results');await mkdir(results,{recursive:true});
const servers=await startServers({test:true});
let browser;
const evidence={};
try{
  browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-background-networking','--disable-extensions','--no-first-run']});
  const page=await browser.newPage();
  evidence.browser=await browser.version();
  await page.setViewport({width:1160,height:850});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message.slice(0,500)));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,500));});
  await page.goto(APP_ORIGIN,{waitUntil:'networkidle0'});
  await page.waitForSelector('html[data-runner-ready=true]',{timeout:15000});
  evidence.bytesBeforeRender={...servers.metrics};
  assert.equal(evidence.bytesBeforeRender[RUNNER_ORIGIN]<50000,true,'Runtime must not preload');
  const runner=page.frames().find(f=>f.url()===RUNNER_ORIGIN+'/runner.html');
  assert.ok(runner);
  const isolation=await runner.evaluate(async()=>{
    let parentBlocked=false;
    try{void parent.document.body;}catch{parentBlocked=true;}
    const blocked=await new Promise((ok,bad)=>{
      const w=new Worker('/probe-worker.mjs',{type:'module'});
      const timer=setTimeout(()=>{w.terminate();bad(Error('probe timeout'));},10000);
      w.onmessage=e=>{clearTimeout(timer);w.terminate();ok(e.data==='blocked');};
      w.onerror=()=>{clearTimeout(timer);w.terminate();bad(Error('probe failed'));};w.postMessage(null);
    });
    return {parentBlocked,networkBlocked:blocked};
  });
  assert.equal(isolation.parentBlocked,true);assert.equal(isolation.networkBlocked,true);assert.equal(servers.metrics.forbidden,0);
  evidence.isolation=isolation;
  // A fake response from the parent window must never show a preview.
  await page.evaluate(()=>window.postMessage({type:'ready'},location.origin));
  assert.equal(await page.$eval('#preview',e=>e.hidden),true);
  async function render(aspect,frame,caption, screenshot) {
    await page.select('#aspect',aspect);await page.select('#frame',frame);await page.select('#caption',caption);
    await page.click('#render');
    await page.waitForFunction(()=>document.querySelector('#render').disabled===false,{timeout:65000});
    const status=await page.$eval('#status',e=>e.textContent);
    if(!status.startsWith('完成'))throw Error(status+' '+errors.join(' | '));
    await page.waitForFunction(()=>{const i=document.querySelector('#preview');return i.complete&&i.naturalWidth>0;});
    const info=await page.$eval('#preview',async im=>{
      const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;
      const ctx=c.getContext('2d');ctx.drawImage(im,0,0);
      const pixels=ctx.getImageData(0,0,c.width,c.height).data;
      const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',pixels))].map(x=>x.toString(16).padStart(2,'0')).join('');
      return {width:c.width,height:c.height,pixelsSha256:sha,metrics:document.querySelector('#metrics').textContent,download:!document.querySelector('#download').hidden};
    });
    if(screenshot)await page.screenshot({path:resolve(results,screenshot),fullPage:true});
    return info;
  }
  const first=await render('16:9','right','先找主角','desktop.png');
  assert.deepEqual([first.width,first.height],[1280,720]);
  assert.equal(first.download,true);
  const downloads=await mkdtemp(resolve(results,'download-'));
  const session=await page.createCDPSession();
  await session.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await page.click('#download');
  let downloaded;
  for(let i=0;i<100;i++){try{downloaded=await readFile(resolve(downloads,'studio-preview.png'));break;}catch{await new Promise(r=>setTimeout(r,50));}}
  assert.ok(downloaded); assert.deepEqual([...downloaded.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  assert.equal(downloaded.readUInt32BE(16),1280);assert.equal(downloaded.readUInt32BE(20),720);
  evidence.downloadedPngBytes=downloaded.length;
  evidence.cold=first;evidence.bytesAfterCold={...servers.metrics};
  const second=await render('9:16','right','框往右移','vertical.png');
  assert.deepEqual([second.width,second.height],[720,1280]);
  evidence.warm=second;
  evidence.warmWide=[];
  for(let i=0;i<3;i++){const warm=await render('16:9','right','先找主角');assert.equal(warm.pixelsSha256,first.pixelsSha256);evidence.warmWide.push(warm);}
  evidence.bytesAfterWarm={...servers.metrics};
  assert.deepEqual(evidence.bytesAfterWarm,evidence.bytesAfterCold,'No additional server payload on warm render');
  // Real user-selected local input (same repo sample) and mobile viewport.
  const file=await page.$('#source');
  await file.uploadFile(resolve(root,'../../examples/starter/assets/window.png'));
  await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:1});
  const local=await render('16:9','right','先找主角','mobile.png');
  assert.equal(local.pixelsSha256,first.pixelsSha256,'Same input/request must give same pixels');
  evidence.localInput=local;
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  assert.equal(overflow,false);
  // Reject malformed data, retry, no fallback to prior preview.
  const invalid=resolve(results,'invalid.png');await writeFile(invalid,'not a PNG');
  await (await page.$("#source")).uploadFile(invalid);await page.click('#render');
  await page.waitForFunction(()=>document.querySelector('#render').disabled===false,{timeout:65000});
  assert.match(await page.$eval('#status',e=>e.textContent),/無法產生/);
  assert.equal(await page.$eval('#download',e=>e.hidden),true);
  await (await page.$('#source')).uploadFile(resolve(root,'../../examples/starter/assets/window.png'));
  // A cold worker is started (not just queued) before we cancel, then retry on the same page.
  await page.click('#render');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已交給'),{timeout:10000});
  await page.click('#cancel');
  assert.match(await page.$eval('#status',e=>e.textContent),/已取消/);
  assert.equal(await page.$eval('#download',e=>e.hidden),true);
  evidence.cancelledActiveWorker=true;
  const retry=await render('16:9','right','先找主角');
  assert.equal(retry.pixelsSha256,first.pixelsSha256);
  evidence.retry=retry;evidence.invalidRejected=true;evidence.mobileNoHorizontalOverflow=true;
  evidence.bytesFinal={...servers.metrics};
  assert.equal(servers.metrics.forbidden,0);
  assert.equal(servers.metrics.rejectedMethods,0);
  console.log(JSON.stringify(evidence,null,2));
  await writeFile(resolve(results,'browser-report.json'),JSON.stringify(evidence,null,2)+'\n');
}catch(error){console.error(error.message,evidence);throw error;}
finally{await browser?.close();await servers.close();}
