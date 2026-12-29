const h=require('../../lib/auth');
module.exports=h.handler(async(req,res,c)=>{h.post(req,c);res.setHeader('Set-Cookie',h.setCookie(h.SESSION,'',0));h.json(res,200,{ok:true})});
