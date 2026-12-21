"""Storyboard asset finder. Python 3.11+, standard library only."""
import json, socket, ipaddress, threading, webbrowser, uuid, pathlib
from urllib.parse import urljoin, urlsplit, urlencode, urldefrag
from urllib.request import Request, build_opener, HTTPRedirectHandler
from html.parser import HTMLParser
import tkinter as tk
from tkinter import ttk, filedialog

def public(url):
    p=urlsplit(url)
    if p.scheme not in ('https','http') or not p.hostname or p.username is not None or p.port not in (None,80,443) or '\\' in url or any(ord(c)<32 for c in url):
        raise ValueError('Use a public http or https URL.')
    for info in socket.getaddrinfo(p.hostname,443):
        ip=ipaddress.ip_address(info[4][0])
        if not ip.is_global or ip.is_multicast:
            raise ValueError('Private or local addresses are unavailable.')
    return url

class Redirect(HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        return super().redirect_request(req,fp,code,msg,headers,public(newurl))

def fetch(url,limit=6):
    req=Request(public(url),headers={'User-Agent':'StoryboardFinder/1.0'})
    with build_opener(Redirect).open(req,timeout=18) as r:
        size=limit*1024*1024
        if int(r.headers.get('Content-Length') or 0)>size:
            raise ValueError(f'File exceeds {limit} MB.')
        data=r.read(size+1)
        if len(data)>size: raise ValueError(f'File exceeds {limit} MB.')
        return data,r.geturl(),r.headers.get_content_type()

class Page(HTMLParser):
    def __init__(self,url):
        super().__init__()
        self.base=self.source=url
        self.items={}
    def handle_starttag(self,tag,attrs):
        a={k:v or '' for k,v in attrs}
        if tag=='base': self.base=urljoin(self.source,a.get('href',''))
        def add(s,kind='Image'):
            if not s or s.startswith(('data:','blob:','#')):return
            url=urldefrag(urljoin(self.base,s.strip()))[0]
            p=urlsplit(url)
            if p.scheme not in ('http','https') or not p.hostname or p.username is not None or p.path.lower().endswith(('.svg','.ico')):return
            if p.path.lower().endswith(('.mp4','.webm','.mov')):kind='Video'
            name=a.get('alt') or a.get('title') or p.path.split('/')[-1] or p.hostname
            self.items.setdefault(url,dict(title=name,kind=kind,url=url,source=self.source,license='Check source'))
        if tag in ('img','source','video'):
            add(a.get('poster'))
            for k in ('data-src','data-original','src'):
                add(a.get(k),'Video' if tag=='video' or a.get('type','').startswith('video') else 'Image')
            src=a.get('srcset') or a.get('data-srcset','')
            if src and not src.startswith('data:'):add(src.split(',')[-1].strip().split(' ')[0])
        if tag=='meta':
            key=a.get('property') or a.get('name')
            if key in ('og:image','twitter:image','og:video','og:video:url'):add(a.get('content'),'Video' if 'video' in key else 'Image')
        if tag=='a' and urlsplit(a.get('href','')).path.lower().endswith(('.jpg','.jpeg','.png','.webp','.gif','.mp4','.webm','.mov')):
            add(a.get('href'))

def find(q):
    q=q.strip()
    if not q:raise ValueError('Enter search keywords or a public page URL.')
    if q.startswith(('https://','http://')):
        data,url,typ=fetch(q)
        page=Page(url)
        if typ.startswith(('image/','video/')):page.handle_starttag('video' if typ.startswith('video') else 'img',[('src',url)])
        else:page.feed(data.decode('utf8','replace'))
        return list(page.items.values())[:200]
    data,_,_=fetch('https://api.openverse.org/v1/images/?'+urlencode(dict(q=q,page_size=20)))
    return [dict(title=x.get('title') or 'Untitled',kind='Image',source=x.get('foreign_landing_url') or x['url'],url=x['url'],license=x.get('license','Check source'),thumb=x.get('thumbnail'),creator=x.get('creator'),license_url=x.get('license_url')) for x in json.loads(data)['results']]

def save(item,folder,scene):
    data,url,typ=fetch(item['url'],100)
    ext=None
    for magic,name in [(b'\xff\xd8\xff','jpg'),(b'\x89PNG\r\n\x1a\n','png'),(b'GIF8','gif'),(b'\x1aE\xdf\xa3','webm')]:
        if data.startswith(magic):ext=name
    if data.startswith(b'OggS'):ext='ogv'
    if data[:4]==b'RIFF' and data[8:12]==b'WEBP':ext='webp'
    if data[4:8]==b'ftyp':ext={b'qt  ':'mov',b'avif':'avif',b'avis':'avif'}.get(data[8:12],'mp4')
    if not ext:raise ValueError('No supported media file returned. Try another result.')
    path=pathlib.Path(folder)/('scene-'+uuid.uuid4().hex[:10]+'.'+ext)
    path.write_bytes(data)
    path.with_suffix('.json').write_text(json.dumps(dict(item,scene=scene,file=path.name,resolved=url),indent=2,ensure_ascii=False),encoding='utf8')
    return path.name

def main():
    root=tk.Tk()
    root.title('Storyboard  /  Internet scraper')
    root.geometry('920x570')
    panel=ttk.Frame(root,padding=20);panel.pack(fill='both',expand=True)
    ttk.Label(panel,text='Find scene assets',font=('Segoe UI',20,'bold')).pack(anchor='w')
    ttk.Label(panel,text='Search Openverse for images or paste a public webpage URL to extract images and video links.').pack(anchor='w',pady=6)
    row=ttk.Frame(panel);row.pack(fill='x')
    query=ttk.Entry(row,font=('Segoe UI',12));query.pack(side='left',fill='x',expand=True)
    status=tk.StringVar(value='Check usage rights on the source page before publishing.')
    items=[];busy=False
    def run(job,done):
        nonlocal busy
        if busy:return
        busy=True;status.set('Working…')
        def finish(result,error):
            nonlocal busy
            busy=False
            if error:status.set(error)
            else:done(result)
        def worker():
            try:r=job()
            except Exception as e:root.after(0,finish,None,str(e))
            else:root.after(0,finish,r,None)
        threading.Thread(target=worker,daemon=True).start()
    def show(results):
        items[:]=results
        for i,x in enumerate(results):tree.insert('', 'end',iid=str(i),values=(x['kind'],x['title'],x['license'],urlsplit(x['url']).hostname))
        status.set(f'{len(items)} results. Select a row to preview or save.' if items else 'No media found. Try keywords or a page with static media links.')
    def search(*args):
        if busy:return
        q=query.get();items.clear();tree.delete(*tree.get_children())
        run(lambda:find(q),show)
    ttk.Button(row,text='Search',command=search).pack(side='right',padx=5)
    query.bind('<Return>',search);query.focus()
    box=ttk.Frame(panel);box.pack(fill='both',expand=True,pady=12)
    cols=('Type','Title','License','Host')
    tree=ttk.Treeview(box,columns=cols,show='headings',selectmode='browse')
    for col,width in zip(cols,[70,370,115,200]):tree.heading(col,text=col);tree.column(col,width=width)
    bar=ttk.Scrollbar(box,command=tree.yview);bar.pack(side='right',fill='y');tree.configure(yscrollcommand=bar.set);tree.pack(fill='both',expand=True)
    ttk.Label(panel,text='Script range or scene note to save with the file (optional)').pack(anchor='w')
    note=ttk.Entry(panel);note.pack(fill='x',pady=5)
    actions=ttk.Frame(panel);actions.pack(fill='x',pady=5)
    def act(key):
        if busy:return
        if not tree.selection():status.set('Select a result first.');return
        x=items[int(tree.selection()[0])]
        if key=='save':
            folder=filedialog.askdirectory()
            scene=note.get()
            if folder:run(lambda:save(x,folder,scene),lambda n:status.set('Saved '+n+' and its source information (.json).'))
        else:run(lambda:public(x[key]),webbrowser.open)
    for label,key in [('Preview in browser','url'),('Open source','source'),('Save media + source info','save')]:
        ttk.Button(actions,text=label,command=lambda k=key:act(k)).pack(side='left',padx=3)
    tree.bind('<Double-1>',lambda e:act('url'))
    ttk.Label(panel,textvariable=status,wraplength=820).pack(anchor='w',pady=5)
    root.mainloop()
if __name__=='__main__':main()

