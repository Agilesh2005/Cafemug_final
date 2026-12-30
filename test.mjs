import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {database,application} from './server.mjs'

test('COD, authorization and location lifecycle',async t=>{
 const db=database(':memory:')
 const origin='http://localhost:3000'
 const server=application(db,origin)
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>{server.close();db.close()})
 const base='http://127.0.0.1:'+server.address().port
 for(const path of ['/','/delivery','/admin','/order.html','/store.mjs','/menu.mjs','/store.css','/Products/one.jpg']){
  const res=await fetch(base+path)
  assert.equal(res.status,200)
  await res.arrayBuffer()
 }
 assert.equal((await fetch(base+'/data/cafe.sqlite')).status,404)
 // Synthetic rows without passwords in a disposable memory database
 const [buyer,other,chef,rider,second]=['customer','customer','kitchen','driver','driver'].map((role,i)=>{
  const token=String(i).repeat(64)
  db.prepare('INSERT INTO users(id,handle,role) VALUES(?,?,?)').run(i+1,'fixture'+i,role)
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),i+1,Date.now()+60000)
  return async(route='state',body={},status=200,source=origin)=>{
   const res=await fetch(base+'/api/'+route,{method:'POST',headers:{origin:source,cookie:'cm='+token,'content-type':'application/json'},body:JSON.stringify(body)})
   const data=await res.json()
   assert.equal(res.status,status,route+JSON.stringify(data))
   return data
  }
 })
 const order={name:'Sample Buyer',phone:'0000000000',address:'Example street, near park',branch:'Palladam Road',cart:{'0-2':1},total:1,request:'a'.repeat(36)}
 await buyer('register',{handle:'example'},400)
 await buyer('login',{phone:'abcdefghij'},400)
 await buyer('order',order,403,'https://example.invalid')
 await chef('order',order,403)
 await buyer('order',{...order,cart:{'0-0':3},total:450},409)
 await buyer('order',{...order,total:2},409)
 await buyer('order',{...order,cart:{'0-0':-1}},400)
 await buyer('order',order)
 await buyer('order',order)
 assert.equal((await buyer()).orders.length,1)
 assert.deepEqual((await other()).orders,[])
 assert.equal((await chef()).orders[0].address,undefined)
 const pin={id:1,lat:10,lng:77,consent:true}
 await buyer('location',pin,403)
 await buyer('advance',{id:1,stage:0},403)
 await chef('advance',{id:1,stage:2},409)
 await chef('advance',{id:1,stage:0,assign:true,driver:4})
 assert.equal((await chef()).orders[0].driver,4)
 assert.equal((await rider()).orders.length,0)
 for(const stage of [0,1])await chef('advance',{id:1,stage})
 await chef('advance',{id:1,stage:2,driver:2},400)
 await chef('advance',{id:1,stage:2,driver:4})
 await other('location',pin,403)
 await buyer('location',{id:1,start:true,consent:false},400)
 pin.grant=(await buyer('location',{id:1,start:true,consent:true})).grant
 await buyer('location',pin)
 assert.deepEqual((await second()).orders,[])
 assert.equal((await chef()).orders[0].location,undefined)
 assert.equal((await rider()).orders[0].location.lat,10)
 await buyer('location',{id:1,stop:true})
 assert.equal((await rider()).orders[0].location,undefined)
 await buyer('location',pin,403)
 pin.grant=(await buyer('location',{id:1,start:true,consent:true})).grant
 await buyer('location',pin)
 await second('advance',{id:1,stage:3,cash:true},403)
 await rider('advance',{id:1,stage:3},400)
 await rider('advance',{id:1,stage:3,cash:true})
 assert.deepEqual((await rider()).orders,[])
 assert.equal((await buyer()).orders[0].stage,4)
 await buyer('location',pin,403)
 await buyer('logout')
 await buyer('order',order,401)
})


test('Supabase adapter rejects missing configuration and failed requests',async()=>{
 const {supabase}=await import('./supabase.mjs')
 assert.throws(()=>supabase(''),/SUPABASE_SECRET_KEY/)
 const remote=supabase('sb_secret_fixture',async(url,init)=>{
  assert.equal(new URL(url).hostname,'fhfovjylmtpcpqdklbrd.supabase.co')
  assert.equal(init.redirect,'error')
  assert.equal(init.headers.apikey,'sb_secret_fixture')
  return new Response('unavailable',{status:503})
 })
 await assert.rejects(remote.rpc('health'),/503/)
})

test('Supabase HTTP path validates the bag and sends server prices',async t=>{
 const {supabase}=await import('./supabase.mjs')
 const calls=[]
 const remote=supabase('sb_secret_fixture',async(url,init)=>{
  const {op,p}=JSON.parse(init.body)
  calls.push({op,p})
  return Response.json(op==='user'?{id:1,role:'customer',handle:'fixture'}:true)
 })
 const origin='http://localhost:3000'
 const server=application(remote,origin)
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(()=>server.close())
 const place=(total,dropoff)=>fetch('http://127.0.0.1:'+server.address().port+'/api/order',{
  method:'POST',headers:{origin,'content-type':'application/json'},
  body:JSON.stringify({name:'Example',phone:'0000000000',address:'Example street',branch:'Palladam Road',request:'a'.repeat(36),cart:{'0-2':1},total,dropoff})
 })
 assert.equal((await place(2)).status,409)
 assert.equal((await place(1,{lat:11,lng:77})).status,400)
 assert.equal((await place(1,{consent:true,lat:100,lng:77})).status,400)
 assert.equal((await place(1,{consent:true,lat:11,lng:77})).status,200)
 assert.deepEqual(calls.at(-1).p.dropoff,{lat:11,lng:77})
 assert.deepEqual(calls.map(x=>x.op),['user','user','user','user','place'])
 assert.equal(JSON.parse(calls.at(-1).p.items)[0].price,1)
})

test('Razorpay verification binds the order and requires captured funds',async()=>{
 const {razor}=await import('./razor.mjs')
 const {createHmac}=await import('node:crypto')
 const env={RAZORPAY_KEY_ID:'fixture',RAZORPAY_KEY_SECRET:'fixture'}
 let saved, captured=false
 const http=async(url,options)=>{
  if(options.body)saved={id:'order_example',...JSON.parse(options.body)}
  return Response.json(url.includes('/payments/')?{id:'pay_example',order_id:saved.id,amount:50000,currency:'INR',status:captured?'captured':'authorized',captured,amount_refunded:0}:saved)
 }
 const details={owner:1,total:500,request:'fixture'}
 const proof={razorpay_order_id:'order_example',razorpay_payment_id:'pay_example',razorpay_signature:createHmac('sha256','fixture').update('order_example|pay_example').digest('hex')}
 const options=await razor('start',details,null,env,http)
 assert.deepEqual(options,{key:'fixture',amount:50000,currency:'INR',order_id:'order_example'})
 await assert.rejects(razor('verify',details,proof,env,http))
 captured=true
 await assert.rejects(razor('verify',{...details,owner:2},proof,env,http))
 await assert.rejects(razor('verify',details,{...proof,razorpay_signature:'0'.repeat(64)},env,http))
 assert.equal(await razor('verify',details,proof,env,http),'pay_example')
})

test('same phone creates isolated customer sessions, including a staff number',async t=>{
 const db=database(':memory:')
 const origin='http://localhost:3000'
 const server=application(db,origin)
 await new Promise(done=>server.listen(0,'127.0.0.1',done))
 t.after(()=>{server.close();db.close()})
 db.prepare("INSERT INTO users(handle,role,phone) VALUES('staff','driver','0000000000')").run()
 const post=(path,cookie='')=>fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{method:'POST',headers:{origin,cookie,'Content-Type':'application/json'},body:JSON.stringify({phone:'0000000000',name:'Sample',role:'driver'})})
 async function start(){
  const r=await post('guest')
  assert.equal(r.status,200)
  const state=await (await post('state',r.headers.get('set-cookie').split(';')[0])).json()
  assert.equal(state.user.role,'customer')
  assert.equal(state.user.handle,'Sample')
  return state.user.id
 }
 assert.notEqual(await start(),await start())
})
