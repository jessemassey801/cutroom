// Compare published transcripts, never pending reviewer suggestions.
function reviewChanges(before,after){
 const a=before.words,b=after.words,rows=[]
 const indexed=[a,b].every(list=>list.every((w,i)=>Number.isInteger(w.index)&&(!i||w.index>list[i-1].index)))
 const atJoin=j=>b[j]?.a??Math.max(0,after.length-.4)
 const quote=list=>list.map(w=>w.original).join(' ')
 let i=0,j=0
 while(i<a.length||j<b.length){
 if(i<a.length&&j<b.length&&a[i].original===b[j].original&&(!indexed||a[i].index===b[j].index)){i++;j++;continue}
 const l=i,r=j
 if(indexed){
 const operation=(x,y)=>x===y?'edit':x<y?'remove':'add'
 const mode=operation(a[i]?.index??Infinity,b[j]?.index??Infinity)
 while(i<a.length||j<b.length){
 const x=a[i]?.index??Infinity,y=b[j]?.index??Infinity
 if(operation(x,y)!==mode||x===y&&a[i].original===b[j].original)break
 if(x<=y)i++
 if(y<=x)j++
 }
 }else{
 // Older links have no source indices. Find the nearest matching phrase.
 let best=Infinity,di=a.length-i,dj=b.length-j
 const targets=new Map()
 for(let n=0;n<128&&j+n<b.length;n++)if(!targets.has(b[j+n].original))targets.set(b[j+n].original,n)
 for(let n=0;n<128&&i+n<a.length;n++){
 const m=targets.get(a[i+n].original)
 if(m==null)continue
 const score=n+m+(a[i+n+1]?.original===b[j+m+1]?.original?0:2)
 if(score<best){best=score;di=n;dj=m}
 }
 i+=di;j+=dj
 }
 rows.push({at:atJoin(r),label:l===i?'Words added':r===j?'Words cut':'Wording changed',old:quote(a.slice(l,i)),next:quote(b.slice(r,j))})
 }
 const known=!!(before.rolls&&after.rolls)
 if(known){
 const used=new Set(),positions=new Map(b.map(w=>[w.index,w.a]))
 const desc=s=>s.kind+' · '+(s.end-s.start).toFixed(1)+'s'
 const ranges=new Map(before.rolls.map(s=>[s.i+'-'+s.j,s]))
 const assets=new Map(before.rolls.map(s=>[s.asset,s]))
 for(const shot of after.rolls){
 let prev=ranges.get(shot.i+'-'+shot.j)||assets.get(shot.asset)
 if(used.has(prev))prev=null
 if(prev)used.add(prev)
 const label=!prev?'B-roll added':prev.asset!==shot.asset?'B-roll replaced':prev.i!==shot.i||prev.j!==shot.j||Math.abs(prev.end-prev.start-shot.end+shot.start)>.1?'B-roll retimed':''
 if(label)rows.push({label,at:shot.start,old:prev?desc(prev):'',next:desc(shot)})
 }
 for(const shot of before.rolls)if(!used.has(shot)){
 const at=positions.get(shot.i)??b.find(w=>w.index>=shot.i)?.a??atJoin(b.length)
 rows.push({at,label:'B-roll removed',old:desc(shot)})
 }
 }
 if(before.summary&&after.summary){
 for(const name of ['Color','Music','Timing','Subtitles','Typography','Visuals','Framing']){
 if(before.summary[name]!==after.summary[name])rows.push({at:0,label:name+' changed',general:true})
 }
 }
 return {rows:rows.sort((a,b)=>a.at-b.at),known,indexed}
}

async function showChanges(previous,current,seek){
 const panel=document.createElement('details')
 panel.id='changes';panel.open=true
 const heading=document.createElement('summary')
 heading.textContent='Comparing with '+previous.version+'…'
 panel.append(heading)
 document.getElementById('comments').prepend(panel)
 const make=(tag,value)=>{const e=document.createElement(tag);e.textContent=value;return e}
 try{
 const response=await fetch('/reviews/'+previous.key,{cache:'no-store'})
 if(!response.ok)throw Error()
 const before=await response.json()
 if(!panel.isConnected)return
 const {rows,known,indexed}=reviewChanges(before,current)
 heading.textContent='What changed · '+previous.version+' → '+current.version+' ('+rows.length+')'
 const list=make('div','')
 panel.append(list)
 if(!rows.length)list.append(make('p',known?'No tracked changes.':'No script changes.'))
 if(!current.summary||!before.summary)list.append(make('p','Older version · finishing settings unavailable.'))
 if(!known)list.append(make('p','B-roll history unavailable for this pair of drafts.'))
 if(!indexed)list.append(make('p','Older draft · wording matched by text.'))
 let count=0
 function more(){
 for(const row of rows.slice(count,count+60)){
 if(row.general){list.append(make('p','• '+row.label+' · overall edit'));continue}
 const btn=make('button','')
 btn.append(make('time',Math.floor(row.at/60)+':'+(Math.floor(row.at*10)%600/10).toFixed(1).padStart(4,'0')),make('strong',row.label))
 if(row.old)btn.append(make('del',row.old))
 if(row.next)btn.append(make('ins',row.next))
 btn.onclick=()=>{seek(row.at);if(innerWidth<1041)document.querySelector('.screen').scrollIntoView({block:'center'})}
 list.append(btn)
 }
 count+=60
 if(count<rows.length){
 const button=make('button','Show more changes')
 button.onclick=()=>{button.remove();more()}
 list.append(button)
 }
 }
 more()
 }catch{
 heading.textContent='Comparison unavailable'
 const retry=make('button','Retry comparison')
 retry.onclick=()=>{panel.remove();showChanges(previous,current,seek)}
 panel.append(retry)
 }
}
