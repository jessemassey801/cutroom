const proxyFile='edit-proxy.mp4'
const renderFile=/^[VD]\d+\.mp4$/
function remoteMovie(x,label){
 if(!x||!/^([VD]\d+)$/.test(label))return ''
 try{
  const item=JSON.parse(localStorage.getItem('cutroom-link:'+x.id+':'+label))
  return !item?.pending&&/^[a-f0-9]{32}$/.test(item?.key)?'/reviews/'+item.key+'/movie':''
 }catch{return ''}
}
function versionSize(name){
 const movie=files.get(name+'.mp4')
 return movie?mb(movie.size):'Online only'
}
function storageSize(n){
 return n>=1073741824?(n/1073741824).toFixed(2)+' GB':n&&n<104858?Math.ceil(n/1024)+' KB':mb(n)
}
// A project revision and its media must change together, even with multiple tabs.
async function storageTransaction(snapshots,change){
 const tx=(await db).transaction(['projects','files'],'readwrite')
 const projects=tx.objectStore('projects'),media=tx.objectStore('files')
 return new Promise((resolve,reject)=>{
  let failure
  const rows=new Map()
  tx.onabort=()=>reject(failure||Error('Could not update storage. Check available space and retry.'))
  tx.oncomplete=()=>resolve(rows)
  for(const x of snapshots){
  const get=projects.get(x.id),source=media.getKey(x.id+'/'+x.source)
  source.onsuccess=()=>{
   try{
    const updated=get.result
    if(!updated||updated.trash||updated.version!==x.version||updated.source!==x.source)throw Error('Project changed. Reopen it before managing storage.')
    if(!source.result)throw Error('Original video missing. Restore a backup before cleanup.')
    change(updated,media)
    projects.put(updated,updated.id)
    rows.set(updated.id,updated)
   }catch(e){failure=e;tx.abort()}
  }
  }
 })
}
async function storeProxy(x,blob){
 if(!blob?.size||x.source===proxyFile)throw Error('Unable to save preview.')
 await requireSpace(blob.size)
 await storageTransaction([x],(row,media)=>{
  media.put(blob,x.id+'/'+proxyFile)
  row.proxy=proxyFile
  delete row.proxyRebuild
 })
}
async function rebuildStoredProxy(x){
 if(!x.proxyRebuild||files.has(proxyFile))return
 let job,skip=false
 const cancel=el('button','Use original instead')
 $('progress').after(cancel)
 cancel.onclick=()=>{skip=true;cancel.disabled=true;job?.close()}
 try{
  wait('Rebuilding editing proxy…')
  job=editingProxy(files.get(x.source))
  const blob=await job.run({kind:'proxy'},s=>{if(s.percent)wait('Rebuilding editing proxy · '+s.percent+'%')})
  if(skip)return 'Using the original. Proxy rebuild skipped.'
  cancel.disabled=true
  await storeProxy(x,blob)
  bindFile(proxyFile,blob);x.proxy=proxyFile;delete x.proxyRebuild
 }catch(e){return skip?'Proxy skipped. Using original.':'Using original. Proxy rebuild failed: '+e.message}
 finally{job?.close();cancel.remove();wait('')}
}
function protectedMedia(x){
 const used=new Set([x.source,'transcript.txt'])
 function include(state){
  if(!state)return
  for(const k of projectMedia({...x,...state}))used.add(k)
  for(const s of state.previousHighlights||[])for(const k of projectMedia({...x,scenes:[s]}))used.add(k)
  for(const item of state.library||[])used.add(item.file)
 }
 include(x);include(x.restorePoint)
 for(const stack of [x.editHistory?.undo,x.editHistory?.redo]){
  for(const entry of stack||[])for(const state of entry.left?[entry.left,entry.right]:[entry]){
   if(state.scenes||state.previousHighlights||state.music)include(state)
   if(state.restorePoint)include(state.restorePoint)
  }
 }
 for(const r of x.renders||[])for(const k of r.sceneFiles||[])used.add(k)
 if(x.id===p?.id){

  if(mixDrafts.get(x.id)?.music)used.add(mixDrafts.get(x.id).music)
 }
 return used
}
function pendingMovie(x,key){
 if(!renderFile.test(key))return false
 try{
  if(key==='D1.mp4'&&localStorage.getItem('sync:'+x.id))return true
  return !!JSON.parse(localStorage.getItem('cutroom-link:'+x.id+':'+key.slice(0,-4)))?.pending
 }catch{return true}
}
function removableType(x,key,used){
 if(used.has(key)||pendingMovie(x,key))return ''
 if(key===proxyFile)return 'proxy'
 if(renderFile.test(key))return 'movie'
 if(/^(upload|scene)-[a-f0-9]{32}\.[a-z0-9]+$/i.test(key))return 'unused'
 return ''
}
async function cleanStorage(batch){
 const selections=new Map(batch.map(({x,items})=>[x.id,items]))
 const current=batch.find(({x})=>x.id===p?.id)
 if(current&&(p.version!==current.x.version||$('player')?.repairing))throw Error('Project is busy or changed. Reopen Storage and retry.')
 // Commit the entire selection or roll it back if any project changed.
 const rows=await storageTransaction(batch.map(g=>g.x),(row,media)=>{
  const protectedKeys=protectedMedia(row)
  for(const {key,type} of selections.get(row.id)){
   if(!type||removableType(row,key,protectedKeys)!==type)throw Error('Media is in use. Refresh Storage.')
   media.delete(row.id+'/'+key)
   if(type==='proxy'){
    delete row.proxy;row.proxyRebuild=true
   }else if(type==='movie'){
    const name=key.slice(0,-4)
    if(row.output===name)row.output=''
    if(row.reviewDraft===name)row.reviewDraft=''
    const count=name[0]==='D'?'draftCount':'renderCount'
    row[count]=Math.max(row[count]||0,Number(name.slice(1)))
   }
  }
  row.version++
 })
 for(const {x,items} of batch)syncStorage(x,items,rows.get(x.id))
}
function syncStorage(snapshot,chosen,updated){
 // A storage-only revision must not invalidate pending color or subtitle edits.
 const draft=mixDrafts.get(updated.id)
 if(draft?.version===snapshot.version)draft.version=updated.version
 try{
  const key='editing:'+updated.id,saved=JSON.parse(sessionStorage.getItem(key))
  if(saved?.dirty&&saved.version===snapshot.version)
   sessionStorage.setItem(key,JSON.stringify({...saved,version:updated.version}))
 }catch{}
 if(p?.id!==snapshot.id)return
 for(const {key} of chosen){
  if(urls.has(key))URL.revokeObjectURL(urls.get(key))
  urls.delete(key);files.delete(key)
 }
 for(const k of ['version','output','reviewDraft','renderCount','draftCount','proxy','proxyRebuild'])p[k]=updated[k]
 previewCache=null
 if(page!==3)go(page)
 else for(const i of [3,4])if(!(i===3?p.reviewDraft:p.output))$('step'+i)?.querySelector('.stepCount')?.remove()
}
async function storageInventory(){
 const tx=(await db).transaction(['files','projects'],'readonly')
 return new Promise((resolve,reject)=>{
  const projects=tx.objectStore('projects').getAll(),scan=tx.objectStore('files').openCursor()
  const groups=new Map()
  scan.onsuccess=()=>{
   const item=scan.result
   if(!item)return
   const full=String(item.key),sep=full.indexOf('/'),id=full.slice(0,sep)
   if(!groups.has(id))groups.set(id,[])
   groups.get(id).push({key:full.slice(sep+1),size:item.value.size||0})
   item.continue()
  }
  tx.onabort=()=>reject(Error('Could not read browser storage.'))
  tx.oncomplete=()=>resolve(projects.result.filter(x=>!x.trash).map(x=>{
   const used=protectedMedia(x),items=groups.get(x.id)||[]
   for(const f of items)f.type=removableType(x,f.key,used)
   return {x,items,total:items.reduce((a,b)=>a+b.size,0)}
  }).sort((a,b)=>b.total-a.total))
 })
}
function storagePanel(){
 if(busy)return
 $('player')?.pause()
 const d=sheet('Storage','<p id="usage">Measuring files on this browser…</p><div id="storageList"></div><p id="storageResult" role="status"></p><div class="row storageActions"><button id="storageClose">Done</button><button id="freeStorage" disabled>Delete selected</button></div>')
 d.classList.add('storageManager')
 const actions=el('div',null,'bulkStorage')
 const bulk=[
  {type:'proxy',id:'clearProxies',label:'Clear all proxies',hint:'Rendered videos stay saved. Proxies rebuild when you reopen each project.'},
  {type:'movie',id:'clearMovies',label:'Clear all rendered videos',hint:'Proxies stay saved. This includes local drafts and exports. Download any exact copies you need first.'}
 ]
 for(const action of bulk){
  const button=action.button=el('button',action.label)
  button.id=action.id;button.disabled=true;action.batch=[]
  button.onclick=()=>run(action.batch,action)
  actions.append(button)
 }
 const currentId=p?.id,currentTitle=p?.title
 const guard=el('label',null,'bulkGuard'),exclude=el('input')
 exclude.type='checkbox';exclude.id='excludeCurrent';exclude.checked=!!currentId
 guard.append(exclude,el('span','Exclude current project · '+currentTitle))
 $('usage').after(actions)
 if(currentId)actions.before(guard)
 const list=$('storageList'),result=$('storageResult'),close=$('storageClose'),remove=$('freeStorage')
 let selected=p?.id,project,choices=[]
 const totalSize=items=>storageSize(items.reduce((sum,f)=>sum+f.size,0))
 close.onclick=()=>d.close()
 function summary(){
  const size=choices.reduce((n,f)=>n+f.size,0)
  remove.disabled=!choices.length
  for(const action of bulk)action.button.disabled=!action.batch.length
  remove.textContent=size?'Free '+storageSize(size):'Delete selected'
 }
 function show(group,body){
  project=group.x;selected=project.id;choices=[];summary();body.replaceChildren()
  const {items,total}=group
  const bytes=type=>items.reduce((n,f)=>n+(f.type===type?f.size:0),0)
  const line=el('div',null,'storageMeter')
  for(const type of ['','proxy','movie','unused']){
   const part=el('span');part.style.width=(total?100*bytes(type)/total:0)+'%';line.append(part)
  }
  body.append(el('strong',storageSize(total)+' in project files'),line,
   el('p',storageSize(bytes(''))+' protected · Original footage, edits and media stay on this device.'))
  const marks=[]
  for(const [type,label] of [['proxy','Editing proxy'],['movie','Rendered videos'],['unused','Unused media']]){
   const rows=items.filter(f=>f.type===type)
   if(type==='unused'&&!rows.length)continue
   const section=el('div',null,'storageGroup'),head=el('div',null,'row')
   head.append(el('b',label),el('small',storageSize(bytes(type)),'push'))
   section.append(head)
   if(type==='proxy')section.append(el('p',rows.length?'Rebuilds automatically when you reopen this project.':project.proxyRebuild?'Removed · Rebuilds on next open.':'No proxy stored.'))
   if(type==='movie')section.append(el('p',rows.length?'Deletes local copies only. Shared links and feedback stay online. Download any exact exports you want to keep first.':'No removable videos.'))
   if(type==='unused')section.append(el('p','Unattached uploads and scene files. These cannot be rebuilt automatically.'))
   const groupMarks=[]
   for(const item of rows){
    const tag=el('label',null,'storageChoice'),box=el('input')
    box.type='checkbox';box.value=item.key
    const label=item.key.slice(0,-4),rec=project.renders?.find(r=>r.name===label)
    const copy=type==='proxy'?'Preview copy':type==='movie'?
     (label.startsWith('D')?'Draft ':'Export ')+label+(remoteMovie(project,label)?' · Shared':'')+(rec?.date?' · '+new Date(rec.date).toLocaleDateString():''):item.key
    tag.append(box,el('span',copy),el('small',storageSize(item.size)))
    box.onchange=()=>{choices=marks.filter(m=>m.box.checked).map(m=>m.item);summary()}
    marks.push({box,item});groupMarks.push(box);section.append(tag)
    if(rec?.notes?.length){
     const notes=el('details')
     notes.append(el('summary','Private notes ('+rec.notes.length+')'),...rec.notes.map(n=>el('p',time(n.at)+' '+n.text)))
     section.append(notes)
    }
   }
   if(type==='movie'&&rows.length>1){
    const select=el('button','Select all videos')
    select.onclick=()=>{const checked=groupMarks.some(b=>!b.checked);for(const box of groupMarks)box.checked=checked;groupMarks[0].onchange()}
    section.append(select)
   }
   body.append(section)
  }
  if(items.some(f=>pendingMovie(project,f.key)))body.append(el('p','Pending uploads are protected. Finish them in Links.'))
  const archived=(project.renders||[]).filter(r=>r.notes?.length&&!items.some(f=>f.key===r.name+'.mp4'))
  if(archived.length){
   const notes=el('details');notes.append(el('summary','Saved notes from removed videos'))
   for(const r of archived)for(const n of r.notes)notes.append(el('p',r.name+' · '+time(n.at)+' '+n.text))
   body.append(notes)
  }
 }
 function updateBulk(groups){
  const eligible=exclude.checked?groups.filter(g=>g.x.id!==currentId):groups
  for(const action of bulk){
   action.batch=eligible.map(({x,items})=>({x,items:items.filter(f=>f.type===action.type)})).filter(g=>g.items.length)
   const size=action.batch.length?totalSize(action.batch.flatMap(g=>g.items)):'Nothing to clear'
   action.button.replaceChildren(el('span',action.label),el('small',size))
  }
  summary()
 }
 async function refresh(){
  const groups=await storageInventory()
  if(!d.open)return
  exclude.onchange=()=>{result.textContent='';updateBulk(groups)}
  updateBulk(groups)
  $('usage').textContent=storageSize(groups.reduce((n,g)=>n+g.total,0))+' across '+groups.length+' active project'+(groups.length===1?'':'s')+' in this browser'
  list.replaceChildren();choices=[];summary()
  if(groups.length){
   const select=el('select'),body=el('div')
   select.id='storageProject';select.setAttribute('aria-label','Project storage')
   for(const {x,total} of groups)select.add(new Option(x.title+(x.id===p?.id?' · Current':'')+' · '+storageSize(total)+' · '+new Date(x.updated).toLocaleString(),x.id))
   select.value=groups.some(g=>g.x.id===selected)?selected:groups[0].x.id
   select.onchange=()=>{result.textContent='';show(groups[select.selectedIndex],body)}
   list.append(select,body);show(groups[select.selectedIndex],body)
  }
  orphanTools(list).catch(console.warn)
 }
 remove.onclick=()=>run([{x:project,items:choices}],false)
 async function run(batch,action){
  const items=batch.flatMap(g=>g.items)
  if(busy||!items.length)return
  if(action&&exclude.checked&&(p?.id!==currentId||batch.some(g=>g.x.id===currentId))){
   result.textContent='Current project changed. Reopen Storage to refresh.'
   return
  }
  const size=totalSize(items)
  const question=action?
   action.label+(exclude.checked?' from other active projects in this browser?\nExcluded: “'+currentTitle+'”':' across all active projects in this browser?')+'\n\nProjects affected: '+batch.length+' · Files: '+items.length+' · '+size+'\n'+action.hint+' Pending uploads and media in use are protected.':
   'Delete '+items.length+' selected local file(s) from “'+project.title+'” ('+size+')?'
  if(!confirm(question+'\n\nOriginals, edits, notes and online reviews stay intact. Deleted local copies cannot be undone.'))return
  busy=true;exclude.disabled=close.disabled=remove.disabled=true;d.oncancel=e=>e.preventDefault()
  for(const item of bulk)item.button.disabled=true
  try{
   await cleanStorage(batch)
   result.textContent='Removed '+size+' of local files. Your edits are saved.'
   await refresh()
  }catch(e){result.textContent=e.message}
  finally{busy=false;exclude.disabled=close.disabled=false;d.oncancel=null;summary()}
 }
 refresh().catch(e=>{result.textContent=e.message})
}
