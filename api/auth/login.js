const crypto=require('node:crypto'),h=require('../../lib/auth');
module.exports=h.handler(async(req,res,c)=>{
 h.post(req,c);if(!c.configured)throw h.fail(503,'Configure Gmail credentials and APP_SESSION_SECRET in Vercel.');
 const state=crypto.randomBytes(32).toString('hex'),verifier=crypto.randomBytes(48).toString('base64url');
 const payload=h.seal({kind:'state',state,verifier,exp:Date.now()+600000},c);
 res.setHeader('Set-Cookie',h.setCookie(h.STATE,payload,600));
 const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 u.search=new URLSearchParams({client_id:c.id,redirect_uri:c.base+'/api/auth/callback',response_type:'code',scope:'openid email https://www.googleapis.com/auth/gmail.send',access_type:'offline',prompt:'consent select_account',state,code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',...(c.sender?{login_hint:c.sender}:{})});
 h.json(res,200,{url:u.href});
});
