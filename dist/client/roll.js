// Audition newly attached media against the selected review's word timings.
function installRollPreview(record,script,video,screen,toolbar){
 const clips=[]
 for(const s of p.scenes){
 if(!s.file||!files.has(s.file)||!record.pending&&(!s.reviewRoll||record.sceneFiles?.includes(s.file)||p.output||p.reviewDraft))continue
 const span=script.filter(w=>w.index>=s.i&&w.index<=s.j&&!p.words[w.index]?.cut)
 if(span.length)clips.push({file:s.file,framing:s.layers?.type?null:s.framing,start:span[0].a,end:span.at(-1).b})
 }
 if(!clips.length)return
 const label=el('label'),toggle=el('input')
 toggle.type='checkbox';toggle.checked=true;toggle.id='rollOverlay'
 label.append(toggle,' Local B-roll')
 const caption=el('small')
 const indicate=()=>{caption.textContent=toggle.checked?'Local preview · publish to update the shared video':'Showing saved footage'}
 label.append(caption);indicate()
 label.title='Preview attached visuals here. Publish a revision to update the shared link.'
 toolbar.insertBefore(label,$('latestCut'))
 let active,layer,frame
 function clear(){
 layer?.pause?.();layer?.remove();layer=null;active=null
 }
 function sync(){
 cancelAnimationFrame(frame)
 if(!video.isConnected||!toggle.checked)return clear()
 const t=record.pending?video.timeline.toCut(sourceTime(video)):video.currentTime
 const clip=clips.find(c=>t>=c.start&&t<c.end)
 if(clip!==active){
 clear()
 if(clip){
 active=clip
 const image=files.get(clip.file)?.type?.startsWith('image/')||/\.(png|jpe?g|webp|avif|gif)$/i.test(clip.file)
 layer=el(image?'img':'video');layer.id='localRoll'
 layer.style.cssText='position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;background:black;border:0;margin:0;max-height:none'
 if(!image){layer.muted=true;layer.loop=true;layer.playsInline=true;layer.onloadedmetadata=sync}
 layer.onerror=event=>{if(layer===event.target){toggle.checked=false;clear();msg('Cannot preview this visual. Try H.264 MP4 or a JPEG.')}}
 if(clip.framing?.fit==='fill'){layer.style.objectFit='cover';layer.style.objectPosition=clip.framing.x+'% '+clip.framing.y+'%'}
 layer.src=path(clip.file);screen.append(layer)
 }
 }
 if(layer?.tagName==='VIDEO'&&layer.duration>0){
 const start=clip.framing?.start||0,hold=clip.framing?.end==='hold'
 const pos=hold?Math.min(layer.duration-.025,start+t-clip.start):start+(t-clip.start)%Math.max(.025,layer.duration-start)
 if(!layer.seeking&&Math.abs(layer.currentTime-pos)>(video.paused ? .025 : .12))layer.currentTime=pos
 layer.playbackRate=video.playbackRate
 if(hold&&pos>=layer.duration-.025||video.paused||video.seeking||video.readyState<3)layer.pause()
 else if(layer.paused)layer.play().catch(()=>{})
 }
 if(!video.paused)frame=requestAnimationFrame(sync)
 }
 toggle.onchange=()=>{indicate();sync()}
 for(const event of ['play','pause','timeupdate','seeked','loadedmetadata','ratechange'])video.addEventListener(event,sync)
 sync()
}
