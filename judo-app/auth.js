// ══════════════════════════════════════════════════════════════════
// auth.js — access codes for Judo Manager
//
// Two codes live on the server (table app_access, stored as hashes — see access-migration.sql):
//   manager → every management screen      referee → the referee screens only
// The parents' viewer and the podium audience screen need no code.
//
// Each page loads this BEFORE db.js:
//   <script src="auth.js" data-need="manager"></script>                      management page
//   <script src="auth.js" data-need="manager" data-embed="referee"></script>  also opens inside the referee screen
//   <script src="auth.js" data-need="referee"></script>                       referee page (manager code works too)
//   <script src="auth.js" data-need="open"></script>                          no lock (the referee login page)
// A code is typed once per computer and kept in this browser. No code is written in any file.
// ══════════════════════════════════════════════════════════════════
(function () {
  var SUPA_URL_A = 'https://gsejqwqoreufotqeuzdf.supabase.co';
  var KEY = 'judo_access_v1';
  var me = document.currentScript;
  var need = (me && me.dataset.need) || 'manager';
  if (me && me.dataset.embed && window.self !== window.top) need = me.dataset.embed;   // inside the referee screen

  function anonKey() { try { return SUPA_KEY; } catch (e) { return ''; } }        // from db.js (public key)
  function supaUrl() { try { return SUPA_URL; } catch (e) { return SUPA_URL_A; } }
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function store(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) {} }
  function fits(role) { return role === 'manager' || (need === 'referee' && role === 'referee') || need === 'open'; }
  var NAMES = { manager: 'מנהל', referee: 'שופט' };

  var saved = load();
  var ok = !!(saved && saved.code && fits(saved.role));
  if (saved && saved.code) {                     // the write code for db.js / the referee pages
    window.JUDO_WRITE_SECRET = saved.code;
    window.JUDO_ROLE = saved.role;
  }

  // → 'manager' | 'referee' | null (wrong code) ; throws {offline} or {setup} (SQL not run yet)
  async function check(code) {
    var res;
    try {
      res = await fetch(supaUrl() + '/rest/v1/rpc/check_access', {
        method: 'POST',
        headers: { apikey: anonKey(), Authorization: 'Bearer ' + anonKey(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: String(code || '') }),
      });
    } catch (e) { var o = new Error('offline'); o.offline = true; throw o; }
    if (res.status === 404 || res.status === 400) {
      var t = await res.text().catch(function () { return ''; });
      if (/check_access|PGRST202|function/i.test(t) || res.status === 404) { var s = new Error('setup'); s.setup = true; throw s; }
    }
    if (!res.ok) { var x = new Error('server ' + res.status); x.offline = true; throw x; }
    var r = await res.json().catch(function () { return null; });
    return (r === 'manager' || r === 'referee') ? r : null;
  }

  // sign in on this computer → {ok, role, msg}
  async function login(code, want) {
    code = String(code || '').trim();
    if (!code) return { ok: false, msg: 'הקלד קוד' };
    var role;
    try { role = await check(code); }
    catch (e) {
      if (e.setup) return { ok: false, msg: 'הקודים עוד לא הוגדרו בשרת — צריך להריץ את access-migration.sql ב-Supabase' };
      return { ok: false, msg: 'אין חיבור לשרת — בדוק אינטרנט ונסה שוב' };
    }
    if (!role) return { ok: false, msg: 'קוד שגוי' };
    var w = want || need;
    if (w === 'manager' && role !== 'manager') return { ok: false, msg: 'זה קוד שופטים — למסך הזה צריך קוד מנהל' };
    store({ code: code, role: role, at: Date.now() });
    window.JUDO_WRITE_SECRET = code; window.JUDO_ROLE = role;
    try { if (window.setWriteSecret) window.setWriteSecret(code); } catch (e) {}
    api.role = role;
    return { ok: true, role: role };
  }

  function logout(noReload) {
    store(null);
    if (!noReload) location.reload();
  }

  // change a code (manager only) → {ok, msg}
  async function setCode(role, code) {
    var cur = load();
    if (!cur || cur.role !== 'manager') return { ok: false, msg: 'רק מחשב שמחובר עם קוד מנהל יכול להחליף קודים' };
    var res;
    try {
      res = await fetch(supaUrl() + '/rest/v1/rpc/set_access_code', {
        method: 'POST',
        headers: { apikey: anonKey(), Authorization: 'Bearer ' + anonKey(), 'Content-Type': 'application/json', 'x-write-secret': cur.code },
        body: JSON.stringify({ p_role: role, p_code: String(code || '') }),
      });
    } catch (e) { return { ok: false, msg: 'אין חיבור לשרת' }; }
    if (!res.ok) {
      var t = await res.text().catch(function () { return ''; }), m = '';
      try { m = JSON.parse(t).message || ''; } catch (e) {}
      return { ok: false, msg: m || ('השמירה נכשלה (' + res.status + ')') };
    }
    if (role === 'manager') store({ code: String(code), role: 'manager', at: Date.now() });   // this computer stays signed in
    return { ok: true };
  }

  var api = { need: need, role: ok ? saved.role : null, login: login, logout: logout, setCode: setCode, check: check, names: NAMES };
  window.JudoAuth = api;
  if (need === 'open') return;

  // ── locked page: cover it until a fitting code is typed ──
  function showLogin(msg) {
    document.documentElement.classList.add('judo-locked');
    var mount = function () {
      if (document.getElementById('judo-login')) { var e0 = document.getElementById('jl-err'); if (e0 && msg) e0.textContent = msg; return; }
      var st = document.createElement('style');
      st.textContent =
        'html.judo-locked body>*:not(#judo-login){visibility:hidden!important}' +
        '#judo-login{position:fixed;inset:0;z-index:2147483000;background:#0b0d13;display:flex;align-items:center;justify-content:center;font-family:Heebo,Arial,sans-serif;direction:rtl;visibility:visible!important}' +
        '#judo-login .bx{background:#161a24;border:1px solid #2e3348;border-radius:16px;padding:30px 28px;width:min(360px,90vw);text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5)}' +
        '#judo-login .lg{font:900 30px Heebo,Arial,sans-serif;letter-spacing:5px;color:#e8c84a}' +
        '#judo-login h2{color:#e8eaf6;font-size:18px;margin:10px 0 4px}' +
        '#judo-login p{color:#8a90b0;font-size:13px;margin:0 0 16px;line-height:1.5}' +
        '#judo-login input{width:100%;box-sizing:border-box;background:#0f1117;border:2px solid #2e3348;border-radius:10px;color:#fff;font-size:22px;padding:10px 12px;text-align:center;letter-spacing:3px;outline:none}' +
        '#judo-login input:focus{border-color:#e8c84a}' +
        '#judo-login button{margin-top:12px;width:100%;background:#e8c84a;color:#111;border:none;border-radius:10px;font:800 16px Heebo,Arial,sans-serif;padding:11px;cursor:pointer}' +
        '#judo-login button:disabled{opacity:.5}' +
        '#judo-login .er{color:#f87171;font-size:13px;min-height:18px;margin-top:10px}' +
        '#judo-login a{color:#8a90b0;font-size:12px;display:inline-block;margin-top:14px}';
      document.head.appendChild(st);
      var d = document.createElement('div');
      d.id = 'judo-login';
      d.innerHTML = '<div class="bx"><div class="lg">JUDO</div>' +
        '<h2>' + (need === 'referee' ? '🔐 כניסת שופט' : '🔐 כניסה למערכת הניהול') + '</h2>' +
        '<p>' + (need === 'referee' ? 'הקלד את קוד השופטים (או קוד המנהל). המחשב יזכור אותו.' : 'הקלד את קוד המנהל. המחשב יזכור אותו.') + '</p>' +
        '<input type="password" id="jl-code" autocomplete="current-password" placeholder="קוד">' +
        '<button id="jl-go">כניסה</button><div class="er" id="jl-err"></div>' +
        '<a href="viewer.html">לצפייה בתוצאות — דף הצופים ←</a></div>';
      document.body.appendChild(d);
      var inp = d.querySelector('#jl-code'), btn = d.querySelector('#jl-go'), er = d.querySelector('#jl-err');
      if (msg) er.textContent = msg;
      var go = async function () {
        btn.disabled = true; er.textContent = '';
        var r = await login(inp.value);
        btn.disabled = false;
        if (r.ok) { location.reload(); return; }
        er.textContent = r.msg; inp.select();
      };
      btn.addEventListener('click', go);
      inp.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') go(); });
      setTimeout(function () { inp.focus(); }, 60);
    };
    if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
  }

  if (!ok) {
    showLogin(saved && saved.code && !fits(saved.role) ? 'המחשב מחובר עם קוד שופטים — למסך הזה צריך קוד מנהל' : '');
    return;
  }
  // signed in: make sure the code is still valid (it may have been changed) — offline keeps working
  setTimeout(async function () {
    try {
      var r = await check(saved.code);
      if (!r || !fits(r)) { store(null); window.JUDO_WRITE_SECRET = null; showLogin('הקוד הוחלף — הקלד את הקוד החדש'); }
      else if (r !== saved.role) { store({ code: saved.code, role: r, at: Date.now() }); }
    } catch (e) {
      if (e.setup) { store(null); showLogin('הקודים עוד לא הוגדרו בשרת — צריך להריץ את access-migration.sql ב-Supabase'); }
    }
  }, 1200);
})();
