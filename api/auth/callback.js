const h=require('../../lib/auth');
module.exports=h.handler(async(req,res,c)=>{
 if(req.method!=='GET')throw h.fail(405,'Method not allowed.');
 if(!c.configured)return h.redirect(res,c.base+'/?auth=config');
 const state=h.unseal(h.cookie(req,h.STATE),c),q=req.query||{};
 res.setHeader('Set-Cookie',h.setCookie(h.STATE,'',0));
 if(!state||state.kind!=='state'||typeof q.state!=='string'||q.state!==state.state)return h.redirect(res,c.base+'/?auth=invalid');
 if(q.error||typeof q.code!=='string')return h.redirect(res,c.base+'/?auth=cancel');
 try{
  const t=await h.exchange(c,{grant_type:'authorization_code',code:q.code,redirect_uri:c.base+'/api/auth/callback',code_verifier:state.verifier});
  const user=await h.google('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});
  const email=String(user.data.email||'').toLowerCase();
  if(!user.ok||user.data.email_verified!==true||!email)return h.redirect(res,c.base+'/?auth=failed');
  if(c.sender&&email!==c.sender)return h.redirect(res,c.base+'/?auth=wrong');
  if(!t.refresh_token)return h.redirect(res,c.base+'/?auth=token');
  const lifetime=86400*14,value=h.seal({kind:'session',email,refresh:t.refresh_token,exp:Date.now()+1000*lifetime},c);
  if(value.length>3800)return h.redirect(res,c.base+'/?auth=failed');
  res.setHeader('Set-Cookie',[h.setCookie(h.STATE,'',0),h.setCookie(h.SESSION,value,lifetime)]);
  return h.redirect(res,c.base+'/?auth=success');
 }catch{return h.redirect(res,c.base+'/?auth=failed')}
});
