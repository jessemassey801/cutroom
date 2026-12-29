const get=self.fetch.bind(self)
self.fetch=async (input,opts)=>{
 const url=new URL(input.url||input,self.location.href)
 if(url.origin!==location.origin)throw Error('External model blocked')
 const english=url.pathname.includes('/english/onnx/')&&url.pathname.endsWith('.onnx')
 if(!english&&!/(\.wasm|merged_quantized\.onnx)$/.test(url.pathname))return get(input,opts)
 const parts=await Promise.all((english&&url.pathname.includes("decoder")?[0,1,2,3]:[0,1]).map(async i=>{
 const r=await get(url.href+i);if(!r.ok)throw Error('Missing speech model part')
 return r.blob()}))
 return new Response(new Blob(parts),{headers:{'Content-Type':url.pathname.endsWith('wasm')?'application/wasm':'application/octet-stream'}})
}
let cachedModel,modelId
self.onmessage=async({data})=>{
 try{
 const {pipeline,env}=await import('./transformers.min.js')
 env.allowRemoteModels=false;env.allowLocalModels=true;env.localModelPath=new URL('./',location.href).href
 env.backends.onnx.wasm.numThreads=1
 env.backends.onnx.wasm.wasmPaths=env.localModelPath
 const id=data.language==='english'?'english':'model'
 if(id!==modelId){await cachedModel?.dispose();cachedModel=await pipeline('automatic-speech-recognition',id,{dtype:'q8',device:'wasm'});modelId=id}
 const asr=cachedModel
 const chunks=await recognize(asr,data.audio,data.language,n=>postMessage({progress:'Transcribing on this device · '+n+'%'}))
 postMessage({chunks})
 }catch(e){postMessage({error:e.message,stack:e.stack})}
}

async function recognize(asr,audio,language,report){
 const hz=16000,N=audio.length
 const peaks=[]
 for(let i=0;i<N;i+=320){
 let power=0
 for(let j=i;j<Math.min(i+320,N);j++)power+=audio[j]**2
 peaks.push(Math.sqrt(power/320))
 }
 const levels=peaks.slice().sort((a,b)=>a-b),loud=levels[Math.floor(levels.length*.96)]||.01
 // Smooth local gain over half a second. Never gate individual syllables.
 const floor=levels[Math.floor(levels.length*.1)]||0
 const gate=Math.max(.00018,Math.min(.002,loud*.045,floor*2.4+.00018))
 let gain=Math.min(24,.14/loud)
 for(let k=0;k<peaks.length;k++){
 const peak=Math.max(...peaks.slice(Math.max(0,k-12),k+13))
 const target=Math.min(24,.14/Math.max(Math.min(loud,peak*3),loud*.25,.001))
 const step=(target-gain)/320
 for(let j=k*320;j<Math.min(N,k*320+320);j++){
 gain+=step;audio[j]=Math.max(-1,Math.min(1,audio[j]*gain))
 }
 }
 const result=[]
 for(let start=0;start<N;){
 let end=N
 if(N-start>21*hz){
 let low=Infinity
 for(let k=start+13*hz;k<=start+18*hz;k+=320){
 const power=peaks.slice(k/320-5,k/320+5).reduce((a,b)=>a+b,0)*(1+Math.abs(k-start-16*hz)/hz*.04)
 if(power<low){low=power;end=k}
 }
 }
 report(Math.round(100*start/N))
 const left=Math.max(0,start-25600),right=Math.min(N,end+25600)
 const segment=peaks.slice(start/320,Math.ceil(end/320))
 if(segment.some(v=>v>gate)){
 const opts={return_timestamps:'word',max_new_tokens:240,no_repeat_ngram_size:18,...(language==='english'?{}:{task:'transcribe',language})}

 const decode=async(l,r)=>{
 const output=await asr(audio.slice(l,r),opts)
 let rows=[]
 for(const x of output.chunks){
 const t=x.text.trim().replace(/^[-–—]\s+/, ''),a=l+Math.round(hz*x.timestamp[0]),b=x.timestamp[1]==null?Math.min(r,a+6400):Math.min(r,l+Math.round(hz*x.timestamp[1]))
 if(!t||/^[-–—]$/.test(t)||(a+b)/2<start||(a+b)/2>=end||a>=r)continue
 const word={t,a:Math.round(a*30/hz),b:Math.round(b*30/hz)}
 const prev=rows.at(-1)||result.at(-1)
 if(prev&&word.a<prev.b&&prev.t.toLowerCase()===t.toLowerCase())continue
 rows.push(word)
 }
 return rows
 }
 let rows=await decode(left,right)
 function coverage(words){
 let hits=0,missing=0
 for(let k=0;k<segment.length;k++){
 if(segment[k]<Math.max(gate,loud*.08))continue
 const f=start*30/hz+k*.6
 if(words.some(w=>w.b>=f-2&&Math.max(w.a,w.b-24)<=f+2))hits++
 else missing++
 }
 return {hits,missing}
 }
 const primary=coverage(rows)
 if(primary.missing>28&&(left>0||right<N)){
 const retry=await decode(Math.max(0,start-4*hz),Math.min(N,end+4*hz))
 if(coverage(retry).hits>primary.hits+5)rows=retry
 }
 result.push(...rows)

 }
 start=end
 }
 return result
}
