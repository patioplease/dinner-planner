"""Fetch real recipes (schema.org JSON-LD) from listing pages in sources.txt -> candidates.jsonl.
Runs on GitHub Actions. Only stdlib + requests."""
import json, re, sys, time, html
from urllib.parse import urljoin, urlparse
import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept-Language": "en-GB,en;q=0.9", "Accept": "text/html,application/xhtml+xml"}
S = requests.Session(); S.headers.update(UA)
RECIPE_PATH = re.compile(r"/recipes?/(?!collection|category|course|occasions|search|tag)[a-z0-9][a-z0-9-]{6,}/?$|/food/recipes/[a-z0-9_]+$|recipetineats\.com/[a-z0-9-]{8,}/?$")
MAX_PER_SOURCE = int(sys.argv[1]) if len(sys.argv) > 1 else 60

def get(u):
    for i in range(3):
        try:
            r = S.get(u, timeout=25)
            if r.status_code == 200: return r.text
            if r.status_code in (403, 404, 410): return None
        except Exception: pass
        time.sleep(2 + i * 3)
    return None

def links(page_url, text):
    out = []
    for m in re.finditer(r'href="([^"#?]+)"', text):
        u = urljoin(page_url, html.unescape(m.group(1)))
        if urlparse(u).netloc != urlparse(page_url).netloc: continue
        if RECIPE_PATH.search(urlparse(u).path if "recipetineats" not in u else u) and u not in out: out.append(u)
    return out

def find_recipe(obj):
    if isinstance(obj, list):
        for o in obj:
            r = find_recipe(o)
            if r: return r
    elif isinstance(obj, dict):
        t = obj.get("@type")
        if t == "Recipe" or (isinstance(t, list) and "Recipe" in t): return obj
        for k in ("@graph", "mainEntity", "itemListElement"):
            if k in obj:
                r = find_recipe(obj[k])
                if r: return r
    return None

def flat_steps(ins):
    out = []
    if isinstance(ins, str): return [s.strip() for s in re.split(r"\n+", html.unescape(re.sub("<[^>]+>", " ", ins))) if s.strip()]
    for s in ins or []:
        if isinstance(s, str): out.append(s)
        elif isinstance(s, dict):
            if s.get("@type") == "HowToSection": out += flat_steps(s.get("itemListElement"))
            elif s.get("text"): out.append(s["text"])
    return [html.unescape(re.sub("<[^>]+>", "", x)).strip() for x in out if x and x.strip()]

def img(v):
    if isinstance(v, list): v = v[-1] if v and isinstance(v[-1], str) else (v[0] if v else None)
    if isinstance(v, dict): v = v.get("url")
    return v

def parse(u, text):
    for m in re.finditer(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', text, re.S):
        try: data = json.loads(m.group(1).strip())
        except Exception: continue
        r = find_recipe(data)
        if not r: continue
        rating = r.get("aggregateRating") or {}
        a = r.get("author"); a = a[0] if isinstance(a, list) and a else a
        return {"url": u, "name": html.unescape(r.get("name", "")).strip(), "author": (a or {}).get("name") if isinstance(a, dict) else a,
                "site": urlparse(u).netloc.replace("www.", ""), "description": html.unescape(re.sub("<[^>]+>", "", r.get("description") or ""))[:300],
                "yield": r.get("recipeYield"), "totalTime": r.get("totalTime"), "prepTime": r.get("prepTime"), "cookTime": r.get("cookTime"),
                "category": r.get("recipeCategory"), "cuisine": r.get("recipeCuisine"), "keywords": r.get("keywords"),
                "rating": rating.get("ratingValue"), "votes": rating.get("ratingCount") or rating.get("reviewCount"),
                "ingredients": [html.unescape(x).strip() for x in r.get("recipeIngredient") or []],
                "steps": flat_steps(r.get("recipeInstructions")), "image": img(r.get("image"))}
    return None

def search_mode():
    out = open("collect/search.jsonl", "w"); log = []
    for line in open("collect/search.txt"):
        if "|" not in line: continue
        slug, q = line.strip().split("|", 1); hit = None
        for su in ("https://www.bbcgoodfood.com/search?q=" + requests.utils.quote(q),
                   "https://www.recipetineats.com/?s=" + requests.utils.quote(q)):
            t = get(su)
            if not t: continue
            for u in links(su, t)[:3]:
                pt = get(u); time.sleep(0.4)
                r = parse(u, pt) if pt else None
                if r and r["ingredients"] and r["steps"]:
                    r["for_slug"] = slug; r["query"] = q; out.write(json.dumps(r, ensure_ascii=False) + "\n"); out.flush(); hit = hit or r["name"]
            if hit: break
        log.append(f"{slug} | {q} -> {hit}"); print(log[-1], flush=True)
    open("collect/search-log.txt", "w").write("\n".join(log) + "\n")

def main():
    import os
    if os.path.exists("collect/search.txt") and not os.path.exists("collect/search.jsonl"): return search_mode()
    if os.path.exists("collect/candidates.jsonl"): return
    srcs = [l.strip() for l in open("collect/sources.txt") if l.strip() and not l.startswith("#")]
    seen, out, log = set(), open("collect/candidates.jsonl", "w"), []
    for s in srcs:
        t = get(s)
        if not t: log.append(f"FAIL listing {s}"); continue
        ls = links(s, t)[:MAX_PER_SOURCE]; got = 0
        for u in ls:
            if u in seen: continue
            seen.add(u); pt = get(u); time.sleep(0.4)
            r = parse(u, pt) if pt else None
            if r and r["ingredients"] and r["steps"]:
                out.write(json.dumps(r, ensure_ascii=False) + "\n"); out.flush(); got += 1
        log.append(f"{got:3d}/{len(ls):3d} {s}")
        print(log[-1], flush=True)
    open("collect/log.txt", "w").write("\n".join(log) + "\n")

if __name__ == "__main__": main()
