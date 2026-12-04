// ══════════════════════════════════════════
// db.js — Supabase client + all DB operations
// Include in every page: <script src="db.js"></script>
// ══════════════════════════════════════════

const SUPA_URL = 'https://gsejqwqoreufotqeuzdf.supabase.co';
const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdzZWpxd3FvcmV1Zm90cWV1emRmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU4MjkzOTcsImV4cCI6MjA5MTQwNTM5N30.HEUNqkCxdOIZDg04P4OZnOuw2QswajJPB4MDTpTjbwQ';
// Write secret — admin pages set window.JUDO_WRITE_SECRET *before* loading db.js.
// The viewer page does NOT set it, so it can only read.
const WRITE_SECRET = (typeof window!=='undefined' && window.JUDO_WRITE_SECRET) || null;

// ── HTTP helper ──
async function supa(method, path, body) {
  const prefer = method === 'POST' ? 'return=representation' : 
                 method === 'PATCH' ? 'return=minimal' : 'return=representation';
  const headers = {
    'apikey': SUPA_KEY,
    'Authorization': `Bearer ${SUPA_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': prefer,
  };
  // Attach the write secret for anything that changes data
  if (method !== 'GET' && WRITE_SECRET) headers['x-write-secret'] = WRITE_SECRET;
  const res = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.text();
    console.error(`Supabase ${method} ${path}: ${res.status}`, err);
    throw new Error(`Supabase ${method} ${path}: ${res.status} ${err}`);
  }
  if(method==='PATCH'||method==='DELETE') return true;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const DB = {

  // ── COMPETITIONS ──
  async getCompetitions() {
    return supa('GET', 'competitions?select=*&order=created_at.desc');
  },
  async createCompetition(data) {
    const rows = await supa('POST', 'competitions', data);
    return rows?.[0];
  },
  async updateCompetition(id, data) {
    return supa('PATCH', `competitions?id=eq.${id}`, data);
  },
  async deleteCompetition(id) {
    return supa('DELETE', `competitions?id=eq.${id}`);
  },

  // ── CATEGORIES ──
  async getCategories(competitionId) {
    return supa('GET', `categories?competition_id=eq.${competitionId}&select=*,competitors(*),matches(*)`);
  },
  async createCategory(data) {
    const rows = await supa('POST', 'categories', data);
    return rows?.[0];
  },
  async updateCategory(id, data) {
    return supa('PATCH', `categories?id=eq.${id}`, data);
  },
  async deleteCategory(id) {
    return supa('DELETE', `categories?id=eq.${id}`);
  },

  // ── COMPETITORS ──
  async getCompetitors(categoryId) {
    return supa('GET', `competitors?category_id=eq.${categoryId}&select=*&order=seed.asc`);
  },
  async upsertCompetitors(competitors) {
    // competitors = array of {category_id, name, club, seed}
    // Remove any fields not in schema
    const clean = competitors.map(c=>({
      category_id: c.category_id,
      name: c.name,
      club: c.club||'',
      seed: c.seed||null,
    }));
    return supa('POST', 'competitors', clean);
  },
  async updateCompetitor(id, data) {
    return supa('PATCH', `competitors?id=eq.${id}`, data);
  },
  async deleteCompetitor(id) {
    return supa('DELETE', `competitors?id=eq.${id}`);
  },

  // ── MATCHES ──
  async getMatches(categoryId) {
    return supa('GET', `matches?category_id=eq.${categoryId}&select=*&order=match_num.asc`);
  },
  async getPendingMatches(categoryId) {
    // Only real pending matches (both players, not BYE)
    return supa('GET', `matches?category_id=eq.${categoryId}&status=eq.pending&blue_id=not.is.null&white_id=not.is.null&win_reason=neq.bye&select=*,blue:blue_id(*),white:white_id(*)&order=order_in_tatami.asc`);
  },
  async getMatchesByTatami(tatamiId) {
    // Exclude BYE matches, only real pending matches with both players
    // win_reason filter: null or not 'bye'
    return supa('GET', `matches?tatami_id=eq.${tatamiId}&status=in.(pending,suspended)&blue_id=not.is.null&white_id=not.is.null&or=(win_reason.is.null,win_reason.neq.bye)&select=*,blue:blue_id(id,name,club),white:white_id(id,name,club),category:category_id(id,name)&order=order_in_tatami.asc,match_num.asc`);
  },
  async upsertMatches(matches) {
    // Use category_id+match_num as unique key for upsert
    return supa('POST', 'matches?on_conflict=category_id,match_num', matches);
  },
  async updateMatch(id, data) {
    return supa('PATCH', `matches?id=eq.${id}`, data);
  },
  // Delete all matches of a category (used when rebuilding a bracket)
  async deleteMatches(categoryId) {
    return supa('DELETE', `matches?category_id=eq.${categoryId}`);
  },
  // Ensure an "offline" category exists for a competition+tatami, return its id.
  async ensureOfflineCategory(competitionId, tatamiId) {
    const cats = await this.getCategories(competitionId);
    const name = '🔌 אופליין מזרן ' + tatamiId;
    let cat = (cats||[]).find(c => c.name === name);
    if (cat) return cat.id;
    const row = await this.createCategory({
      competition_id: competitionId,
      name, method: 'offline', status: 'pending',
      tatami_id: tatamiId,
    });
    return row?.id || row?.[0]?.id;
  },
  // Create a standalone offline match (no wiring, no advancement).
  async createOfflineMatch(categoryId, tatamiId, blueName, whiteName, order) {
    // optional competitors for the names
    let blueId=null, whiteId=null;
    const toMake=[];
    if (blueName)  toMake.push({category_id:categoryId, name:blueName, club:''});
    if (whiteName) toMake.push({category_id:categoryId, name:whiteName, club:''});
    if (toMake.length){
      const made = await this.upsertCompetitors(toMake);
      let idx=0;
      if (blueName){ blueId = made?.[idx]?.id || null; idx++; }
      if (whiteName){ whiteId = made?.[idx]?.id || null; }
    }
    // next match_num for this category
    const existing = await this.getMatches(categoryId) || [];
    const nextNum = existing.reduce((mx,m)=>Math.max(mx, m.match_num||0), 0) + 1;
    const row = {
      category_id: categoryId,
      match_num: nextNum,
      stage: 'אופליין',
      stage_type: 'O',
      tatami_id: tatamiId,
      blue_id: blueId, white_id: whiteId,
      status: 'pending',
      winner_id: null, win_reason: null,
      score: {bI:0,bW:0,bY:0,bS:0,wI:0,wW:0,wY:0,wS:0},
      is_offline: true,
      order_in_tatami: order || 9999,
      susp: null,
      w_to_match: null, w_to_side: null, l_to_match: null, l_to_side: null,
    };
    await supa('POST', 'matches?on_conflict=category_id,match_num', [row]);
    return { blueId, whiteId, match_num: nextNum };
  },
  // Delete a single match by id
  async deleteMatch(id) {
    return supa('DELETE', `matches?id=eq.${id}`);
  },

  // After a match is done, propagate winner/loser to next matches
  async propagateResult(matchId, winnerId, loserId){
    // Get the match with its wiring info
    // Since we store wiring only in the bracket (not DB), we need to
    // update the next match's blue_id or white_id via the bracket logic
    // This is called from referee screens after declareWinner
    // For now: just update status — bracket.html handles wiring when opened
    return true;
  },

  // Update a specific slot (blue or white) in a match
  async setMatchPlayer(matchId, side, playerId){
    const field = side==='blue' ? 'blue_id' : 'white_id';
    return supa('PATCH', `matches?id=eq.${matchId}`, {[field]: playerId});
  },
  async updateMatchesByCategory(categoryId, data) {
    return supa('PATCH', `matches?category_id=eq.${categoryId}`, data);
  },
  // Release any 'live' matches of a category back to 'pending' (goes through supa → carries write secret)
  async releaseLiveMatches(categoryId) {
    return supa('PATCH', `matches?category_id=eq.${categoryId}&status=eq.live`, {status:'pending'});
  },
  async saveBracket(categoryId, matches) {
    // Save via PATCH-by-id, SEQUENTIALLY (one at a time) so a burst of parallel
    // requests can't partially fail and silently drop a match. Callers pass only
    // the matches that actually changed.
    for (const m of matches) {
      const payload = {
        blue_id: m.bC?.dbId || null,
        white_id: m.wC?.dbId || null,
        status: m.status,
        winner_id: m.status === 'done' ? (m.wComp?.dbId || null)
                 : (m.status === 'bye' && m.wComp?.dbId ? m.wComp.dbId : null),
        win_reason: m.status === 'done' ? (m.wr || null)
                  : (m.status === 'bye' ? 'bye' : null),
        score: (m.status === 'done') ? (m.sc || {bI:0,bW:0,bY:0,bS:0,wI:0,wW:0,wY:0,wS:0})
                                     : {bI:0,bW:0,bY:0,bS:0,wI:0,wW:0,wY:0,wS:0},
      };
      try {
        if (m.dbId) {
          await supa('PATCH', `matches?id=eq.${m.dbId}`, payload);
        } else {
          await supa('PATCH', `matches?category_id=eq.${categoryId}&match_num=eq.${m.id}`, payload);
        }
      } catch (e) { console.warn('save match', m.id, e); }
    }
    return true;
  },

  // ── REALTIME ──
  subscribeMatches(tatamiId, callback) {
    // WebSocket subscription via Supabase Realtime
    const ws = new WebSocket(`${SUPA_URL.replace('https','wss')}/realtime/v1/websocket?apikey=${SUPA_KEY}&vsn=1.0.0`);
    let joined = false;
    ws.onopen = () => {
      ws.send(JSON.stringify({
        topic: `realtime:public:matches:tatami_id=eq.${tatamiId}`,
        event: 'phx_join', payload: {}, ref: '1',
      }));
    };
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.event === 'phx_reply' && !joined) { joined = true; return; }
      if (msg.event === 'INSERT' || msg.event === 'UPDATE') {
        callback(msg.payload?.record);
      }
    };
    ws.onerror = err => console.warn('Realtime error:', err);
    return () => ws.close(); // returns unsubscribe fn
  },

  subscribeCompetitors(competitionId, callback) {
    const ws = new WebSocket(`${SUPA_URL.replace('https','wss')}/realtime/v1/websocket?apikey=${SUPA_KEY}&vsn=1.0.0`);
    ws.onopen = () => {
      ws.send(JSON.stringify({
        topic: `realtime:public:competitors`,
        event: 'phx_join', payload: {}, ref: '1',
      }));
    };
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.event === 'UPDATE' || msg.event === 'INSERT') callback(msg.payload?.record);
    };
    return () => ws.close();
  },
};

// ── Active competition helpers ──
// Pages set/get the active competition ID via localStorage
const DB_COMP_KEY = 'judo_active_comp';

function getActiveCompId() {
  return localStorage.getItem(DB_COMP_KEY);
}
function setActiveCompId(id) {
  localStorage.setItem(DB_COMP_KEY, id);
}


// ══════════════════════════════════════════
// MediaStore — IndexedDB storage for large media
// (ambience video/image; localStorage is too small)
// ══════════════════════════════════════════
const MediaStore = {
  _dbp: null,
  _open() {
    if (this._dbp) return this._dbp;
    this._dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open('judo_media', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._dbp;
  },
  async put(key, blob, meta) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put({ blob, meta: meta || {} }, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  },
  async get(key) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readonly');
      const rq = tx.objectStore('files').get(key);
      rq.onsuccess = () => resolve(rq.result || null);
      rq.onerror = () => reject(rq.error);
    });
  },
  async del(key) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  },
};
window.MediaStore = MediaStore;


// ══════════════════════════════════════════
// MediaCloud — ambience video/image + scoring sounds, shared by ALL computers.
// Files live in the media_files table (Supabase), split into ~1MB base64 chunks,
// protected by the same write secret as the rest of the data (read: everyone,
// write: admin/referee pages only). Each computer keeps a local copy in
// IndexedDB, tagged with the upload version, and downloads again only when
// a new file is uploaded. A download that gets cut off (page reload between
// matches) resumes from the chunks it already has.
// ══════════════════════════════════════════
const MediaCloud = {
  CHUNK: 1024 * 1024,                 // raw bytes per chunk
  MAX:   { ambience: 60 * 1024 * 1024, sound: 2 * 1024 * 1024 },
  LEGACY: { ambience: 'ambience' },   // old "this computer only" copies (MediaStore key)
  _inflight: {},

  _headers(write, extra) {
    const h = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, ...(extra || {}) };
    if (write && WRITE_SECRET) h['x-write-secret'] = WRITE_SECRET;
    return h;
  },
  async _req(method, path, body) {
    const write = method !== 'GET';
    const res = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
      method,
      headers: this._headers(write, body ? { 'Content-Type': 'application/json', Prefer: 'return=minimal' } : null),
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      const e = new Error(`media ${method} ${res.status} ${t}`);
      e.status = res.status;
      e.missingTable = res.status === 404 || /media_files|schema cache|does not exist/i.test(t);
      throw e;
    }
    if (method !== 'GET') return true;
    return res.json();
  },
  _b64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  },
  async _unb64(b64) {
    try { return new Uint8Array(await (await fetch('data:application/octet-stream;base64,' + b64)).arrayBuffer()); }
    catch (e) { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  },
  dataURL(blob) {
    return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
  },

  // Newest COMPLETE upload for a key, or null if none. Throws if the cloud can't be reached.
  async info(key) {
    const rows = await this._req('GET', `media_files?key=eq.${encodeURIComponent(key)}&select=version,idx,total,name,type,size,created_at&order=created_at.desc`);
    const by = {};
    (rows || []).forEach(r => { (by[r.version] || (by[r.version] = { ...r, n: 0 })).n++; });
    const done = Object.values(by).filter(v => v.n >= v.total).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    if (!done.length) return null;
    const v = done[0];
    return { version: v.version, total: v.total, name: v.name || '', type: v.type || '', size: +v.size || 0 };
  },

  // Upload a file/blob for everyone. onProgress(0..1). Old versions are removed only after the new one is complete.
  async upload(key, blob, meta, onProgress) {
    if (!WRITE_SECRET) throw new Error('no write access');
    const name = (meta && meta.name) || blob.name || key, type = (meta && meta.type) || blob.type || '';
    const version = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const total = Math.max(1, Math.ceil(blob.size / this.CHUNK));
    try {
      for (let i = 0; i < total; i++) {
        const data = await this._b64(blob.slice(i * this.CHUNK, (i + 1) * this.CHUNK));
        await this._req('POST', 'media_files', { key, version, idx: i, total, name, type, size: blob.size, data });
        if (onProgress) onProgress((i + 1) / total);
      }
    } catch (e) {
      try { await this._req('DELETE', `media_files?key=eq.${encodeURIComponent(key)}&version=eq.${version}`); } catch (_) {}
      throw e;
    }
    try { await this._req('DELETE', `media_files?key=eq.${encodeURIComponent(key)}&version=neq.${version}`); } catch (_) {}
    try { await MediaStore.put('cloud:' + key, blob, { version, name, type, size: blob.size }); } catch (_) {}
    return { version, name, type, size: blob.size };
  },

  async remove(key) {
    await this._req('DELETE', `media_files?key=eq.${encodeURIComponent(key)}`);
    try { await MediaStore.del('cloud:' + key); } catch (_) {}
  },

  // {blob, meta} for a key — from the local copy if it's current, otherwise downloaded once.
  // Offline / table missing → last local copy. Nothing in the cloud → old this-computer-only copy, if any.
  get(key, onProgress) {
    if (this._inflight[key]) {
      if (onProgress) this._inflight[key].listeners.push(onProgress);
      return this._inflight[key].p;
    }
    const listeners = onProgress ? [onProgress] : [];
    const p = this._get(key, f => listeners.forEach(fn => { try { fn(f); } catch (_) {} }))
      .finally(() => { delete this._inflight[key]; });
    this._inflight[key] = { p, listeners };
    return p;
  },
  async _get(key, progress) {
    let cached = null;
    try { cached = await MediaStore.get('cloud:' + key); } catch (_) {}
    const legacy = async () => {
      const lk = this.LEGACY[key];
      if (!lk) return null;
      try { const r = await MediaStore.get(lk); return r && r.blob ? r : null; } catch (_) { return null; }
    };
    let inf;
    try { inf = await this.info(key); }
    catch (e) { return (cached && cached.blob) ? cached : await legacy(); }
    if (!inf) {
      if (cached) { try { await MediaStore.del('cloud:' + key); } catch (_) {} }
      return await legacy();
    }
    if (cached && cached.blob && cached.meta && cached.meta.version === inf.version) return cached;

    const parts = [];
    for (let i = 0; i < inf.total; i++) {
      const ck = `chunk:${key}:${inf.version}:${i}`;
      let part = null;
      try { const r = await MediaStore.get(ck); part = r && r.blob; } catch (_) {}
      if (!part) {
        const rows = await this._req('GET', `media_files?key=eq.${encodeURIComponent(key)}&version=eq.${inf.version}&idx=eq.${i}&select=data`);
        if (!rows || !rows[0]) throw new Error('media chunk missing');
        part = new Blob([await this._unb64(rows[0].data)]);
        try { await MediaStore.put(ck, part, {}); } catch (_) {}
      }
      parts.push(part);
      progress((i + 1) / inf.total);
    }
    const blob = new Blob(parts, { type: inf.type });
    const meta = { version: inf.version, name: inf.name, type: inf.type, size: inf.size };
    try { await MediaStore.put('cloud:' + key, blob, meta); } catch (_) {}
    for (let i = 0; i < inf.total; i++) { try { await MediaStore.del(`chunk:${key}:${inf.version}:${i}`); } catch (_) {} }
    return { blob, meta };
  },

  // Scoring sounds: playSound() reads localStorage, so keep those copies in step with the cloud.
  // A sound saved the old way (this computer only, no version tag) is left alone until one is uploaded.
  async syncSounds() {
    const out = {};
    for (const type of ['ippon', 'timeup']) {
      const k = 'judo_sound_' + type;
      let inf;
      try { inf = await this.info('sound_' + type); } catch (e) { out[type] = 'offline'; continue; }
      if (!inf) {
        if (localStorage.getItem(k + '_ver')) { localStorage.removeItem(k); localStorage.removeItem(k + '_name'); localStorage.removeItem(k + '_ver'); }
        out[type] = localStorage.getItem(k) ? 'local-only' : 'none';
        continue;
      }
      if (localStorage.getItem(k + '_ver') !== inf.version || !localStorage.getItem(k)) {
        try {
          const rec = await this.get('sound_' + type);
          if (rec && rec.blob) {
            localStorage.setItem(k, await this.dataURL(rec.blob));
            localStorage.setItem(k + '_name', inf.name);
            localStorage.setItem(k + '_ver', inf.version);
          }
        } catch (e) { console.warn('sound sync:', e); }
      }
      out[type] = 'cloud';
    }
    return out;
  },
};
window.MediaCloud = MediaCloud;

// ── Export ──
window.DB = DB;
window.getActiveCompId = getActiveCompId;
window.setActiveCompId = setActiveCompId;
