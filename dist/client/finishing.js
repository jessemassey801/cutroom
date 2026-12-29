function approveAttachment(file,scene){
 return new Promise(resolve=>{
 const d=sheet('Review visual','<p id="checkLine"></p><div class="row"><button id="confirmVisual" class="primary" disabled>Use this visual</button><button id="cancelVisual">Cancel</button></div>')
 $('checkLine').textContent=words(scene.i,scene.j)
 const url=URL.createObjectURL(file),video=file.type.startsWith('video/'),item=el(video?'video':'img')
 item.style.cssText='width:100%;max-height:50vh;object-fit:contain'
 if(video){item.controls=true;item.playsInline=true}
 item[video?'onloadeddata':'onload']=()=>{$('confirmVisual').disabled=false}
 item.onerror=()=>{$('checkLine').textContent='Cannot preview this file. Choose another format.'}
 $('checkLine').after(item);item.src=url
 $('confirmVisual').onclick=()=>d.close('yes');$('cancelVisual').onclick=()=>d.close()
 d.addEventListener('close',()=>{item.pause?.();URL.revokeObjectURL(url);resolve(d.returnValue==='yes')},{once:true})
 })
}
async function retryPhrase(i,j){
 const a=p.words[i].a,b=p.words[j].b
 const lo=Math.max(0,a-18),hi=Math.min(p.frames,b+18)
 if(b-a>900||p.words.slice(i,j+1).some(w=>w.cut))throw Error('Select up to 30 seconds of kept speech.')
 $('player').pause()
 const result=await scanRecording(files.get(p.source),{},p.language||'english',wait,null,[lo,hi])
 const d=sheet('Check speech','<video id="localListen" controls playsinline></video><p id="originalPhrase"></p><label>Correction<input id="correction" maxlength="600"></label><p>Review the suggestion by ear. Extra words receive their own timing. Estimated positions are marked for checking.</p><div class="row"><button id="useCorrection" class="primary">Apply correction</button><button id="stopCorrection">Cancel</button></div>')
 const v=$('localListen'),input=$('correction')
 $('originalPhrase').textContent='Original · '+words(i,j)
 const suggested=result.filter(w=>(w.a+w.b)/2>=a&&(w.a+w.b)/2<b)
 const normalize=w=>w?.t.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
 if(suggested.length>j-i+1&&normalize(suggested[0])===normalize(p.words[i-1]))suggested.shift()
 if(suggested.length>j-i+1&&normalize(suggested.at(-1))===normalize(p.words[j+1]))suggested.pop()
 input.value=suggested.map(w=>w.t).join(' ')||words(i,j)
 v.src=path(previewSource(p));v.currentTime=lo/30;v.ontimeupdate=()=>{if(v.currentTime>=hi/30)v.pause()}
 v.play().catch(()=>{})
 d.addEventListener('close',()=>v.pause(),{once:true})
 $('stopCorrection').onclick=()=>d.close()
 $('useCorrection').onclick=()=>{
 const parts=input.value.trim().split(/\s+/)
 if(!parts[0]||parts.length>b-a)return alert('Select a longer range to fit these words.')
 d.close()
 task(async()=>{
 const before=payload(),x=structuredClone(before)
 const delta=parts.length-(j-i+1)
 if(!delta){
 for(let k=i;k<=j;k++){
 const w=x.words[k];w.t=parts[k-i];delete w.estimated;delete w.confidence;delete w.checkSpeech
 w.flag=false;w.kept=true
 }
 }else{
 if(p.scenes.some(s=>s.i>i&&s.i<=j||s.j>=i&&s.j<j))throw Error('Retry each highlight separately so its boundaries stay intact.')
 const precise=suggested.length===parts.length&&suggested.every((w,k)=>w.a>=a&&w.b<=b&&w.a<w.b&&(!k||w.a>=suggested[k-1].b))
 const timeAt=k=>a+Math.round((b-a)*k/parts.length)
 const fresh=parts.map((t,k)=>({t,a:precise?suggested[k].a:timeAt(k),b:precise?suggested[k].b:timeAt(k+1),estimated:!precise||!!suggested[k]?.estimated,cut:false,flag:false,kept:true}))
 x.words.splice(i,j-i+1,...fresh)
 const map=(k,end=false)=>k<i?k:k>j?k+delta:i+(end?parts.length-1:0)
 for(const w of x.words)if(Number.isInteger(w.group))w.group=map(w.group)
 for(const key of ['scenes','previousHighlights','renders','restorePoint']){
 before[key]=p[key]??null;x[key]=structuredClone(before[key])
 }
 for(const s of x.scenes){s.i=map(s.i);s.j=map(s.j,true)}
 for(const record of x.renders||[])for(const w of record.script||[]){
 if(w.index>=i&&w.index<=j)w.retimed=true
 w.index=map(w.index)
 }
 x.previousHighlights=null;x.restorePoint=null
 if(!confirm('This changes the word count. Earlier review suggestions on this phrase will need manual review. Previous style snapshots and the restore point will reset. Continue?'))return
 sel=null
 }
 await save('edit',x,true,recordEdit(before))
 })
 }
}
function gradeRanges(box,recipe,load,reset){
 const d=el('details');d.innerHTML='<summary>Shot color overrides</summary><p>Use edited seconds. Save the current look on a shot to override the overall grade. The most recent match wins.</p><div class="row"><label>Start <input type="number" id="shotA" min="0" step=".1" value="0" style="width:85px"></label><label>End <input type="number" id="shotB" min="0" step=".1" style="width:85px"></label><button id="sampleShot">Sample shot</button><button id="saveShot">Save shot look</button></div><div id="shots"></div>'
 box.append(d);$('shotB').value=Math.min(5,p.editedFrames/30).toFixed(3)
 function range(){
 const a=$('shotA').valueAsNumber,b=$('shotB').valueAsNumber
 if(!(a>=0&&b>a&&b<=p.editedFrames/30+.001))throw Error('Choose a range within the edited duration.')
 return [a,b]
 }
 $('sampleShot').onclick=()=>task(async()=>{const [a,b]=range();await load((a+b)/2)})
 async function update(shots){await save('shots',{shots},false);draw()}
 $('saveShot').onclick=()=>task(async()=>{
 const [a,b]=range(),look=recipe()
 if(!look)throw Error('Process a color look first.')
 const map=cutMap(),spans=map.parts.flatMap(r=>{
 const left=Math.max(a*30,r.at),right=Math.min(b*30,r.at+r.b-r.a)
 return left>=right?[]:[[(r.a+left-r.at)/30,(r.a+right-r.at)/30]]
 })
 await update([...(p.shots||[]),{spans,look}]);reset()
 })
 function draw(){
 $('shots').replaceChildren()
 for(const [i,item] of (p.shots||[]).entries()){
 const m=cutMap(),row=el('p',m.toCut(item.spans[0][0]).toFixed(2)+'–'+m.toCut(item.spans.at(-1)[1]).toFixed(2)+'s · '+item.look.prompt+' '),remove=el('button','Remove')
 remove.onclick=()=>task(()=>update(p.shots.filter((_,k)=>k!==i)));row.append(remove);$('shots').append(row)
 }
 }
 draw()
}
function fadeValues(){
 return ['fadeIn','fadeOut'].map((id,k)=>Math.min(30,Math.max(0,Number($(id)?.value??p.fades?.[k]??[.1,.25][k]))))
}
function fadePanel(draft){
 const box=el('div',null,'row')
 for(const [i,id] of ['fadeIn','fadeOut'].entries()){
 const label=el('label',i?'Fade out (s) ':'Fade in (s) '),input=el('input')
 Object.assign(input,{id,type:'number',min:0,max:30,step:.05,value:(draft?.fades||p.fades||[.1,.25])[i]})
 input.style.width='78px';label.append(input);box.append(label)
 }
 const b=el('button','Measure peak'),meter=el('output','')
 b.id='measurePeak';meter.id='peakValue'
 b.onclick=()=>task(async()=>{
 meter.textContent='Measuring…'
 const plan=await audioPlan(0,p.editedFrames,true,+$('level').value,$('duck').checked,fadeValues())
 if(!plan){meter.textContent='No audio';return}
 let peak=0
 try{for await(const part of plan.blocks())for(let k=0;k<2;k++)for(const sample of part.getChannelData(k))peak=Math.max(peak,Math.abs(sample))}
 finally{plan.close()}
 meter.textContent=peak?(20*Math.log10(peak)).toFixed(1)+' dBFS · '+(peak>.99?'At limit':'Mix peak'):'Silence'
 })
 box.append(b,meter);$('mix').after(box)
}
