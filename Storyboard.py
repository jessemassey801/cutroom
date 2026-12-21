import sys, json, threading, webbrowser, secrets, re, zipfile, io, os, mimetypes
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from SceneFinder import find,save,fetch,urlencode,urlsplit
ROOT=Path(__file__).resolve().parent
STORE=Path(os.environ.get('STORYBOARD_HOME',ROOT/'Storyboard media'))
STORE.mkdir(exist_ok=True)
STATE=STORE/'project.json'
LOCK=threading.Lock()
TOKEN='/'+secrets.token_hex(18)+'/'
RESULTS={}
DEMO='Waves roll across the ocean at sunrise. A small boat leaves the harbor as the morning light reaches the cliffs.\n\nFrom above, the coastline looks almost still. Below the surface, a coral reef is already busy with life.'
def read():
    return json.loads(STATE.read_text('utf8')) if STATE.exists() else dict(script=DEMO,scenes=[],version='demo')
def write(p):
    p['version']=secrets.token_hex(10)
    tmp=STATE.with_suffix('.tmp')
    tmp.write_text(json.dumps(p,ensure_ascii=False,indent=2),'utf8')
    tmp.replace(STATE)
    return p
def search(q,mode):
    if not q:raise ValueError('Enter keywords or a page URL.')
    if mode!='video' or q.startswith(('https://','http://')):return find(q)
    args=dict(action='query',format='json',generator='search',gsrsearch=q+' filetype:video',gsrnamespace=6,gsrlimit=24,prop='imageinfo',iiprop='url|mime|size',iiurlwidth=360)
    raw=json.loads(fetch('https://commons.wikimedia.org/w/api.php?'+urlencode(args))[0])
    if 'busy' in raw.get('error',{}).get('info','').lower():
        import time
        time.sleep(2)
        raw=json.loads(fetch('https://commons.wikimedia.org/w/api.php?'+urlencode(args))[0])
    if 'error' in raw:raise ValueError(raw['error'].get('info','Search unavailable'))
    out=[]
    for v in sorted(raw.get('query',{}).get('pages',{}).values(),key=lambda v:v['index']):
        x=v.get('imageinfo',[{}])[0]
        if x.get('size',1e10)>104857600 or not x.get('mime','').startswith('video/'):continue
        out.append(dict(title=v['title'][5:],source=x['descriptionurl'],kind='Video',thumb=x.get('thumburl'),url=x['url'],license='Check Commons',duration=round(x.get('duration',0))))
    return out
def api(op,d):
    if op=='search':
        items=search(d['q'][:500].strip(),d['mode'])
        result=[]
        with LOCK:
            for x in items[:48]:
                if not all(urlsplit(x[k]).scheme=='https' for k in ('url','source')):continue
                key=secrets.token_hex(12)
                RESULTS[key]=x
                result.append(dict(x,id=key))
            while len(RESULTS)>2000:RESULTS.pop(next(iter(RESULTS)))
        return result
    with LOCK:
        p=read()
        if d['version']!=p['version']:raise ValueError('This board changed. Reload to see the latest edit.')
        if op=='script':
            if not d['script'].strip() or len(d['script'])>150000:raise ValueError('Use 1 to 150,000 characters.')
            if d['script']!=p['script']:p.update(script=d['script'],scenes=[])
        elif op=='remove':p['scenes']=[s for s in p['scenes'] if s['file']!=d['file']]
        elif op=='assign':
            x=RESULTS.get(d['id'])
            if not x:raise ValueError('Please repeat the search.')
            a,b=d['start'],d['end']
            # Browser selection offsets are UTF-16 code units.
            raw=p['script'].encode('utf-16-le')
            if not 0<=a<b<=len(raw)//2:raise ValueError('Select words in the script.')
            text=raw[a*2:b*2].decode('utf-16-le')
            if text!=d['text']:raise ValueError('Reselect the script range.')
            for s in p['scenes']:
                if a<s['end'] and b>s['start'] and (a,b)!=(s['start'],s['end']):raise ValueError('Select a separate range or click an existing highlight to replace it.')
            scene=dict(start=a,end=b,text=text,note=d.get('note','')[:2000],query=d['q'][:500])
            name=save(x,STORE,scene)
            p['scenes']=[s for s in p['scenes'] if s['start']!=a]+[dict(scene,**x,file=name)]
            p['scenes'].sort(key=lambda s:s['start'])
        else:raise ValueError('Unknown action')
        return write(p)
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def send(self,data,typ='application/json',status=200):
        if typ=='application/json':data=json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type',typ)
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' https:; media-src 'self' https:; frame-ancestors 'none'; base-uri 'none'")
        if typ=='application/zip':self.send_header('Content-Disposition','attachment; filename=Storyboard.zip')
        try:
            self.end_headers();self.wfile.write(data)
        except ConnectionError:pass
    def route(self):
        if self.headers.get('Host')!=self.server.host or not self.path.startswith(TOKEN):return None
        return self.path[len(TOKEN):]
    def do_GET(self):
        op=self.route()
        if op=='':return self.send((ROOT/'board.html').read_bytes(),'text/html; charset=utf-8')
        if op=='state':return self.send(read())
        if op=='export':
            p=read();buf=io.BytesIO()
            with zipfile.ZipFile(buf,'w') as z:
                z.writestr('project.json',json.dumps(p,ensure_ascii=False,indent=2))
                z.writestr('script.txt',p['script'])
                for s in p['scenes']:
                    f=STORE/s['file']
                    if f.parent!=STORE or not f.is_file():return self.send('Missing media','application/json',404)
                    for path in [f,f.with_suffix('.json')]:
                        if path.exists():z.write(path,path.name)
            return self.send(buf.getvalue(),'application/zip')
        if op and re.fullmatch(r'scene-[a-f0-9]{10}\.[a-z0-9]+',op) and (STORE/op).exists():
            return self.send((STORE/op).read_bytes(),mimetypes.guess_type(op)[0] or 'application/octet-stream')
        self.send_error(404)
    def do_POST(self):
        op=self.route()
        if not op or self.headers.get('Origin')!='http://'+self.server.host or self.headers.get('Content-Type')!='application/json':return self.send_error(403)
        try:
            n=int(self.headers['Content-Length'])
            if not 0<n<=1000000:raise ValueError('Request too large.')
            self.send(api(op,json.loads(self.rfile.read(n))))
        except Exception as e:self.send(dict(error=str(e)),status=400)
if __name__=='__main__':
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    server.host='127.0.0.1:'+str(server.server_port)
    url='http://'+server.host+TOKEN
    print(url,flush=True)
    if '--test' not in sys.argv:webbrowser.open(url)
    print('Keep this window open while editing. Press Ctrl+C to stop.')
    try:server.serve_forever()
    except KeyboardInterrupt:pass

