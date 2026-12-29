const h=require('../lib/auth');
module.exports=h.handler(async(req,res,c)=>{
 if(req.method!=='GET')throw h.fail(405,'Method not allowed.');
 const s=h.session(req,c);
 h.json(res,200,{configured:c.configured,authenticated:!!s,connected:!!s,sender:s?.email||'',expectedSender:c.sender||''});
});
