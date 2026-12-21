from pathlib import Path
import threading,hashlib,json,os,uuid
import numpy as np
import av
from editor import cuts,ff

guard=threading.Lock()
jobs={}
def signature(p):
    keep,total=cuts(p)
    return hashlib.sha256(json.dumps([p['source'],p['frames'],keep]).encode()).hexdigest()[:24]
def build(p,folder,status=print):
    keep,total=cuts(p)
    key=signature(p)
    cache=folder/'preview-cache'
    cache.mkdir(exist_ok=True)
    out=cache/(key+'.mp4')
    if out.exists():return out
    src=folder/p['source']
    video=cache/'frames.mp4'
    audio=cache/'sound.pcm'
    uid=uuid.uuid4().hex
    if not video.exists() or not audio.exists():
        status('Preparing a lightweight playback copy')
        tv=cache/(uid+'-frames.mp4');ta=cache/(uid+'-sound.pcm')
        ff('-threads',4,'-i',src,'-map','0:v:0','-vf',"fps=30,scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=fast_bilinear,format=yuv420p",
           '-c:v','libx264','-preset','veryfast','-crf',23,'-threads',4,'-g',1,'-bf',0,'-an',tv,
           '-map','0:a:0','-vn','-ar',48000,'-ac',2,'-f','s16le',ta)
        tv.replace(video);ta.replace(audio)
    status('Joining the kept words')
    raw=np.memmap(audio,mode='r',dtype='<i2').reshape(-1,2)
    temp=cache/(uid+'.mp4')
    from fractions import Fraction
    with av.open(str(video)) as source,av.open(str(temp),'w',options={'movflags':'+faststart'}) as dest:
        vs=source.streams.video[0]
        vo=dest.add_stream_from_template(vs)
        ao=dest.add_stream('aac',rate=48000);ao.layout='stereo';ao.bit_rate=160000
        packets=(pkt for pkt in source.demux(vs) if pkt.size)
        idx=count=0
        fade=np.linspace(0,1,144,dtype='float32')[:,None]
        for start,end,offset in keep:
            while idx<start:next(packets);idx+=1
            while idx<end:
                pkt=next(packets)
                pkt.stream=vo;pkt.time_base=Fraction(1,30)
                pkt.dts=pkt.pts=count;pkt.duration=1
                dest.mux(pkt)
                a=np.zeros((1600,2),dtype='float32')
                samples=raw[idx*1600:(idx+1)*1600]
                a[:len(samples)]=samples/32768.
                if idx==start and start>0:a[:144]*=fade
                if idx==end-1 and end<p['frames']:a[-144:]*=fade[::-1]
                fr=av.AudioFrame.from_ndarray(np.ascontiguousarray(a.T),format='fltp',layout='stereo')
                fr.sample_rate=48000;fr.time_base=Fraction(1,48000);fr.pts=count*1600
                for ap in ao.encode(fr):dest.mux(ap)
                idx+=1;count+=1
        for ap in ao.encode(None):dest.mux(ap)
    if count!=total:raise ValueError('Unexpected preview length.')
    temp.replace(out)
    for old in sorted(cache.glob('????????????????????????.mp4'),key=lambda f:f.stat().st_mtime,reverse=True)[3:]:
        try:old.unlink()
        except OSError:pass
    return out
def prepare(p,folder):
    key=signature(p)
    with guard:
        if (folder/'preview-cache'/(key+'.mp4')).is_file():return dict(file='preview/'+p['id']+'/'+key+'.mp4')
        job=jobs.get(folder)
        if job and job['running']:return dict(message=job['message'])
        if job and job.get('error') and job['key']==key:
            jobs.pop(folder)
            return dict(error=job['error'])
        job=jobs[folder]=dict(key=key,running=True,message='Preparing preview')
        def worker():
            try:build(p,folder,lambda s:job.update(message=s))
            except Exception as e:job['error']=str(e) or 'Source video ended early.'
            finally:job['running']=False
        threading.Thread(target=worker,daemon=True).start()
        return dict(message=job['message'])
