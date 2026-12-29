function subtitlePainter(settings){
 if(!settings?.enabled)return ()=>{}
 const map=cutMap(),cues=[]
 const test=makeCanvas(10,10).getContext('2d')
 test.font=(settings.bold?'700 ':'400 ')+'100px "'+settings.font+'",sans-serif'
 const limit=2*.83*p.w/(Math.min(p.w,p.h)*.045)*100
 for(const word of p.words){
 if(word.cut)continue
 const a=map.toCut(word.a/30),b=map.toCut(word.b/30)
 if(b<=a)continue
 const last=cues.at(-1)
 if(!last||test.measureText([...last.words.map(v=>v.text),word.t].join(' ')).width>limit||last.words.length>=settings.count||a-last.b>.42||/[.!?…]$/.test(last.words.at(-1).text))
 cues.push({a,b,words:[]})
 const cue=cues.at(-1)
 cue.words.push({a,text:settings.upper?word.t.toUpperCase():word.t})
 cue.b=b
 }
 let index=0
 const titles=p.scenes.filter(s=>s.layers?.type&&s.file).map(s=>sceneRange(s.i,s.j))
 return (g,t,sample=false)=>{
 if(!cues.length)return
 if(t<cues[index].a)index=0
 while(index+1<cues.length&&t>=cues[index+1].a)index++
 let cue=cues[index]
 if(!sample&&(t<cue.a||t>cue.b+.08))return
 const {width:w,height:h}=g.canvas
 g.save()
 let size=Math.min(w,h)*settings.size/100
 const font=()=>g.font=(settings.bold?'700 ':'400 ')+size+'px "'+settings.font+'",sans-serif'
 font()
 const lines=[[]],measure=row=>g.measureText(row.map(r=>r.text).join(' ')).width
 for(const word of cue.words){
 if(lines.length===1&&lines[0].length&&measure([...lines[0],word])>w*.86)lines.push([])
 lines.at(-1).push(word)
 }
 size*=Math.min(1,w*.86/Math.max(1,...lines.map(measure)));font()
 const avoid=settings.avoid&&titles.some(([a,b])=>a<=t*30&&b>t*30)
 const position=avoid?Math.max(82,settings.position):settings.position
 const step=size*1.22,height=step*lines.length,edge=h*.07
 const clamp=n=>Math.min(h-edge-height,Math.max(edge,n))
 let top=clamp(h*position/100-height/2)
 if(settings.protect){
 const a=h*settings.bandStart/100,b=h*settings.bandEnd/100
 const options=[top,clamp(b+edge*.3),clamp(a-height-edge*.3)]
 const free=options.filter(y=>y>=b||y+height<=a)
 if(free.length)top=free[0]
 }

 g.textBaseline='middle';g.lineJoin='round';g.lineWidth=size*.105;g.strokeStyle='#101010'
 const current=cue.words.filter(v=>v.a<=t).at(-1)||cue.words[0]
 lines.forEach((row,i)=>{
 let x=(w-measure(row))/2,y=top+step*(i+.5)
 if(settings.box){g.fillStyle='rgba(0,0,0,.74)';g.beginPath();g.roundRect(x-size*.35,y-step/2,measure(row)+size*.7,step,size*.14);g.fill()}
 for(const v of row){
 if(settings.outline)g.strokeText(v.text,x,y)
 g.fillStyle=settings.highlight&&v===current?settings.accent:settings.color
 g.fillText(v.text,x,y);x+=g.measureText(v.text+' ').width
 }
 })
 g.restore()
 }
}
function subtitlePanel(redraw){
 const box=$('subtitlePanel')
 box.innerHTML='<small>Subtitles</small><h2>Transcript captions</h2><label><input type="checkbox" id="subEnabled"> Burn subtitles into MP4</label><div id="subFields"></div><p id="subStatus" role="status"></p><button id="subApply">Apply subtitles</button>'
 const values={enabled:false,font:'Inter',size:7,count:5,position:82,color:'#ffffff',accent:'#ffb347',bold:true,outline:true,box:false,upper:false,highlight:true,avoid:true,protect:false,bandStart:18,bandEnd:58,...p.subtitles}
 const fields=$('subFields')
 for(const [key,title,options] of [
 ['font','Font',['Inter','Arial','Georgia','Verdana','Trebuchet MS','Courier New','Impact','Times New Roman']],
 ['count','Words per caption',[1,2,3,4,5,6,7,8]],
 ['size','Size',[4,12,0.5]],['position','Vertical position',[8,92,1]],
 ['color','Text color'],['accent','Active word color'],['bold','Bold'],['upper','Uppercase'],['outline','Outline'],['box','Background'],['highlight','Highlight spoken word'],['avoid','Lower captions under titles'],['protect','Keep captions outside a protected band'],['bandStart','Band top (%)',[0,95,1]],['bandEnd','Band bottom (%)',[5,100,1]]]){
 const row=el('label',title),input=document.createElement(options?.length>3?'select':'input')
 input.id='sub'+key
 if(input.tagName==='SELECT')for(const v of options)input.add(new Option(v,v))
 else if(options)Object.assign(input,{type:'range',min:options[0],max:options[1],step:options[2]})
 else input.type=typeof values[key]==='boolean'?'checkbox':'color'
 row.append(input);fields.append(row)
 }
 let dirty=false
 const status=$('subStatus'),apply=$('subApply')
 function sync(){
 if(values.enabled&&values.font==='Inter')document.fonts.load((values.bold?'700':'400')+' 24px Inter').then(()=>{if(box.isConnected&&$('gradeMovie')?.hidden)redraw()}).catch(()=>{})
 fields.hidden=!values.enabled
 status.textContent=dirty?'Preview only · Apply to save these settings.':values.enabled?'On · Uses kept words from your transcript.':'Off · Your transcript stays editable.'
 if(values.enabled&&p.scenes.some(s=>s.layers?.type))status.textContent+=' Check title overlap in full preview.'
 if(values.enabled&&values.size*values.count>55)status.textContent+=' Large groups can shrink text. Try fewer words.'
 if(values.enabled&&values.protect){
 if(values.bandEnd<=values.bandStart)status.textContent+=' Set band bottom below the top.'
 else if(Math.max(values.bandStart,100-values.bandEnd)<7+values.size*2.44)status.textContent+=' Narrow the protected band or reduce caption size.'
 }
 apply.disabled=!dirty;apply.textContent=values.enabled?'Apply subtitles':'Save without subtitles'
 }
 for(const key in values){
 const input=key==='enabled'?$('subEnabled'):$('sub'+key)
 if(!input)continue
 const prop=input.type==='checkbox'?'checked':'value'
 input[prop]=values[key]
 input.oninput=()=>{values[key]=typeof values[key]==='number'?Number(input[prop]):input[prop];dirty=true;sync();redraw()}
 }
 apply.onclick=()=>task(async()=>{await save('subtitles',{subtitles:{...values}},false);dirty=false;sync()})
 sync()
 return {values,pending:()=>dirty,applied:()=>{dirty=false;sync()}}
}
