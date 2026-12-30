import {readdirSync,mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {menu} from './menu.mjs'
const out='demo-dist/'
const read=file=>readFileSync(file,'utf8').replaceAll('\r','')
const write=(file,data)=>writeFileSync(out+file,data)
for(const dir of ['Logo','Products','Shop','Menu']){
 mkdirSync(out+dir,{recursive:true})
 for(const name of readdirSync(dir))if(/^[\w-]+\.(webp|jpg|png|jpeg|mp4)$/.test(name)&&!name.startsWith('old'))copyFileSync(dir+'/'+name,out+dir+'/'+name)
}
copyFileSync('menu.mjs',out+'menu.mjs')
const home=read('index.html')
 .replace(/<script src="https:\/\/cdn\.jsdelivr\.net[^"]+"><\/script><script>const SUPABASE_URL=.*?,dishDetailBack=/,'<script>const sb={rpc:async()=>({data:null})},dishDetailBack=')
 .replaceAll('https://fhfovjylmtpcpqdklbrd.supabase.co/functions/v1/','/disabled/')
 .replace('<head>','<head><meta name="robots" content="noindex">')
 .replace('<form class="franchise-form"','<p>Preview only · Enquiries are disabled.</p><form inert class="franchise-form"')
if(/sb_secret_|sb_publishable_|supabase\.co/.test(home))throw Error('Unexpected backend reference')
write('index.html',home)
const page=read('order.html')
 .replace('<header>','<meta name="robots" content="noindex"><header>')
 .replace('Live payment','Simulation')
 .replace('<dialog id="modal">','<dialog id="modal"><p>Preview · Sample details only. No real payments.</p>')
write('order.html',page)
write('store.css',read('store.css'))
const js=read('store.mjs')
const preview=js.slice(0,js.indexOf('async function api'))+read('demo-api.mjs')+
 js.slice(js.indexOf('function warn'),js.indexOf('const watches='))+
 js.slice(js.indexOf('function actions'),js.indexOf('async function payOnline'))
const result=preview.replace(/function resetPin\(\)[\s\S]*?function directions/, 'function resetPin(){}\nfunction directions').replace(/<a href="tel:.*?<\/a>/,'0000000001')
 .replace('Live GPS','Sample GPS').replace('Share my live location','Share sample location')
 .replace(/Optional GPS updates.*?delivery\./,'Simulate sharing for 30 seconds. Your real location stays private.')
 .replace('Paid online','Simulated online payment').replace('Pay ₹','Simulate ₹')
 .replace('Place order · Pay','Simulate order · Pay')
 .replace('if(!user&&[','if(!user&&[')
 .replace("show('auth')}).catch(warn)","{show('auth');if(view==='driver'&&!approved())$('toggle').click()}}).catch(warn)")
if(/fetch\(|navigator\.geolocation|sb_secret_|rzp_live_|checkout\.razorpay/.test(result))throw Error('Unsafe demo bundle')
write('store.mjs',result)
