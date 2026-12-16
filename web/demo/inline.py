import re,sys
d=sys.argv[1]
js=open(f"{d}/demo.js",encoding="utf8").read().replace("</script","<\\/script")
css=open(f"{d}/demo.css",encoding="utf8").read()
html=f'''<!doctype html>
<html lang="pt-PT">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Sift (demo)</title>
<style>{css}</style>
</head>
<body>
<div id="root"></div>
<script>{js}</script>
</body>
</html>
'''
open(f"{d}/sift-demo.html","w",encoding="utf8").write(html)
