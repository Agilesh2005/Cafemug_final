const endpoint='https://fhfovjylmtpcpqdklbrd.supabase.co/rest/v1/rpc/cafemug_api'
export function supabase(key,request=fetch){
 if(!key?.startsWith('sb_secret_')) throw Error('Set SUPABASE_SECRET_KEY to a server-only Supabase secret key')
 return {async rpc(op,p={}){
  const r=await request(endpoint,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},
   body:JSON.stringify({op,p}),redirect:'error',signal:AbortSignal.timeout(10000)})
  if(!r.ok) throw Error('Supabase HTTP '+r.status+' during '+op)
  const result=await r.json()
  if(result===null && ['orders','drivers'].includes(op))throw Object.assign(Error('Sign in again'),{status:401})
  return result
 }}
}
