const crypto=require('node:crypto'),h=require('../lib/auth');
const emailRe=/^[a-zA-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
function rawMessage(from,to,subject,body){
 const chunks=[];let part='';for(const c of subject){if(Buffer.byteLength(part+c)>42){chunks.push(part);part=''}part+=c}if(part)chunks.push(part);
 const header=chunks.map(c=>'=?UTF-8?B?'+Buffer.from(c).toString('base64')+'?=').join('\r\n ');
 const b64=Buffer.from(body.replace(/\r?\n/g,'\r\n')).toString('base64').match(/.{1,76}/g).join('\r\n');
 return Buffer.from(['From: '+from,'To: '+to,'Subject: '+header,'Date: '+new Date().toUTCString(),'Message-ID: <'+crypto.randomUUID()+'@'+from.split('@')[1]+'>','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',''+b64,''].join('\r\n')).toString('base64url')
}
module.exports=h.handler(async(req,res,c)=>{
 h.post(req,c);const s=h.session(req,c);if(!s)throw h.fail(401,'Connect Gmail first.');
 const d=typeof req.body==='string'?JSON.parse(req.body):req.body||{},to=String(d.to||'').trim(),subject=String(d.subject||''),body=String(d.body||'');
 if(!emailRe.test(to)||to.length>254||!emailRe.test(s.email))throw h.fail(400,'Enter a valid recipient email address.');
 if(!subject.trim()||subject.length>300||/[\r\n\x00]/.test(subject)||!body.trim()||body.length>30000)throw h.fail(400,'Enter a subject and message.');
 const token=await h.exchange(c,{grant_type:'refresh_token',refresh_token:s.refresh});
 let sent;try{sent=await h.google('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},body:JSON.stringify({raw:rawMessage(s.email,to,subject,body)})})}catch{throw h.fail(502,'Gmail did not confirm the send. Check Gmail Sent before retrying.')}
 if(!sent.ok||!sent.data.id){if(sent.status===401||sent.status===403)throw h.fail(401,'Gmail authorization failed. Reconnect Gmail.');throw h.fail(502,'Gmail did not confirm the send. Check Gmail Sent before retrying.')}
 h.json(res,200,{sent:true,id:sent.data.id});
});
