'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('qrcode');

for (const line of (fs.existsSync(path.join(__dirname,'.env'))?fs.readFileSync(path.join(__dirname,'.env'),'utf8').split(/\r?\n/):[])) {
  const match=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if(!match||Object.prototype.hasOwnProperty.call(process.env,match[1]))continue;
  let value=match[2];if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);else value=value.replace(/\s+#.*$/,'');
  process.env[match[1]]=value;
}

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_FILE = path.join(__dirname, process.env.DATA_FILE || 'data/merkado.json');
const HORIZON = 'https://horizon-testnet.stellar.org';
const SESSION_MS = 1000 * 60 * 60 * 24 * 14;
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.ico':'image/x-icon' };
const loginAttempts = new Map();

fs.mkdirSync(path.dirname(DATA_FILE), { recursive:true });
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({users:[],sessions:[],requests:[]}, null, 2));

function readDb(){ try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return {users:[],sessions:[],requests:[]}; } }
function writeDb(db){ const tmp = `${DATA_FILE}.tmp`; fs.writeFileSync(tmp, JSON.stringify(db, null, 2), {mode:0o600}); fs.renameSync(tmp, DATA_FILE); }
function id(){ return crypto.randomUUID(); }
function hash(value){ return crypto.createHash('sha256').update(value).digest('hex'); }
function passwordHash(password, salt=crypto.randomBytes(16).toString('hex')){ return {salt,hash:crypto.scryptSync(password,salt,64).toString('hex')}; }
function validAddress(value){ return /^G[A-Z2-7]{55}$/.test(value||''); }
function send(res,status,data,headers={}){ res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(data)); }
function cookie(res,value,maxAge=SESSION_MS/1000){ res.setHeader('Set-Cookie',`merkado_session=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV==='production'?'; Secure':''}`); }
function getCookie(req,key){ const cookies=Object.fromEntries((req.headers.cookie||'').split(';').map(v=>v.trim().split(/=(.*)/s).slice(0,2)).filter(v=>v.length===2)); return cookies[key]||''; }
function userFor(req){ const token=getCookie(req,'merkado_session');if(!token)return null;const db=readDb(),session=db.sessions.find(s=>s.tokenHash===hash(token)&&s.expiresAt>Date.now());if(!session)return null;return db.users.find(u=>u.id===session.userId)||null; }
function safeUser(user){return {id:user.id,email:user.email,merchantName:user.merchantName,publicKey:user.publicKey||''};}
function readBody(req){return new Promise((resolve,reject)=>{let data='';req.on('data',chunk=>{data+=chunk;if(data.length>16_384){reject(new Error('La solicitud es demasiado grande'));req.destroy();}});req.on('end',()=>{try{resolve(JSON.parse(data||'{}'));}catch{reject(new Error('El formato de la solicitud no es válido'));}});req.on('error',reject);});}
function cleanText(v,max=60){return typeof v==='string'?v.trim().slice(0,max):'';}
function limited(key){ const now=Date.now(),arr=(loginAttempts.get(key)||[]).filter(t=>now-t<15*60_000);if(arr.length>=10){loginAttempts.set(key,arr);return true;}arr.push(now);loginAttempts.set(key,arr);return false; }

async function verifyOnStellar(request,recipient){
  const base=`${HORIZON}/accounts/${encodeURIComponent(recipient)}`;
  const account=await fetch(base);if(account.status===404)return {ok:false,message:'La cuenta receptora aún no existe en Testnet. Solicita XLM de prueba en Configuración.'};if(!account.ok)throw new Error('Stellar Horizon no está disponible. Intenta nuevamente.');
  let url=`${base}/transactions?limit=200&order=desc&include_failed=false`,examined=0;
  while(url&&examined<1000){const response=await fetch(url);if(!response.ok)throw new Error('No se pudo consultar el historial de Stellar.');const page=await response.json();for(const tx of page._embedded.records){examined++;if(tx.memo_type!=='text'||tx.memo!==request.memo)continue;const opsResponse=await fetch(`${HORIZON}/transactions/${tx.hash}/operations`);if(!opsResponse.ok)continue;const ops=await opsResponse.json();for(const op of ops._embedded.records){const asset=op.asset_type==='native'?'XLM':`${op.asset_code}:${op.asset_issuer}`;if(op.type==='payment'&&op.to===recipient&&asset===request.asset&&Number(op.amount)===Number(request.amount))return {ok:true,hash:tx.hash,createdAt:tx.created_at};}}
    url=page._links?.next?.href||null;
  }
  return {ok:false,message:'Todavía no encontramos un pago que coincida con el importe y el memo.'};
}

async function api(req,res,url){
  const route=url.pathname,method=req.method;
  try{
    if(route==='/api/health'&&method==='GET')return send(res,200,{ok:true,network:'testnet'});
    if(route==='/api/qr'&&method==='GET'){const data=url.searchParams.get('data')||'';if(!data||data.length>3000)return send(res,400,{error:'Enlace QR inválido'});const png=await QRCode.toBuffer(data,{type:'png',width:300,margin:2,errorCorrectionLevel:'M',color:{dark:'#173f31',light:'#ffffff'}});res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(png);}
    if(route==='/api/register'&&method==='POST'){
      const body=await readBody(req),email=cleanText(body.email,120).toLowerCase(),merchantName=cleanText(body.merchantName,60),password=String(body.password||'');if(!/^\S+@\S+\.\S+$/.test(email))return send(res,400,{error:'Ingresa un correo válido.'});if(password.length<10)return send(res,400,{error:'La contraseña debe tener al menos 10 caracteres.'});if(!merchantName)return send(res,400,{error:'Ingresa el nombre de tu comercio.'});
      const db=readDb();if(db.users.some(u=>u.email===email))return send(res,409,{error:'Ya existe una cuenta con ese correo.'});const secret=passwordHash(password),user={id:id(),email,merchantName,publicKey:'',...secret,createdAt:new Date().toISOString()};db.users.push(user);const token=crypto.randomBytes(32).toString('base64url');db.sessions.push({userId:user.id,tokenHash:hash(token),expiresAt:Date.now()+SESSION_MS});writeDb(db);cookie(res,token);return send(res,201,{user:safeUser(user)});
    }
    if(route==='/api/login'&&method==='POST'){
      const body=await readBody(req),email=cleanText(body.email,120).toLowerCase(),key=req.socket.remoteAddress||'unknown';if(limited(key))return send(res,429,{error:'Demasiados intentos. Espera 15 minutos y vuelve a intentar.'});const db=readDb(),user=db.users.find(u=>u.email===email);if(!user||passwordHash(String(body.password||''),user.salt).hash!==user.hash)return send(res,401,{error:'Correo o contraseña incorrectos.'});loginAttempts.delete(key);const token=crypto.randomBytes(32).toString('base64url');db.sessions=db.sessions.filter(s=>s.expiresAt>Date.now());db.sessions.push({userId:user.id,tokenHash:hash(token),expiresAt:Date.now()+SESSION_MS});writeDb(db);cookie(res,token);return send(res,200,{user:safeUser(user)});
    }
    if(route==='/api/logout'&&method==='POST'){const token=getCookie(req,'merkado_session'),db=readDb();db.sessions=db.sessions.filter(s=>s.tokenHash!==hash(token));writeDb(db);cookie(res,'',0);return send(res,200,{ok:true});}
    if(route==='/api/me'&&method==='GET'){const user=userFor(req);return user?send(res,200,{user:safeUser(user)}):send(res,401,{error:'Inicia sesión para continuar.'});}
    const publicPay=route.match(/^\/api\/pay\/([\w-]+)(?:\/(verify))?$/);if(publicPay&&method==='GET'&&!publicPay[2]){const db=readDb(),r=db.requests.find(x=>x.id===publicPay[1]);if(!r)return send(res,404,{error:'Solicitud de pago no encontrada.'});const owner=db.users.find(u=>u.id===r.userId);return owner?send(res,200,{request:publicRequest(r),merchantName:owner.merchantName,publicKey:owner.publicKey}):send(res,404,{error:'Solicitud de pago no encontrada.'});}
    if(publicPay&&method==='POST'&&publicPay[2]){const db=readDb(),r=db.requests.find(x=>x.id===publicPay[1]);if(!r)return send(res,404,{error:'Solicitud de pago no encontrada.'});const owner=db.users.find(u=>u.id===r.userId);if(!owner?.publicKey)return send(res,400,{error:'El comercio aún no configuró una dirección receptora.'});const result=await verifyOnStellar(r,owner.publicKey);if(!result.ok)return send(res,200,{verified:false,message:result.message});r.status='paid';r.txHash=result.hash;r.paidAt=result.createdAt;writeDb(db);return send(res,200,{verified:true,request:publicRequest(r)});}
    const user=userFor(req);if(!user)return send(res,401,{error:'Tu sesión venció. Vuelve a iniciar sesión.'});
    if(route==='/api/friendbot'&&method==='POST'){if(!validAddress(user.publicKey))return send(res,400,{error:'Guarda primero una dirección pública Stellar válida.'});const funded=await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(user.publicKey)}`);if(!funded.ok){const detail=await funded.text();return send(res,502,{error:detail.includes('already funded')?'La cuenta ya fue financiada o alcanzó su límite.': 'Friendbot no pudo financiar la cuenta. Comprueba que sea una dirección Testnet.'});}return send(res,200,{message:'XLM de prueba solicitado. Puede tardar unos segundos en aparecer.'});}
    if(route==='/api/settings'&&method==='PATCH'){const body=await readBody(req),db=readDb(),current=db.users.find(u=>u.id===user.id);if(body.merchantName!==undefined){const name=cleanText(body.merchantName,60);if(!name)return send(res,400,{error:'El nombre del comercio es obligatorio.'});current.merchantName=name;}if(body.publicKey!==undefined){const key=cleanText(body.publicKey,56);if(key&&!validAddress(key))return send(res,400,{error:'La dirección pública Stellar no es válida.'});current.publicKey=key;}writeDb(db);return send(res,200,{user:safeUser(current)});}
    if(route==='/api/requests'&&method==='GET'){const db=readDb(),requests=db.requests.filter(r=>r.userId===user.id).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));return send(res,200,{requests});}
    if(route==='/api/requests'&&method==='POST'){const body=await readBody(req),amount=Number(body.amount),label=cleanText(body.label,60);if(!user.publicKey)return send(res,400,{error:'Configura primero la dirección Stellar receptora.'});if(!validAddress(user.publicKey))return send(res,400,{error:'La dirección Stellar guardada no es válida.'});if(!label)return send(res,400,{error:'Escribe un concepto para el cobro.'});if(!Number.isFinite(amount)||amount<=0||amount>1_000_000_000||Number(amount.toFixed(7))!==amount)return send(res,400,{error:'El importe debe ser positivo y tener hasta 7 decimales.'});const memo=`mk${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`.slice(0,28),request={id:id(),userId:user.id,label,amount:amount.toFixed(7).replace(/0+$/,'').replace(/\.$/,''),asset:'XLM',memo,status:'pending',createdAt:new Date().toISOString()};const db=readDb();db.requests.push(request);writeDb(db);return send(res,201,{request});}
    const verify=route.match(/^\/api\/requests\/([\w-]+)\/verify$/);if(verify&&method==='POST'){const db=readDb(),r=db.requests.find(x=>x.id===verify[1]&&x.userId===user.id);if(!r)return send(res,404,{error:'Solicitud no encontrada.'});const result=await verifyOnStellar(r,user.publicKey);if(!result.ok)return send(res,200,{verified:false,message:result.message});r.status='paid';r.txHash=result.hash;r.paidAt=result.createdAt;writeDb(db);return send(res,200,{verified:true,request:r});}
    return send(res,404,{error:'Ruta API no encontrada.'});
  }catch(error){console.error(error);if(!res.headersSent)return send(res,500,{error:error.message||'Error interno del servidor.'});res.end();}
}

function publicRequest(r){return {id:r.id,label:r.label,amount:r.amount,asset:r.asset,memo:r.memo,status:r.status,createdAt:r.createdAt,paidAt:r.paidAt||null,txHash:r.txHash||null};}
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/'))return api(req,res,url);
  const relative=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/,''),file=path.resolve(__dirname,relative);
  if(!file.startsWith(path.resolve(__dirname)+path.sep))return send(res,403,{error:'Forbidden'});
  fs.readFile(file,(error,content)=>{if(error){if(path.extname(file)===''){return fs.readFile(path.join(__dirname,'index.html'),(fallback,html)=>fallback?send(res,404,{error:'Not found'}):(res.writeHead(200,{'Content-Type':MIME['.html'],'X-Content-Type-Options':'nosniff'}),res.end(html)));}return send(res,404,{error:'Not found'});}res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'});res.end(content);});
});
server.listen(PORT,HOST,()=>console.log(`MERKADO listo en http://${HOST}:${PORT}`));

module.exports={passwordHash,validAddress,publicRequest,verifyOnStellar};
