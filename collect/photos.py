"""Download the photos listed in collect/chosen.json ([{"id": "real-x.jpg", "image": url}]) into photos/, 900px JPEGs."""
import json, io, os, time, requests
from PIL import Image
S = requests.Session(); S.headers.update({"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36", "Referer": "https://www.google.com/"})
ok = fail = 0; bad = []
for c in json.load(open("collect/chosen.json")):
    p = os.path.join("photos", c["id"])
    if os.path.exists(p): continue
    try:
        r = S.get(c["image"], timeout=30); r.raise_for_status()
        im = Image.open(io.BytesIO(r.content)).convert("RGB"); im.thumbnail((900, 900))
        im.save(p, "JPEG", quality=80, optimize=True, progressive=True); ok += 1
    except Exception as e:
        fail += 1; bad.append(c["id"] + " " + str(e)[:80])
    time.sleep(0.3)
open("collect/photos-log.txt", "w").write(f"ok {ok} fail {fail}\n" + "\n".join(bad) + "\n")
print(ok, fail)
