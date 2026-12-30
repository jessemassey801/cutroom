// Server-only integration for Jesse's owner-private deployment.
const tokenFor=env=>(env.NOTION_TOKEN||env['Notion Token']||'').trim()
export async function checkTracker(env){
 if(!configured(env))return {enabled:false}
 const res=await fetch('https://api.notion.com/v1/data_sources/'+env.SOURCE_ID+'/query',{
  method:'POST',redirect:'error',
  headers:{'Content-Type':'application/json','Notion-Version':'2025-09-03',Authorization:'Bearer '+tokenFor(env)},
  body:JSON.stringify({page_size:1,filter:{property:'Edit Link',url:{is_not_empty:true}}})
 })
 return {enabled:true,readable:res.ok,status:res.status}
}
export function configured(env){
 return !!tokenFor(env) && /^[a-f0-9-]{32,36}$/i.test(env.SOURCE_ID||'')
}
export async function syncReview(env,origin,key,title){
 const link=origin+'/review.html#'+key
 const post=async(path,data)=>{
  const res=await fetch('https://api.notion.com/v1/'+path,{
   method:'POST',redirect:'error',
   headers:{'Content-Type':'application/json','Notion-Version':'2025-09-03',Authorization:'Bearer '+tokenFor(env)},
   body:JSON.stringify(data)
  })
  if(!res.ok)throw Error('Tracker request failed')
  return res.json()
 }
 const found=await post('data_sources/'+env.SOURCE_ID+'/query',{
  page_size:1,filter:{property:'Edit Link',url:{equals:link}}
 })
 if(found.results.length)return {created:false}
 await post('pages',{
  parent:{type:'data_source_id',data_source_id:env.SOURCE_ID},
  properties:{
   'Project Name':{title:[{text:{content:title}}]},
   'Status':{status:{name:'Needs Script Edits'}},
   'Edit Link':{url:link}
  }
 })
 return {created:true}
}
