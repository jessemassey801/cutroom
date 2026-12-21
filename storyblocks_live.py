# Storyblocks search
import hashlib, hmac, json, os, threading, time
from collections import OrderedDict
from urllib.parse import urlencode, urlsplit
from urllib.request import urlopen
from urllib.error import HTTPError

_lock = threading.Lock()
_keys = (os.getenv('STORYBLOCKS_API_KEY'), os.getenv('STORYBLOCKS_API_SECRET'))
_choices = OrderedDict()
_user = hashlib.sha256(os.path.expanduser('~').encode()).hexdigest()[:24]


def _fetch(keys, project, query, page):
    public, private = keys
    path = '/api/v2/videos/search'
    expires = str(int(time.time()) + 120)
    signature = hmac.new((private + expires).encode(), path.encode(), hashlib.sha256).hexdigest()
    params = urlencode(dict(APIKEY=public, EXPIRES=expires, HMAC=signature,
                            project_id=project, user_id=_user, keywords=query,
                            content_type='footage', page=page, results_per_page=5))
    try:
        with urlopen('https://api.storyblocks.com' + path + '?' + params, timeout=15) as res:
            data = json.load(res)
        if not isinstance(data.get('results'), list):
            raise ValueError()
        return data
    except HTTPError as err:
        if err.code in (401, 403):
            raise ValueError('Check your Storyblocks API keys and video search permissions.') from None
        if err.code == 429:
            raise ValueError('Storyblocks search limit reached. Try again later.') from None
        raise ValueError('Storyblocks could not complete this search. Try different keywords or retry later.') from None
    except Exception:
        raise ValueError('Could not load Storyblocks results. Check your connection and retry.') from None


def _media(url):
    if isinstance(url, str) and url.startswith('https://'):
        host = urlsplit(url).hostname or ''
        if host.endswith(('.cloudfront.net', '.storyblocks.com', '.videoblocks.com', '.amazonaws.com')):
            return url
    return ''


def action(op, d):
    global _keys
    with _lock:
        if op == 'stock-disconnect':
            _keys = (None, None)
            _choices.clear()
        if op in ('stock-status', 'stock-disconnect'):
            return dict(connected=all(_keys))
        previous = _keys
    connect = op == 'stock-connect'
    keys = (d['public'].strip(), d['private'].strip()) if connect else previous
    if not all(keys):
        raise ValueError('Connect both Storyblocks API keys first.')
    project = str(d['id'])
    query = d['query'].strip()[:400]
    page = int(d.get('page', 1))
    if not query or not 1 <= page <= 2000:
        raise ValueError('Enter search keywords and a valid page.')
    data = _fetch(keys, project, query, page)
    items = []
    for row in data['results'][:5]:
        previews = row.get('preview_urls') or {}
        preview = next((u for k in ('_480p','_360p','_720p','_180p')
                        if (u := _media(previews.get(k)))), '')
        items.append(dict(id=str(row['id']), title=row['title'], thumb=_media(row.get('thumbnail_url')),
                          duration=row.get('duration'), preview=preview, live=True))
    with _lock:
        if previous is not _keys:
            raise ValueError('Connection changed. Search again.')
        if connect:
            _keys = keys
            _choices.clear()
        for item in items:
            k = (project, query, page, item['id'])
            _choices[k] = dict(id=item['id'], title=item['title'], query=query, page=page, live=True)
            _choices.move_to_end(k)
        while len(_choices) > 500:
            _choices.popitem(last=False)
    return dict(items=items, total=int(data['total_results']))


def selection(project, choice):
    key = (str(project), choice['query'], choice['page'], choice['id'])
    with _lock:
        if key not in _choices:
            raise ValueError('Search again to refresh this clip.')
        return _choices[key].copy()
