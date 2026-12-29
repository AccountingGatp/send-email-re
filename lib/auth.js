'use strict';
const crypto=require('node:crypto');
const STATE='__Host-gatp_oauth',SESSION='__Host-gatp_session';
function config(){const c={base:(process.env.APP_BASE_URL||'https://send-email-re.vercel.app').replace(/\/$/,''),id:(process.env.GMAIL_CLIENT_ID||'').trim(),secret:(process.env.GMAIL_CLIENT_SECRET||'').trim(),key:(process.env.APP_SESSION_SECRET||'').trim(),sender:(process.env.GMAIL_SENDER_EMAIL||'').trim().toLowerCase()};try{const u=new URL(c.base);c.configured=u.protocol==='https:'&&u.origin===c.base&&!!c.id&&!!c.secret&&c.key.length>=32}catch{c.configured=false}return c}
function fail(status,msg){const e=new Error(msg);e.status=status;return e}
function cookie(req,name){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1)||''}
function seal(data,c){const iv=crypto.randomBytes(12),key=crypto.createHash('sha256').update(c.key).digest(),enc=crypto.createCipheriv('aes-256-gcm',key,iv);const payload=Buffer.concat([enc.update(JSON.stringify(data),'utf8'),enc.final()]);return Buffer.concat([iv,enc.getAuthTag(),payload]).toString('base64url')}
function unseal(value,c){try{if(!c.configured||!value||value.length>4000)return null;const raw=Buffer.from(value,'base64url'),key=crypto.createHash('sha256').update(c.key).digest(),dec=crypto.createDecipheriv('aes-256-gcm',key,raw.subarray(0,12));dec.setAuthTag(raw.subarray(12,28));const d=JSON.parse(Buffer.concat([dec.update(raw.subarray(28)),dec.final()]).toString('utf8'));return Number.isFinite(d.exp)&&d.exp>Date.now()?d:null}catch{return null}}
function setCookie(name,value,maxAge){return name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge}
function session(req,c){const s=unseal(cookie(req,SESSION),c);return s?.kind==='session'&&s.email&&s.refresh&&(!c.sender||s.email===c.sender)?s:null}
function json(res,status,body){res.setHeader('Cache-Control','no-store');res.status(status).json(body)}
function redirect(res,target){res.setHeader('Cache-Control','no-store');res.setHeader('Location',target);res.status(303).end()}
function post(req,c){if(req.method!=='POST'||req.headers.origin!==c.base||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(403,'Same-origin request required. Open the production application URL.')}
async function google(url,opts){try{const r=await fetch(url,{...opts,signal:AbortSignal.timeout(18000)});return {ok:r.ok,status:r.status,data:await r.json().catch(()=>({}))}}catch{throw fail(502,'Google service unavailable. Try again later.')}}
async function exchange(c,params){const r=await google('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...params,client_id:c.id,client_secret:c.secret})});if(!r.ok||!r.data.access_token)throw fail(401,'Google authorization expired or failed. Connect Gmail again.');return r.data}
function handler(fn){return async(req,res)=>{try{await fn(req,res,config())}catch(e){json(res,e.status||500,{error:e.status?e.message:'Application error. Check Vercel logs and configuration.'})}}}
module.exports={STATE,SESSION,config,fail,cookie,seal,unseal,setCookie,session,json,redirect,post,google,exchange,handler};
