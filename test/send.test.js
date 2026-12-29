const test=require('node:test'),assert=require('node:assert/strict');
process.env.APP_BASE_URL='https://send-email-re.vercel.app';process.env.GMAIL_CLIENT_ID='test-client';process.env.GMAIL_CLIENT_SECRET='test-secret';process.env.APP_SESSION_SECRET='a-long-secret-only-for-testing-123456789';
delete process.env.GMAIL_SENDER_EMAIL;
const login=require('../api/auth/login'),callback=require('../api/auth/callback'),send=require('../api/send'),status=require('../api/status'),logout=require('../api/auth/logout');
const origin=process.env.APP_BASE_URL;
function response(){return {headers:{},code:0,body:null,setHeader(k,v){this.headers[k]=v;return this},status(n){this.code=n;return this},json(d){this.body=d;return this},end(){return this}}}
const req=(method='GET',cookie='',body={},query={})=>({method,headers:{origin,'content-type':'application/json',cookie},body,query});
test('OAuth and individual sending without database',async()=>{
 let count=0;const old=global.fetch;
 global.fetch=async(url,opts)=>{
  if(url.includes('oauth2.googleapis.com/token'))return new Response(JSON.stringify({access_token:'mock-access',refresh_token:'mock-refresh'}));
  if(url.includes('openidconnect.googleapis.com'))return new Response(JSON.stringify({email:'sender@example.com',email_verified:true}));
  if(url.includes('gmail.googleapis.com')){const text=Buffer.from(JSON.parse(opts.body).raw,'base64url').toString('utf8');assert.match(text,/From: sender@example.com/);assert.match(text,/To: avtar.s@gatpsolutions.com/);assert.match(text,/MIME-Version: 1.0/);count++;return new Response(JSON.stringify({id:'mock-id-'+count}))}
  throw Error('Unexpected mock URL');
 };
 try {
 let r=response();await status(req(),r);assert.equal(r.body.configured,true);assert.equal(r.body.authenticated,false);
 r=response();await send(req('POST'),r);assert.equal(r.code,401);
 let bad=req('POST');bad.headers.origin='https://evil.example';r=response();await login(bad,r);assert.equal(r.code,403);
 r=response();await login(req('POST'),r);assert.equal(r.code,200);const stateCookie=r.headers['Set-Cookie'].split(';')[0],state=new URL(r.body.url).searchParams.get('state');
 r=response();await callback(req('GET',stateCookie,{}, {state:'wrong',code:'fake'}),r);assert.match(r.headers.Location,/auth=invalid/);
 r=response();await callback(req('GET',stateCookie,{}, {state,code:'fake'}),r);assert.match(r.headers.Location,/auth=success/);const cookie=r.headers['Set-Cookie'][1].split(';')[0];assert.ok(!cookie.includes('mock-refresh'));
 r=response();await status(req('GET',cookie),r);assert.equal(r.body.sender,'sender@example.com');
 const payload={to:'avtar.s@gatpsolutions.com',subject:'November Statement Request',body:'Please send the statement.'};
 r=response();await send(req('POST',cookie,payload),r);assert.equal(r.body.sent,true);assert.equal(count,1);
 r=response();await send(req('POST',cookie,payload),r);assert.equal(count,2);
 r=response();await send(req('POST',cookie,{...payload,to:'bad\r\nBcc: x@example.com'}),r);assert.equal(r.code,400);
 r=response();await logout(req('POST',cookie),r);assert.match(r.headers['Set-Cookie'],/Max-Age=0/);
 }finally{global.fetch=old}
});
