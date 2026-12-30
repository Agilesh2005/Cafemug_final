import {razor} from './razor.mjs'
import {supabase} from './supabase.mjs'
import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto'
import {promisify} from 'node:util'
import {mkdirSync,readFileSync,statSync,createReadStream} from 'node:fs'
import {menu,minimum} from './menu.mjs'
export function database(path){
 const db=new DatabaseSync(path)
 db.exec(`
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, handle TEXT UNIQUE, salt TEXT, hash BLOB, role TEXT DEFAULT 'customer');
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, uid INTEGER REFERENCES users, expires INTEGER);
 CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users, request TEXT, name TEXT, phone TEXT, address TEXT, branch TEXT, items TEXT,total INTEGER, stage INTEGER DEFAULT 0, driver INTEGER REFERENCES users, created INTEGER, UNIQUE(owner,request));
 CREATE TABLE IF NOT EXISTS history(oid INTEGER REFERENCES orders, stage INTEGER, actor INTEGER REFERENCES users, time INTEGER);
 `)
 if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='phone')){
  db.exec('ALTER TABLE users ADD COLUMN phone TEXT')
 }
 for(const col of ['guest_name','guest_phone'])if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name===col))db.exec('ALTER TABLE users ADD COLUMN '+col+' TEXT')
 db.exec('DROP INDEX IF EXISTS account_phone; CREATE UNIQUE INDEX IF NOT EXISTS role_phone ON users(role,phone)')
 return db
}
const random=()=>randomBytes(32).toString('hex')
const digest=t=>createHash('sha256').update(t).digest('hex')
function check(ok,message='Invalid request',status=400){
 if(!ok) throw Object.assign(new Error(message),{status})
}
function field(s,min,max){
 check(typeof s==='string' && s.trim().length>=min && s.trim().length<=max,'Check field lengths')
 return s.trim()
}
const prices=new Map(menu.flatMap(d=>d.options.map(o=>[o.sku,{name:d.name+' · '+o.label,price:o.price}])))
export function application(db,origin){
 const {rpc}=db
 const query=sql=>db.prepare(sql)
 const pins=new Map(), grants=new Map(), attempts=new Map()
 function prune(){
  const now=Date.now()
  for(const [id,p] of pins) if(p.until<=now) pins.delete(id)
  for(const [id,p] of grants) if(p.until<=now) grants.delete(id)
  for(const [ip,p] of attempts) if(p.until<=now) attempts.delete(ip)
  if(!rpc) query('DELETE FROM sessions WHERE expires<=?').run(now)
 }
 const timer=setInterval(prune,5000).unref()
 const server=createServer(async(req,res)=>{
  const send=(data,status=200)=>{
   res.writeHead(status,{'Content-Type':'application/json'})
   res.end(JSON.stringify(data))
  }
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  try{
   let path=req.url.split('?')[0]
   if(['/admin','/delivery'].includes(path)) path='/order.html'
   if(path==='/') path='/index.html'
   if(path!='/index.html') res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://tile.openstreetmap.org; script-src 'self' https://checkout.razorpay.com; frame-src https://*.razorpay.com; connect-src 'self' https://photon.komoot.io https://*.razorpay.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
   if(!path.startsWith('/api/')){
    check(/^\/(index\.html|order\.html|store\.css|store\.mjs|menu\.mjs|robots\.txt|sitemap\.xml|(Logo|Menu|Shop|Products)\/[\w-]+\.(jpg|jpeg|png|webp|mp4))$/.test(path),'Missing',404)
    const file=path.slice(1), ext=file.split('.').pop()
    let size
    try{size=statSync(file).size}catch{return send({},404)}
    res.writeHead(200,{'Content-Length':size,'Content-Type':({html:'text/html; charset=utf-8',css:'text/css',mjs:'text/javascript',mp4:'video/mp4',jpg:'image/jpeg',xml:'application/xml',txt:'text/plain'})[ext]||'image/'+ext})
    return createReadStream(file).on('error',()=>res.destroy()).pipe(res)
   }
   check(req.method==='POST' && req.headers.origin===origin && req.headers['content-type']==='application/json','Invalid origin or method',403)
   let raw=''
   if(req.body!==undefined){raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);check(raw.length<=10000)}else{
   req.setEncoding('utf8')
   for await(const chunk of req){raw+=chunk;check(raw.length<=10000)}
   }
   let b
   try{b=JSON.parse(raw)}catch{check(false)}
   check(b && typeof b==='object')
   const scope=({'admin':'kitchen','delivery':'driver'})[req.headers['x-cafe-portal']]||'customer'
   const cookieName=scope==='kitchen'?'cm_admin':scope==='driver'?'cm_delivery':'cm'
   const token=digest(req.headers.cookie?.split(/; */).find(c=>c.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'')
   const call=(op,data)=>rpc(op,{...data,token})
   const user=rpc?await call('user'):query('SELECT id,coalesce(guest_name,handle) as handle,role,coalesce(guest_phone,phone) as phone FROM users JOIN sessions ON uid=id WHERE token=? AND expires>?').get(token,Date.now())
   const cookie=(value,age)=>res.setHeader('Set-Cookie',`${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${origin.startsWith('https:')?'; Secure':''}`)
   if(path==='/api/logout'){
    if(rpc) await call('logout')
    else query('DELETE FROM sessions WHERE token=?').run(token)
    for(const [id,p] of pins) if(p.token===token) pins.delete(id)
    for(const [id,p] of grants) if(p.token===token) grants.delete(id)
    cookie('',0)
    return send({})
   }
   if(['/api/guest','/api/login','/api/register'].includes(path)){
    const ip=process.env.VERCEL?req.headers['x-forwarded-for']||req.socket.remoteAddress:req.socket.remoteAddress
    const rate=attempts.get(ip)||{count:0,until:Date.now()+60000}
    attempts.set(ip,rate)
    check(++rate.count<=20,'Try again in a minute',429)
    const registering=path.endsWith('register')
    const phone=field(b.phone,10,10)
    check(/^\d{10}$/.test(phone),'Enter a 10-digit phone number')
    if(path==='/api/guest'){
     check(scope==='customer'&&!user,'Already signed in',409)
     const name=field(b.name,2,70),handle='guest_'+random(),key=random()
     if(rpc) check(await rpc('guest',{handle,name,phone,token:digest(key)}),'Could not start session',503)
     else {
      const uid=query('INSERT INTO users(handle,guest_name,guest_phone) VALUES(?,?,?)').run(handle,name,phone).lastInsertRowid
      query('INSERT INTO sessions VALUES(?,?,?)').run(digest(key),uid,Date.now()+43200000)
     }
     cookie(key,43200)
     return send({})
    }
    const handle=registering?field(b.handle,3,32).toLowerCase():null
    if(registering) check(/^[a-z0-9_-]+$/.test(handle),'Use letters, numbers, _ or -')
    check(typeof b.password==='string' && b.password.length>=(registering?12:8) && b.password.length<=128,registering?'Use 12–128 characters':'Enter at least 8 characters')
    const existing=rpc?await rpc('find',{phone,role:scope}):query('SELECT * FROM users WHERE phone=? AND role=?').get(phone,scope)
    const salt=existing?.salt||random()
    const hash=await promisify(scrypt)(b.password,salt,64,{N:32768,maxmem:67108864})
    let uid
    if(registering){
     if(rpc){
      uid=await rpc('register',{handle,phone,salt,hash:hash.toString('hex')})
      check(uid,'Username or phone already registered',409)
     }else{
     const result=query('INSERT OR IGNORE INTO users(handle,phone,salt,hash) VALUES(?,?,?,?)').run(handle,phone,salt,hash)
     check(result.changes,'Username or phone already registered',409)
     uid=result.lastInsertRowid
     }
    }else{
     check(existing && timingSafeEqual(hash,rpc?Buffer.from(existing.hash,'hex'):existing.hash),'Incorrect phone or password',401)
     uid=existing.id
    }
    const key=random()
    if(rpc) await rpc('session',{uid,token:digest(key)})
    else query('INSERT INTO sessions VALUES(?,?,?)').run(digest(key),uid,Date.now()+43200000)
    cookie(key,43200)
    return send({})
   }
   if(path==='/api/state' && !user) return send({})
   check(user,'Sign in again',401)
   const {id,role}=user
   const customer=role==='customer', kitchen=role==='kitchen'
   const allowed=ok=>check(ok,'Access denied',403)
   if(path==='/api/state'){
    prune()
    const orders=rpc?await call('orders'):query('SELECT * FROM orders WHERE '+(customer?'owner=?':kitchen?'1=1':'driver=? AND stage=3')+' ORDER BY id DESC').all(...(kitchen?[]:[id]))
    for(const o of orders){
     delete o.owner
     delete o.request
     o.items=JSON.parse(o.items)
     if(kitchen){delete o.dropoff;delete o.phone;delete o.address;delete o.name}
     else if(customer && grants.has(o.id)) o.location=true
     else if(!customer && pins.has(o.id)){
      const {lat,lng,until}=pins.get(o.id)
      o.location={lat,lng,until}
     }
    }
    return send({user,orders,canPin:!!rpc,cashAvailable:!process.env.VERCEL||!rpc||!customer||await call('staffed')===true,drivers:kitchen?rpc?await call('drivers'):query("SELECT id,handle FROM users WHERE role='driver'").all():[]})
   }
   if(path==='/api/unpin'){
    allowed(customer&&rpc&&Number.isSafeInteger(b.id))
    allowed(await call('unpin',{id:b.id}))
    return send({})
   }
   if(path==='/api/recover'){
    allowed(customer&&rpc&&typeof b.gateway==='string')
    const details=await call('pending',{gateway:b.gateway})
    if(!details)return send({pending:false})
    const payment_id=await razor('recover',{owner:id,...details},{gateway:b.gateway})
    if(!payment_id)return send({pending:true})
    allowed(await call('place',{...details,payment_id,gateway:b.gateway,request:'paid-'+payment_id}))
    return send({pending:false})
   }
   if(path==='/api/order'|| path==='/api/razorpay'){
    allowed(customer)
    if(process.env.VERCEL && rpc && path==='/api/order' && b.method!=='online'){
     check(await call('staffed')===true,'Cash on delivery is unavailable until the café activates kitchen access. Choose Razorpay for online payment.',503)
    }
    const name=field(b.name,2,70), phone=field(b.phone,10,10), address=field(b.address,10,350)
    check(/^\d{10}$/.test(phone) && ['Palladam Road','Kangeyam Road'].includes(b.branch),'Check phone and branch')
    check(typeof b.request==='string' && /^[a-f0-9-]{36}$/.test(b.request))
    check(b.cart && typeof b.cart==='object' && Object.keys(b.cart).length)
    const items=Object.entries(b.cart).map(([sku,qty])=>{
     check(prices.has(sku)&&Number.isInteger(qty)&&qty>=1&&qty<=20)
     return {...prices.get(sku),qty}
    })
    const total=items.reduce((sum,i)=>sum+i.qty*i.price,0)
    check(total>0,'Add a dish first')
    check(total===b.total,'Prices changed. Reload before placing your order.',409)
    if(rpc){
     const details={name,phone,address,branch:b.branch,request:b.request,items:JSON.stringify(items),total}
     if(b.dropoff){
      const {lat,lng,consent}=b.dropoff
      check(consent===true&&Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lng)&&Math.abs(lng)<=180,'Invalid delivery pin')
      if(path==='/api/order')details.dropoff={lat,lng}
     }
     if(path==='/api/razorpay'){
      const options=await razor('start',{owner:id,...details})
      allowed(await call('checkout',{gateway:options.order_id,details}))
      return send(options)
     }
     if(b.method==='online'){
      details.payment_id=await razor('verify',{owner:id,...details},b.proof)
      details.gateway=b.proof.razorpay_order_id
      details.request='paid-'+details.payment_id
     }
     allowed(await call('place',details))
     return send({})
    }
    check(path==='/api/order'&&b.method!=='online','Online payment requires Supabase')
    const result=query('INSERT OR IGNORE INTO orders(owner,request,name,phone,address,branch,items,total,created) VALUES(?,?,?,?,?,?,?,?,?)').run(id,b.request,name,phone,address,b.branch,JSON.stringify(items),total,Date.now())
    if(result.changes) query('INSERT INTO history VALUES(?,0,?,?)').run(result.lastInsertRowid,id,Date.now())
    return send({})
   }
   check(Number.isSafeInteger(b.id))
   const o=rpc?await call('get',{id:b.id}):query('SELECT * FROM orders WHERE id=?').get(b.id)
   if(path==='/api/location'){
    allowed(customer && o?.owner===id && o.stage===3)
    if(rpc){
     const mode=b.stop===true?'stop':b.start===true?'start':'update'
     if(mode!=='stop')check(b.consent===true)
     if(mode==='update')check(typeof b.grant==='string'&&Number.isFinite(b.lat)&&Math.abs(b.lat)<=90&&Number.isFinite(b.lng)&&Math.abs(b.lng)<=180)
     const grant=mode==='start'?random():b.grant
     allowed(await call('pin',{id:o.id,mode,hash:grant?digest(grant):null,lat:b.lat,lng:b.lng}))
     return send(mode==='start'?{grant}:{})
    }
    if(b.stop===true){
     if(b.grant && grants.get(o.id)?.grant!==b.grant) return send({})
     pins.delete(o.id)
     grants.delete(o.id)
    }else if(b.start===true){
     check(b.consent===true)
     const grant=random()
     pins.delete(o.id)
     grants.set(o.id,{token,grant,until:Date.now()+30000})
     return send({grant})
    }else{
     const current=grants.get(o.id)
     allowed(current && current.token===token && current.grant===b.grant && current.until>Date.now())
     check(b.consent===true && Number.isFinite(b.lat)&&Math.abs(b.lat)<=90 && Number.isFinite(b.lng)&&Math.abs(b.lng)<=180)
     current.until=Date.now()+30000
     pins.set(o.id,{token,lat:b.lat,lng:b.lng,until:Date.now()+30000})
    }
    return send({})
   }
   check(path==='/api/advance')
   allowed(o && (kitchen && o.stage<3 || role==='driver' && o.driver===id && o.stage===3))
   check(o.stage===b.stage,'Status changed. Refresh.',409)
   let driver=o.driver
   if(b.assign===true)allowed(kitchen)
   if(o.stage===2||b.assign===true){
    driver=b.driver
    check(Number.isSafeInteger(driver)&&(rpc||query("SELECT id FROM users WHERE id=? AND role='driver'").get(driver)),'Choose a delivery partner')
   }
   if(o.stage===3) check(o.payment_id?b.handoff===true:b.cash===true,'Confirm delivery and any cash due')
   if(rpc){
    check(await call('advance',{assign:b.assign===true,id:o.id,driver,stage:o.stage,cash:b.cash===true,handoff:b.handoff===true}),'Status or partner changed. Refresh.',409)
   }else{
   if(b.assign===true){query('UPDATE orders SET driver=? WHERE id=?').run(driver,o.id);return send({})}
   query('UPDATE orders SET stage=stage+1,driver=? WHERE id=?').run(driver,o.id)
   query('INSERT INTO history VALUES(?,?,?,?)').run(o.id,o.stage+1,id,Date.now())
   }
   pins.delete(o.id)
   grants.delete(o.id)
   return send({})
  }catch(e){
   if(!e.status) console.error(e.code)
   send({error:e.status?e.message:'Server error'},e.status||500)
  }
 })
 return server.on('close',()=>clearInterval(timer))
}
if(import.meta.main){
 if(!process.env.CAFE_DB && process.getBuiltinModule('fs').existsSync('.env.supabase')) process.loadEnvFile('.env.supabase')
 if(process.env.CAFE_DB && !['sqlite','supabase'].includes(process.env.CAFE_DB)) throw Error('Unknown CAFE_DB')
 const cloud=process.env.CAFE_DB==='supabase'
 if(!cloud) mkdirSync('data',{recursive:true})
 const db=cloud?supabase(process.env.SUPABASE_SECRET_KEY):database('data/cafe.sqlite')
 if(cloud && await db.rpc('health')!==true) throw Error('Supabase health check failed')
 console.log(cloud?'Supabase connected':'Local SQLite')
 if(process.argv[2]==='role'){
  const [handle,role]=process.argv.slice(3)
  check(['driver','kitchen','customer'].includes(role))
  if(cloud){
   check(await db.rpc('role',{handle,role}),'Unknown username or active order')
  }else{
  db.exec('BEGIN IMMEDIATE')
  const u=db.prepare('SELECT id FROM users WHERE handle=?').get(handle)
  check(u && !db.prepare('SELECT id FROM orders WHERE (owner=? OR driver=?) AND stage<4').get(u.id,u.id),'Unknown username or active order')
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role,u.id)
  db.prepare('DELETE FROM sessions WHERE uid=?').run(u.id)
  db.exec('COMMIT')
  }
 }else{
  const port=Number(process.env.PORT||3000)
  const origin=process.env.ORIGIN||'http://localhost:'+port
  application(db,origin).listen(port,'127.0.0.1',()=>console.log(origin))
 }
}
