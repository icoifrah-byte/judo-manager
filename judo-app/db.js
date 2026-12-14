// ══════════════════════════════════════════
// db.js — Supabase client + all DB operations
// Include in every page: <script src="db.js"></script>
// ══════════════════════════════════════════

const SUPA_URL = 'https://gsejqwqoreufotqeuzdf.supabase.co';
const SUPA_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdzZWpxd3FvcmV1Zm90cWV1emRmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU4MjkzOTcsImV4cCI6MjA5MTQwNTM5N30.HEUNqkCxdOIZDg04P4OZnOuw2QswajJPB4MDTpTjbwQ';
// Write code — auth.js puts the code this computer signed in with (manager / referee) in
// window.JUDO_WRITE_SECRET before db.js loads; no code is written in any file.
// The viewer page loads no auth.js, so it can only read.
let WRITE_SECRET = (typeof window!=='undefined' && window.JUDO_WRITE_SECRET) || null;
if (typeof window !== 'undefined') window.setWriteSecret = c => { WRITE_SECRET = c || null; window.JUDO_WRITE_SECRET = c || null; };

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
    const rows = await supa('GET', `categories?competition_id=eq.${competitionId}&select=*,competitors(*),matches(*)`);
    try { ManualPlaces.remember(rows); } catch (e) {}
    return rows;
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
  // Move every competitor of one category into another (used when merging categories)
  async moveCompetitors(fromCategoryId, toCategoryId) {
    return supa('PATCH', `competitors?category_id=eq.${fromCategoryId}`, { category_id: toCategoryId });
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
  // Suspended matches of these categories (cheap poll for injury / withdrawal reports)
  async getSuspendedMatches(categoryIds) {
    if (!categoryIds || !categoryIds.length) return [];
    return supa('GET', `matches?category_id=in.(${categoryIds.join(',')})&status=eq.suspended&select=id,category_id,susp`);
  },
  // Like updateMatch, but confirms the database really changed the row (a write without
  // permission changes nothing and reports no error). Throws {gone:true} if the match is gone.
  async updateMatchChecked(id, data) {
    const where = String(id).includes('=') ? String(id) : `id=eq.${id}`;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 15000) : null;
    let res;
    try {
      const headers = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
      if (WRITE_SECRET) headers['x-write-secret'] = WRITE_SECRET;
      res = await fetch(`${SUPA_URL}/rest/v1/matches?${where}`, { method: 'PATCH', headers, body: JSON.stringify(data), signal: ctl ? ctl.signal : undefined });
    } catch (e) { throw new Error('אין חיבור לשרת'); }
    finally { if (t) clearTimeout(t); }
    if (!res.ok) { const txt = await res.text().catch(() => ''); throw new Error(`השמירה נכשלה (${res.status}) ${txt.slice(0, 100)}`); }
    const rows = await res.json().catch(() => []);
    if (Array.isArray(rows) && rows.length) return rows[0];
    const ex = await supa('GET', `matches?${where}&select=id`);
    if (!ex || !ex.length) { const e = new Error('הקרב כבר לא קיים'); e.gone = true; throw e; }
    throw new Error('אין הרשאת כתיבה — בדוק את קוד הכתיבה');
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
  // Tree edits: every changed match goes through ResultOutbox, so a dropped connection or a
  // write the database refused is retried and shown (red bar) instead of being lost quietly.
  // → true when everything is stored, false while something is still waiting.
  async saveBracket(categoryId, matches) {
    const items = [];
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
      items.push({ kind: 'patch', matchId: m.dbId || `category_id=eq.${categoryId}&match_num=eq.${m.id}`,
                   label: 'עריכה בעץ, קרב #' + m.id, patch: payload });
    }
    if (!items.length) return true;
    return ResultOutbox.addMany(items);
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

// ══════════════════════════════════════════
// Manual placements — tie-breaks in a league and medal corrections in a knockout.
// Stored on the category (categories.manual_places = {league:{compId:place}, ko:{compId:place}})
// so every computer sees the same choice. Until places-migration.sql is run they are kept
// in this browser only, like before.
// ══════════════════════════════════════════
const ManualPlaces = {
  _db: {},          // catId → manual_places from the last categories load (only when the column exists)
  _noCol: false,    // true when the database has no manual_places column yet
  _key(catId, kind) { return 'judo_' + kind + '_places_' + catId; },
  remember(cats) {
    if (!Array.isArray(cats) || !cats.length) return;
    if (!('manual_places' in cats[0])) { this._noCol = true; return; }
    this._noCol = false;
    cats.forEach(c => { this._db[c.id] = c.manual_places || null; });
  },
  _local(catId, kind) {
    try { return JSON.parse(localStorage.getItem(this._key(catId, kind)) || '{}') || {}; } catch (e) { return {}; }
  },
  get(catId, kind) {
    if (!catId) return {};
    const v = this._db[catId];
    if (v && typeof v === 'object') return { ...(v[kind] || {}) };
    return this._local(catId, kind);          // older choices made before the migration
  },
  // → {shared:true} saved for everyone, {shared:false} saved on this computer only (no column yet)
  async set(catId, kind, map) {
    const clean = {};
    Object.keys(map || {}).forEach(k => { const p = Math.round(+map[k]); if (p > 0) clean[k] = p; });
    const cur = (this._db[catId] && typeof this._db[catId] === 'object') ? this._db[catId] : {};
    const next = { ...cur, [kind]: clean };
    try {
      await supa('PATCH', `categories?id=eq.${catId}`, { manual_places: next });
      this._db[catId] = next; this._noCol = false;
      try { localStorage.removeItem(this._key(catId, kind)); } catch (e) {}
      return { shared: true };
    } catch (e) {
      if (!/manual_places/.test(String(e && e.message))) throw e;
      this._noCol = true;
      if (Object.keys(clean).length) localStorage.setItem(this._key(catId, kind), JSON.stringify(clean));
      else localStorage.removeItem(this._key(catId, kind));
      return { shared: false };
    }
  },
  // forget every manual choice of a category (after it was merged, rebuilt from scratch or deleted)
  async reset(catId, alsoDb = true) {
    ['league', 'ko'].forEach(k => { try { localStorage.removeItem(this._key(catId, k)); } catch (e) {} });
    delete this._db[catId];
    if (alsoDb && !this._noCol) { try { await supa('PATCH', `categories?id=eq.${catId}`, { manual_places: null }); } catch (e) {} }
  },
};
window.ManualPlaces = ManualPlaces;

// League ranking shared by every screen (tree, podium, medal export, audience, champion of champions).
// A tie in wins is never broken automatically: until the manager picks the places by hand the
// category has no placements and needsChoice is true. Picking all but one competitor is enough —
// the last one gets the place that is left.
const LeaguePlaces = {
  standings(matches, comps) {
    const s = {};
    (comps || []).forEach(c => { s[c.id] = { comp: c, wins: 0, losses: 0, pts: 0 }; });
    (matches || []).forEach(m => {
      if (m.status !== 'done' || !m.winner_id) return;
      if (s[m.winner_id]) { s[m.winner_id].wins++; s[m.winner_id].pts += 2; }
      const lid = m.winner_id === m.blue_id ? m.white_id : (m.winner_id === m.white_id ? m.blue_id : null);
      if (lid && s[lid]) s[lid].losses++;
    });
    return Object.values(s).sort((a, b) => b.wins - a.wins || b.pts - a.pts);
  },
  // → {complete, tie, needsChoice, manual, standings, chosen:{compId:place}, places:[{place, comp}]}
  rank(matches, comps, catId, manualMap) {
    const out = { complete: false, tie: false, needsChoice: false, manual: false, standings: [], chosen: {}, places: [] };
    matches = matches || []; comps = comps || [];
    out.standings = this.standings(matches, comps);
    if (!matches.length || !matches.every(m => m.status === 'done')) return out;
    out.complete = true;
    const n = out.standings.length;
    if (!n) return out;
    const counts = {};
    out.standings.forEach(r => { counts[r.wins] = (counts[r.wins] || 0) + 1; });
    out.tie = Object.values(counts).some(k => k > 1);
    if (!out.tie) {
      out.standings.forEach((r, i) => out.places.push({ place: i + 1, comp: r.comp }));
      return out;
    }
    const raw = manualMap || ManualPlaces.get(catId, 'league');
    const ids = new Set(out.standings.map(r => String(r.comp.id)));
    const used = new Set(), chosen = {};
    Object.keys(raw || {}).forEach(id => {
      const p = Math.round(+raw[id]);
      if (ids.has(String(id)) && p >= 1 && p <= n && !used.has(p)) { chosen[String(id)] = p; used.add(p); }
    });
    out.chosen = { ...chosen };
    const left = out.standings.filter(r => chosen[String(r.comp.id)] == null);
    if (left.length > 1) { out.needsChoice = true; return out; }
    if (left.length === 1) {
      for (let p = 1; p <= n; p++) if (!used.has(p)) { chosen[String(left[0].comp.id)] = p; break; }
    }
    out.manual = true; out.chosen = chosen;
    out.standings.slice().sort((a, b) => chosen[String(a.comp.id)] - chosen[String(b.comp.id)])
      .forEach(r => out.places.push({ place: chosen[String(r.comp.id)], comp: r.comp }));
    return out;
  },
};
window.LeaguePlaces = LeaguePlaces;

// ══════════════════════════════════════════
// RESULT OUTBOX — a result (or a withdrawal) is kept on this computer until the database
// has really stored it. If the internet drops at the moment a match ends nothing is lost:
// it is re-sent every few seconds, also after the page reloads, and a red bar shows until it
// went through. Used by the referee screens.
// ══════════════════════════════════════════
const ResultOutbox = {
  KEY: 'judo_outbox_v1',
  _busy: false, _busySince: 0, _timer: null, _propagate: null, _inited: false,
  list() { try { return JSON.parse(localStorage.getItem(this.KEY) || '[]') || []; } catch (e) { return []; } },
  _save(l) { try { localStorage.setItem(this.KEY, JSON.stringify(l)); } catch (e) {} this._render(); },
  has(matchId) { return this.list().some(i => String(i.matchId) === String(matchId)); },
  drop(matchId) { this._save(this.list().filter(i => String(i.matchId) !== String(matchId))); },
  // pending writes painted over freshly loaded categories, so this screen acts as if they were saved
  overlay(cats) {
    const l = this.list(); if (!l.length) return cats;
    (cats || []).forEach(c => (c.matches || []).forEach(m => {
      l.filter(i => String(i.matchId) === String(m.id)).forEach(i => Object.assign(m, i.patch));
    }));
    return cats;
  },
  init(opts) {
    this._propagate = (opts && opts.propagate) || null;
    if (!this._inited) {
      this._inited = true;
      window.addEventListener('online', () => this.flush());
      window.addEventListener('storage', e => { if (e.key === this.KEY) this._render(); });
    }
    this._render();
    if (this.list().length) this.flush();
  },
  // → resolves true when everything is stored, false if something is still waiting (it keeps trying)
  add(item) { return this.addMany([item]); },
  addMany(items) {
    let l = this.list();
    items.forEach(item => {
      l = l.filter(i => !(String(i.matchId) === String(item.matchId) && i.kind === item.kind));   // newest state of a match wins
      l.push({ ...item, id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), at: Date.now(), tries: 0 });
    });
    this._save(l);
    return Promise.race([this.flush(), new Promise(r => setTimeout(() => r(false), 8000))]);
  },
  async flush() {
    if (this._busy && Date.now() - this._busySince < 45000) return !this.list().length;
    this._busy = true; this._busySince = Date.now(); clearTimeout(this._timer);
    try {
      for (let guard = 0; guard < 50; guard++) {
        const l = this.list(); if (!l.length) break;
        const it = l[0];
        try {
          if (!it.saved) {
            await DB.updateMatchChecked(it.matchId, it.patch);
            const l2 = this.list(); const x = l2.find(i => i.id === it.id);
            if (x) { x.saved = true; this._save(l2); }
          }
          if (it.kind === 'result' && (it.winnerId || it.loserId) && this._propagate)
            await this._propagate(it.matchId, it.winnerId, it.loserId);
          this._save(this.list().filter(i => i.id !== it.id));
        } catch (e) {
          if (e && e.gone) {     // the match no longer exists (category rebuilt/deleted) — nothing to save into
            this._save(this.list().filter(i => i.id !== it.id));
            this._note('⚠ הקרב "' + (it.label || '') + '" כבר לא קיים במערכת — התוצאה לא נשמרה');
            continue;
          }
          const l2 = this.list(); const x = l2.find(i => i.id === it.id);
          if (x) { x.tries = (x.tries || 0) + 1; x.err = String((e && e.message) || e).slice(0, 160); this._save(l2); }
          break;
        }
      }
    } finally { this._busy = false; }
    const left = this.list().length;
    if (left) this._timer = setTimeout(() => this.flush(), 5000);
    this._render();
    return !left;
  },
  _note(msg) { try { (window.showToast || window.toast || alert)(msg); } catch (e) {} },
  _render() {
    if (!this._inited || typeof document === 'undefined' || !document.body) return;
    const l = this.list();
    let bar = document.getElementById('outbox-bar');
    if (!l.length) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'outbox-bar'; bar.dir = 'rtl';
      bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:#b3261e;color:#fff;font:700 15px Heebo,Arial,sans-serif;padding:8px 16px;display:flex;align-items:center;gap:12px;justify-content:center;box-shadow:0 2px 12px rgba(0,0,0,.5);animation:obPulse 1.2s ease-in-out infinite';
      const st = document.createElement('style');
      st.textContent = '@keyframes obPulse{0%,100%{background:#b3261e}50%{background:#e0362b}}#outbox-bar button{background:#fff;color:#b3261e;border:none;border-radius:6px;font:700 13px Heebo,Arial,sans-serif;padding:4px 12px;cursor:pointer}#outbox-bar small{font-weight:400;opacity:.85}';
      document.head.appendChild(st);
      document.body.appendChild(bar);
    }
    const first = l[0];
    const what = l.length > 1 ? `${l.length} עדכונים` : first.kind === 'withdraw' ? 'דיווח על פרישה' : first.kind === 'patch' ? 'שינוי בעץ' : 'תוצאת קרב';
    bar.innerHTML = `<span>⚠ עוד לא נשמר במערכת: ${what}${first.label ? ' · ' + first.label.replace(/</g, '&lt;') : ''} — שמור במחשב ונשלח שוב אוטומטית</span>`
      + (first.err ? `<small>(${first.err.replace(/</g, '&lt;').slice(0, 70)})</small>` : '')
      + `<button onclick="ResultOutbox.flush()">נסה עכשיו</button>`;
  },
};
window.ResultOutbox = ResultOutbox;

// ══════════════════════════════════════════
// FIGHTER BUSY ELSEWHERE — the same child (same name + club) can be in two categories.
// Before a mat calls a match, check the child's other categories: fighting right now (any mat),
// finished a match there in the last few minutes, or reported injured/withdrawn and waiting for
// the manager. Such a match is skipped and comes back 3 matches later (MatDefer).
// ══════════════════════════════════════════
const MatBusy = {
  REST_MS: 3 * 60 * 1000,          // just finished elsewhere → give 3 minutes
  STALE_LIVE_MS: 15 * 60 * 1000,   // a "live" mark older than this is an abandoned screen, not a fight
  norm(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); },
  key(c) { return this.norm(c && c.name) + '|' + this.norm(c && c.club); },
  isWithdraw(m) { return m && m.status === 'suspended' && m.susp && m.susp.type === 'withdraw'; },
  // → null, or {name, mat, kind:'live'|'rest'|'withdraw', text}
  check(cats, m, cat) {
    const comps = (cat && cat.competitors) || [];
    const people = [m.blue_id, m.white_id].map(id => comps.find(c => c.id === id)).filter(Boolean);
    if (!people.length) return null;
    const want = new Map(people.map(p => [this.key(p), p]));
    const now = Date.now();
    for (const oc of (cats || [])) {
      const byId = {}; (oc.competitors || []).forEach(c => { byId[c.id] = c; });
      for (const om of (oc.matches || [])) {
        if (om.id === m.id || om.win_reason === 'bye') continue;
        const withdraw = this.isWithdraw(om);
        if (!withdraw && oc.id === cat.id) continue;       // inside one category the normal order already rests them
        let kind = null;
        if (withdraw) kind = 'withdraw';
        else if (om.status === 'live') {
          const st = om.started_at ? new Date(om.started_at).getTime() : now;
          if (now - st < this.STALE_LIVE_MS) kind = 'live';
        } else if (om.status === 'done' && om.ended_at && now - new Date(om.ended_at).getTime() < this.REST_MS) kind = 'rest';
        if (!kind) continue;
        const ids = withdraw ? [om.susp.comp_id] : [om.blue_id, om.white_id];
        for (const pid of ids) {
          const pc = byId[pid]; if (!pc) continue;
          const p = want.get(this.key(pc)); if (!p) continue;
          const mat = Number(om.tatami_id) || Number(oc.tatami_id) || 1;
          const text = kind === 'live' ? `${p.name} בקרב עכשיו במזרן ${mat}`
            : kind === 'rest' ? `${p.name} סיים קרב לפני רגע במזרן ${mat}`
            : `${p.name} דווח ${om.susp.reason === 'injury' ? 'כפצוע' : 'כפורש'} — ממתין להחלטת המנהל`;
          return { name: p.name, mat, kind, text };
        }
      }
    }
    return null;
  },
};
window.MatBusy = MatBusy;

// Matches skipped on a mat because a fighter was busy: {matchId:{n, why, at}}, n = matches called since.
// Kept per computer and mat (the referee screen reloads for every match).
const MatDefer = {
  AFTER: 3,
  _k(compId, mat) { return 'judo_defer_' + compId + '_' + mat; },
  load(compId, mat) { try { return JSON.parse(localStorage.getItem(this._k(compId, mat)) || '{}') || {}; } catch (e) { return {}; } },
  save(compId, mat, d) { try { localStorage.setItem(this._k(compId, mat), JSON.stringify(d)); } catch (e) {} },
};
window.MatDefer = MatDefer;


// Insert-or-replace rows by id (used to put a backup back exactly, ids included)
async function supaUpsert(table, rows) {
  if (!rows || !rows.length) return true;
  const headers = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, 'Content-Type': 'application/json',
                    Prefer: 'resolution=merge-duplicates,return=minimal' };
  if (WRITE_SECRET) headers['x-write-secret'] = WRITE_SECRET;
  const res = await fetch(`${SUPA_URL}/rest/v1/${table}?on_conflict=id`, { method: 'POST', headers, body: JSON.stringify(rows) });
  if (!res.ok) { const t = await res.text().catch(() => ''); throw new Error(`Supabase upsert ${table}: ${res.status} ${t}`); }
  return true;
}

// ══════════════════════════════════════════
// SNAPSHOTS — a full copy of categories (competitors + matches + results) taken right before
// a delete, a merge or a rebuild. Kept in the cloud (media_files, key "snap_<competition>_<time>"),
// the newest 40 per competition. The tree page lists them and puts a category back as it was.
// ══════════════════════════════════════════
const Snapshots = {
  KEEP: 40,
  _pre(compId) { return 'snap_' + compId + '_'; },
  async take(compId, catIds, action, label) {
    const ids = (catIds || []).filter(Boolean);
    if (!compId || !ids.length) return null;
    const cats = await supa('GET', `categories?id=in.(${ids.join(',')})&select=*,competitors(*),matches(*)`);
    if (!cats || !cats.length) return null;
    const snap = { v: 1, compId, action, label: label || cats.map(c => c.name).join(', '), at: new Date().toISOString(), cats };
    const key = this._pre(compId) + Date.now().toString(36);
    await MediaCloud.upload(key, new Blob([JSON.stringify(snap)], { type: 'application/json' }),
      { name: action + ' · ' + snap.label, type: 'application/json' });
    this.prune(compId).catch(() => {});
    return key;
  },
  async list(compId) {
    const rows = await supa('GET', `media_files?key=like.${encodeURIComponent(this._pre(compId))}*&idx=eq.0&select=key,name,created_at&order=created_at.desc`);
    return (rows || []).filter(r => String(r.key).startsWith(this._pre(compId)))
      .map(r => ({ key: r.key, name: r.name || '', at: r.created_at || '' }))
      .sort((a, b) => String(b.key).localeCompare(String(a.key)));
  },
  async prune(compId) {
    const l = await this.list(compId);
    for (const s of l.slice(this.KEEP)) { try { await MediaCloud.remove(s.key); } catch (e) {} }
  },
  async read(key) {
    const r = await MediaCloud.get(key);
    if (!r || !r.blob) throw new Error('הגיבוי לא נמצא');
    return JSON.parse(await r.blob.text());
  },
  // put the categories back exactly as they were (ids, names, mats, results)
  async restore(key) {
    const snap = await this.read(key);
    const ids = snap.cats.map(c => c.id);
    for (const id of ids) await supa('DELETE', `matches?category_id=eq.${id}`);        // today's matches point at competitors
    for (const c of snap.cats) { const { competitors, matches, ...row } = c; await supaUpsert('categories', [row]); }
    const comps = snap.cats.flatMap(c => c.competitors || []);
    await supaUpsert('competitors', comps);                                              // a merged-away child goes home
    const keep = new Set(comps.map(c => String(c.id)));
    const now = await supa('GET', `competitors?category_id=in.(${ids.join(',')})&select=id`);
    for (const c of (now || [])) if (!keep.has(String(c.id))) await supa('DELETE', `competitors?id=eq.${c.id}`);   // added after the backup
    await supaUpsert('matches', snap.cats.flatMap(c => c.matches || []));
    return snap;
  },
};
window.Snapshots = Snapshots;


// ══════════════════════════════════════════
// MAT QUEUE — the order a referee screen will call the matches of one mat, using the same rules
// as loadNextMatch (stage by stage, categories in turn). Only matches whose two fighters are
// already known can be placed; skips for a busy fighter (MatDefer) are not foreseen.
// Used by the parents' page: "3 matches before him · about 11:40".
// ══════════════════════════════════════════
const MatQueue = {
  onMat(m, c, T) { return (Number(m.tatami_id) || Number(c.tatami_id) || 1) === Number(T); },
  // → [{m, cat, now}] — the match on the mat now (now:true) first, then the predicted order
  predict(cats, T, limit = 80) {
    const sim = (cats || []).filter(c => c.method !== 'offline')
      .map(c => ({ ...c, matches: (c.matches || []).map(m => ({ ...m })) }));
    const tc = sim.filter(c => c.matches.some(m => this.onMat(m, c, T)));
    const out = [];
    let last = null;
    tc.forEach(c => c.matches.forEach(m => { if (m.status === 'live' && this.onMat(m, c, T) && m.blue_id && m.white_id) { out.push({ m, cat: c, now: true }); last = m; } }));
    if (!last) {
      tc.forEach(c => c.matches.forEach(m => {
        if (m.status === 'done' && m.ended_at && m.win_reason !== 'bye' && this.onMat(m, c, T) && (!last || m.ended_at > last.ended_at)) last = m;
      }));
    }
    if (last) last.status = 'done';
    const isLg = c => c.method === 'league' || c.matches.some(m => m.stage_type === 'L');
    const ord = (a, b) => (a.order_in_tatami ?? 9999) - (b.order_in_tatami ?? 9999) || (a.match_num || 0) - (b.match_num || 0);
    const block = c => {
      const pend = c.matches.filter(m => m.status === 'pending' && m.blue_id && m.white_id && m.win_reason !== 'bye' && this.onMat(m, c, T)).sort(ord);
      if (!pend.length) return [];
      if (isLg(c)) return [pend[0]];
      const hasDone = c.matches.some(m => m.status === 'done' && m.win_reason !== 'bye');
      const el = hasDone ? pend : pend.filter(m => m.stage_type === 'W' || m.stage_type === 'F');
      if (!el.length) return [pend[0]];
      return el.filter(m => m.stage === el[0].stage);
    };
    for (let g = 0; g < limit; g++) {
      const ci = last ? tc.findIndex(c => c.matches.includes(last)) : -1;
      let next = null, nc = null;
      if (ci >= 0 && !isLg(tc[ci])) {
        const b = block(tc[ci]);
        if (b.some(m => m.stage === last.stage)) { next = b[0]; nc = tc[ci]; }
      }
      if (!next) {
        const st = ci >= 0 ? ci + 1 : 0;
        for (let i = 0; i < tc.length; i++) { const c = tc[(st + i) % tc.length], b = block(c); if (b.length) { next = b[0]; nc = c; break; } }
      }
      if (!next) break;
      out.push({ m: next, cat: nc, now: false });
      next.status = 'done'; last = next;
    }
    return out;
  },
  // typical time from one match ending to the next ending on this mat (ms), from today's matches
  pace(cats, T) {
    const ends = [];
    (cats || []).forEach(c => (c.matches || []).forEach(m => {
      if (m.status === 'done' && m.ended_at && m.win_reason !== 'bye' && this.onMat(m, c, T)) ends.push(new Date(m.ended_at).getTime());
    }));
    ends.sort((a, b) => a - b);
    const gaps = [];
    for (let i = 1; i < ends.length; i++) { const d = ends[i] - ends[i - 1]; if (d > 30000 && d < 15 * 60000) gaps.push(d); }
    const recent = gaps.slice(-8).sort((a, b) => a - b);
    return recent.length >= 2 ? recent[Math.floor(recent.length / 2)] : 4 * 60000;
  },
};
window.MatQueue = MatQueue;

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


// ══════════════════════════════════════════
// ChampAuto — "champion of champions" waits until EVERY chosen category has finished.
// The tournament is saved as a category with status 'waiting' and champ_sources = [category ids].
// run() checks the waiting ones; when all their categories are over it enters the champions
// and builds the straight-knockout matches (same structure as bracket.html's buildSE).
// It's called by the referee screens (on every "next match"), the control screen and the
// manager. A lock (waiting → building, done in one database step) stops two screens
// from building the same tournament twice.
// ══════════════════════════════════════════
const ChampAuto = {
  _busy: false,
  SEEDS: {
    4:[1,2,3,4],
    8:[1,8,4,5,3,6,2,7],
    16:[1,16,8,9,5,12,4,13,3,14,6,11,7,10,2,15],
    32:[1,32,16,17,8,25,9,24,5,28,12,21,4,29,13,20,3,30,14,19,6,27,11,22,7,26,10,23,2,31,15,18],
  },

  // 1st place of a category → {done:true, champ} once it is over, {done:false} while it is still running
  champion(cat) {
    const ms = cat.matches || [], comps = cat.competitors || [];
    if (!comps.length) return { done: true, champ: null };
    const real = m => m.blue_id && m.white_id && m.win_reason !== 'bye';
    if (comps.length === 1 && !ms.some(real)) return { done: true, champ: comps[0] };
    if (!ms.length) return { done: false };                                   // bracket not built yet
    if (ms.some(m => ['pending', 'live', 'suspended'].includes(m.status) && real(m))) return { done: false };
    let champ = null;
    const isLeague = cat.method === 'league' || ms.some(m => m.stage_type === 'L');
    if (isLeague) {
      const lr = LeaguePlaces.rank(ms, comps, cat.id);
      if (!lr.complete) return { done: false };
      if (lr.needsChoice) return { done: false, tie: true };     // a tie waits for the manager's choice
      const first = lr.places.find(p => p.place === 1);
      champ = first ? first.comp : null;
    } else {
      const fin = ms.find(m => m.stage === 'גמר' && m.status === 'done' && m.winner_id);
      if (fin) champ = comps.find(c => c.id === fin.winner_id) || null;
    }
    try {   // a 1st place set by hand on the bracket page wins (same as the medal tables)
      const ko = ManualPlaces.get(cat.id, 'ko');
      const first = Object.keys(ko).find(id => +ko[id] === 1);
      if (first) champ = comps.find(c => String(c.id) === String(first)) || champ;
    } catch (e) {}
    return champ ? { done: true, champ } : { done: false };
  },

  // Status of every chosen category of one waiting tournament (for the manager screen)
  sourcesStatus(champCat, cats) {
    return (champCat.champ_sources || []).map(id => {
      const c = (cats || []).find(x => String(x.id) === String(id));
      if (!c) return { id, name: '(קטגוריה נמחקה)', done: true, champ: null, missing: true };
      return { id, name: c.name, ...this.champion(c) };
    });
  },

  // Straight knockout rows — identical to bracket.html buildSE() + saveAllMatchesToDB()
  buildRows(cat, comps) {
    const n = comps.length;
    if (n < 2) return [];
    const ms = [];
    if (n === 2) {
      ms.push({ id: 1, stage: 'גמר', type: 'F', b: comps[0], w: comps[1], wTo: null });
    } else {
      const sz = n <= 4 ? 4 : n <= 8 ? 8 : n <= 16 ? 16 : 32;
      const slots = this.SEEDS[sz].map(s => comps[s - 1] || null);
      const nwc = Math.log2(sz), names = ['גמר', 'חצי גמר', 'רבע גמר', 'שמינית גמר', '1/16'];
      const cols = []; let id = 1;
      for (let col = 0; col < nwc; col++) {
        const arr = [];
        for (let i = 0; i < sz / Math.pow(2, col + 1); i++) {
          const m = { id: id++, stage: names[nwc - 1 - col] || 'קרב', type: col === nwc - 1 ? 'F' : 'W',
                      b: col === 0 ? slots[i * 2] : null, w: col === 0 ? slots[i * 2 + 1] : null, wTo: null };
          arr.push(m); ms.push(m);
        }
        cols.push(arr);
      }
      for (let col = 0; col < nwc - 1; col++)
        cols[col].forEach((m, i) => { m.wTo = { id: cols[col + 1][Math.floor(i / 2)].id, s: i % 2 === 0 ? 'blue' : 'white' }; });
      // a first-round player without an opponent goes straight to the next round
      cols[0].forEach(m => {
        const one = (m.b && !m.w) ? m.b : (!m.b && m.w) ? m.w : null;
        if (!one) return;
        m.bye = one;
        const nx = ms.find(x => x.id === m.wTo.id);
        if (m.wTo.s === 'blue') nx.b = one; else nx.w = one;
      });
    }
    return ms.map(m => ({
      category_id: cat.id, match_num: m.id, stage: m.stage, stage_type: m.type,
      tatami_id: cat.tatami_id || null,
      blue_id: m.b ? m.b.id : null, white_id: m.w ? m.w.id : null,
      status: m.bye ? 'bye' : 'pending',
      winner_id: m.bye ? m.bye.id : null, win_reason: m.bye ? 'bye' : null,
      score: { bI: 0, bW: 0, bY: 0, bS: 0, wI: 0, wW: 0, wY: 0, wS: 0 },
      is_offline: false, order_in_tatami: m.id, susp: null,
      w_to_match: m.wTo ? m.wTo.id : null, w_to_side: m.wTo ? m.wTo.s : null,
      l_to_match: null, l_to_side: null,
    }));
  },

  async _setStatusIf(id, from, to) {
    const res = await fetch(`${SUPA_URL}/rest/v1/categories?id=eq.${id}&status=eq.${from}`, {
      method: 'PATCH',
      headers: MediaCloud._headers(true, { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify({ status: to }),
    });
    if (!res.ok) return false;
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) && rows.length > 0;
  },

  // Start every waiting tournament whose categories have all finished. Returns the names started.
  async run(compId) {
    // building the tree needs the manager code — the management screens run this every 15s
    if (!compId || !WRITE_SECRET || this._busy || window.JUDO_ROLE === 'referee') return [];
    this._busy = true;
    const made = [];
    try {
      // cheap check first — almost always there is nothing waiting
      const waiting = await supa('GET', `categories?competition_id=eq.${compId}&status=eq.waiting&select=id`);
      if (!waiting || !waiting.length) return made;
      const cats = await DB.getCategories(compId) || [];
      for (const cc of cats.filter(c => c.status === 'waiting' && Array.isArray(c.champ_sources))) {
        const st = this.sourcesStatus(cc, cats);
        if (!st.length || st.some(s => !s.done)) continue;
        if (!(await this._setStatusIf(cc.id, 'waiting', 'building'))) continue;   // another screen got it first
        try {
          const champs = st.filter(s => s.champ).map((s, i) => ({ category_id: cc.id, name: s.champ.name, club: s.champ.club || '', seed: i + 1 }));
          try { await DB.deleteMatches(cc.id); } catch (e) {}
          for (const old of (cc.competitors || [])) { try { await DB.deleteCompetitor(old.id); } catch (e) {} }
          const rows = champs.length ? (await DB.upsertCompetitors(champs) || []) : [];
          const comps = champs.map((ch, i) => rows.find(r => +r.seed === ch.seed) || rows[i] || null).filter(Boolean);
          const matchRows = this.buildRows(cc, comps);
          if (matchRows.length) await DB.upsertMatches(matchRows);
          await DB.updateCategory(cc.id, { status: 'pending', method: 'knockout' });
          made.push(cc.name);
        } catch (e) {
          console.warn('champion tournament build:', e);
          try { await DB.updateCategory(cc.id, { status: 'waiting' }); } catch (_) {}
        }
      }
    } catch (e) {
      console.warn('ChampAuto:', e);
    } finally {
      this._busy = false;
    }
    return made;
  },
};
window.ChampAuto = ChampAuto;

// ── Export ──
window.DB = DB;
window.getActiveCompId = getActiveCompId;
window.setActiveCompId = setActiveCompId;
