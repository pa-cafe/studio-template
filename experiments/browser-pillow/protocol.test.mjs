import test from 'node:test';
import assert from 'node:assert/strict';
import {validRequest, validResult, MAX_INPUT, APP_ORIGIN, RUNNER_ORIGIN} from './protocol.mjs';
const id='550e8400-e29b-41d4-a716-446655440000';
const job={type:'render',id,aspect:'16:9',frame:'right',caption:'先找主角',input:null};
test('strict data-only recipe',()=>{
  assert.equal(validRequest(job),true);
  for (const bad of [{...job,code:'import js'}, {...job,caption:'任意程式'}, {...job,frame:'../'}, {...job,input:new ArrayBuffer(MAX_INPUT+1)}, {...job,input:new Uint8Array(2)}, {...job,id:'x'}, {...job,aspect:'4k'}]) assert.equal(validRequest(bad),false);
});
test('origins differ and returned PNG has exact job id, dimensions, header and limits',()=>{
  assert.notEqual(new URL(APP_ORIGIN).hostname,new URL(RUNNER_ORIGIN).hostname);
  const header=new Uint8Array(33);header.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
  new DataView(header.buffer).setUint32(16,1280);new DataView(header.buffer).setUint32(20,720);
  const msg={type:'result',id,png:header.buffer,initMs:10,renderMs:20,width:1280,height:720};
  assert.equal(validResult(msg,id),true);
  assert.equal(validResult({...msg,id:'wrong'},id),false);
  assert.equal(validResult({...msg,png:new ArrayBuffer(8)},id),false);
  assert.equal(validResult({...msg,width:1920},id),false);
});
