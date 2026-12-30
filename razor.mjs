import {createHmac, timingSafeEqual} from 'node:crypto'
export async function razor(action,order,proof,env=process.env,http=fetch){
 const {RAZORPAY_KEY_ID:key,RAZORPAY_KEY_SECRET:secret}=env
 function requireOk(ok,message='Payment unverified. Check your payment history before retrying.'){
  if(!ok)throw Object.assign(Error(message),{status:409})
 }
 requireOk(key&&secret,'Online payment unavailable')
 const mac=s=>createHmac('sha256',secret).update(s).digest('hex')
 const amount=order.total*100
 const {owner,name,phone,address,branch,request,items,total}=order
 const binding=mac(JSON.stringify({owner,name,phone,address,branch,request,items,total}))
 async function call(path,body){
  const res=await http('https://api.razorpay.com/v1/'+path,{
   method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{Authorization:'Basic '+Buffer.from(key+':'+secret).toString('base64'),'Content-Type':'application/json'},
   body:body&&JSON.stringify(body)
  })
  requireOk(res.ok)
  return res.json()
 }
 if(action==='start'){
  const r=await call('orders',{amount,currency:'INR',receipt:order.request,notes:{binding}})
  requireOk(r.amount===amount&&r.currency==='INR'&&/^order_[a-zA-Z0-9]+$/.test(r.id))
  return {key,amount,currency:'INR',order_id:r.id}
 }
 if(action==='recover'){
  const oid=proof.gateway
  requireOk(/^order_[a-zA-Z0-9]+$/.test(oid))
  const r=await call('orders/'+oid)
  requireOk(r.id===oid&&r.notes?.binding===binding&&r.receipt===order.request&&r.amount===amount&&r.currency==='INR')
  if(r.status!=='paid')return null
  const payments=await call('orders/'+oid+'/payments')
  return payments.items.find(x=>x.order_id===oid&&x.captured===true&&x.status==='captured'&&x.amount===amount&&x.currency==='INR'&&x.amount_refunded===0)?.id||null
 }
 const {razorpay_order_id:oid,razorpay_payment_id:pid,razorpay_signature:sig}=proof||{}
 requireOk(/^order_[a-zA-Z0-9]+$/.test(oid)&&/^pay_[a-zA-Z0-9]+$/.test(pid)&&typeof sig==='string'&&/^[a-f0-9]{64}$/.test(sig))
 const r=await call('orders/'+oid)
 requireOk(r.id===oid&&r.notes?.binding===binding&&r.receipt===order.request&&r.amount===amount&&r.currency==='INR')
 requireOk(timingSafeEqual(Buffer.from(sig),Buffer.from(mac(r.id+'|'+pid))))
 const payment=await call('payments/'+pid)
 requireOk(payment.id===pid&&payment.order_id===r.id&&payment.currency==='INR'&&payment.amount===amount&&payment.status==='captured'&&payment.captured===true&&payment.amount_refunded===0)
 return pid
}
