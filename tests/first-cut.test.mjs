import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import worker from '../dist/server/index.js'
const file=f=>readFileSync(new URL('../dist/client/'+f,import.meta.url),'utf8')
const source=file('browser.js')
const context=vm.createContext({})
vm.runInContext(source.slice(source.indexOf('function speechCandidates'),source.indexOf('async function refreshTimeline'))+file('analysis.js'),context)
function project(text){
 return {words:text.split(' ').map((t,i)=>({t,a:i*8,b:i*8+7,cut:false})),scenes:[],silences:[],frames:300}
}
test('release and mandatory import path',()=>{
 assert.equal(JSON.parse(file('version.json')).version,'3.9.6')
 assert.match(source,/cleanFirstCut\(x\)[\s\S]*await newProjectWrite\(x,media\)/)
 assert.match(file('transcript.js'),/p.firstCut\)await automaticDraft/)
})
test('removes vocal fillers and immediate repeats',()=>{
 const x=project('Today uh um uhm erm cameras cameras work')
 context.cleanFirstCut(x)
 assert.equal(x.words.filter(w=>!w.cut).map(w=>w.t).join(' '),'Today cameras work')
})
test('last matching delivery survives',()=>{
 const x=project('Watch these three simple steps. Watch these three simple steps.')
 context.cleanFirstCut(x)
 assert.ok(x.words.slice(0,5).every(w=>w.cut))
 assert.ok(x.words.slice(5).every(w=>!w.cut))
})
test('0.60 seconds unchanged, 0.63 seconds becomes three frames',()=>{
 const rms=[...Array(20).fill(.1),...Array(18).fill(0),...Array(20).fill(.1),...Array(19).fill(0),...Array(20).fill(.1)]
 const x=project('Start end');x.frames=rms.length;x.words[1]={t:'end',a:80,b:88}
 x.silences=context.quietLevels(rms,x)
 assert.equal(x.silences.length,1)
 context.cleanFirstCut(x);context.timeline(x)
 assert.equal(x.gapTargetFrames,3);assert.equal(x.frames-x.editedFrames,16)
})
test('no fallback to raw speech when cleanup cannot run',()=>{
 for(const t of ['[Video]','um uh'])assert.throws(()=>context.cleanFirstCut(project(t)))
 assert.throws(()=>context.cleanFirstCut({...project('Hi'),silences:null}))
})
test('tracker requires owner proof and avoids duplicate links',async t=>{
 const origin='https://cutroom.example',id='a'.repeat(32),env={BUCKET:{get:async()=>({customMetadata:{owner:'proof'},json:async()=>({title:'Test'})})},SOURCE_ID:'1'.repeat(32),NOTION_TOKEN:'test'}
 const request=owner=>worker.fetch(new Request(origin+'/reviews/'+id+'/tracker',{method:'POST',headers:{origin,'x-cutroom':'review','x-owner':owner}}),env)
 const writes=[]
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  if(url.endsWith('/query'))return Response.json({results:writes})
  writes.push(JSON.parse(opts.body));return Response.json({})
 })
 assert.equal((await request('other')).status,403)
 assert.equal((await request('proof')).status,200)
 assert.equal((await request('proof')).status,200)
 assert.equal(writes.length,1)
 assert.equal(writes[0].properties.Status.status.name,'Needs Script Edits')
 assert.equal(writes[0].properties['Edit Link'].url,origin+'/review.html#'+id)
})
