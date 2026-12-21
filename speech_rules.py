"""Conservative first-pass rules shared by import and the transcript editor."""
import re
CLEAR=re.compile(r'(?:u+h+m*|u+m+|e+r+m+|e+h+m+|h+m+m+)')
REVIEW=('you know','i mean','kind of','sort of','you see','you know what i mean','like','basically','actually','right','so','literally','okay','ok','kinda','sorta','well','essentially','obviously','honestly','anyway','you know what','i guess')
PHRASES=sorted([s.split() for s in REVIEW],key=len,reverse=True)
def key(text):
    return re.sub(r"[^a-z0-9']",'',text.lower().replace('’',"'")).strip("'")
def groups(words,protected=()):
    """Yield group type and inclusive word indices. Never match across a manual deletion."""
    keys=[key(w['t']) for w in words]
    taken=set()
    excluded={i for i,w in enumerate(words) if w.get('cut') or not keys[i]}
    for i,k in enumerate(keys):
        if i not in excluded and i not in protected and CLEAR.fullmatch(k):
            taken.add(i)
            yield 'filler',i,i
    # Removing hesitation tokens first also catches "I think, um, I think".
    live=[i for i in range(len(words)) if i not in taken]
    vals=[keys[i] for i in live]
    pos=0
    while pos<len(live):
        for size in range(min(12,(len(live)-pos)//2),0,-1):
            if vals[pos:pos+size]!=vals[pos+size:pos+2*size]:continue
            a,b=live[pos],live[pos+size-1]
            c,d=live[pos+size],live[pos+2*size-1]
            if any(i in excluded or i in protected for i in range(a,d+1)):continue
            if any(words[k+1]['a']-words[k]['b']>30 for k in range(a,d)):continue
            if words[c]['a']-words[b]['b']>36:continue
            if any(re.search(r'[.!?][”"’]*$',words[k]['t']) for k in range(a,c)):continue
            if any(not v.isalpha() and "'" not in v for v in vals[pos:pos+size]):continue
            if size==1 and vals[pos] in ('had','that','can','is','was','will','do','no','yes','bye','very','really','so','more','less','too','much','long','far'):
                continue
            if words[b]['b']<=words[a]['a']:continue
            taken.update(range(a,b+1))
            yield 'repeat',a,b
            pos+=size
            break
        else:pos+=1
    i=0
    while i<len(words):
        if i in taken or i in excluded:
            i+=1;continue
        for phrase in PHRASES:
            n=len(phrase)
            if keys[i:i+n]!=phrase:continue
            if any(k in taken or k in excluded for k in range(i,i+n)):continue
            if any(words[k+1]['a']-words[k]['b']>15 or re.search(r'[.!?]$',words[k]['t']) for k in range(i,i+n-1)):continue
            yield 'review',i,i+n-1
            i+=n
            break
        else:
            if i+1<len(keys) and keys[i]==keys[i+1] and i+1 not in excluded and keys[i].isalpha():
                yield 'review',i,i+1
                i+=2
            else:i+=1

def apply_rules(p):
    if p.get('cleanupRules')==1:return p
    words=p['words']
    protected={i for s in p.get('scenes',[]) for i in range(s['i'],s['j']+1)}
    for kind,a,b in groups(words,protected):
        auto=kind!='review' and not p.get('output') and not p.get('done')
        for i in range(a,b+1):
            w=words[i]
            if w.get('cut'):continue
            if auto:
                w.update(cut=True,auto=kind,flag=False,group=a)
            else:w.update(flag=True,group=a)
    p['cleanupRules']=1
    return p
