import {application} from '../server.mjs'
import {supabase} from '../supabase.mjs'
const origin='https://cafemug-e-commerce.vercel.app'
let handler
export default async function route(req,res){
 if(!/^\/api\/(guest|state|order|login|register|logout|location|advance|razorpay|recover|unpin)$/.test(req.url.split('?')[0])){
  res.writeHead(404);return res.end()
 }
 handler??=application(supabase(process.env.SUPABASE_SECRET_KEY),origin).listeners('request')[0]
 return handler(req,res)
}
