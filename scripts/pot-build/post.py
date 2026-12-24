import sys, json, re, glob
css = open(glob.glob(sys.argv[1] + '/node_modules/jsdom/lib/jsdom/browser/default-stylesheet.css')[0]).read()
p = '/home/claude/potbuild/pot-server.mjs'
s = open(p).read()
pat = re.compile(r'[A-Za-z_$][\w$]*\.readFileSync\([A-Za-z_$][\w$]*\.resolve\(__dirname,"\.\./\.\./\.\./browser/default-stylesheet\.css"\),\{encoding:"utf-8"\}\)')
s, n = pat.subn(lambda m: json.dumps(css), s)
assert n == 1
s = s.replace('const require = __ytpCR(import.meta.url);', 'const require = __ytpCR(import.meta.url);\nconst __filename = new URL(import.meta.url).pathname, __dirname = __filename.replace(/\\/[^/]*$/, "");', 1)
# jsdom's synchronous XMLHttpRequest (a worker file of its own) is never used here
s, n2 = re.subn(r'[A-Za-z_$][\w$]*\.resolve\("\./xhr-sync-worker\.js"\)', '"/nonexistent/xhr-sync-worker.js"', s)
assert n2 == 1
open(p, 'w').write(s)
print('post ok', len(s))
