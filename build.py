#!/usr/bin/env python3
"""Rebuild dist/ from the live files: one self-contained HTML file and a zip of the site.
Run after every change:  python3 build.py"""
import base64, hashlib, json, mimetypes, os, re, zipfile

here = os.path.dirname(os.path.abspath(__file__))
os.chdir(here)
read = lambda p: open(p, encoding='utf-8').read()
def data_uri(p):
    mime = mimetypes.guess_type(p)[0] or 'application/octet-stream'
    return 'data:%s;base64,%s' % (mime, base64.b64encode(open(p, 'rb').read()).decode())

html = read('index.html')
icon = data_uri('icon-180.png')
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
html = html.replace('href="icon-180.png"', 'href="%s"' % icon)
html = re.sub(r'<link rel="stylesheet" href="([^"]+)">',
              lambda m: '<style>\n%s\n</style>' % read(m.group(1)), html)
# Pictures used by the home-screen guide, embedded so the single file needs nothing else.
imgs = {f: data_uri('a2hs/img/' + f) for f in sorted(os.listdir('a2hs/img'))}
imgs['icon-180.png'] = icon
first = [True]
def inline(m):
    pre = ''
    if first[0]:
        first[0] = False
        pre = '<script>window.A2HS_IMG = %s;</script>\n' % json.dumps(imgs)
    return pre + '<script>\n%s\n</script>' % read(m.group(1)).replace('</script', '<\\/script')
html = re.sub(r'<script src="([^"]+)"></script>', inline, html)
assert 'src="' not in html.split('<body>')[0] and '<script src=' not in html and 'rel="stylesheet"' not in html

os.makedirs('dist', exist_ok=True)
open('dist/infinite-slide.html', 'w', encoding='utf-8').write(html)

site = ['index.html', 'shader.js', 'audio.js', 'main.js', 'sw.js', 'manifest.webmanifest',
        'icon-180.png', 'icon-512.png', 'README.md']
for d, _, fs in os.walk('a2hs'):
    site += [os.path.join(d, f) for f in sorted(fs) if f != '.DS_Store']
# The offline copy's version comes from what is in the files, so any change replaces the whole set.
digest = hashlib.sha256()
for f in site:
    if f not in ('sw.js', 'README.md'):
        digest.update(open(f, 'rb').read())
sw = read('sw.js')
stamped = re.sub(r"const CACHE = '[^']*'", "const CACHE = 'infinite-slide-%s'" % digest.hexdigest()[:10], sw)
if stamped != sw:
    open('sw.js', 'w', encoding='utf-8').write(stamped)
# Fixed dates and permissions inside the zip, so a rebuild with no source change gives the
# same file byte for byte and git shows nothing to commit.
with zipfile.ZipFile('dist/infinite-slide-site.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in site:
        info = zipfile.ZipInfo(f.replace(os.sep, '/'), date_time=(2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        z.writestr(info, open(f, 'rb').read())
print('built dist/infinite-slide.html (%d KB) and dist/infinite-slide-site.zip (%d files)'
      % (len(html) // 1024, len(site)))
