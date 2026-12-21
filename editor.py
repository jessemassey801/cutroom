from speech_rules import groups, apply_rules
import json, subprocess, re, math, pathlib, xml.etree.ElementTree as ET, zipfile, os
from pathlib import Path

def run(args):
    r=subprocess.run([str(x) for x in args],capture_output=True)
    if r.returncode:raise ValueError(r.stderr.decode(errors='replace')[-650:])
    return r.stdout
def ff(*args):
    return run(['ffmpeg','-nostdin','-loglevel','error','-y',*args])
def probe(f):
    return json.loads(run(['ffprobe','-loglevel','error','-show_streams','-show_format','-of','json',f]))
def _split_spans(spans,left,right):
    """Drop a half-open range on the current timeline, retaining original frame addresses."""
    result=[];pos=0
    for a,b in spans:
        end=pos+b-a
        if end<=left or pos>=right:result.append((a,b))
        else:
            if pos<left:result.append((a,a+left-pos))
            if end>right:result.append((a+right-pos,b))
        pos=end
    return result

def _voice_gaps(audio,frames):
    from faster_whisper.vad import get_speech_timestamps
    spans=get_speech_timestamps(audio,threshold=.32,min_silence_duration_ms=576,
                                min_speech_duration_ms=60,speech_pad_ms=0)
    if not spans:raise ValueError('No speech detected. Please choose a video with speech.')
    last=0;gaps=[]
    for s in spans+[{'start':len(audio),'end':len(audio)}]:
        a=math.ceil(last*30/16000);b=min(frames,math.floor(s['start']*30/16000))
        if b-a>18:
            # Keep about 130 ms at each speech boundary.
            gaps.append((a+(4 if last else 0),b-(4 if b<frames-1 else 0)))
        last=s['end']
    return gaps

def _filler_scan(model,audio,progress,lang='en'):
    scan=[];length=len(audio)/16000
    segments=model.transcribe(audio,language=lang,word_timestamps=True,beam_size=4,
        temperature=0.0,initial_prompt='Well, um, the reason I wanted to, uh, speak with you today is that, um, I have a question.' if lang=='en' else None,condition_on_previous_text=False,
        suppress_tokens=[])[0]
    for seg in segments:
        progress(f'2/4 · Finding fillers and repetitions · {min(100,round(seg.end/length*100))}%')
        for w in seg.words or []:
            if not w.word.strip():continue
            scan.append(dict(t=w.word.strip(),a=round(w.start*30),b=min(round(length*30),round(w.end*30)),score=w.probability))
    detections=[]
    for kind,a,b in groups(scan):
        if kind=='review':continue
        start,end=scan[a]['a'],scan[b]['b']
        if kind=='filler' and (scan[a]['score']<.18 or not 2<=end-start<=36):continue
        if kind=='repeat' and (min(w['score'] for w in scan[a:b+1])<.25 or end-start<2):continue
        if end>start:detections.append((start,end,kind))
    return sorted(detections)

def _clean_video(original,target,spans):
    import numpy as np, tempfile
    total=sum(b-a for a,b in spans)
    if not total:raise ValueError('No spoken section remains after cleanup.')
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        tmp=Path(tmp)
        # Keep sample-accurate audio even across adjacent cuts.
        pcm=tmp/'original.pcm';clean=tmp/'clean.pcm'
        ff('-i',original,'-map','0:a:0','-vn','-ar',48000,'-ac',2,'-f','s16le',pcm)
        raw=np.memmap(pcm,mode='r',dtype='<i2').reshape(-1,2)
        fade=np.linspace(0,1,144,dtype='float32')[:,None]
        with clean.open('wb') as dst:
            for a,b in spans:
                for start in range(a,b,900):
                    end=min(start+900,b)
                    chunk=np.zeros(((end-start)*1600,2),dtype='<i2')
                    data=raw[start*1600:end*1600]
                    chunk[:len(data)]=data
                    if start==a:chunk[:144]=(chunk[:144]*fade).astype('<i2')
                    if end==b:chunk[-144:]=(chunk[-144:]*fade[::-1]).astype('<i2')
                    chunk.tofile(dst)
        del data,raw
        expr='+'.join(f'between(n,{a},{b-1})' for a,b in spans)
        graph=tmp/'graph.txt'
        graph.write_text(f"[0:v:0]fps=30,select='{expr}',setpts=N/(30*TB),scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]")
        ff('-threads',4,'-i',original,'-f','s16le','-ar',48000,'-ac',2,'-i',clean,
           '-/filter_complex',graph,'-map','[v]','-map','1:a:0','-c:v','libx264',
           '-preset','veryfast','-crf',17,'-threads',4,'-c:a','aac','-b:a','192k',
           '-movflags','+faststart',target)

def speech_audio(src):
    import numpy as np
    # Level only the recognition track. Keep the original audio for playback and export.
    return np.frombuffer(ff('-i',src,'-map','0:a:0','-vn','-ac',1,'-ar',16000,
        '-af','highpass=f=65,dynaudnorm=f=150:g=9:p=0.9:m=6:b=1','-f','f32le','-'),dtype='float32')

def speech_model(audio,progress):
    from faster_whisper import WhisperModel
    progress('Detecting spoken language')
    def local(name):
        return WhisperModel(name,device='cpu',compute_type='int8',local_files_only=True,cpu_threads=4)
    try:model=local('small')
    except (OSError,RuntimeError,ValueError):return local('small.en'),'en'
    lang,confidence,_=model.detect_language(audio=audio[:16000*95],vad_filter=True,
        language_detection_segments=3,language_detection_threshold=.85)
    if lang=='en' and confidence>=.8:
        try:return local('small.en'),'en'
        except (OSError,RuntimeError,ValueError):pass
    return model,lang

def speech_words(model,audio,lang,total,stage,progress):
    words=[]
    segments=model.transcribe(audio,language=lang,word_timestamps=True,beam_size=5,
        temperature=(0.0,0.2,0.4),condition_on_previous_text=True,prompt_reset_on_temperature=.3,
        hallucination_silence_threshold=1.5,vad_filter=True,
        vad_parameters=dict(threshold=.32,min_speech_duration_ms=70,min_silence_duration_ms=850,speech_pad_ms=240))[0]
    for seg in segments:
        progress(f'{stage} · {lang.upper()} · {min(100,round(seg.end*3000/total))}%')
        for w in seg.words or []:
            t=w.word.strip()
            if not t:continue
            start=max(words[-1]['b'] if words else 0,round(w.start*30))
            if start>=total:continue
            end=min(total,max(start+1,round(w.end*30)))
            words.append(dict(t=t,a=start,b=end,cut=False,flag=False,confidence=round(float(w.probability),3)))
    if not words:raise ValueError('No words found in cleaned audio.')
    return words

def ingest(f,progress,uncut=False):
    import numpy as np
    from faster_whisper import WhisperModel
    info=probe(f)
    v=next((s for s in info['streams'] if s['codec_type']=='video'),None)
    if not v or not any(s['codec_type']=='audio' for s in info['streams']):
        raise ValueError('Choose a video with spoken audio.')
    frames=round(float(v.get('duration') or info['format']['duration'])*30)
    original=f.with_name('original'+f.suffix.lower())
    if original.exists():raise ValueError('An original already exists in this project.')
    f.rename(original)
    raw=speech_audio(original)
    model,lang=speech_model(raw,progress)
    if uncut:
        spans=[(0,frames)]
        gaps=[];repeats=[];fillers=[]
        progress('Preparing an uncut editing copy')
    else:
        progress('1/4 · Finding and shortening pauses')
        gaps=_voice_gaps(raw,frames)
        spans=[(0,frames)]
        for a,b in reversed(gaps):spans=_split_spans(spans,a,b)
        if not spans:raise ValueError('No speech remains after trimming pauses.')
        progress('2/4 · Finding fillers and repetitions')
        # Use original audio context, then project the detected boundaries onto the gap-trimmed timeline.
        def mapped(frame):
            return sum(max(0,min(b,frame)-a) for a,b in spans)
        fillers=[];repeats=[]
        for start,end,kind in _filler_scan(model,raw,progress,lang):
            a,b=mapped(start),mapped(end)
            if b>a:(fillers if kind=="filler" else repeats).append((a,b))
        del raw
        merged=[]
        for a,b in sorted(fillers+repeats):
            if merged and a<=merged[-1][1]:merged[-1]=(merged[-1][0],max(b,merged[-1][1]))
            else:merged.append((a,b))
        for a,b in reversed(merged):spans=_split_spans(spans,a,b)
        progress(f'3/4 · Creating clean video · {len(gaps)} pauses, {len(fillers)} fillers, {len(repeats)} repeats')
    clean=original.parent/'source.mp4'
    _clean_video(original,clean,spans)
    info=probe(clean)
    v=next(s for s in info['streams'] if s['codec_type']=='video')
    total=int(v.get('nb_frames') or round(float(v['duration'])*30))
    if abs(total-sum(b-a for a,b in spans))>1:raise ValueError('Unexpected frame count after cleanup.')
    stage='Transcribing original video' if uncut else '4/4 · Transcribing cleaned video'
    progress(stage)
    audio=speech_audio(clean)
    words=speech_words(model,audio,lang,total,stage,progress)
    width,height=v['width'],v['height']
    scale=min(1,1920/max(width,height))
    cleanup=dict(original=original.name,frames=frames,gaps=len(gaps),fillers=len(fillers),repeats=len(repeats),kept=spans)
    project=dict(language=lang,source=clean.name,cleanup=cleanup,words=words,frames=total,
        w=round(width*scale/2)*2,h=round(height*scale/2)*2,gaps=False,comments=[],scenes=[],
        music='',volume=12,review=[],version=0,output='',done=False)
    if uncut:project['done']=True
    apply_rules(project)
    if uncut:
        project['done']=False
        project.pop('cleanup')
    (clean.parent/'transcript.txt').write_text(' '.join(w['t'] for w in words if not w['cut']),'utf8')
    return project


from functools import lru_cache

@lru_cache(maxsize=2048)
def _sibilant_tail(source,frame):
    """Keep a continuous final S sound if word alignment ends a few frames early."""
    import numpy as np
    try:
        raw=ff('-ss',frame/30,'-i',source,'-t',.10,'-map','0:a:0','-vn','-ac',1,'-ar',48000,'-f','f32le','-')
        samples=np.frombuffer(raw,dtype='<f4')
        n=0
        for k in range(3):
            x=samples[k*1600:(k+1)*1600]
            if len(x)<1500 or np.std(x)<.005 or np.std(np.diff(x))<.44*np.std(x):break
            n+=1
        return n
    except (ValueError,OSError):return 0

def align_edges(p,folder):
    p['tails']={}
    prev=None
    for i,w in enumerate(p['words']):
        if w['cut'] and prev and not prev['cut'] and w['a']==prev['b'] and re.search(r'(?:s|sh|x|z)\W*$',prev['t'],re.I) and not re.match(r'[szx]',w['t'],re.I):
            n=_sibilant_tail(folder/'source.mp4',w['a'])
            if n:p['tails'][str(i)]=min(n,max(0,w['b']-w['a']-2))
        prev=w
    return p

def cuts(p):
    ranges=[]
    words=p['words']
    i=0
    while i<len(words):
        if not words[i]['cut']:
            i+=1
            continue
        # One deletion spans every frame between the selected words.
        j=i+1
        while j<len(words) and words[j]['cut']:j+=1
        left=words[i]['a']+p.get('tails',{}).get(str(i),0)
        right=words[j-1]['b']
        if i==0:left=0
        else:left=min(left,words[i-1]['b']+4)
        if j==len(words):right=p['frames']
        else:right=max(right,words[j]['a']-1)
        ranges.append((left,right))
        i=j
    if p['gaps']:
        last=0
        for w in p['words']+[dict(a=p['frames'],b=p['frames'])]:
            if w['a']-last>18:ranges.append((last+4,w['a']-4))
            last=w['b']
    pos=out=0;keep=[]
    for a,b in sorted(ranges+[(p['frames'],p['frames'])]):
        a=min(a,p['frames'])
        if a>pos:
            keep.append((pos,a,out));out+=a-pos
        pos=max(pos,b)
    if not out:raise ValueError('Restore at least one spoken section.')
    return keep,out
def timeline(p,folder,keep,total,overlays,music):
    def add(e,k,t=None,**kw):
        child=ET.SubElement(e,k,kw)
        if t!=None:child.text=str(t)
        return child
    def rate(e):
        r=add(e,'rate');add(r,'timebase',30);add(r,'ntsc','FALSE')
    def video(e):
        rate(e);add(e,'width',p['w']);add(e,'height',p['h']);add(e,'pixelaspectratio','square');add(e,'fielddominance','none')
    root=ET.Element('xmeml',version='5');seq=add(root,'sequence',id='sequence-1')
    add(seq,'name',p['title']);add(seq,'duration',total);rate(seq)
    m=add(seq,'media');v=add(m,'video');video(add(add(v,'format'),'samplecharacteristics'))
    base=add(v,'track');top=add(v,'track');a=add(m,'audio');sound=add(a,'track');song=add(a,'track')
    seen={};num=0
    def clip(track,f,start,end,src,duration,kind):
        nonlocal num
        num+=1
        c=add(track,'clipitem',id='clipitem-'+str(num));add(c,'name',f.name);add(c,'duration',duration);rate(c)
        for k,val in [('start',start),('end',end),('in',src),('out',src+end-start)]:add(c,k,val)
        node=add(c,'file',id=seen.setdefault(f,'file-'+str(len(seen)+1)))
        if seen[f] not in written:
            written.add(seen[f]);add(node,'name',f.name);add(node,'pathurl',f.resolve().as_uri().replace('file:///','file://localhost/'));rate(node);add(node,'duration',duration)
            fm=add(node,'media')
            if kind=='video':video(add(add(fm,'video'),'samplecharacteristics'))
            if f.name==p['source'] or kind=='audio':
                au=add(fm,'audio');sc=add(au,'samplecharacteristics');add(sc,'depth',16);add(sc,'samplerate',48000);add(au,'channelcount',2)
        st=add(c,'sourcetrack');add(st,'mediatype',kind);add(st,'trackindex',1)
    written=set()
    for track,kind in [(base,'video'),(sound,'audio')]:
        for i,j,k in keep:clip(track,folder/p['source'],k,k+j-i,i,p['frames'],kind)
    for f,i,j in overlays:clip(top,f,i,j,0,j-i,'video')
    if music:clip(song,music,0,total,0,total,'audio')
    ET.indent(root)
    return b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'+ET.tostring(root,encoding='utf-8')
def render(p,folder,progress):
    keep,total=cuts(p)
    def mapped(frame):return sum(max(0,min(j,frame)-i) for i,j,k in keep)
    tag=p['output'];size=f"{p['w']}:{p['h']}"
    norm=f'scale={size}:force_original_aspect_ratio=decrease,pad={size}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p'
    enc=['-c:v','libx264','-preset','veryfast','-crf',18,'-threads',4]
    overlays=[]
    for n,s in enumerate(p['scenes']):
        start=mapped(p['words'][s['i']]['a']);end=mapped(p['words'][s['j']]['b'])
        if start>=end or s.get('layers')=={}:continue
        if not s.get('file'):raise ValueError('Supply the missing scene assets on Page 3.')
        progress(f'Preparing scene {n+1}')
        src=folder/s['file'];dst=folder/f'{tag}-scene-{n+1}.mp4'
        loop=['-loop','1'] if src.suffix.lower() in ['.jpg','.jpeg','.png','.webp','.avif','.bmp'] else ['-stream_loop','-1']
        ff(*loop,'-i',src,'-an','-vf',norm,'-frames:v',end-start,*enc,dst)
        overlays.append((dst,start,end))
    music=None
    if p.get('music'):
        progress('Preparing music')
        music=folder/(tag+'-music.wav')
        ff('-stream_loop','-1','-i',folder/p['music'],'-vn','-af',f"volume={p['volume']/100},afade=t=out:st={max(0,total/30-1)}:d=1",'-ar',48000,'-ac',2,'-t',total/30,music)
    progress('Rendering the edited video')
    expr='+'.join(f'between(n,{a},{b-1})' for a,b,k in keep)
    filters=[f"[0:v]{norm},select='{expr}',setpts=N/(30*TB)[v0]",f"[0:a]aresample=48000,asetnsamples=n=1600:p=1,aselect='{expr}',asetpts=N/SR/TB[a0]"]
    args=['-i',folder/p['source']]
    for i,(f,a,b) in enumerate(overlays):
        args+=['-i',f]
        filters+= [f'[{i+1}:v]setpts=PTS-STARTPTS+{a}/30/TB[o{i}]',f"[v{i}][o{i}]overlay=eof_action=pass:enable='between(n,{a+1},{b})'[v{i+1}]"]
    if music:
        args+=['-i',music];filters.append(f'[a0][{len(overlays)+1}:a]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97:latency=1[a1]')
    graph=folder/(tag+'.txt');graph.write_text(';'.join(filters))
    ff(*args,'-/filter_complex',graph,'-map',f'[v{len(overlays)}]','-map','[a1]' if music else '[a0]',*enc,'-c:a','aac','-movflags','+faststart','-t',total/30,folder/(tag+'.mp4'))
    (folder/(tag+'.xml')).write_bytes(timeline(p,folder,keep,total,overlays,music))
    progress('Packing source media')
    with zipfile.ZipFile(folder/(tag+'.zip'),'w',allowZip64=True) as z:
        parts=[]
        for scene in p['scenes']:
            for layer in scene.get('layers',{}).values():
                parts.extend([layer.get('file'),layer.get('art')])
                parts.extend(cue.get('file') for cue in layer.get('sequence',[]))
        for name in set(parts+[p['source'],tag+'.xml',p['music']]+[s.get('file') for s in p['scenes']]+[f.name for f,a,b in overlays]+([music.name] if music else [])):
            if name:z.write(folder/name,name)
        z.writestr('project.json',json.dumps(p,indent=2))
        z.writestr('script.txt',' '.join(w['t'] for w in p['words'] if not w['cut']))

