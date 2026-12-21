// TideList self-hosted sync API v1. Requires a D1 binding DB and a secret ADMIN_CODE.
 const messages={
  ACCOUNT:'只支持当前登录的网易云账号。', AUTH:'同步设备未授权或已撤销，请重新配对。',
  CODE:'激活码或配对码无效、已使用或已过期。', EXISTS:'该账号已激活，请配对或恢复。',
  LOCKED:'这张来源歌单有操作待核对，请先查看写入记录。', STALE:'写锁已变化，请重新核对。',
  NETWORK:'同步服务暂时不可用，请稍后重试。', DATA:'同步记录格式异常，已停止同步。',
  SIZE:'单份草稿过大，未能同步。', CHANGED:'本机记录已变更，请重试同步。',
  BUSY:'同步操作进行中，请稍后重试。', CONFIG:'同步服务尚未配置。'
 }
 function check(ok,code='DATA'){
  if(!ok)throw Object.assign(new Error(messages[code]||messages.DATA),{code})
 }
 const numeric=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))
 const keyOK=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(v)
 const integer=v=>Number.isSafeInteger(v)&&v>=0
 async function hash(str){
  const buf=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(str))
  return Array.from(new Uint8Array(buf),v=>v.toString(16).padStart(2,'0')).join('')
 }

 // Build the wire format from scratch at both boundaries, including nested fields.
 function clean(d){
  const list=(a,fn)=>{check(Array.isArray(a));return a.map(fn)}
  const ids=a=>list(a,id=>{check(numeric(id));return id})
  const label=v=>{check(typeof v==='string');return v}
  function progress(r){
   check(r&&integer(r.i)&&r.i<=r.order?.length&&r.events?.length===r.i)
   const events=list(r.events,e=>{
    check(numeric(e?.id)&&['up','down','timeout','error'].includes(e.choice))
    return {id:e.id,choice:e.choice,...(integer(e.time)?{time:e.time}:{}),...(Number.isFinite(e.ms)?{ms:e.ms}:{})}
   })
   return {order:ids(r.order),i:r.i,ids:ids(r.ids),events}
  }
  check(keyOK(d?.key)&&numeric(d.pid)&&!d.demo&&!d.local&&!d.public&&!d.files)
  const tracks=list(d.tracks,t=>{
   check(numeric(t?.id)&&!t.path&&!t.file)
   const track={id:t.id,name:label(t.name),artist:label(t.artist)}
   if(Number.isFinite(t.duration))track.duration=t.duration
   if(typeof t.art==='string')track.art=/^https:\/\/[\w.-]+\.music\.126\.net\/[\w./-]+(?:\?param=\d+y\d+)?$/i.test(t.art)?t.art:''
   return track
  })
  if(d.conflictOf&&!d.parent)d={...d,parent:d.conflictOf}
  const out={key:d.key,pid:d.pid,source:label(d.source),name:label(d.name),tracks,...progress(d)}
  for(const k of ['done','pending','customName','manualOrder','editable','cancelled','restored'])
   if(typeof d[k]==='boolean')out[k]=d[k]
  for(const k of ['parent','conflictOf','revision','restoreOf'])if(d[k]!=null){check(keyOK(d[k]));out[k]=d[k]}
  if(integer(d.created))out.created=d.created
  if(d.replays)out.replays=list(d.replays,e=>{
   check(numeric(e?.id)&&integer(e.time))
   return {id:e.id,time:e.time}
  })
  if(d.kind){
   check(['pin','restore'].includes(d.kind))
   out.kind=d.kind
   out.from=ids(d.from)
   out.to=ids(d.to)
  }
  if(d.remote!=null){check(numeric(d.remote));out.remote=d.remote}
  if(d.missing)out.missing=ids(d.missing)
  if(d.removed){
   check(numeric(d.removed.id)&&integer(d.removed.index))
   out.removed={id:d.removed.id,index:d.removed.index}
  }
  for(const k of ['rounds','beforeRounds','mustRounds'])if(d[k])out[k]=list(d[k],ids)
  if(d.refine)out.refine=progress(d.refine)
  if(d.refine?.must)out.refine.must=ids(d.refine.must)
  return out
 }
const random=bytes=>Array.from(crypto.getRandomValues(new Uint8Array(bytes)),n=>n.toString(16).padStart(2,'0')).join('')
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
const size=str=>new TextEncoder().encode(str).length
const lockFields='pid,key,lockId,deviceId,createdAt'
const draftFields='key,rev,digest,time,body'

async function handle(b,env){
 const {op,uid,deviceId,pid,key,lockId}=b
 check(numeric(uid),'ACCOUNT')
 const db=env.DB
 check(db,'CONFIG')
 const sql=(query,...values)=>db.prepare(query).bind(...values)
 const now=Date.now()
 if(['activate','recover','pair'].includes(op)){
  check(typeof b.name==='string'&&b.name.trim()&&b.name.length<=60)
  check(typeof b.code==='string'&&b.code.length<=512,'CODE')
  const id=crypto.randomUUID(),token=random(32),digest=await hash(token)
  const args=[id,digest,b.name.trim(),now,uid]
  if(op==='pair'){
   const code=await hash(b.code.toLowerCase().replace(/[\s-]/g,''))
   // Consume the grant and create the device in one D1 transaction.
   const [insert]=await db.batch([
    sql('INSERT INTO devices SELECT uid,?,?,?,? FROM invites WHERE uid=? AND digest=? AND expiresAt>unixepoch()*1000',...args,code),
    sql('DELETE FROM invites WHERE uid=? AND digest=?',uid,code)
   ])
   check(insert.meta.changes===1,'CODE')
  }else{
   check(typeof env.ADMIN_CODE==='string'&&env.ADMIN_CODE.trim().length>=32,'CONFIG')
   const expected=await hash(env.ADMIN_CODE),given=await hash(b.code)
   let diff=0
   for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^given.charCodeAt(i)
   check(diff===0,'CODE')
   const recover=op==='recover'
   const statements=recover?[
    sql('UPDATE accounts SET bootstrap=? WHERE uid=?',id,uid),
    sql('DELETE FROM devices WHERE uid=?',uid)
   ]:[sql('INSERT OR IGNORE INTO accounts(uid,bootstrap) VALUES(?,?)',uid,id)]
   statements.push(sql('INSERT INTO devices SELECT uid,?,?,?,? FROM accounts WHERE uid=? AND bootstrap=?',...args,id))
   const result=await db.batch(statements)
   check(result.at(-1).meta.changes===1,recover?'CODE':'EXISTS')
  }
  return {deviceId:id,token}
 }

 check(keyOK(deviceId)&&typeof b.token==='string'&&b.token.length===64,'AUTH')
 const auth='EXISTS(SELECT 1 FROM devices WHERE uid=? AND id=? AND digest=?)'
 const who=[uid,deviceId,await hash(b.token)]
 // Check the session in the same transaction as each action, including reads.
 // The write predicates also prevent side effects if revocation won the race.
 async function guarded(...statements){
  const [session,...results]=await db.batch([sql('SELECT '+auth+' AS valid',...who),...statements])
  check(session.results[0].valid,'AUTH')
  return results
 }
 const read=async(q,...args)=>(await guarded(sql(q,...args)))[0].results
 switch(op){
  case 'pairCode':{
   const code=random(10),expiresAt=now+300000
   await guarded(sql('INSERT OR REPLACE INTO invites SELECT ?,?,?,? WHERE '+auth,uid,deviceId,await hash(code),expiresAt,...who))
   return {code,expiresAt}
  }
  case 'devices':{
   const rows=await read('SELECT id,name,createdAt FROM devices WHERE uid=? ORDER BY createdAt',uid)
   return {devices:rows.map(d=>({...d,current:d.id===deviceId}))}
  }
  case 'revoke':
   check(keyOK(b.target))
   await guarded(sql('DELETE FROM devices WHERE uid=? AND id=? AND '+auth,uid,b.target,...who))
   return {}
  case 'locks':
   return {locks:await read('SELECT '+lockFields+' FROM locks WHERE uid=? ORDER BY createdAt',uid)}
  case 'lock':{
   check(numeric(pid)&&keyOK(key)&&keyOK(lockId))
   const [result]=await guarded(sql('INSERT OR IGNORE INTO locks SELECT ?,?,?,?,?,? WHERE '+auth,
    uid,pid,key,lockId,deviceId,now,...who))
   check(result.meta.changes===1,'LOCKED')
   return {lock:{pid,key,lockId,deviceId,createdAt:now}}
  }
  case 'unlock':{
   check(numeric(pid)&&keyOK(lockId))
   const [result]=await guarded(sql('DELETE FROM locks WHERE uid=? AND pid=? AND lockId=? AND '+auth,uid,pid,lockId,...who))
   check(result.meta.changes===1,'STALE')
   return {}
  }
  case 'changes':
   check(integer(b.after))
   return {changes:await read('SELECT key,rev FROM drafts WHERE uid=? AND rev>? ORDER BY rev LIMIT 100',uid,b.after)}
  case 'get':{
   check(keyOK(key))
   const [row]=await read('SELECT '+draftFields+' FROM drafts WHERE uid=? AND key=?',uid,key)
   check(row)
   return unpack(row)
  }
  case 'put':{
   check(integer(b.base)&&integer(b.time))
   const draft=clean(b.draft),body=JSON.stringify(draft)
   check(size(body)<=1800000,'SIZE')
   const digest=await hash(body)
   // Allocate a monotonically increasing revision only on a successful CAS.
   // The second statement returns the winner even on a stale or repeated put.
   const [_,result]=await guarded(
    sql('INSERT INTO drafts(uid,key,rev,digest,time,body) '+
     'SELECT ?,?,(SELECT COALESCE(MAX(rev),0)+1 FROM drafts WHERE uid=?),?,?,? '+
     'WHERE '+auth+' AND COALESCE((SELECT rev FROM drafts WHERE uid=? AND key=?),0)=? '+
     'ON CONFLICT(uid,key) DO UPDATE SET rev=excluded.rev,digest=excluded.digest,time=excluded.time,body=excluded.body '+
     'WHERE drafts.digest<>excluded.digest',
     uid,draft.key,uid,digest,b.time,body,...who,uid,draft.key,b.base),
    sql('SELECT '+draftFields+' FROM drafts WHERE uid=? AND key=?',uid,draft.key))
   const row=result.results[0]
   check(row)
   if(row.digest===digest)return {rev:row.rev,digest}
   return {conflict:true,...unpack(row)}
  }
  default:check(false)
 }
}
function unpack({body,...row}){return {...row,draft:JSON.parse(body)}}

export default {
 async fetch(request,env){
  try{
   if(new URL(request.url).pathname!=='/v1'||request.method!=='POST')return reply({ok:false,code:'DATA'},404)
   check(/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))
   check(Number(request.headers.get('content-length')||0)<=2000000,'SIZE')
   const raw=await request.text()
   check(size(raw)<=2000000,'SIZE')
   let b
   try{b=JSON.parse(raw)}catch{check(false)}
   check(b&&typeof b.op==='string')
   if(b.op==='probe'){
    check(env.DB&&env.ADMIN_CODE?.trim().length>=32,'CONFIG')
    await env.DB.batch([env.DB.prepare('SELECT 1 FROM accounts,devices,invites,drafts,locks LIMIT 0').bind()])
    return reply({ok:true,service:'TideList/1'})
   }
   return reply({ok:true,...await handle(b,env)})
  }catch(e){
   const statuses={AUTH:401,CODE:403,ACCOUNT:403,EXISTS:409,LOCKED:409,STALE:409,DATA:400,SIZE:413,CONFIG:503}
   const code=Object.prototype.hasOwnProperty.call(statuses,e?.code)?e.code:'NETWORK'
   return reply({ok:false,code},statuses[code]||503)
  }
 }
}
