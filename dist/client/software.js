// The fallback never sends video frames to the native media pipeline.
let softwareClip=null,softwareAudio
async function softwareDecode(id,file,duration,report,signal){
 if(softwareClip?.id===id)return softwareClip
 softwareClip=null
 const worker=new Worker('software-worker.js')
 try{
 const data=await new Promise((resolve,reject)=>{
 signal?.addEventListener('abort',()=>{worker.terminate();reject(Error('Canceled'))},{once:true})
 worker.onerror=e=>reject(Error(e.message||'Unable to start the software decoder.'))
 worker.onmessage=({data})=>{
 if(data.percent!=null)report('Preparing software playback · '+data.percent+'%')
 else if(data.error)reject(Error(data.error))
 else resolve(data)
 }
 worker.postMessage({file,duration})
 })
 return softwareClip={id,...data}
 }finally{worker.terminate()}
}
function softwarePlayer(v,data,info){
 const timeline=v.timeline,rate=24000,duration=timeline.length/30
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
 const box=document.createElement('div')
 box.innerHTML='<div class="row" style="margin:6px 0"><button type="button">Play</button><input type="range" min="0" step="0.01" value="0" aria-label="Preview position" style="flex:1;min-width:40px"><button type="button">Mute</button></div>'
 const [toggle,seek,mute]=box.querySelectorAll('button,input')
 seek.max=duration
 canvas.width=Math.max(1,Math.round(640*p.w/Math.max(p.w,p.h)))
 canvas.height=Math.max(1,Math.round(640*p.h/Math.max(p.w,p.h)))
 canvas.style.cssText='display:block;object-fit:contain;width:100%;max-height:48vh;background:black;border-radius:16px;cursor:pointer'
 box.prepend(canvas);v.after(box)
 const audio=softwareAudio??=new AudioContext()
 const sound=data.audio?audio.createBuffer(1,timeline.length*800,rate):null
 if(sound){
 const channel=sound.getChannelData(0),samples=new Float32Array(data.audio)
 for(const {a,b,at} of timeline.parts)channel.set(samples.subarray(a*800,b*800),at*800)
 }
 const gain=audio.createGain();gain.connect(audio.destination)
 let position=timeline.toCut(sourceTime(v)),speed=v.playbackRate||1,playing=false,start=0,node,raf,index=-1,painting=false
 if(position>=duration-.1)position=0
 const clock=()=>Math.min(duration,position+(playing?(audio.currentTime-start)*speed:0))
 const emit=type=>v.dispatchEvent(new Event(type))
 function paint(){
 seek.value=clock()
 const wanted=Math.min(data.frames.length-1,Math.floor(timeline.toSource(clock())*data.fps))
 if(wanted===index||painting)return
 painting=true
 createImageBitmap(data.frames[wanted]).then(bitmap=>{
 ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();index=wanted
 }).catch(()=>{info.textContent='Could not draw a preview frame.'}).finally(()=>{painting=false;if(v.isConnected&&!playing&&index===wanted&&Math.floor(timeline.toSource(clock())*data.fps)!==wanted)paint()})
 }
 function stop(){
 position=clock();playing=false;cancelAnimationFrame(raf)
 if(node){node.stop();node.disconnect();node=null}
 toggle.textContent='Play'
 }
 function tick(){
 if(!v.isConnected){stop();return}
 paint()
 if(clock()>=duration){stop();emit('pause');emit('ended');return}
 raf=requestAnimationFrame(tick)
 }
 function begin(){
 if(position>=duration)position=0
 start=audio.currentTime;playing=true
 if(sound){node=audio.createBufferSource();node.buffer=sound;node.playbackRate.value=speed;node.connect(gain);node.start(0,position)}
 toggle.textContent='Pause';tick()
 }
 function change(t,r){
 const resume=playing;stop();position=Math.max(0,Math.min(duration,t));speed=r
 if(resume&&position<duration)begin()
 else if(resume)emit('pause')
 paint();emit('seeked')
 }
 v.pause();v.onerror=null;v.removeAttribute('src');v.load();v.style.display='none'
 v.software=true;v.continuous=true;v.picture=canvas;v.resume=false;v.pendingTime=null
 Object.defineProperties(v,{
 currentTime:{get:clock,set:t=>change(t,speed)},duration:{get:()=>duration},
 paused:{get:()=>!playing},ended:{get:()=>clock()>=duration},readyState:{get:()=>4},
 playbackRate:{get:()=>speed,set:r=>change(clock(),r)}
 })
 v.pause=()=>{if(playing){stop();emit('pause')}}
 v.play=async()=>{
 if(playing)return
 await audio.resume()
 if(!v.isConnected||playing)return
 begin();emit('play')
 }
 v.tryPlay=()=>v.play().catch(()=>{info.textContent='Press Play to enable audio.'})
 toggle.onclick=canvas.onclick=()=>playing?v.pause():v.tryPlay()
 mute.onclick=()=>{v.muted=!v.muted;syncVolume()}
 function syncVolume(){gain.gain.value=v.muted?0:v.volume;mute.textContent=v.muted?'Unmute':'Mute'}
 syncVolume();v.addEventListener('volumechange',syncVolume)
 seek.oninput=()=>{v.currentTime=Number(seek.value)}
 const observer=new MutationObserver(()=>{if(!v.isConnected){stop();gain.disconnect();observer.disconnect()}})
 observer.observe(document.getElementById('main'),{childList:true,subtree:true})
 paint();emit('loadedmetadata')
 info.textContent=sound?'Software playback · Preview only. Original footage unchanged.':'Software playback · No audio decoded.'
}
