const view=location.pathname==='/admin'?'kitchen':location.pathname==='/delivery'?'driver':'customer'
const session='preview-'+view
const handles={customer:'Alex',kitchen:'Kitchen manager',driver:'Demo rider'}
const watches=new Map()
let sampleOrders=JSON.parse(localStorage.getItem('preview-orders')||'[]')
const approved=()=>localStorage.getItem('preview-rider')
for(const field of document.querySelectorAll('input,textarea')){
 field.readOnly=true
 field.autocomplete='off'
 field.defaultValue=({name:'Alex Kumar',phone:{customer:'0000000001',driver:'0000000002',kitchen:'0000000003'}[view],handle:view==='driver'?'demo_rider':'sample_customer',password:'preview-only-123',address:'12 Example Street, near City Park'})[field.name]
 field.value=field.defaultValue
}
const panel=document.createElement('div')
$('dashboard').prepend(panel)
function partnerPanel(){
 if(view==='kitchen'&&approved()==='pending'){
  panel.innerHTML='<h2>Partner applications</h2><p>Demo rider · 0000000002</p><button class="primary">Approve delivery partner</button>'
  panel.querySelector('button').onclick=()=>{localStorage.setItem('preview-rider','approved');refresh()}
 }else panel.textContent=view==='driver'&&approved()!=='approved'?'Application pending. Open /admin to approve this sample account.':view==='kitchen'&&approved()!=='approved'?'Open /delivery to register a sample rider before dispatch.':''
}
async function api(route,data={}){
 sampleOrders=JSON.parse(localStorage.getItem('preview-orders')||'[]')
 if(route==='logout'){sessionStorage.removeItem(session);return}
 if(route==='login'||route==='register'){
  if(view==='driver'&&!approved()){
   if(route==='login')throw Error('Create a delivery partner account first.')
   localStorage.setItem('preview-rider','pending')
  }
  sessionStorage.setItem(session,'yes')
  return
 }
 if(route==='state'){
  if(!sessionStorage.getItem(session))return {}
  partnerPanel()
  return {user:{id:1,role:view,handle:handles[view]},
   drivers:approved()==='approved'?[{id:2,handle:'Demo rider'}]:[],
   orders:sampleOrders.filter(o=>view!=='driver'||approved()==='approved'&&o.stage===3).map(o=>({...o,address:view==='kitchen'?'':o.address,location:o.until>Date.now()&&o.stage===3&&view!=='kitchen'?{lat:11.1,lng:77.35,until:o.until}:null}))}
 }
 if(route==='order'){
  if(!data.total)throw Error('Add a dish')
  const items=[]
  for(const dish of menu)for(const option of dish.options){
   const qty=data.cart[option.sku]
   if(qty)items.push({name:dish.name+' · '+option.label,qty,price:option.price})
  }
  sampleOrders.unshift({id:sampleOrders.length+1,created:Date.now(),stage:0,items,total:data.total,branch:data.branch,name:'Alex Kumar',address:'12 Example Street, near City Park',payment_id:data.method==='online'?'sample':null})
 }else{
  const order=sampleOrders.find(o=>o.id===data.id)
  if(route==='advance'){
   if(order.stage===2&&(!data.driver||approved()!=='approved'))throw Error('Select an approved partner first')
   order.stage++
   order.until=0
  }else if(route==='location')order.until=data.stop?0:Date.now()+30000
 }
 localStorage.setItem('preview-orders',JSON.stringify(sampleOrders))
}
async function share(id){await api('location',{id});await refresh()}
async function payOnline(payload){
 if(!confirm('Razorpay preview · ₹'+payload.total+'\nSimulate a successful payment? No money will be charged.'))throw Error('Payment simulation cancelled. No order placed.')
 await api('order',payload)
}
