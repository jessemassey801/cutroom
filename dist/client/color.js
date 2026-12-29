// Small, local nearest-neighbor classifier. Each row gives example phrasings
// for a color adjustment. Classify short phrases independently for compound prompts.
const colorExamples={
 balance:'fix color|correct colors|auto balance|white balance|natural|neutral|realistic|skin tones|color correct|remove cast|normal|clean|fix colours|fix lighting|perbaiki warna|alami|seimbang',
 warm:'warm|warmer|warmth|golden|sunset|less blue|too blue|hangat',
 cool:'cool|cooler|cool down|less orange|too warm|too yellow|reduce warmth|dingin',
 light:'bright|brighter|brighten|increase exposure|underexposed|too dark|lighter|cerah|terang',
 dark:'darker|darken|lower exposure|reduce brightness|too bright|gelap',
 lift:'lift shadows|raise shadows|open shadows|brighten shadows|shadow detail|lighten shadows|face brighter|brighten face|lift blacks',
 depth:'deep blacks|deepen shadows|darker shadows|rich blacks|lower shadows',
 protect:'protect highlights|recover highlights|soft highlights|reduce highlights|lower highlights|save highlights|tame highlights|blown out|overexposed',
 contrast:'contrast|punchy|punchier|strong contrast|more contrast|increase contrast|fix flat|kontras',
 soft:'soft|softer|low contrast|less contrast|reduce contrast|gentle contrast|matte|dreamy',
 vivid:'vivid|vibrant|saturated|richer colors|more color|more saturation|increase saturation|boost saturation|colorful|washed out|saturasi',
 mute:'muted|desaturate|less saturated|less saturation|reduce saturation|subdued|pastel',
 mono:'black and white|monochrome|grayscale|black white|hitam putih',
 film:'film|cinematic|cinema|moody|filmic|teal and orange|sinematik',
 magenta:'too green|remove green|reduce green|magenta',
 green:'too pink|too magenta|remove magenta|reduce magenta|add green'
}
function colorVector(text){
 const v=new Map()
 for(const token of text.split(' ')){
 const s=' '+token+' '
 v.set(token,2)
 for(let i=0;i+2<s.length;i++){const k='#'+s.slice(i,i+3);v.set(k,(v.get(k)||0)+1)}
 }
 const norm=Math.hypot(...v.values())
 for(const [k,n] of v)v.set(k,n/norm)
 return v
}
const colorTraining=Object.entries(colorExamples).flatMap(([intent,row])=>row.split('|').map(example=>({intent,v:colorVector(example)})))
function colorIntents(prompt){
 const words=prompt.toLowerCase().replace(/[^a-z ]/g,' ').trim().split(/\s+/)
 const intents=new Set()
 for(let i=0;i<words.length;){
 let best=null,score=.67,size=1
 for(let n=1;n<=3&&i+n<=words.length;n++){
 const v=colorVector(words.slice(i,i+n).join(' '))
 for(const sample of colorTraining){
 let sim=0
 for(const [k,w] of v)sim+=w*(sample.v.get(k)||0)
 if(sim>.67&&sim+.06*(n-1)>score){score=sim+.06*(n-1);best=sample.intent;size=n}
 }
 }
 if(best&&!['no','without','not','avoid'].includes(words[i-1]))intents.add(best)
 i+=size
 }
 return intents
}
function colorRecipe(image,prompt){
 const intents=colorIntents(prompt),has=k=>intents.has(k)
 if(!intents.size)throw Error('Try describing brightness, shadows, highlights, contrast, warmth or saturation.')
 const hist=new Uint32Array(256),rgb=[0,0,0],data=image.data
 let count=0,neutral=0
 for(let i=0;i<data.length;i+=4){
 const r=data[i],g=data[i+1],b=data[i+2],l=(54*r+183*g+19*b)>>8
 if(l<5||l>251)continue
 count++;hist[l]++
 if(l>45&&Math.max(r,g,b)-Math.min(r,g,b)<28){neutral++;rgb[0]+=r;rgb[1]+=g;rgb[2]+=b}
 }
 function quantile(q){let sum=0;for(let i=0;i<256;i++)if((sum+=hist[i])>=q*count)return i;return 128}
 const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
 const auto=has('balance')&&count>100
 const contrast=1+(auto?clamp((192-(quantile(.95)-quantile(.05)))/340,-.06,.28):0)+.18*has('contrast')-.16*has('soft')+.12*has('film')
 const light=(auto?clamp((118-quantile(.5))*.42,-16,22):0)+22*(has('light')-has('dark'))
 const temp=15*(has('warm')-has('cool')),tint=10*(has('green')-has('magenta'))
 const avg=(rgb[0]+rgb[1]+rgb[2])/3
 const bias=rgb.map((v,i)=>(auto&&neutral>count*.02?clamp((avg-v)/neutral*.75,-10,10):0)+[temp,tint,-temp][i])
 return {prompt,intents:[...intents],contrast,light,bias,shadow:22*(has('lift')-has('depth')),protect:has('protect')?24:0,film:has('film'),sat:has('mono')?0:1+.3*has('vivid')-.3*has('mute')-.07*has('film')+.06*auto}
}
// A single set of curves across the video avoids exposure flicker between frames.
function colorTransform(recipe){
 if(!recipe||!recipe.strength)return null
 const strength=recipe.strength/100
 const [red,green,blue]=[0,1,2].map(k=>Float32Array.from({length:256},(_,i)=>{
 const x=i/255,mid=4*x*(1-x),shadows=mid*(1-x),highs=mid*x
 const split=recipe.film?[-12,3,12][k]*(shadows-highs):0
 const correction=(i-120)*(recipe.contrast-1)*mid+recipe.light*mid+recipe.bias[k]*mid+split+1.6*(recipe.shadow*shadows-recipe.protect*highs)
 return i+strength*correction
 }))
 const sat=1+strength*(recipe.sat-1)
 return image=>{
 const a=image.data
 for(let i=0;i<a.length;i+=4){
 const r=red[a[i]],g=green[a[i+1]],b=blue[a[i+2]]
 const base=(.2126*r+.7152*g+.0722*b)*(1-sat)
 a[i]=base+r*sat;a[i+1]=base+g*sat;a[i+2]=base+b*sat
 }
 return image
 }
}
function colorPanel(){
 const box=$('colorPanel'),project=p.id
 box.innerHTML=`<small>Color correction</small><h2>Local color assistant</h2>
 <div class="gradeView"><canvas id="gradeFrame" aria-label="Color preview"></canvas><video id="gradeMovie" hidden controls playsinline></video></div>
 <label>Camera frame <select id="samplePoint"><option value="0">Opening</option><option value=".5">Middle</option><option value=".9">Ending</option></select></label><div class="row gradeSwitch"><button id="rawFrame">Original</button><button id="fixedFrame">Corrected</button></div>
 <label for="gradePrompt">Describe the look</label>
 <textarea rows="2" id="gradePrompt" maxlength="400" placeholder="Lift shadows, warm the skin tones and protect highlights"></textarea>
 <div class="row gradeChips"><button>Natural</button><button>Warm film</button><button>Bright &amp; clean</button></div>
 <div class="row"><label for="gradeStrength">Strength</label><input id="gradeStrength" type="range" min="0" max="100"><output id="gradePercent"></output></div>
 <label class="row"><input id="gradeScope" type="checkbox"> Camera only · exclude scene files</label><p id="gradeInfo" role="status">Reading a frame from your cut…</p>
 <div class="row"><button class="primary" id="gradePreview">Process color &amp; preview</button><button id="gradeApply">Apply color</button><button id="gradeReset">Reset</button></div>
 <p>Local prompt matching samples the cut. Use the camera frame selector to check lighting. Review scenes with different lighting. XML keeps the original media and includes the settings in edit-notes.json.</p>`
 const prompt=$('gradePrompt'),strength=$('gradeStrength'),info=$('gradeInfo'),canvas=$('gradeFrame'),ctx=canvas.getContext('2d',{willReadFrequently:true})
 const apply=$('gradeApply'),preview=$('gradePreview'),reset=$('gradeReset'),before=$('rawFrame'),after=$('fixedFrame'),percent=$('gradePercent')
 const movie=$('gradeMovie')
 let clipURL,stillTime=0
 function clearMovie(){
 movie.pause();movie.hidden=true;canvas.hidden=false
 if(clipURL){movie.removeAttribute('src');URL.revokeObjectURL(clipURL);clipURL=null}
 }
 const previous=mixDrafts.get(project)
 box.dispose=()=>{
 clearMovie();box.removeDraftEvents?.()
 box.remember()
 }
 box.remember=()=>{
 if(box.skip)return
 const notes={}
 for(const field of $('queue').querySelectorAll('textarea[data-scene]')){
 const i=+field.dataset.scene
 const originalNote=field.defaultValue
 if(field.value!==originalNote)notes[i]={original:originalNote,draft:field.value}
 }
 mixDrafts.set(project,{notes,sample,fades:fadeValues(),prompt:prompt.value,strength:strength.value,scope:$('gradeScope').checked,changed,subs:subs.pending()?{...subs.values}:null,volume:$('level').value,duck:$('duck').checked})
 const save=mixDrafts.get(project)
 save.version=p.version
 save.dirty=changed||!!save.subs||Number(save.volume)!==p.volume||save.duck!==!!p.duck||JSON.stringify(save.fades)!==JSON.stringify(p.fades||[.1,.25])||!!Object.keys(notes).length
 try{if(save.dirty)sessionStorage.setItem('editing:'+project,JSON.stringify(save));else sessionStorage.removeItem('editing:'+project)}catch{}
 }
 box.applied=()=>{changed=false;subs.applied();apply.disabled=true;info.textContent='Settings applied to this cut.';mixDrafts.delete(project);try{sessionStorage.removeItem('editing:'+project)}catch{}archiveInfo()}
 const subs=subtitlePanel(()=>show(after.getAttribute('aria-pressed')==='true'))
 let original,recipe=p.color||null,changed=false
 let sample=previous?.sample||'0';$('samplePoint').value=sample
 const looks=['Balance colors for natural skin tones, lift shadows and protect highlights.','Warm cinematic film with deep blacks and soft highlights.','Brighten the image, add contrast and balance colors.']
 prompt.value=recipe?.prompt||looks[0]
 strength.value=recipe?.strength??75
 $('gradeScope').checked=previous?.scope??recipe?.cameraOnly??false
 $('gradeScope').onchange=()=>{changed=true;refresh()}
 if(previous?.changed){prompt.value=previous.prompt;strength.value=previous.strength;changed=true}
 if(previous?.subs)for(const [k,v] of Object.entries(previous.subs)){
 const input=$(k==='enabled'?'subEnabled':'sub'+k)
 if(!input)continue
 input[input.type==='checkbox'?'checked':'value']=v;input.oninput()
 }
 percent.textContent=strength.value+'%'
 apply.disabled=preview.disabled=before.disabled=after.disabled=true
 const guide=el('label'),guides=el('input')
 guides.type='checkbox';guides.checked=true
 guide.append(guides,' Show subtitle safety guides')
 canvas.parentElement.after(guide)
 guides.onchange=()=>show(after.getAttribute('aria-pressed')==='true')
 function show(corrected){
 if(!original)return
 clearMovie()
 const image=new ImageData(new Uint8ClampedArray(original.data),original.width,original.height)
 const shot=!changed&&[...(p.shots||[])].reverse().find(s=>s.spans.some(([a,b])=>cutMap().toSource(stillTime)>=a&&cutMap().toSource(stillTime)<b))
 if(corrected&&(shot||recipe))colorTransform(shot?.look||recipe)?.(image)
 ctx.putImageData(image,0,0)
 subtitlePainter(subs.values)(ctx,stillTime,false)
 if(subs.values.enabled&&guides.checked){
 const w=canvas.width,h=canvas.height
 ctx.save();ctx.strokeStyle='#ffffffa0';ctx.setLineDash([6,5]);ctx.strokeRect(.07*w,.07*h,.86*w,.86*h)
 if(subs.values.protect){ctx.fillStyle='#ff783a30';ctx.fillRect(0,h*subs.values.bandStart/100,w,h*(subs.values.bandEnd-subs.values.bandStart)/100)}
 ctx.restore()
 }
 before.setAttribute('aria-pressed',String(!corrected));after.setAttribute('aria-pressed',String(corrected))
 }
 function refresh(){
 if(!original)return
 try{
 recipe={...colorRecipe(original,prompt.value),strength:Number(strength.value),cameraOnly:$('gradeScope').checked}
 info.textContent='Detected · '+recipe.intents.join(', ')+'. Adjustments affect the whole frame, without face isolation.'+(recipe.cameraOnly?' Composited scenes are skipped.':'')
 apply.disabled=after.disabled=false;show(true)
 }catch(e){info.textContent=e.message;recipe=null;apply.disabled=after.disabled=true;show(false)}
 }
 before.onclick=()=>show(false);after.onclick=()=>show(true)
 async function process(correct){
 if(correct||changed){changed=true;refresh();if(!recipe)return}
 await task(async()=>{
 clearMovie();wait('Processing the first five seconds…')
 $('audition').pause();$('audio').querySelector('audio')?.pause()
 const blob=await renderRange(0,0,{preview:true,sample:true,volume:Number($('level').value),fades:fadeValues(),duck:$('duck').checked,look:correct||changed?recipe:p.color,captions:subs.values},true)
 if(!box.isConnected)return
 clipURL=URL.createObjectURL(blob);movie.src=clipURL;movie.hidden=false;canvas.hidden=true
 info.textContent='First 5 seconds · Apply color and subtitles separately to save changes.'
 movie.scrollIntoView({block:'center'})
 await movie.play().catch(()=>{})
 })
 }
 preview.onclick=()=>process(true)
 $('subApply').insertAdjacentHTML('beforebegin','<button id="subPreview">Preview subtitles</button> ')
 $('subPreview').onclick=()=>process(false)
 prompt.oninput=()=>{changed=true;apply.disabled=after.disabled=true;info.textContent='Preview your new prompt before applying.';show(false)}
 strength.oninput=()=>{percent.textContent=strength.value+'%';changed=true;refresh()}
 box.querySelectorAll('.gradeChips button').forEach((b,i)=>b.onclick=()=>{prompt.value=looks[i];changed=true;refresh()})
 function saveGrade(value){
 task(async()=>{
 await save('color',{color:value},false)
 changed=false;recipe=value
 info.textContent=value?'Applied to the MP4 export.':'Original colors restored.'
 apply.disabled=true;after.disabled=!value;show(!!value)
 })
 }
 apply.onclick=()=>{if(recipe)saveGrade(recipe)}
 reset.onclick=()=>{
 prompt.value=looks[0];strength.value=75;percent.textContent='75%'
 $('gradeScope').checked=false;if(p.color)return saveGrade(null)
 recipe=null;changed=false;after.disabled=apply.disabled=true;show(false)
 info.textContent='Original colors restored.'
 }
 box.pending=()=>changed||subs.pending()
 box.currentMix=()=>{
 if(changed&&apply.disabled){
 if(!original)throw Error('Wait for the color frame to load, or reset the color prompt.')
 refresh()
 if(!recipe)throw Error(info.textContent)
 }
 clearMovie();$('audition').pause();$('audio').querySelector('audio')?.pause()
 return {fades:fadeValues(),duck:$('duck').checked,look:changed?recipe:p.color||null,captions:{...subs.values}}
 }
 async function loadSample(at){
 const point=$('samplePoint');point.disabled=true
 let r
 try{
 r=await reader(previewSource(p))
 if(!box.isConnected||p.id!==project)return
 const map=cutMap(),t=map.toSource(at??(+sample?+sample*map.length/30:Math.min(1.5,map.length/90)))
 stillTime=map.toCut(t)
 const frame=await r.frame(t)
 if(!box.isConnected||p.id!==project)return
 const factor=Math.min(1,720/Math.max(frame.width,frame.height))
 canvas.width=Math.max(1,Math.round(frame.width*factor));canvas.height=Math.max(1,Math.round(frame.height*factor))
 ctx.drawImage(frame,0,0,canvas.width,canvas.height)
 original=ctx.getImageData(0,0,canvas.width,canvas.height)
 before.disabled=preview.disabled=false
 if(changed)refresh()
 else{after.disabled=!recipe&&!p.shots?.length;show(!after.disabled);info.textContent=!after.disabled?'Applied to the MP4 export.':'Choose a look or preview your own prompt.'}
 }catch{info.textContent='Could not read a preview. Rebuild the proxy on Page 1.'}
 finally{r?.close();point.disabled=false}
 }
 gradeRanges(box,()=>{if(changed)refresh();return recipe},loadSample,()=>{
 changed=false;recipe=p.color||null;prompt.value=recipe?.prompt||looks[0];apply.disabled=true;after.disabled=false;show(true);info.textContent='Shot saved. Preview the full cut to check transitions.'
 })
 $('samplePoint').onchange=()=>{sample=$('samplePoint').value;loadSample()};loadSample()
}
