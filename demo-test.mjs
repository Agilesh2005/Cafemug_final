import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {menu,minimum} from './menu.mjs'
const source=readFileSync('demo-api.mjs','utf8')
const storage=new Map()
const sessionStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
function open(pathname){
 const button={},panel={querySelector:()=>button}
 const context={menu,minimum,sessionStorage,localStorage:sessionStorage,location:{pathname},document:{querySelectorAll:()=>[],createElement:()=>panel},$:()=>({prepend(){}}),refresh(){},confirm:()=>true}
 runInNewContext(source,context)
 return {...context,button}
}
const c=open('/')
await c.api('login')
await c.payOnline({total:2,cart:{'0-2':2},method:'online',branch:'Palladam Road'})
const d=open('/delivery')
await d.api('register')
assert.equal((await d.api('state')).orders.length,0)
const a=open('/admin')
await a.api('login')
assert.equal((await a.api('state')).drivers.length,0)
a.button.onclick()
assert.equal((await a.api('state')).drivers.length,1)
for(let i=0;i<3;i++)await a.api('advance',{id:1,driver:2})
const rider=open('/delivery')
assert.equal((await rider.api('state')).orders[0].payment_id,'sample')
await rider.api('advance',{id:1})
assert.equal((await rider.api('state')).orders.length,0)
assert.equal((await open('/').api('state')).orders[0].stage,4)
console.log('Demo order, approval, assignment and handoff passed')
