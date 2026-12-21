"""On-device portrait compositing with Robust Video Matting (MobileNetV3)."""
import base64, secrets, subprocess
from pathlib import Path
from functools import lru_cache
import cv2 as cv
import numpy as np
import onnxruntime as ort

@lru_cache(1)
def model():
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=3
    return ort.InferenceSession(str(Path(__file__).with_name('rvm_mobilenetv3_fp32.onnx')),opts,providers=['CPUExecutionProvider'])

def isolate(frame,rec):
    h,w=frame.shape[:2]
    scale=min(1,960/max(w,h))
    small=cv.resize(frame,(round(w*scale),round(h*scale)),interpolation=cv.INTER_AREA)
    src=cv.cvtColor(small,cv.COLOR_BGR2RGB).transpose(2,0,1)[None].astype(np.float32)/255
    if rec is None:rec=[np.zeros((1,1,1,1),np.float32)]*4
    _,alpha,*rec=model().run(None,dict(src=src,r1i=rec[0],r2i=rec[1],r3i=rec[2],r4i=rec[3],downsample_ratio=np.array([min(1,384/max(small.shape[:2]))],np.float32)))
    a=np.clip((alpha[0,0]-.03)*1.06,0,1)
    return cv.resize((a*255).astype('uint8'),(w,h)),rec

def locate(alpha):
    h,w=alpha.shape
    mask=(alpha>125).astype('uint8')
    n,_,stats,_=cv.connectedComponentsWithStats(mask)
    if n<2:raise ValueError('No person detected. Select words where the speaker is visible.')
    x,y,bw,bh,area=map(int,stats[1+stats[1:,4].argmax()])
    if area<w*h*.01:raise ValueError('Select a closer shot of the speaker.')
    return [y/h,(x+bw/2)/w]

def frames(file,spans,w,h,needs_mask=None):
    cursor=0
    for start,end in spans:
        rec=None
        proc=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-ss',str(start/30),'-i',str(file),'-an','-vf',f'fps=30,scale={w}:{h}:flags=bicubic','-frames:v',str(end-start),'-pix_fmt','bgr24','-f','rawvideo','pipe:1'],stdout=subprocess.PIPE)
        try:
            for index in range(end-start):
                data=proc.stdout.read(w*h*3)
                if len(data)!=w*h*3:raise ValueError('Could not decode the selected frames.')
                frame=np.frombuffer(data,np.uint8).reshape(h,w,3)
                if needs_mask is None or needs_mask[cursor]:
                    alpha,rec=isolate(frame,rec)
                else:
                    alpha,rec=None,None
                cursor+=1
                yield frame,alpha,index==0
        finally:
            proc.stdout.close()
            if proc.poll() is None:proc.terminate()
            proc.wait()

def preview(file,spans,w,h):
    stream=frames(file,[(spans[0][0],spans[0][0]+1)],w,h)
    try:frame,a,_=next(stream)
    finally:stream.close()
    top,cx=locate(a)
    image=cv.merge((*cv.split(frame),a))
    scale=min(1,850/max(w,h))
    image=cv.resize(image,(round(w*scale),round(h*scale)),interpolation=cv.INTER_AREA)
    return dict(top=top,cx=cx,png=base64.b64encode(cv.imencode('.png',image)[1]).decode())

def blend(back,front,alpha):
    t=alpha.astype(np.float32)/255
    cv.blendLinear(front,back,t,1-t,dst=back)

def read_layer(atlas,w,h):
    layers=cv.imdecode(np.fromfile(atlas,np.uint8),cv.IMREAD_UNCHANGED)
    if layers is None or layers.shape!=(h*2,w,4):raise ValueError('Reopen Shadow type and try again.')
    bg=cv.cvtColor(layers[:h],cv.COLOR_BGRA2BGR)
    return bg,layers[h:]

def motion_stills(file,spans,three,dimension=640):
    count=sum(b-a for a,b in spans)
    result=[]
    for t in ([0,.5,.95] if three else [0]):
        pos=int(t*(count-1))
        for a,b in spans:
            if pos<b-a:break
            pos-=b-a
        image=subprocess.check_output(['ffmpeg','-v','error','-nostdin','-ss',str((a+pos)/30),'-i',str(file),'-frames:v','1','-vf',f'scale={dimension}:{dimension}:force_original_aspect_ratio=decrease','-f','image2pipe','-vcodec','png','-'])
        if not image:raise ValueError('Cannot read a still from the selection.')
        result.append(base64.b64encode(image).decode())
    return dict(background=result[0],stills=result if three else [])

def motion_stamp(bg,tile,pose):
    h,w=bg.shape[:2]
    x,y,size,angle,opacity=pose
    if opacity<=0:return
    cx,cy=x*w,y*h
    margin=size*.72+2
    l,r=max(0,int(cx-margin)),min(w,int(cx+margin))
    a,b=max(0,int(cy-margin)),min(h,int(cy+margin))
    if l>=r or a>=b:return
    mat=cv.getRotationMatrix2D((320,320),-angle,size/640)
    mat[:,2]+=[cx-l-320,cy-a-320]
    stamp=cv.warpAffine(tile,mat,(r-l,b-a))
    blend(bg[a:b,l:r],cv.cvtColor(stamp,cv.COLOR_BGRA2BGR),cv.convertScaleAbs(stamp[:,:,3],alpha=opacity))

def compose_motion(frame,alpha,tiles,poses):
    bg=frame.copy()
    for layer,pose in zip(tiles[:3],poses):motion_stamp(bg,layer,pose)
    blend(bg,frame,alpha)
    for idx in range(3,len(tiles)):motion_stamp(bg,tiles[idx],poses[idx])
    return bg

def motion_data(atlas,k,poses,count):
    pixels=cv.imdecode(np.fromfile(atlas,np.uint8),cv.IMREAD_UNCHANGED)
    if pixels is None or pixels.ndim!=3 or pixels.shape[1:]!=(640,4) or pixels.shape[0]%640:raise ValueError('Invalid motion artwork.')
    n=pixels.shape[0]//640
    if n not in {400:[3,4],401:[1,2,3,4,5],402:[1]}[k]:raise ValueError('Invalid motion layers.')
    data=np.asarray(poses,dtype=np.float64)
    if data.shape!=(count,n,5) or not np.isfinite(data).all() or np.any(np.abs(data)>10000):raise ValueError('Motion timing changed. Select the passage again.')
    return k,np.split(pixels,n),data

def render(file,spans,w,h,sequence,level,motion=None):
    cue=-1
    count=sum(b-a for a,b in spans)
    needs_mask=None
    if motion:
        k,tiles,poses=motion_data(*motion,count)
        # Only visible layers placed behind a person require matting.
        behind={400:3,402:1}.get(k,0)
        needs_mask=np.any(poses[:,:behind,4]>0,axis=1)
    name='scene-'+secrets.token_hex(8)+'.mp4'
    out=file.parent/name
    enc=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-f','rawvideo','-pix_fmt','bgr24','-s',f'{w}x{h}','-r','30','-i','pipe:0','-an','-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-threads','4','-crf','17','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
    stream=frames(file,spans,w,h,needs_mask)
    try:
        for n,(frame,alpha,reset) in enumerate(stream):
            if motion:
                if alpha is None:
                    original=frame.copy()
                    for tile,pose in zip(tiles,poses[n]):motion_stamp(original,tile,pose)
                    enc.stdin.write(original.tobytes())
                    continue
                enc.stdin.write(compose_motion(frame,alpha,tiles,poses[n]).tobytes())
                continue
            if reset:
                top,cx=locate(alpha)
                z=max(1.025,min(1.65,(1-level)/max(.05,1-top)))
                width,height=round(w*z),round(h*z)
                x=max(w-width,min(0,round(w*.5-width*cx)))
                y=max(h-height,round(h*level-height*top))
            # Move the background slowly, then lift the two title lines independently.
            if cue+1<len(sequence) and n==sequence[cue+1][0]:
                cue+=1
                first,atlas=sequence[cue]
                duration=(sequence[cue+1][0] if cue+1<len(sequence) else count)-first
                bg,title=read_layer(atlas,w,h)
            local=n-first
            t=local/max(1,duration-1)
            scale=1+.045*(1-t)
            back=cv.warpAffine(bg,cv.getRotationMatrix2D((w/2,h*.34),0,scale),(w,h))
            for start,end,delay in [(0,.305,0),(.305,.49,.14)]:
                a,b=round(h*start),round(h*end)
                f=min(1,max(0,((local+int(duration<3))/max(1,min(21,duration*.62))-delay)/(1-delay)))
                off=round(h*.08*(1-f)**3)
                layer=title[a:b]
                blend(back[a+off:b+off],cv.cvtColor(layer,cv.COLOR_BGRA2BGR),cv.convertScaleAbs(layer[:,:,3],alpha=min(1,f*2.4)))
            fg=cv.resize(frame,(width,height),interpolation=cv.INTER_AREA)
            matte=cv.resize(alpha,(width,height))
            l,r=max(x,0),min(w,x+width)
            crop=np.s_[max(0,-y):h-y,l-x:r-x]
            blend(back[max(y,0):,l:r],fg[crop],matte[crop])
            enc.stdin.write(back.tobytes())
        enc.stdin.close()
        if enc.wait():raise ValueError('Could not encode the masked scene.')
    finally:
        stream.close()
        if enc.poll() is None:enc.kill();enc.wait()
    return dict(file=name)
