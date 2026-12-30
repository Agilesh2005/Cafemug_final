import {menu,steps,minimum} from './menu.mjs'
const $=id=>document.getElementById(id)
const escapeText=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
let user, orders=[], drivers=[], cart={}, total=0, request, registering=false, next='track', version=0
const modal=$('modal')
async function api(route,data={},options={}){
 const r=await fetch('/api/'+route,{method:'POST',headers:{'X-Cafe-Portal':location.pathname.slice(1),'Content-Type':'application/json'},body:JSON.stringify(data),...options})
 const body=await r.json()
 if(!r.ok) throw Error(body.error)
 return body
}
function warn(e){
 $(modal.open?'problem':'notice').textContent=e.message
}
function show(id){
 if(id==='auth'&&!['/admin','/delivery'].includes(location.pathname)){
  pendingSku=null
  id='contact'
 }
 if(id==='auth' && !$('auth').elements.phone.value) $('auth').elements.phone.value=$('checkout').elements.phone.value
 $('problem').textContent=''
 $('contact').hidden=id!=='contact'
 $('auth').hidden=id!=='auth'
 $('basket').hidden=id!=='basket'
 if(!modal.open) modal.showModal(); modal.scrollTop=0
}
$('close').onclick=()=>modal.close()
let category='All',pin=null,locating=0,profileLoaded=false
const choices={}
function filter(value){
 category=value
 $('filters').innerHTML=['All',...new Set(menu.map(d=>d.category))].map(c=>`<button aria-pressed="${category===c}" class="${category===c?'active':''}">${c}</button>`).join('')
 const term=$('search').value.trim().toLowerCase()
 $('grid').innerHTML=menu.map((d,i)=>{
  if(category!=='All'&&category!==d.category||![d.name,d.category,...d.options.map(o=>o.label)].join(' ').toLowerCase().includes(term))return ''
  const o=d.options.find(o=>o.sku===choices[i])||d.options[0]
  return `<article data-dish="${i}"><div class="photo"><img src="Products/${d.image}" alt=""></div><div class="pad">
  <small>${d.category}</small><h2>${d.name}</h2>
  <p>${descriptions[i]}</p><select aria-label="${d.name} options">${d.options.map(v=>`<option value="${v.sku}" ${v===o?'selected':''}>${v.label}</option>`).join('')}</select>
  <div class="row"><strong>₹${o.price}</strong><div class="controls"></div></div></div></article>`
 }).join('')||'<p>No matching dishes. Try another category or search.</p>'
 syncCards()
}
function syncCards(){
 for(const card of $('grid').querySelectorAll('article')){
  const sku=card.querySelector('select').value,n=cart[sku]
  card.querySelector('.controls').innerHTML=n?`<div class="qty"><button data-sku="${sku}" aria-label="Remove one">−</button>${n}<button data-sku="${sku}" aria-label="Add one">+</button></div>`:`<button class="add" data-sku="${sku}">ADD +</button>`
 }
}
$('search').oninput=()=>filter(category)

$('filters').onclick=e=>{if(e.target.matches('button'))filter(e.target.textContent)}
$('grid').onchange=e=>{
 const card=e.target.closest('article'),i=card.dataset.dish
 choices[i]=e.target.value
 card.querySelector('strong').textContent='₹'+menu[i].options.find(o=>o.sku===choices[i]).price
 syncCards()
}
$('review').onclick=$('floating').onclick=()=>$('bag').click()
$('summary').onclick=e=>{if(e.target.dataset.sku)change(e.target.dataset.sku,e.target.textContent==='−'?-1:1)}
const descriptions=['Mozzarella on a hand-tossed base','Soft dumplings with your choice of filling','Espresso topped with milk foam','Crispy fries, classic or peri peri','Fried wings in portions of three or six','Chocolate, vanilla or Oreo','Warm chocolate brownie','Chocolate and banana on wheat bread','Paneer and melted cheese','Chicken with a smoky barbecue sauce','Crisp dumplings with a savoury filling','Boneless chicken with a crunchy coating']
filter('All')
const pinText=$('pininfo').textContent
function resetPin(){
 locating++
 pin=null
 $('destText').textContent='Set delivery location'
 $('locate').disabled=false
 $('locate').textContent='◎  Use current location'
 $('pininfo').textContent=pinText
}
const mapDialog=$('mapDialog'), view=$('mapView'), tiles=$('tiles'), marker=$('marker')
let candidate=null, zoom=17, drag, lookup, timer
function project({lat,lng}){
 const size=256*2**zoom
 return [size*(lng+180)/360,size*(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2]
}
function offset(pos,dx,dy){
 const [x,y]=project(pos),size=256*2**zoom
 return {lng:((x+dx)/size*360+360)%360-180,
  lat:Math.atan(Math.sinh(Math.PI*(1-2*Math.max(0,Math.min(1,(y+dy)/size)))))*180/Math.PI}
}
function paint(){
 if(!candidate||!view.clientWidth)return
 const [x,y]=project(candidate), left=x-view.clientWidth/2, top=y-view.clientHeight/2
 const remaining=new Set(tiles.children)
 for(let i=Math.floor(left/256);i*256<left+view.clientWidth;i++){
  for(let j=Math.floor(top/256);j*256<top+view.clientHeight;j++){
   if(j<0||j>=2**zoom)continue
   const key=zoom+'/'+((i+2**zoom)%2**zoom)+'/'+j
   let img=tiles.querySelector('[data-key="'+key+'"]')
   if(!img){
    img=new Image()
    img.alt=''
    img.referrerPolicy='origin'
    img.dataset.key=key
    img.src='https://tile.openstreetmap.org/'+key+'.png'
    tiles.append(img)
   }
   remaining.delete(img)
   img.style.transform='translate('+Math.round(i*256-left)+'px,'+Math.round(j*256-top)+'px)'
  }
 }
 for(const img of remaining)img.remove()
}
new ResizeObserver(paint).observe(view)
function cancelLookup(){
 clearTimeout(timer)
 lookup?.abort()
}
function choose(pos,accuracy){
 cancelLookup()
 const point=candidate={lat:pos.lat,lng:pos.lng,consent:true}
 view.hidden=false
 $('confirmPin').hidden=false
 $('confirmPin').disabled=true
 $('gpsStatus').textContent='Finding nearby streets…'
 paint()
 timer=setTimeout(async()=>{
  const controller=lookup=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),5000)
  try{
   const r=await fetch('https://photon.komoot.io/reverse?lat='+point.lat+'&lon='+point.lng+'&lang=en',{credentials:'omit',signal:controller.signal})
   if(!r.ok)throw Error()
   const feature=(await r.json()).features[0], a=feature.properties
   const [lon,lat]=feature.geometry.coordinates
   if(Math.hypot(lat-point.lat,(lon-point.lng)*Math.cos(point.lat*Math.PI/180))<.003){
    point.label=[...new Set([a.street||a.name,a.district||a.locality,a.city||a.county].filter(Boolean))].join(', ')
   }
  }catch{}finally{clearTimeout(timeout)}
  if(point!==candidate||drag)return
  point.label||=point.lat.toFixed(5)+', '+point.lng.toFixed(5)
  $('gpsStatus').textContent=point.label+(accuracy?' · GPS ±'+Math.ceil(accuracy)+' m':'')
  $('confirmPin').disabled=false
 },450)
}
function endDrag(){
 drag=null
 marker.style.translate=''
}
view.onpointerdown=e=>{
 if(!candidate||drag||e.button!==0||e.target.closest('a,button'))return
 view.setPointerCapture(e.pointerId)
 drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:candidate,marker:e.target===marker}
 $('confirmPin').disabled=true
}
view.onpointermove=e=>{
 if(drag?.id!==e.pointerId)return
 const dx=e.clientX-drag.x,dy=e.clientY-drag.y
 if(drag.marker)marker.style.translate=dx+'px '+dy+'px'
 else {candidate=offset(drag.start,-dx,-dy);paint()}
}
view.onpointerup=e=>{
 if(drag?.id!==e.pointerId)return
 const dx=e.clientX-drag.x,dy=e.clientY-drag.y,box=view.getBoundingClientRect()
 const pos=drag.marker?offset(drag.start,dx,dy):Math.hypot(dx,dy)<5?
  offset(drag.start,e.clientX-box.left-box.width/2,e.clientY-box.top-box.height/2):offset(drag.start,-dx,-dy)
 endDrag()
 choose(pos)
}
view.onpointercancel=()=>{if(drag){const pos=drag.start;endDrag();choose(pos)}}
view.onkeydown=e=>{
 const move={ArrowUp:[0,-24],ArrowDown:[0,24],ArrowLeft:[-24,0],ArrowRight:[24,0]}[e.key]
 if(move&&candidate){e.preventDefault();choose(offset(candidate,...move))}
}
$('zoomIn').onclick=()=>{zoom=Math.min(19,zoom+1);paint()}
$('zoomOut').onclick=()=>{zoom=Math.max(10,zoom-1);paint()}
$('destination').onclick=$('locate').onclick=()=>{
 candidate=pin?{...pin}:null
 view.hidden=$('confirmPin').hidden=!pin
 $('confirmPin').disabled=false
 $('gpsStatus').textContent=pin?.label||''
 mapDialog.showModal()
 paint()
}
mapDialog.onclose=()=>{
 locating++;cancelLookup();endDrag();candidate=null
 $('gps').disabled=false
 tiles.replaceChildren()
}
$('manual').onclick=()=>{
 locating++;$('gps').disabled=false
 if(candidate){view.focus();return}
 zoom=15
 choose(pin||{lat:11.1085,lng:77.3411})
 view.focus()
}
$('mapClose').onclick=()=>mapDialog.close()
$('clearPin').onclick=()=>{resetPin();mapDialog.close()}
$('confirmPin').onclick=()=>{
 if(!candidate?.label)return
 pin=candidate
 $('destText').textContent=pin.label
 $('locate').textContent=pin.label+' · Change'
 $('pininfo').textContent='Add your door number and check the address below.'
 mapDialog.close()
}
$('gps').onclick=()=>{
 cancelLookup()
 candidate=null
 view.hidden=$('confirmPin').hidden=true
 const attempt=++locating
 function failed(){
  if(attempt!==locating)return
  $('gps').disabled=false
  $('gpsStatus').textContent='Location unavailable. Choose on the map or enter your address.'
 }
 if(!navigator.geolocation)return failed()
 $('gps').disabled=true
 $('gpsStatus').textContent='Finding your position…'
 navigator.geolocation.getCurrentPosition(({coords})=>{
  if(attempt!==locating)return
  $('gps').disabled=false
  zoom=18
  choose({lat:coords.latitude,lng:coords.longitude},coords.accuracy)
 },failed,{enableHighAccuracy:true,timeout:15000,maximumAge:0})
}
function directions(pos){
 if(!Number.isFinite(pos?.lat)||!Number.isFinite(pos?.lng))return ''
 return `<a rel="noopener noreferrer" target="_blank" href="https://www.google.com/maps/search/?api=1&query=${pos.lat},${pos.lng}">Open in Google Maps ↗</a>`
}


let pendingSku,contactReady=false
$('contact').onsubmit=async e=>{
 e.preventDefault()
 const btn=e.target.querySelector('button')
 btn.disabled=true
 try{
  if(!user)await api('guest',Object.fromEntries(new FormData(e.target)))
  await refresh()
  if(!user)throw Error('Please allow cookies and retry.')
  modal.close()
  if(pendingSku)change(pendingSku,1)
  else if(next==='bag')$('bag').click()
  else dashboard()
  pendingSku=null
 }catch(err){warn(err)}finally{btn.disabled=false}
}
$('grid').onclick=e=>{
 const sku=e.target.dataset.sku
 if(!sku)return
 pendingSku=sku
 if(!contactReady)return show('contact')
 change(sku,e.target.textContent==='−'?-1:1)
}
function change(sku,n){
 if(typeof payOnline==='function'&&pendingPayment)return warn(Error('Verify your previous payment first.'))
 const qty=(cart[sku]||0)+n
 if(qty>20) return warn(Error('Maximum 20 per option'))
 if(qty) cart[sku]=qty
 else delete cart[sku]
 request=null
 drawBag()
}
function drawBag(){
 if(typeof payOnline==='function'&&pendingPayment){$('place').textContent='Retry verification only';return}
 let count=0,html=''
 total=0
 for(const d of menu) for(const o of d.options){
  const n=cart[o.sku]
  if(!n) continue
  count+=n
  total+=n*o.price
  html+=`<div class="row"><div>${d.name} · ${o.label}<br>₹${n*o.price}</div><div class="qty"><button data-sku="${o.sku}" aria-label="Remove one">−</button>${n}<button data-sku="${o.sku}" aria-label="Add one">+</button></div></div>`
 }
 syncCards()
 $('bag').textContent='Bag · '+count
 $('summary').innerHTML=(html||'<p>Choose a dish to start your order.</p>')+'<div class="row"><b>Subtotal</b><strong>₹'+total+'</strong></div><p>Allow 20+ min for preparation.</p>'
 $('review').disabled=!count
 $('review').textContent=count?'Checkout →':'Review bag'
 $('floating').hidden=!count
 $('floating').textContent=count+' in bag · ₹'+total+'     '+(count?'Checkout →':'View bag →')
 $('lines').innerHTML=count?html+'<strong>Total ₹'+total+'</strong>':'Your bag is empty.'

 $('checkout').hidden=!count||!user
 $('continue').hidden=!count||!!user
 $('place').textContent=$('checkout').elements.method?.value==='online'?'Pay ₹'+total+' with Razorpay':'Place order · Pay ₹'+total+' in cash'
}
$('lines').onclick=e=>{if(e.target.id==='more'){modal.close();$('browse').click();return}if(e.target.dataset.sku) change(e.target.dataset.sku,e.target.textContent==='+'?1:-1)}
$('bag').onclick=()=>{drawBag();show('basket')}
$('continue').onclick=()=>{next='bag';show('auth')}
$('toggle').onclick=()=>{
 registering=!registering
 $('usernameField').hidden=$('auth').elements.handle.disabled=!registering
 $('submitAuth').textContent=$('authTitle').textContent=registering?'Create account':'Sign in'
 $('toggle').textContent=registering?'Already registered? Sign in':location.pathname==='/delivery'?'Create delivery partner account':'Create a customer account'
 $('auth').elements.password.autocomplete=registering?'new-password':'current-password'
 $('problem').textContent=''
}
$('account').onclick=async()=>{
 if(!user){next='track';return show('auth')}
 try{await api('logout');location.reload()}catch(e){warn(e)}
}
$('auth').onsubmit=async e=>{
 e.preventDefault()
 $('submitAuth').disabled=true
 try{
  await api(registering?'register':'login',Object.fromEntries(new FormData(e.target)))
  e.target.reset()
  modal.close()
  await refresh()
  if(user.role==='customer'&&next==='bag') $('bag').click()
  else dashboard()
 }catch(e){warn(e)}finally{$('submitAuth').disabled=false}
}
$('checkout').onsubmit=async e=>{
 e.preventDefault()
 $('place').disabled=true
 try{
  request??=crypto.randomUUID()
  if($('locate').disabled)throw Error('Waiting for location…')
  const payload={dropoff:pin,...Object.fromEntries(new FormData(e.target)),cart,total,request}
  if(typeof payOnline==='function' && (pendingPayment||payload.method==='online'))await payOnline(payload)
  else await api('order',payload)
  cart={}
  resetPin()
  profileLoaded=false
  contactReady=false
  $('contact').reset()
  request=null
  e.target.reset()
  drawBag()
  modal.close()
  dashboard()
  await refresh()
 }catch(e){warn(e)}finally{$('place').disabled=false}
}
function dashboard(){
 $('shop').hidden=true
 $('dashboard').hidden=false
 window.scrollTo(0,0)
}
$('track').onclick=()=>{if(user) dashboard();else{next='track';show('auth')}}
$('browse').onclick=()=>{
 $('shop').hidden=false
 $('dashboard').hidden=true
 window.scrollTo(0,0)
}
const watches=new Map()
function stop(id){
 const watch=watches.get(id)
 if(!watch)return
 watches.delete(id)
 clearInterval(watch.timer)
 watch.pending.finally(()=>api('location',{id,grant:watch.grant,stop:true},{keepalive:true}).catch(()=>{}))
 render()
}
async function share(id){
 if(!navigator.geolocation) return warn(Error('Location requires HTTPS and browser support.'))
 const {grant}=await api('location',{id,start:true,consent:true}); const watch={grant,pending:Promise.resolve()}
 watches.set(id,watch)
 function update(){
  navigator.geolocation.getCurrentPosition(p=>{
   if(watches.get(id)!==watch)return
   watch.pending=api('location',{id,grant,consent:true,lat:p.coords.latitude,lng:p.coords.longitude}).catch(e=>{stop(id);warn(e)})
  },()=>{stop(id);warn(Error('Location unavailable. Delivery will use your address.'))},{timeout:8000,enableHighAccuracy:true})
 }
 watch.timer=setInterval(update,10000)
 update()
 render()
}
window.addEventListener('pagehide',()=>{for(const id of watches.keys())stop(id)})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
function actions(o){
 const {id,stage}=o
 if(user.role==='kitchen'&&stage<3){
  const assigned=drivers.find(d=>d.id===o.driver)
  return (assigned?'<p>Assigned to '+escapeText(assigned.handle)+'</p>':'')+
   '<select aria-label="Delivery partner"><option value="">Choose partner</option>'+drivers.map(d=>'<option value="'+d.id+'" '+(d.id===o.driver?'selected':'')+'>'+escapeText(d.handle)+'</option>').join('')+'</select> '+
   (stage<2?'<button data-action="assign">Assign partner</button> ':'')+
   `<button class="primary" data-action="advance">${['Start preparing','Mark ready','Assign and dispatch'][stage]}</button>`
 }
 if(user.role==='driver'){
  const pin=o.location
  return `<p>${escapeText(o.name)} · <a href="tel:${o.phone}">${o.phone}</a></p>
  <p>${pin && pin.until>Date.now()?'Live GPS · '+pin.lat.toFixed(6)+', '+pin.lng.toFixed(6)+' · expires '+new Date(pin.until).toLocaleTimeString():'No live location'}</p>
  <p>${pin?.until>Date.now()?directions(pin):directions(o.dropoff)}</p><button class="primary" data-action="advance">${o.payment_id?'Confirm prepaid delivery':'Confirm cash and delivery'}</button>`
 }
 if(user.role==='customer'&&stage===3){
  return `<p>Optional GPS updates every 10 seconds for your assigned partner only. Keep this tab open. Updates expire after 30 seconds or at delivery.</p>
  <button data-action="share">${watches.has(id)||o.location?'Stop sharing':'Share my live location'}</button>`
 }
 return ''
}
function render(){
 if(!user)return
 const html=orders.map(o=>`<article data-id="${o.id}">
 <div class="row"><b>#${o.id} · ${o.branch}</b><small>${new Date(o.created).toLocaleString()}</small></div>
 <ol>${steps.map((s,i)=>`<li class="${i<=o.stage?'done':''}">${s}</li>`).join('')}</ol>
 <b>${steps[o.stage]} · ₹${o.total} · ${o.payment_id?'Paid online':o.stage===4?'Cash confirmed by partner':'Cash on delivery'}</b>
 <p>${o.items.map(i=>i.qty+' × '+escapeText(i.name)+' (₹'+i.price+' each)').join('<br>')}</p>
 ${o.address?'<p>'+escapeText(o.address)+'</p>':''}
 ${o.dropoff&&user.role==='customer'?'<button data-action="unpin">Stop sharing destination</button>':''} ${actions(o)}</article>`).join('')||'<p>No orders here yet.</p>'
 if($('orders').dataset.last===html)return
 const selected=[...$('orders').querySelectorAll('select')].map(s=>[s.closest('article').dataset.id,s.value])
 $('orders').innerHTML=html
 $('orders').dataset.last=html
 for(const [id,value] of selected){
  const s=$('orders').querySelector('[data-id="'+id+'"] select')
  if(s&&value)s.value=value
 }
}
$('orders').onclick=async e=>{
 const action=e.target.dataset.action
 if(!action)return
 const card=e.target.closest('article'),id=Number(card.dataset.id)
 const o=orders.find(o=>o.id===id)
 try{
  if(action==='unpin'){await api('unpin',{id})}else if(action==='share'){
   if(watches.has(id))return stop(id)
   e.target.disabled=true; if(o.location)await api('location',{id,stop:true})
   else return await share(id)
  }else{
   const handoff=user.role==='driver'&&!!o.payment_id
   if(handoff&&!confirm('Confirm prepaid delivery? No cash is due.'))return
   const cash=user.role==='driver'&&!handoff
   if(cash&&!confirm('Have you collected ₹'+o.total+' cash and handed over order #'+id+'?'))return
   await api('advance',{id,assign:action==='assign',stage:o.stage,driver:Number(card.querySelector('select')?.value),cash,handoff})
  }
  await refresh()
 }catch(e){warn(e)}finally{e.target.disabled=false}
}
async function refresh(){
 const v=++version
 const state=await api('state')
 if(v!==version)return
 if(user&&user.id!==state.user?.id)return location.reload()
 user=state.user
 if(!user)return
 orders=state.orders
 drivers=state.drivers
 if(user.role==='customer'&&!profileLoaded){
  profileLoaded=true
  const last=orders[0],form=$('checkout').elements
  form.phone.value||=user.phone||last?.phone||''
  form.name.value||=last?.name||user.handle
  form.address.value||=last?.address||''
  $('contact').elements.phone.value||=form.phone.value
  if(form.name.value&&form.phone.value)contactReady=true
  $('pinbox').hidden=!state.canPin
  const cash=form.method.querySelector('[value="cash"]')
  cash.disabled=state.cashAvailable===false
  cash.textContent=cash.disabled?'Cash on delivery · unavailable':'Cash on delivery'
 }
 if((location.pathname==='/delivery'&&user.role!=='driver')||(location.pathname==='/admin'&&user.role!=='kitchen')){
  $('identity').textContent='Welcome, '+user.handle
  $('orders').textContent=location.pathname==='/delivery'?'Delivery access requires approval. Give your username to the café manager, then sign in again after approval.':'Kitchen access required. Sign out to use another account.'
  return
 }
 const staff=user.role!=='customer'
 $('browse').hidden=$('bag').hidden=$('track').hidden=staff
 $('account').textContent='Sign out'
 $('identity').textContent='Welcome, '+user.handle
 $('title').textContent={customer:'My orders',driver:'My deliveries',kitchen:'Kitchen orders'}[user.role]
 if(staff)$('shop').hidden=true
 if(staff)$('dashboard').hidden=false
 for(const id of watches.keys())if(!orders.some(o=>o.id===id&&o.stage===3))stop(id)
 render()
}
const portal=location.pathname
if(portal==='/delivery'||portal==='/admin'){
 const delivery=portal==='/delivery'
 $('shop').hidden=true
 $('browse').hidden=$('track').hidden=$('bag').hidden=true
 $('toggle').hidden=true
 $('toggle').textContent='Create delivery partner account'
 $('authTitle').textContent=delivery?'Delivery partner':'Kitchen admin'
 $('auth').querySelector('p').textContent='Sign in with your phone number and password.'
 $('dashboard').hidden=false
 $('title').textContent=delivery?'Delivery partner':'Kitchen admin'
}
refresh().then(()=>{if(!user&&['/delivery','/admin'].includes(portal))show('auth')}).catch(warn)
setInterval(()=>{
 if(user)refresh().catch(e=>{
  if(user.role==='driver'){$('orders').replaceChildren();delete $('orders').dataset.last}
  warn(e)
 })
},4000)

$('checkout').elements.method.onchange=drawBag
let pendingPayment
drawBag()
async function payOnline(payload){
 if(pendingPayment){
  if(pendingPayment.owner!==user.id)throw Error('Sign in with the original account to verify payment.')
  await api('order',pendingPayment.payload)
  pendingPayment=null
  return
 }
 if(!window.Razorpay)await new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  script.src='https://checkout.razorpay.com/v1/checkout.js'
  script.onload=resolve
  script.onerror=()=>reject(Error('Could not load Razorpay.'))
  document.head.append(script)
 })
 const options=await api('razorpay',payload)
 localStorage.setItem('checkout-'+user.id+'-'+options.order_id,options.order_id)
 modal.close()
 try{
  payload.proof=await new Promise((resolve,reject)=>{
   new window.Razorpay({...options,name:'Cafemug Kitchen',prefill:{name:payload.name.trim(),contact:'+91'+payload.phone.trim()},handler:resolve,
    modal:{ondismiss:()=>reject(Error('Checkout closed. If debited, contact the café before retrying.'))}
   }).open()
  })
  pendingPayment={owner:user.id,payload}
  await api('order',payload)
  localStorage.removeItem('checkout-'+user.id+'-'+options.order_id)
  pendingPayment=null
 }catch(e){
  show('basket')
  if(pendingPayment){
   $('place').textContent='Retry verification only'
   throw Error('Order unconfirmed. Retry verification without paying again. Keep this page open. Payment reference '+payload.proof.razorpay_payment_id)
  }
  throw e
 }
}

async function reconcile(){
 if(user?.role!=='customer'||$('place').disabled||pendingPayment)return
 for(const k of Object.keys(localStorage).filter(k=>k.startsWith('checkout-'+user.id+'-'))){
  const result=await api('recover',{gateway:localStorage.getItem(k)})
  if(!result.pending){localStorage.removeItem(k);await refresh()}
 }
}
window.addEventListener('focus',()=>reconcile().catch(warn))
setTimeout(()=>reconcile().catch(warn),4000)
