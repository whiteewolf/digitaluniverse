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
const AURA_URL = process.env.AURA_URL || 'https://aura.ilieff.me';
const MAX_BODY = 8192;
const PROJECTS = {shift:{name:'ShiftMaster',url:SHIFT_URL},motor:{name:'MotorVault',url:MOTOR_URL},aura:{name:'AURA OS',url:AURA_URL}};
const LEVELS = ['operational','degraded','restoring','major','unavailable'];
const DEFAULT_PROJECTS = {shift:{level:'operational',locked:false,mode:'manual',note:''},motor:{level:'operational',locked:false,mode:'manual',note:''},aura:{level:'operational',locked:false,mode:'manual',note:''}};
function normalizeProject(value,defaultValue){
  const v=(value&&typeof value==='object')?value:{};
  return {level:LEVELS.includes(v.level)?v.level:defaultValue.level,locked:!!v.locked,mode:v.mode==='automatic'?'automatic':'manual',note:typeof v.note==='string'?v.note.slice(0,160):'',updated:Number.isFinite(v.updated)?v.updated:0};
}
function projectSettings(){return Object.fromEntries(Object.keys(PROJECTS).map(key=>[key,normalizeProject(state.projects?.[key],DEFAULT_PROJECTS[key])]))}
function allowedRemote(url){try{const u=new URL(url);return u.protocol==='https:' && u.hostname.endsWith('.ilieff.me') && u.username==='' && u.password==='';}catch{return false;}}
const requestJson=async function(url){
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),3500);
  try{const response=await fetch(url,{signal:controller.signal,redirect:'error',headers:{'Accept':'application/json','User-Agent':'ILIEFF-Portal-Status/1.2'}});if(!response.ok)throw Error('HTTP '+response.status);return await response.json();}finally{clearTimeout(timer)}
};
let remoteCache={at:0,values:{}};
async function publicProjects(force=false){
  if(!force&&Date.now()-remoteCache.at<30000)return remoteCache.values;
  const configs=projectSettings();const entries=await Promise.all(Object.entries(PROJECTS).map(async([key,project])=>{
    const cfg=configs[key];const result={...cfg,name:project.name,source:'manual',online:null,checked:Date.now(),url:project.url};
    if(!project.url || !allowedRemote(project.url)){result.online=null;return [key,result];}
    try{
      // The public status endpoint is an optional integration. A missing endpoint is NOT a failure of the service.
      const data=await requestJson(project.url.replace(/\/$/,'')+'/api/public-status');
      result.online=true;
      if(cfg.mode==='automatic'&&data&&LEVELS.includes(data.level)&&typeof data.locked==='boolean'){
        result.level=data.level;result.locked=data.locked;result.note=typeof data.title==='string'?data.title.slice(0,160):'';result.source='automatic';result.updated=Number(data.updated)||cfg.updated;
      }
    } catch (e) {
      // Reachability can be ambiguous if the public endpoint is absent; probe a dedicated health endpoint.
      try{const health=await requestJson(project.url.replace(/\/$/,'')+'/health');result.online=health.ok===true?true:null;}
      catch{result.online=null;}
      if(cfg.mode==='automatic'){result.source='fallback';result.level=cfg.level;result.locked=cfg.locked;}
    }
    return [key,result];
  }));
  remoteCache={at:Date.now(),values:Object.fromEntries(entries)};return remoteCache.values;
}


// Universe Control 1.2 — persistent, owner-managed public metadata.
const NETWORK_LEVELS=LEVELS;
const THEMES=['cosmic','aurora','ember','violet','arctic'];
const PROJECT_META={shift:{version:'5.2.1',headline:'Умно управление на смени',features:['Календар и графици','Mission Control','Achievement Vault','Админ управление'],accent:'#59d9ff'},motor:{version:'2.0',headline:'Твоят автомобилен команден център',features:['Автомобилен гараж','История на обслужване','Разходи и гориво','Снимки и документи'],accent:'#fb8a71'},aura:{version:'1.1',headline:'Твоята персонална интелигентна вселена',features:['Daily Intelligence','ECHO & SIGNAL','Subscription Radar','WATCHTOWER & SCENES'],accent:'#af8cff'}};
const INIT_UNIVERSE={theme:'cosmic',spotlight:'shift',announcement:'',projects:{},releases:[],activity:[],feedback:[],checks:[],news:[]};
function universeConfig(){
 const value=state.universe||{};
 return {theme:THEMES.includes(value.theme)?value.theme:'cosmic',spotlight:PROJECTS[value.spotlight]?value.spotlight:'shift',announcement:typeof value.announcement==='string'?value.announcement.slice(0,320):'',projects:Object.fromEntries(Object.keys(PROJECTS).map(id=>[id,{...PROJECT_META[id],...(value.projects?.[id]||{})}])),releases:Array.isArray(value.releases)?value.releases.slice(-80):[],news:Array.isArray(value.news)?value.news.slice(-80):[]};
}
function addUniverse(kind,entry){
 const u={...(state.universe||{})};let items=Array.isArray(u[kind])?u[kind]:[];
 items.push(entry);u[kind]=items.slice(kind==='checks'?-2400:-250);
 saveState({...state,universe:u});
}
function publicUniverse(){const u=universeConfig();return {theme:u.theme,spotlight:u.spotlight,announcement:u.announcement,projects:u.projects,releases:u.releases.slice(-30).reverse(),news:u.news.slice(-30).reverse()};}
function recentChecks(){return Array.isArray(state.universe?.checks)?state.universe.checks:[];}
let samplingAt=0;
async function recordChecks(force=false){
 const now=Date.now();if(!force && now-samplingAt<60000)return;samplingAt=now;
 const projects=await publicProjects(force); const checks=recentChecks().slice(-2398);
 for(const [id,p] of Object.entries(projects))checks.push({id,at:now,online:p.online,level:p.level,locked:p.locked,source:p.source});
 try{saveState({...state,universe:{...(state.universe||{}),checks:checks.slice(-2400)}});}catch(e){console.error('Health sample could not be saved:',e.message)}
}
function uptimeStats(){const checks=recentChecks();return Object.fromEntries(Object.keys(PROJECTS).map(id=>{
 const recent=checks.filter(x=>x.id===id&&x.at>=Date.now()-30*86400000);
 const known=recent.filter(x=>typeof x.online==='boolean');
 const good=known.filter(x=>x.online).length;
 return [id,{total:known.length,successful:good,percent:known.length?Math.round(good/known.length*1000)/10:null,checks:recent.slice(-150)}];
}));}
function sanitizeHex(value){return typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value)?value:null;}
function safeText(value,max){return typeof value==='string'?value.trim().slice(0,max):'';}
function publicRelease(item){return {id:item.id,title:item.title,project:item.project,body:item.body,date:item.date};}

const authFailures = new Map();
const feedbackLimits=new Map();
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

  if(req.method==='GET' && pathname==='/api/universe') {if(state.locked&&!admin)return json(res,423,{error:'Порталът е заключен.'});const projects=await publicProjects();void recordChecks();const universe=publicUniverse();for(const id of ['shift','motor','aura']){if(projects[id].source==='automatic'&&allowedRemote(projects[id].url)){try{const remote=await requestJson(projects[id].url.replace(/\/$/,'')+'/api/public-meta');if(typeof remote.version==='string'&&remote.version.length<=30)universe.projects[id].version=remote.version;}catch{}}}return json(res,200,{...universe,status:projects});}
  if(req.method==='GET' && pathname==='/api/universe/history') return (state.locked&&!admin)?json(res,423,{error:'Порталът е заключен.'}):json(res,200,{uptime:uptimeStats(),activity:(state.universe?.activity||[]).filter(x=>!String(x.event).includes('Feedback')).slice(-70).reverse()});
  if(req.method==='GET' && pathname==='/api/universe/owner')return admin?json(res,200,{...publicUniverse(),feedback:(state.universe?.feedback||[]).slice(-100).reverse(),activity:(state.universe?.activity||[]).slice(-100).reverse()}):json(res,401,{error:'Нужен е администраторски достъп.'});
  if(req.method==='POST' && pathname==='/api/universe/feedback'){
    if(state.locked&&!admin)return json(res,423,{error:'Порталът е заключен.'});
    if(!sameOrigin(req))return json(res,403,{error:'Невалидна заявка.'});
    const data=await readBody(req);
    const message=safeText(data.message,600),name=safeText(data.name,60);
    if(message.length<8 || message.length>600 || name.length>60)return json(res,400,{error:'Напиши поне 8 символа.'});
    const latest=feedbackLimits.get(rateKey(req))||0;if(Date.now()-latest<90000)return json(res,429,{error:'Изчакай преди ново съобщение.'});
    feedbackLimits.set(rateKey(req),Date.now());
    try{addUniverse('feedback',{id:crypto.randomUUID(),date:new Date().toISOString(),name:name||'Посетител',message});}catch{return json(res,500,{error:'Проблем със запазването.'});}
    return json(res,200,{ok:true});
  }
  if(req.method==='POST' && pathname==='/api/universe/owner'){
    if(!sameOrigin(req)||!admin)return json(res,403,{error:'Нямате право.'});
    const data=await readBody(req);const action=data.action;
    const u={...(state.universe||{})}, cfg=universeConfig();let event='';
    if(action==='settings'){
      if(!THEMES.includes(data.theme)||!PROJECTS[data.spotlight]||typeof data.announcement!=='string'||data.announcement.length>320)return json(res,400,{error:'Невалидни настройки.'});
      u.theme=data.theme;u.spotlight=data.spotlight;u.announcement=data.announcement.trim();event='Променени настройки на портала';
    }else if(action==='project'){
      if(!PROJECTS[data.project])return json(res,400,{error:'Невалиден проект.'});
      const p=cfg.projects[data.project];const accent=sanitizeHex(data.accent);
      if(!accent||typeof data.version!=='string'||data.version.length>30||typeof data.headline!=='string'||data.headline.length>120||!Array.isArray(data.features)||data.features.length>12||data.features.some(x=>typeof x!=='string'||x.length>70))return json(res,400,{error:'Невалидни данни за проекта.'});
      u.projects={...(u.projects||{}),[data.project]:{...p,accent,version:data.version.trim(),headline:data.headline.trim(),features:data.features.map(x=>x.trim()).filter(Boolean)}};event='Актуализирана карта: '+PROJECTS[data.project].name;
    }else if(action==='release'||action==='news'){
      if(!PROJECTS[data.project]||typeof data.title!=='string'||data.title.trim().length<3||data.title.length>100||typeof data.body!=='string'||data.body.length>750)return json(res,400,{error:'Невалидно съобщение.'});
      const item={id:crypto.randomUUID(),project:data.project,title:data.title.trim(),body:data.body.trim(),date:new Date().toISOString()};
      u[action==='release'?'releases':'news']=[...(u[action==='release'?'releases':'news']||[]),item].slice(-80);event='Публикувано: '+item.title;
    }else if(action==='delete-feedback'){
      if(typeof data.id!=='string')return json(res,400,{error:'Невалиден запис.'});
      u.feedback=(u.feedback||[]).filter(x=>x.id!==data.id);event='Изтрито съобщение от Feedback Center';
    }else return json(res,400,{error:'Непознато действие.'});
    u.activity=[...(u.activity||[]),{date:new Date().toISOString(),event}].slice(-250);
    try{saveState({...state,universe:u});remoteCache.at=0;}catch(e){return json(res,500,{error:'Неуспешен запис. Провери STATE_DIR.'});}
    return json(res,200,{ok:true});
  }

  if(req.method==='GET' && pathname==='/api/site') return json(res,200,{locked: !!state.locked,message:state.message,changed:state.changed,admin,shiftUrl:SHIFT_URL,motorUrl:MOTOR_URL,auraUrl:AURA_URL});
  if(req.method==='GET' && pathname==='/api/admin') return admin?json(res,200,{locked:!!state.locked,message:state.message,changed:state.changed,projects:projectSettings()}):json(res,401,{error:'Не сте влезли като администратор.'});
  if(req.method==='GET' && pathname==='/api/projects') {
    if(state.locked&&!admin)return json(res,423,{error:'Порталът е заключен.'});
    const result=await publicProjects();void recordChecks();return json(res,200,{projects:result,checked:Date.now()});
  }
  if(req.method==='POST' && pathname==='/api/admin/projects'){
    if(!sameOrigin(req))return json(res,403,{error:'Невалидна заявка.'});
    if(!admin)return json(res,401,{error:'Нямате право за тази промяна.'});
    const data=await readBody(req);
    if(!data||!PROJECTS[data.project]||!LEVELS.includes(data.level)||typeof data.locked!=='boolean'||!['manual','automatic'].includes(data.mode)||typeof data.note!=='string'||data.note.length>160)return json(res,400,{error:'Невалидни настройки на проект.'});
    const next={...state,projects:{...projectSettings(),[data.project]:{level:data.level,locked:data.locked,mode:data.mode,note:data.note.trim(),updated:Date.now()}}};
    try{saveState(next);remoteCache.at=0;}catch(e){return json(res,500,{error:'Неуспешен запис. Провери STATE_DIR.'});}
    return json(res,200,{ok:true,projects:projectSettings()});
  }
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
    const next={...state,locked:body.locked,message:body.message.trim()||'Порталът временно е недостъпен.',changed:new Date().toISOString()};
    try{saveState(next);}catch(err){console.error('State save failed:',err);return json(res,500,{error:'Състоянието не можа да се запази. Провери STATE_DIR и Railway Volume.'});}
    return json(res,200,{ok:true,...next});
  }
  if(req.method==='GET' && pathname==='/health') return json(res,200,{ok:true});
  if(req.method!=='GET' && req.method!=='HEAD') return send(res,405,'Method not allowed','text/plain; charset=utf-8');
  if(pathname==='/universe')return serve(res,state.locked&&!admin?'locked.html':'universe.html');
  if(pathname==='/status')return serve(res,state.locked&&!admin?'locked.html':'status.html');
  if(pathname==='/control'||pathname==='/control/')return serve(res,'control.html');
  if(pathname==='/favicon.svg')return serve(res,'favicon.svg');
  if(['/styles.css','/site.js','/control.js','/locked.js','/universe.css','/universe.js','/owner.js'].includes(pathname))return serve(res,pathname.slice(1));
  if(pathname==='/'||pathname==='/index.html')return serve(res,state.locked&&!admin?gateHtml():'index.html');
  return send(res,404,'Страницата не е намерена.','text/plain; charset=utf-8');
 } catch(err){console.error(err); if(!res.headersSent)json(res,500,{error:'Вътрешна грешка.'});}
});
if(require.main===module){server.listen(PORT,HOST,()=>console.log(`ILIEFF.ME listening on ${PORT}; locked=${state.locked}`)); const monitor=setInterval(()=>recordChecks().catch(e=>console.warn('Health monitor:',e.message)),60_000);monitor.unref();}
module.exports={server};
