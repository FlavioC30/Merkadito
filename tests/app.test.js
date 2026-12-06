'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');

test('flujo de cuenta, solicitudes, aislamiento de comercios y QR',async t=>{
  const port=4200+Math.floor(Math.random()*1200),file=`data/test-${process.pid}.json`;
  const child=spawn(process.execPath,['server.js'],{cwd:process.cwd(),env:{...process.env,PORT:String(port),DATA_FILE:file},stdio:'ignore'});
  t.after(()=>{child.kill();try{fs.unlinkSync(file)}catch{}});
  const origin=`http://127.0.0.1:${port}`;let ready=false;
  for(let i=0;i<60;i++){try{const r=await fetch(`${origin}/api/health`);if(r.ok){ready=true;break}}catch{}await new Promise(resolve=>setTimeout(resolve,100));}
  assert.equal(ready,true,'server should start');
  const call=async(path,options={})=>{const r=await fetch(origin+path,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{})}});const type=r.headers.get('content-type')||'';return {status:r.status,headers:r.headers,body:type.includes('application/json')?await r.json():Buffer.from(await r.arrayBuffer())}};
  const key='G'+'A'.repeat(55);
  const register=await call('/api/register',{method:'POST',body:JSON.stringify({email:'shop@example.com',password:'secure-pass-123',merchantName:'Tienda Uno'})});
  assert.equal(register.status,201);const cookie=register.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/me',{headers:{Cookie:cookie}})).body.user.email,'shop@example.com');
  assert.equal((await call('/api/requests')).status,401);
  assert.equal((await call('/api/settings',{method:'PATCH',headers:{Cookie:cookie},body:JSON.stringify({publicKey:'invalid'})})).status,400);
  await call('/api/settings',{method:'PATCH',headers:{Cookie:cookie},body:JSON.stringify({publicKey:key})});
  const created=await call('/api/requests',{method:'POST',headers:{Cookie:cookie},body:JSON.stringify({label:'Pedido 123',amount:'2.5'})});
  assert.equal(created.status,201);const request=created.body.request;
  assert.equal(request.status,'pending');assert.equal(request.asset,'XLM');assert.ok(request.memo.length<=28);
  const publicPay=await call(`/api/pay/${request.id}`);assert.equal(publicPay.status,200);assert.equal(publicPay.body.publicKey,key);assert.equal(publicPay.body.merchantName,'Tienda Uno');
  const other=await call('/api/register',{method:'POST',body:JSON.stringify({email:'other@example.com',password:'another-pass-123',merchantName:'Otro comercio'})});
  const otherCookie=other.headers.get('set-cookie').split(';')[0];assert.equal((await call('/api/requests',{headers:{Cookie:otherCookie}})).body.requests.length,0);
  const png=await call(`/api/qr?data=${encodeURIComponent(`${origin}/?p=${request.id}`)}`);assert.equal(png.status,200);assert.equal(png.headers.get('content-type'),'image/png');assert.deepEqual([...png.body.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  const login=await call('/api/login',{method:'POST',body:JSON.stringify({email:'shop@example.com',password:'secure-pass-123'})});assert.equal(login.status,200);
  assert.equal((await call('/api/logout',{method:'POST',headers:{Cookie:cookie}})).status,200);
  assert.equal((await call('/api/me',{headers:{Cookie:cookie}})).status,401);
});
