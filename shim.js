/* Standalone runtime for the Dinner Planner.
   When the page is not inside Claude, this provides the same small interfaces the app expects
   (user, db, assets, tts, sample) using this phone's own storage and your Anthropic API key. */
(function () {
  'use strict';
  if (window.claude && typeof window.claude.use === 'function') return;

  var P = 'dinner-v1:';
  var API = 'https://api.anthropic.com/v1/messages';
  var DEFAULT_MODEL = 'claude-haiku-5-5';

  function lsGet(k) { try { var v = localStorage.getItem(P + k); return v === null ? null : JSON.parse(v); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(P + k, JSON.stringify(v)); return true; } catch (e) { return false; } }

  // ---------- settings ----------
  var settings = {
    getKey: function () { return (lsGet('key') || '').trim(); },
    setKey: function (k) { lsSet('key', String(k || '').trim()); },
    getModel: function () { return (lsGet('model') || '').trim() || DEFAULT_MODEL; },
    setModel: function (m) { lsSet('model', String(m || '').trim()); },
    defaultModel: DEFAULT_MODEL,
    getAutoPhotos: function () { var v = lsGet('autophotos'); return v === null ? true : !!v; },
    setAutoPhotos: function (b) { lsSet('autophotos', !!b); }
  };

  // ---------- documents (a tiny stand-in for the shared database) ----------
  var docs = {}, listeners = [], ready = null;
  function persist() { lsSet('docs', docs); }
  function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
  function snapDoc(path) { var d = docs[path]; return { exists: d !== undefined, data: function () { return clone(d); }, id: path.split('/').pop(), metadata: { fromCache: false } }; }
  function snapCol(path) {
    var pre = path + '/', out = [];
    Object.keys(docs).forEach(function (k) { if (k.indexOf(pre) === 0 && k.slice(pre.length).indexOf('/') < 0) out.push({ id: k.slice(pre.length), data: function () { return clone(docs[k]); } }); });
    return { docs: out, metadata: { fromCache: false } };
  }
  function notify(path) {
    listeners.slice().forEach(function (l) {
      if (l.kind === 'doc' && l.path === path) l.cb(snapDoc(path));
      if (l.kind === 'col') { var pre = l.path + '/'; if (path.indexOf(pre) === 0 && path.slice(pre.length).indexOf('/') < 0) l.cb(snapCol(l.path)); }
    });
  }
  function docRef(path) {
    return {
      set: function (data) { docs[path] = clone(data); persist(); notify(path); return Promise.resolve(); },
      get: function () { return Promise.resolve(snapDoc(path)); },
      onSnapshot: function (cb) { var l = { kind: 'doc', path: path, cb: cb }; listeners.push(l); setTimeout(function () { cb(snapDoc(path)); }, 0); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; },
      collection: function (name) { return colRef(path + '/' + name); }
    };
  }
  function colRef(path) {
    return {
      doc: function (id) { return docRef(path + '/' + id); },
      onSnapshot: function (cb) { var l = { kind: 'col', path: path, cb: cb }; listeners.push(l); setTimeout(function () { cb(snapCol(path)); }, 0); return function () { listeners = listeners.filter(function (x) { return x !== l; }); }; }
    };
  }
  var db = { doc: docRef, collection: colRef };

  // ---------- photo storage (IndexedDB) ----------
  var idb = null, blobUrls = {};
  function openIdb() {
    return new Promise(function (resolve) {
      try {
        var rq = indexedDB.open('dinner-photos', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('b'); };
        rq.onsuccess = function () { idb = rq.result; resolve(); };
        rq.onerror = function () { resolve(); };
      } catch (e) { resolve(); }
    });
  }
  function idbDo(mode, fn) {
    return new Promise(function (resolve, reject) {
      if (!idb) { reject(new Error('no storage')); return; }
      var tx = idb.transaction('b', mode), st = tx.objectStore('b'), rq = fn(st);
      tx.oncomplete = function () { resolve(rq && rq.result); };
      tx.onerror = function () { reject(tx.error); };
    });
  }
  function loadAllBlobs() {
    if (!idb) return Promise.resolve();
    return new Promise(function (resolve) {
      var tx = idb.transaction('b', 'readonly'), st = tx.objectStore('b'), rq = st.openCursor();
      rq.onsuccess = function () { var c = rq.result; if (c) { blobUrls[c.key] = URL.createObjectURL(c.value); c.continue(); } };
      tx.oncomplete = function () { resolve(); }; tx.onerror = function () { resolve(); };
    });
  }
  var assets = {
    upload: async function (blob) {
      var id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await idbDo('readwrite', function (st) { return st.put(blob, id); });
      blobUrls[id] = URL.createObjectURL(blob);
      return { id: id, url: blobUrls[id], sizeBytes: blob.size, contentType: blob.type };
    },
    delete: async function (id) {
      if (blobUrls[id]) { URL.revokeObjectURL(blobUrls[id]); delete blobUrls[id]; }
      try { await idbDo('readwrite', function (st) { return st.delete(id); }); } catch (e) { /* ignore */ }
    },
    list: async function () { return { assets: Object.keys(blobUrls).map(function (k) { return { id: k, url: blobUrls[k] }; }), usage: {} }; }
  };
  // Where a photo id points: bundled photos are plain file names, uploaded ones live in IndexedDB.
  window.dinnerPhotoSrc = function (id) {
    if (!id) return null;
    if (/^[A-Za-z0-9_-]+\.jpg$/.test(id)) return 'photos/' + id;
    return blobUrls[id] || null;
  };

  // ---------- first run: bring in the saved recipes ----------
  async function init() {
    var saved = lsGet('docs');
    if (saved && typeof saved === 'object') docs = saved;
    else {
      try {
        var r = await fetch('seed.json', { cache: 'no-store' });
        if (r.ok) { var seed = await r.json(); docs = seed.docs || {}; persist(); }
      } catch (e) { /* start empty */ }
    }
    await mergeLibrary();
    await openIdb();
    await loadAllBlobs();
  }

  // The recipe library ships with the app. New recipes are added once per library version;
  // ratings, history and your own photos are never touched.
  var LIB_VERSION = 5;
  async function mergeLibrary() {
    try {
      if ((lsGet('libv') || 0) >= LIB_VERSION) return;
      var r = await fetch('library.json', { cache: 'no-store' });
      if (!r.ok) return;
      var lib = await r.json(), base = 'data/users/local/profile/meals/';
      (lib.recipes || []).forEach(function (e) {
        var path = base + e.slug, d = docs[path];
        if (e.remove) {
          // Taken out of the library (e.g. needs an air fryer). Kept if you've already planned, cooked or rated it.
          if (d && d.library && !d.timesPlanned && !(d.cooked || []).length && !d.rating && !d.stars) delete docs[path];
          return;
        }
        if (!d) {
          if (!e.recipe) return;
          docs[path] = Object.assign({ rating: null, stars: null, cooked: [], timesPlanned: 0, library: true }, e.recipe, e.photo ? { photo: e.photo } : {});
          return;
        }
        if (e.real && e.recipe) {
          // A real published recipe for a dish you already have: new method and amounts, your name, ratings and history kept.
          ['ingredients', 'steps', 'time', 'serves', 'source'].forEach(function (f) { if (e.recipe[f]) d[f] = e.recipe[f]; });
          if (!d.blurb && e.recipe.blurb) d.blurb = e.recipe.blurb;
          if (!d.tags && e.recipe.tags) d.tags = e.recipe.tags;
        }
        if (e.photo && (!d.photo || d.photoBorrowed || /\.jpg$/.test(d.photo))) {
          d.photo = e.photo; delete d.photoBorrowed;
        }
      });
      persist();
      lsSet('libv', LIB_VERSION);
    } catch (e) { /* try again next time */ }
  }

  // ---------- read aloud ----------
  var tts = null;
  if ('speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function') {
    var stopped = false;
    tts = {
      speak: function (lines) {
        var list = (Array.isArray(lines) ? lines : [lines]).map(function (l) { return typeof l === 'string' ? l : l.text; });
        speechSynthesis.cancel(); stopped = false;
        return new Promise(function (resolve, reject) {
          var i = 0;
          function next() {
            if (stopped) { reject({ code: 'viewer_stopped' }); return; }
            if (i >= list.length) { resolve(); return; }
            var u = new SpeechSynthesisUtterance(list[i++]);
            u.lang = 'en-GB'; u.rate = 1.05;
            u.onend = next; u.onerror = function () { stopped ? reject({ code: 'viewer_stopped' }) : resolve(); };
            speechSynthesis.speak(u);
          }
          next();
        });
      },
      stop: function () { stopped = true; speechSynthesis.cancel(); }
    };
  }

  // ---------- Anthropic API ----------
  function headers() {
    return { 'content-type': 'application/json', 'x-api-key': settings.getKey(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  }
  async function request(body, signal) {
    if (!settings.getKey()) throw { code: 'no_key' };
    var r;
    try { r = await fetch(API, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: signal }); }
    catch (e) { throw (e && e.name === 'AbortError') ? { code: 'cancelled' } : { code: 'network', message: String(e && e.message || e) }; }
    if (!r.ok) {
      var t = ''; try { t = await r.text(); } catch (e) { /* ignore */ }
      var code = r.status === 401 || r.status === 403 ? 'bad_key' : r.status === 429 ? 'rate_limited' : (r.status === 400 && /credit|balance/i.test(t)) ? 'no_credit' : 'api_error';
      throw { code: code, status: r.status, message: t.slice(0, 400) };
    }
    return r;
  }
  function parseJson(text) {
    var s = String(text || '').replace(/```(?:json)?/gi, '');
    var a = s.indexOf('{');
    if (a < 0) throw { code: 'bad_json' };
    // Take the first complete top-level object, ignoring anything after it.
    var depth = 0, inStr = false, esc = false, end = -1;
    for (var i = a; i < s.length; i++) {
      var ch = s[i];
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true; else if (ch === '{') depth++; else if (ch === '}') { depth--; if (!depth) { end = i; break; } }
    }
    var chunk = end > 0 ? s.slice(a, end + 1) : s.slice(a, s.lastIndexOf('}') + 1);
    try { return JSON.parse(chunk); } catch (e) {
      try { return JSON.parse(chunk.replace(/,\s*([}\]])/g, '$1')); } catch (e2) {
        try { localStorage.setItem('dinner-v1:lastBadReply', String(text).slice(0, 4000)); } catch (e3) { /* ignore */ }
        throw { code: 'bad_json' };
      }
    }
  }
  async function streamText(body, signal, onText) {
    body.stream = true;
    var r = await request(body, signal);
    var reader = r.body.getReader(), dec = new TextDecoder(), buf = '', text = '', stop = '';
    try {
      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        var parts = buf.split('\n\n'); buf = parts.pop();
        for (var i = 0; i < parts.length; i++) {
          var line = parts[i].split('\n').filter(function (l) { return l.indexOf('data:') === 0; })[0];
          if (!line) continue;
          var ev; try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
          if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
            text += ev.delta.text; if (onText) onText({ text: text, delta: ev.delta.text });
          } else if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason) stop = ev.delta.stop_reason;
          else if (ev.type === 'error') throw { code: (ev.error && ev.error.type === 'overloaded_error') ? 'rate_limited' : 'api_error', message: JSON.stringify(ev.error || ev) };
        }
      }
    } catch (e) {
      if (e && e.name === 'AbortError') throw { code: 'cancelled' };
      throw e;
    }
    if (stop === 'max_tokens') throw { code: 'too_long', text: text };
    return text;
  }
  var sample = {
    json: async function (prompt, opts) {
      opts = opts || {};
      var text = await streamText({ model: settings.getModel(), max_tokens: 16000, messages: [{ role: 'user', content: prompt }] }, opts.signal, opts.onText);
      return parseJson(text);
    }
  };

  // ---------- inventing on the Supabase server (keeps going when the app is closed) ----------
  var server = {
    cfg: function () { var c = window.DINNER_CONFIG || {}; return c.inventServer && c.supabaseUrl && c.supabaseKey ? c : null; },
    ready: function () { return !!(server.cfg() && settings.getKey()); },
    headers: function (c) { return { apikey: c.supabaseKey, Authorization: 'Bearer ' + c.supabaseKey, 'content-type': 'application/json' }; },
    start: async function (prompt, subscription, notify) {
      var c = server.cfg(); if (!c) throw { code: 'no_server' };
      var r = await fetch(c.supabaseUrl.replace(/\/$/, '') + '/functions/v1/invent', { method: 'POST', headers: server.headers(c),
        body: JSON.stringify({ key: settings.getKey(), model: settings.getModel(), prompt: prompt, subscription: subscription || null, notify: notify }) });
      if (!r.ok) throw { code: 'no_server', status: r.status };
      var j = await r.json(); if (!j || !j.id) throw { code: 'no_server' };
      return j;
    },
    check: async function (id) {
      var c = server.cfg(); if (!c) throw { code: 'no_server' };
      var r = await fetch(c.supabaseUrl.replace(/\/$/, '') + '/rest/v1/jobs?select=status,text,error,stop&id=eq.' + encodeURIComponent(id), { headers: server.headers(c), cache: 'no-store' });
      if (!r.ok) throw { code: 'no_server' };
      var rows = await r.json(); return rows && rows[0] ? rows[0] : null;
    }
  };

  // ---------- finding a photo for a dish ----------
  function toJpeg(blob, max, q) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob), img = new Image();
      img.onload = function () {
        var r = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * r)); c.height = Math.max(1, Math.round(img.height * r));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('encode')); }, 'image/jpeg', q);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1]); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsDataURL(blob);
    });
  }
  function lastText(content) {
    var out = '';
    (content || []).forEach(function (b) { if (b && b.type === 'text' && b.text) out = b.text; });
    return out;
  }
  async function candidateUrl(name, tags, tried, signal) {
    var prompt = 'Find ONE free-to-use Unsplash photo (not Unsplash+) that clearly shows this finished dish: "' + name + '"' +
      (tags && tags.length ? ' (' + tags.join(', ') + ')' : '') + '.\n' +
      'It must look like the cooked dish served on a plate, in a bowl or in its pan. No raw ingredients, packaging, menus, drinks or close-ups of people. If an exact dish match does not exist, pick the closest similar cooked dish.\n' +
      'Search unsplash.com, open the photo page, and read the direct image address from it (it starts with https://images.unsplash.com/photo-).\n' +
      (tried.length ? 'Do not use any of these photos: ' + tried.join(' ') + '\n' : '') +
      'Reply with only JSON: {"url":"https://images.unsplash.com/photo-..."} or {"url":null}.';
    var r = await request({
      model: settings.getModel(), max_tokens: 2000,
      tools: [
        { type: 'web_search_20250305', name: 'web_search', max_uses: 3, allowed_domains: ['unsplash.com'] },
        { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: 2, allowed_domains: ['unsplash.com'] }
      ],
      messages: [{ role: 'user', content: prompt }]
    }, signal);
    var data = await r.json();
    var out = parseJson(lastText(data.content));
    var m = typeof out.url === 'string' && out.url.match(/^https:\/\/images\.unsplash\.com\/photo-[A-Za-z0-9_-]+/);
    return m ? m[0] : null;
  }
  async function matches(name, jpeg, signal) {
    var small = await toJpeg(jpeg, 512, 0.7), b64 = await blobToBase64(small);
    var r = await request({
      model: settings.getModel(), max_tokens: 200,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } },
        { type: 'text', text: 'Is this a good illustration of the dish "' + name + '"? It should show a cooked dish that a reasonable person would accept as that dish (or very close to it). Reject raw ingredients, a different type of dish, or anything that is not food. Reply with only JSON: {"match":true} or {"match":false}.' }
      ] }]
    }, signal);
    var data = await r.json();
    return parseJson(lastText(data.content)).match === true;
  }
  // Resolves to a JPEG Blob, or null when nothing suitable turned up.
  async function findPhoto(name, tags, signal) {
    var tried = [];
    for (var attempt = 0; attempt < 3; attempt++) {
      var base = await candidateUrl(name, tags, tried, signal);
      if (!base) return null;
      tried.push(base);
      try {
        var res = await fetch(base + '?w=900&q=75&fm=jpg&fit=crop', { signal: signal });
        if (!res.ok) continue;
        var jpeg = await toJpeg(await res.blob(), 900, 0.82);
        if (await matches(name, jpeg, signal)) return jpeg;
      } catch (e) {
        if (e && (e.code === 'cancelled' || e.name === 'AbortError')) throw e;
        if (e && (e.code === 'bad_key' || e.code === 'no_credit' || e.code === 'rate_limited')) throw e;
        /* this candidate failed to download or decode; try another */
      }
    }
    return null;
  }

  window.dinner = { settings: settings, findPhoto: findPhoto, server: server, parseJson: parseJson, standalone: true, libVersion: function () { return lsGet('libv'); } };

  var table = { sample: sample, db: db, tts: tts, assets: assets, user: { id: async function () { return 'local'; } } };
  window.claude = {
    use: async function (name) {
      if (!ready) ready = init();
      await ready;
      return table[name] || null;
    }
  };
})();
