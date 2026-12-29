const scores={
 'Minimal':[80,0,'Still Air|Fine Lines|Paper Moon|Small Hours|Soft Geometry'],
 'Documentary':[91,2,'Field Notes|In Focus|The Crossing|Witness|New Chapter'],
 'Electronic':[117,4,'Arc Light|Signal Path|Reactor|Switchboard|Night Grid'],
 'Uplifting':[110,5,'Daybreak|Open Road|Momentum|New Heights|Sunny Side'],
 'Lo-fi':[76,-2,'Rain Check|Late Coffee|Slow Train|Velvet Room|Dusty Keys'],
 'Tension':[104,1,'Deadline|Thin Ice|Countdown|The Chase|Fault Line'],
 'Dramatic':[85,-3,'Turning Point|Aftermath|Last Stand|Rising Tide|The Fall'],
 'Suspense':[93,-4,'Blind Corner|Footsteps|Hidden Door|Low Light|Unknown Caller'],
 'Dark ambient':[66,-5,'Underpass|Deep Water|Fog Bank|Cold Moon|Distant Thunder'],
 'Cinematic':[88,3,'Long Horizon|The Arrival|Wide Angle|Blue Hour|Final Ascent'],
 'Ambient':[68,1,'Cloud Cover|Drifting|High Water|Slow Orbit|Glass Lake'],
 'Peaceful':[72,3,'Garden Walk|Quiet Morning|Linen|Shoreline|Early Light'],
 'Acoustic':[98,5,'Porch Swing|Homebound|Country Mile|Old Postcard|Woodland'],
 'Piano':[78,-1,'Sunday Waltz|In Bloom|Open Window|First Snow|Small Steps'],
 'Dreamy':[73,4,'Moon Garden|Fireflies|Haze|Afterglow|Sleepwalking']
}
// Eight bars of layered keys, bass and percussion. Wrap tails across the loop seam.
function composeLoop(mood,id){
 const [base,key]=scores[mood],m=Object.keys(scores).indexOf(mood)
 const rate=24000,beat=Math.round(rate*60/(base+id*3-6)),len=beat*32
 const samples=new Float32Array(len)
 const dark=m>=5&&m<=9,airy=[8,10,11,14].includes(m),pulse=[2,3,4,5,7,12].includes(m)
 const scale=dark?[0,2,3,5,7,8,10]:[0,2,4,5,7,9,11]
 const chords=[[0,4,5,3],[5,3,0,4],[0,2,3,1],[3,4,2,5],[0,3,5,4]][id]
 const motif=[[4,2,1,0,4],[2,4,6,4,2],[0,4,2,6,4],[6,4,2,0,1],[2,1,0,2,4]][id]
 let seed=23+m*5+id
 function note(time,d,beats,vol,attack,tone=0){
 const midi=48+key+Math.floor(d/7)*12+scale[(d%7+7)%7]
 const f=Math.PI*2*440*2**((midi-69)/12)/rate,start=Math.round(time*beat),n=Math.floor(beats*beat)
 for(let i=0;i<n;i++){
 const phase=i*f,env=Math.min(1,i/(attack*rate))*(1-i/n)**2
 samples[(start+i)%len]+=vol*env*(Math.sin(phase)+tone*Math.sin(phase*2.002)+.07*Math.sin(3*phase))
 }
 }
 function hit(t,kick){
 const n=Math.round(rate*(kick?.32:.083)),start=Math.round(t*beat)
 let prev=0
 for(let i=0;i<n;i++){
 const x=i/rate,noise=((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648)-1
 samples[(start+i)%len]+=(kick?.34*Math.sin(330*x+20*(1-Math.exp(-60*x))):.045*(noise-prev))*(1-i/n)**4
 prev=noise
 }
 }
 for(let bar=0;bar<8;bar++){
 const t=bar*4,root=chords[bar%4]
 for(const j of [0,2,4,6]){
 if(j===6&&dark)continue
 note(t+j*(m===12?.024:.007),root+j,airy?9:5,.10,airy?.65:m===13?.004:.09,m===2?.43:.14)
 }
 note(t,root-7,4.4,.23,.024)
 if(pulse){hit(t,true);hit(t+2+(id%2)*.5,true);for(let i=0;i<4;i++)hit(t+i+(m===4?.58:.5),false)}
 if(m===8)continue
 if(bar>=4&&id%2&&m!==0)note(t+2.5,root+11,1.5,.052,.016,.25)
 if(m===13&&bar%2)note(t+.5,root+4,2,.11,.003,.3)
 const rhythm=[[0,1.5,3],[.5,1,2.5,3],[0,.75,2,3.5],[0,1,1.5,3],[.5,1.5,2,2.5,3.5]][id]
 rhythm.forEach((offset,i)=>{
 if((airy||m===0)&&i%2)return
 note(t+offset,root+7+motif[(i+bar+(bar>3?1:0))%5],airy?4:m===12?1.1:2,.115,airy?.18:.005,m===13?.32:.15)
 })
 }
 const buf=new ArrayBuffer(44+2*len),v=new DataView(buf)
 for(const [at,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])for(let i=0;i<str.length;i++)v.setUint8(at+i,str.charCodeAt(i))
 for(const [at,n] of [[4,36+len*2],[16,16],[24,rate],[28,rate*2],[40,len*2]])v.setUint32(at,n,true)
 for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(at,n,true)
 for(let i=0;i<len;i++)v.setInt16(44+i*2,32767*Math.tanh(samples[i]*1.45),true)
 return new File([buf],'instrumental.wav',{type:'audio/wav'})
}
function musicShelf(moods,music){
 const host=$('moods'),list=$('tracks'),player=$('audition')
 let url,last,file
 function stop(){
 player.pause();player.removeAttribute('src');player.hidden=true
 if(url)URL.revokeObjectURL(url)
 url=last=file=null
 }
 host.dispose=stop
 const all=[...new Set([...moods,...Object.keys(scores)])]
 const select=document.createElement('select');select.setAttribute('aria-label','Music category')
 for(const m of all)select.add(new Option(m,m))
 select.value=all.find(m=>scores[m][2].split('|').includes(p.track))||all[0]
 host.append(select)
 select.onchange=()=>{
 stop();list.replaceChildren()
 const mood=select.value,[tempo,,titles]=scores[mood]
 $('artSearch').href='https://artlist.io/royalty-free-music?search='+encodeURIComponent(mood)
 titles.split('|').forEach((title,i)=>{
 const row=el('div',null,'songRow'),name=el('b',title),play=el('button','Play'),use=el('button',p.track===title?'Selected':'Use')
 play.setAttribute('aria-label','Preview '+title)
 use.disabled=p.track===title
 function get(){
 if(last!==title){stop();file=composeLoop(mood,i);last=title}
 return file
 }
 play.onclick=()=>{
 $('audio').querySelector('audio')?.pause()
 get();if(!url){url=URL.createObjectURL(file);player.src=url}
 player.hidden=false;player.volume=Number($('level').value)/100;player.play().catch(()=>{})
 list.querySelectorAll('b').forEach(b=>b.classList.toggle('listening',b===name))
 }
 use.onclick=()=>task(async()=>{const f=get();stop();await music(await upload(f),title,(f.size-44)/48000)})
 row.append(name,el('span',(tempo+i*3-6)+' BPM · '+Math.round(1920/(tempo+i*3-6))+'s · '+Math.ceil(p.editedFrames/30/(1920/(tempo+i*3-6)))+' plays'),play,use);list.append(row)
 })
 }
 select.onchange()
}
