'use strict';
// Node.js 22+; no npm dependencies. Local use only.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=__dirname, PORT=8787, HOST='127.0.0.1', origin='http://'+HOST+':'+PORT, redirect=origin+'/oauth/callback';
const clientId=(process.env.GMAIL_CLIENT_ID||'').trim(),clientSecret=(process.env.GMAIL_CLIENT_SECRET||'').trim(),sender=(process.env.GMAIL_SENDER_EMAIL||'').trim().toLowerCase();
const tokenPath=path.join(root,'.gmail-token.json'), ledgerPath=path.join(root,'.gmail-sent.json');
const scopes='openid email https://www.googleapis.com/auth/gmail.send';
const readJSON=p=>{try{return JSON.parse(fs.readFileSync(p,'utf8'))}catch(e){if(e.code==='ENOENT')return {};throw new Error('Local configuration file is unreadable: '+path.basename(p))}};
function writeJSON(p,data){const temp=p+'.tmp';fs.writeFileSync(temp,JSON.stringify(data,null,2),{mode:0o600});fs.renameSync(temp,p)}
let stored=readJSON(tokenPath), ledger=readJSON(ledgerPath), oauth=null, accessCache=null;
const addr=/^[a-zA-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
const configured=!!(clientId&&clientSecret&&addr.test(sender));
function refreshToken(){return stored.clientId===clientId&&stored.sender===sender&&stored.refreshToken?stored.refreshToken:(process.env.GMAIL_REFRESH_TOKEN||'').trim()}
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body))}
function go(res,url){res.writeHead(303,{Location:url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end()}
function err(status,message){const e=new Error(message);e.status=status;return e}
async function requestJSON(url,opts){const response=await fetch(url,{...opts,signal:AbortSignal.timeout(20000)});let data;try{data=await response.json()}catch{data={}}return {response,data}}
async function exchange(params){let r;try{r=await requestJSON('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...params,client_id:clientId,client_secret:clientSecret})})}catch{throw err(502,'Could not reach Google OAuth. Try again when connected.')}if(!r.response.ok||!r.data.access_token)throw err(401,'Google authorization failed or expired. Connect Gmail again.');return r.data}
async function verifyAccount(access){let r;try{r=await requestJSON('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+access}})}catch{throw err(502,'Unable to verify the Gmail sender. No message was sent.')}if(!r.response.ok||!r.data.email||r.data.email_verified!==true)throw err(401,'Unable to verify the authorized Gmail address. Connect Gmail again.');if(r.data.email.toLowerCase()!==sender)throw err(403,'Authorized Gmail account does not match GMAIL_SENDER_EMAIL. Connect the correct mailbox.')}
async function getAccess(){if(accessCache&&Date.now()<accessCache.expires)return accessCache.token;const refresh=refreshToken();if(!refresh)throw err(401,'Connect Gmail first.');const data=await exchange({grant_type:'refresh_token',refresh_token:refresh});await verifyAccount(data.access_token);accessCache={token:data.access_token,expires:Date.now()+Math.max(0,(Number(data.expires_in)||3600)-60)*1000};return accessCache.token}
async function readBody(req){let length=0, arr=[];for await(const part of req){length+=part.length;if(length>120000)throw err(413,'Request too large.');arr.push(part)}try{return JSON.parse(Buffer.concat(arr).toString('utf8'))}catch{throw err(400,'Invalid JSON request.')}}
function list(value,required=false){if(typeof value!=='string')throw err(400,'Invalid email addresses.');const items=value.trim()?value.split(/[,;]/).map(x=>x.trim()):[];if((required&&!items.length)||items.length>20||items.some(x=>x.length>254||!addr.test(x)))throw err(400,'Enter valid email addresses.');return items}
function encodeSubject(s){const parts=[];let chunk='';for(const c of s){if(Buffer.byteLength(chunk+c,'utf8')>42){parts.push(chunk);chunk=''}chunk+=c}if(chunk)parts.push(chunk);return parts.map(x=>'=?UTF-8?B?'+Buffer.from(x).toString('base64')+'?=').join('\r\n ')}
function makeMessage(d){const to=list(d.to,true),cc=list(d.cc||''),subject=d.subject,body=d.body;if(typeof subject!=='string'||!subject.trim()||subject.length>300||/[\r\n\x00]/.test(subject)||typeof body!=='string'||!body.trim()||body.length>30000)throw err(400,'Enter a valid subject and message.');const encoded=Buffer.from(body.replace(/\r?\n/g,'\r\n'),'utf8').toString('base64').match(/.{1,76}/g).join('\r\n');const headers=['From: '+sender,'To: '+to.join(',\r\n '),...(cc.length?['Cc: '+cc.join(',\r\n ')]:[]),'Subject: '+encodeSubject(subject),'Date: '+new Date().toUTCString(),'Message-ID: <'+crypto.randomUUID()+'@'+sender.split('@')[1]+'>','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64'];return Buffer.from(headers.join('\r\n')+'\r\n\r\n'+encoded+'\r\n').toString('base64url')}
function postOnly(req){if(req.method!=='POST'||req.headers.origin!==origin||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw err(403,'Local same-origin JSON request required.')}
function records(){return Object.fromEntries(Object.entries(ledger).filter(([k,v])=>k.startsWith(sender+'|')&&v.status==='sent').map(([k,v])=>[k.slice(sender.length+1),{sentAt:v.sentAt,id:v.id}]))}
const server=http.createServer(async(req,res)=>{
 try{
  if(req.headers.host!==HOST+':'+PORT)throw err(403,'Use '+origin+' on this computer.');
  const u=new URL(req.url,origin);
  if(req.method==='GET'&&u.pathname==='/'){const html=fs.readFileSync(path.join(root,'GATP_Monthly_Statement_Request.html'));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"});return res.end(html)}
  if(req.method==='GET'&&u.pathname==='/api/status')return json(res,200,{configured,connected:configured&&!!refreshToken(),sender:configured?sender:'',sent:records()});
  if(u.pathname==='/api/connect'){
   postOnly(req);if(!configured)throw err(400,'Fill in .env and restart the server.');
   const state=crypto.randomBytes(32).toString('hex'),verifier=crypto.randomBytes(48).toString('base64url');oauth={state,verifier,expires:Date.now()+300000};
   const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');url.search=new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',scope:scopes,access_type:'offline',prompt:'consent select_account',login_hint:sender,state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'});return json(res,200,{url:url.href});
  }
  if(req.method==='GET'&&u.pathname==='/oauth/callback'){
   const current=oauth;if(!current||Date.now()>current.expires||u.searchParams.get('state')!==current.state)return go(res,'/?auth=invalid');oauth=null;
   if(u.searchParams.has('error')||!u.searchParams.get('code'))return go(res,'/?auth=denied');
   try{const data=await exchange({code:u.searchParams.get('code'),grant_type:'authorization_code',redirect_uri:redirect,code_verifier:current.verifier});await verifyAccount(data.access_token);if(!data.refresh_token)return go(res,'/?auth=no_token');stored={clientId,sender,refreshToken:data.refresh_token};writeJSON(tokenPath,stored);accessCache=null;return go(res,'/?auth=success')}catch(e){return go(res,'/?auth='+(e.status===403?'wrong_account':'failed'))}
  }
  if(u.pathname==='/api/send'){
   postOnly(req);if(!configured)throw err(400,'Fill in .env and restart the server.');
   const d=await readBody(req);if(!d||typeof d!=='object'||!/^\d{4}-(0[1-9]|1[0-2])\|(7|9)$/.test(d.requestId||''))throw err(400,'Invalid statement period or entity.');
   const key=sender+'|'+d.requestId, raw=makeMessage(d);
   if(ledger[key]?.status==='sent')return json(res,200,{...ledger[key],alreadySent:true});
   if(ledger[key])throw err(409,'A previous send attempt needs review. Check Gmail Sent before retrying; see README.');
   const token=await getAccess();
   if(ledger[key]?.status==='sent')return json(res,200,{...ledger[key],alreadySent:true});
   if(ledger[key])throw err(409,'Another send is in progress or needs review.');
   ledger[key]={status:'attempted',attemptedAt:new Date().toISOString()};writeJSON(ledgerPath,ledger);
   let result;try{result=await requestJSON('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({raw})})}catch{throw err(502,'Gmail did not confirm the send. Check Gmail Sent before trying again; see README.')}
   if(!result.response.ok){if(result.response.status>=400&&result.response.status<500&&result.response.status!==408){delete ledger[key];writeJSON(ledgerPath,ledger);if(result.response.status===401){accessCache=null;throw err(401,'Gmail authorization expired. Connect Gmail again.')}if(result.response.status===403)throw err(403,'Gmail rejected the request. Check API access and authorization.');throw err(502,'Gmail rejected the request (HTTP '+result.response.status+').')}throw err(502,'Gmail did not confirm the send. Check Gmail Sent before trying again; see README.')}
   if(!result.data.id)throw err(502,'Gmail did not return a message ID. Check Gmail Sent before retrying.');
   ledger[key]={status:'sent',id:result.data.id,sentAt:new Date().toISOString()};writeJSON(ledgerPath,ledger);return json(res,200,ledger[key]);
  }
  return json(res,404,{error:'Not found.'});
 }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'Local server error. Check the local files and restart.'});else res.end()}
});
server.listen(PORT,HOST,()=>console.log('GATP Statement Requests: '+origin+'\n'+(configured?'Gmail configuration loaded.':'Fill in .env to enable Gmail sending.')));
