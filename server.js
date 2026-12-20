'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8080);
const HOST = '0.0.0.0';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'storage');
const STATE_PATH = path.join(STATE_DIR, 'portal-state.json');
const PUBLIC = path.join(__dirname, 'public');
const SHIFT_URL = process.env.SHIFTMASTER_URL || 'https://shift.ilieff.me';
const MOTOR_URL = process.env.MOTORVAULT_URL || '';
const MAX_BODY = 8192;
const authFailures = new Map();
const mime = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon' };
let state = { locked: process.env.SITE_LOCKED === 'true', message: 'Порталът временно е затворен. Благодарим за разбирането.', changed: new Date().toISOString() };
try { fs.mkdirSync(STATE_DIR, {recursive:true}); if(fs.existsSync(STATE_PATH)) state = {...state, ...JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))}; }
catch(err) { console.error('Cannot read site state:', err.message); }
function saveState(next) {
  const tmp = STATE_PATH + '.tmp';
  fs.mkdirSync(STATE_DIR, {recursive:true});
  fs.writeFileSync(tmp, JSON.stringify(next,null,2), {mode:0o600});
  fs.renameSync(tmp, STATE_PATH);
  state = next;
}
function cspForHtml(body) {
  const html = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(x => "'sha256-"+crypto.createHash('sha256').update(x[1]).digest('base64')+"'");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => "'sha256-"+crypto.createHash('sha256').update(x[1]).digest('base64')+"'");
  return "default-src 'self'; img-src 'self' data:; connect-src 'self'; style-src 'self' "+styles.join(' ')+"; script-src 'self' "+scripts.join(' ')+"; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
}
function send(res, code, body, type='text/html; charset=utf-8', headers={}) {
  res.writeHead(code, {'Content-Type':type, 'Cache-Control':'no-store, max-age=0', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', 'X-Frame-Options':'DENY', 'Content-Security-Policy':cspForHtml(body), ...headers}); res.end(body);
}
const json = (res, code, value, headers) => send(res, code, JSON.stringify(value), 'application/json; charset=utf-8', headers);
function safeEqual(a,b) { const x=crypto.createHash('sha256').update(a).digest(); const y=crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x,y); }
function makeToken() { const data=Buffer.from(JSON.stringify({exp:Date.now()+7*864e5,nonce:crypto.randomBytes(12).toString('hex')})).toString('base64url'); const sig=crypto.createHmac('sha256',SESSION_SECRET).update(data).digest('base64url'); return data+'.'+sig; }
function isAdmin(req) {
  if(!SESSION_SECRET || !ADMIN_PASSWORD) return false;
  const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('ilieff_admin='));
  if(!cookie) return false;
  const [data,sig,extra]=cookie.slice(13).split('.'); if(!data||!sig||extra) return false;
  const expected=crypto.createHmac('sha256',SESSION_SECRET).update(data).digest('base64url');
  if(!safeEqual(sig,expected)) return false;
  try { const val=JSON.parse(Buffer.from(data,'base64url').toString('utf8')); return Number.isFinite(val.exp)&&val.exp>Date.now(); } catch {return false;}
}
function cookie(req, token) { const secure = req.socket.encrypted || req.headers['x-forwarded-proto']==='https'; return `ilieff_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token?'604800':'0'}${secure?'; Secure':''}`; }
function sameOrigin(req) {
  const origin=req.headers.origin;
  if(!origin) return false;
  try { const u=new URL(origin); const host=req.headers['x-forwarded-host'] || req.headers.host; return u.host===host && (u.protocol==='https:' || (u.protocol==='http:' && ['localhost','127.0.0.1'].includes(u.hostname))); } catch {return false;}
}
function readBody(req) {return new Promise((resolve,reject)=>{let buf='';req.on('data',x=>{buf+=x; if(buf.length>MAX_BODY){reject(new Error('Payload too large'));req.destroy();}});req.on('end',()=>{try{resolve(JSON.parse(buf||'{}'));}catch{reject(new Error('Invalid JSON'));}});req.on('error',reject);});}
function serve(res, filename, code=200) {let full=path.join(PUBLIC, filename);try {const ext=path.extname(filename); const data=fs.readFileSync(full);send(res,code,data,mime[ext]||'application/octet-stream');} catch {send(res,404,'Not found','text/plain; charset=utf-8');}}
function gateHtml() { return 'locked.html'; }
function rateKey(req){ return (req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').toString().split(',')[0].trim(); }
const server=http.createServer(async(req,res)=>{
 try {
  const url=new URL(req.url,'http://localhost'); const pathname=url.pathname; const admin=isAdmin(req);
  if(req.method==='GET' && pathname==='/api/site') return json(res,200,{locked: !!state.locked,message:state.message,changed:state.changed,admin,shiftUrl:SHIFT_URL,motorUrl:MOTOR_URL});
  if(req.method==='GET' && pathname==='/api/admin') return admin?json(res,200,{locked:!!state.locked,message:state.message,changed:state.changed}):json(res,401,{error:'Не сте влезли като администратор.'});
  if(req.method==='POST' && pathname==='/api/login') {
    if(!sameOrigin(req)) return json(res,403,{error:'Невалидна заявка.'});
    if(!ADMIN_PASSWORD||!SESSION_SECRET) return json(res,503,{error:'Задай ADMIN_PASSWORD и SESSION_SECRET в Railway Variables.'});
    const key=rateKey(req);const info=authFailures.get(key)||{count:0,until:0}; if(info.until>Date.now()) return json(res,429,{error:'Твърде много опити. Опитай по-късно.'});
    const data=await readBody(req); if(typeof data.password!=='string'||!safeEqual(data.password,ADMIN_PASSWORD)) {info.count++;if(info.count>=5){info.until=Date.now()+15*60*1000;info.count=0;} authFailures.set(key,info);return json(res,401,{error:'Грешна парола.'});}
    authFailures.delete(key);return json(res,200,{ok:true},{'Set-Cookie':cookie(req,makeToken())});
  }
  if(req.method==='POST' && pathname==='/api/logout') {if(!sameOrigin(req))return json(res,403,{error:'Невалидна заявка.'});return json(res,200,{ok:true},{'Set-Cookie':cookie(req,'')});}
  if(req.method==='POST' && pathname==='/api/admin/state') {
    if(!sameOrigin(req)) return json(res,403,{error:'Невалидна заявка.'});
    if(!admin) return json(res,401,{error:'Нямате право за тази промяна.'});
    const body=await readBody(req);
    if(typeof body.locked!=='boolean'||typeof body.message!=='string'||body.message.length>240)return json(res,400,{error:'Невалидни настройки.'});
    const next={locked:body.locked,message:body.message.trim()||'Порталът временно е недостъпен.',changed:new Date().toISOString()};
    try{saveState(next);}catch(err){console.error('State save failed:',err);return json(res,500,{error:'Състоянието не можа да се запази. Провери STATE_DIR и Railway Volume.'});}
    return json(res,200,{ok:true,...next});
  }
  if(req.method==='GET' && pathname==='/health') return json(res,200,{ok:true});
  if(req.method!=='GET' && req.method!=='HEAD') return send(res,405,'Method not allowed','text/plain; charset=utf-8');
  if(pathname==='/control'||pathname==='/control/')return serve(res,'control.html');
  if(pathname==='/favicon.svg')return serve(res,'favicon.svg');
  if(['/styles.css','/site.js','/control.js','/locked.js'].includes(pathname))return serve(res,pathname.slice(1));
  if(pathname==='/'||pathname==='/index.html')return serve(res,state.locked&&!admin?gateHtml():'index.html');
  return send(res,404,'Страницата не е намерена.','text/plain; charset=utf-8');
 } catch(err){console.error(err); if(!res.headersSent)json(res,500,{error:'Вътрешна грешка.'});}
});
if(require.main===module)server.listen(PORT,HOST,()=>console.log(`ILIEFF.ME listening on ${PORT}; locked=${state.locked}`));
module.exports={server};
