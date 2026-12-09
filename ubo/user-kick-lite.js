/// user-kick-lite.js
/// alias user-kick-lite
(() => {
  'use strict';
  if (window.__kickLite) return;
  window.__kickLite = true;
  /* ------------------------------------------------------------------ *
   * Settings
   * ------------------------------------------------------------------ */
  const KEY = 'kickLite:settings';
  const KICK_GREEN = '#53fc18';
  const DEFAULTS = {
    autoQuality: true,
    qualityCap: 0,          // 0 = best available, otherwise max height (e.g. 720)
    stopPreviews: true,     // pause autoplay previews on home/browse pages
    autoClaim: true,
    claimEveryMin: 5,
    staticEmotes: true,
    accentOn: false,
    accent: KICK_GREEN,
    recolorAll: true,       // also recolor "success" greens, not just the brand green
    reduceEffects: true,    // kill animations/transitions/backdrop blur
    blockTelemetry: true,   // in-page tracker blocking (backup for uBlock Origin)
    blockStripe: true,      // block Stripe.js (breaks subs / Kicks purchases)
    afk: false,             // AFK watch-time farming: lowest quality, muted, video hidden
    afkHideChat: true,
    afkSwitch: true,        // hop to the next live channel in afkList when the current one ends
    afkList: '',
    afkCampaign: '',        // drop campaign id to farm ('' = use afkList)
    chatOnlyMe: false,      // hide every chatter except me and the streamer
    myName: '',             // my Kick username (auto-detected when possible)
    hideMoney: true,        // hide Subscribe / Gift subs / Get KICKs buttons
  };
  const S = (() => {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch { return { ...DEFAULTS }; }
  })();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
  const log = (...a) => console.debug('%c[Kick Lite]', 'color:#53fc18', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const onReady = (fn) => (document.readyState === 'loading'
    ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn());
  // Styles live directly under <html>, not <head>: Kick's React/Next.js rebuilds <head> while you
  // browse, which used to wipe them until a refresh. A watchdog restores any that still go missing.
  const keptStyles = new Map();
  function addStyle(css, id) {
    let el = id && document.getElementById(id);
    if (!el) {
      el = document.createElement('style');
      if (id) el.id = id;
      document.documentElement.appendChild(el);
    }
    el.textContent = css;
    if (id) keptStyles.set(id, el);
    return el;
  }
  function dropStyle(id) {
    keptStyles.delete(id);
    document.getElementById(id)?.remove();
  }
  setInterval(() => {
    for (const [id, el] of keptStyles) if (!el.isConnected) document.documentElement.appendChild(el);
  }, 1000);
  /* ------------------------------------------------------------------ *
   * Telemetry blocking (runs at document-start, before Kick's code)
   * uBlock Origin does the heavy lifting; this catches anything it misses.
   * ------------------------------------------------------------------ */
  const TRACKER_RE = new RegExp([
    'googletagmanager\\.com', 'google-analytics\\.com', 'analytics\\.google\\.com',
    'doubleclick\\.net', 'googlesyndication\\.com', 'adtrafficquality\\.google',
    'google\\.com/(pagead|ccm|rmkt)', 'imasdk\\.googleapis\\.com',
    'connect\\.facebook\\.net', 'facebook\\.com/tr',
    'analytics\\.tiktok\\.com', 'tiktokw\\.us', 'quora\\.com',
    'criteo\\.(com|net)', 'openx(cdn)?\\.net', 'creativecdn\\.com', 'delivrfy\\.cloud',
    'analytics\\.yahoo\\.com', '2mdn\\.net',
    'datadoghq', 'browser-intake', 'litix\\.io', 'mux\\.com',
    'kick\\.com/datazoom/', 'datazoom\\.io', 'kick\\.com/om/', '\\.on\\.aws/events',
    'sentry\\.io', 'ingest\\.sentry',
  ].join('|'), 'i');
  const STRIPE_RE = /(^|\/\/)([\w-]+\.)*stripe\.(com|network)\//i;
  const isBlocked = (url) => {
    if (!url || !S.blockTelemetry) return false;
    const u = String(url);
    return TRACKER_RE.test(u) || (S.blockStripe && STRIPE_RE.test(u));
  };
  if (S.blockTelemetry) {
    const fail = (el, url) => {
      log('blocked', url);
      setTimeout(() => { try { el.dispatchEvent(new Event('error')); } catch {} }, 0);
    };
    for (const [Ctor, prop] of [[HTMLScriptElement, 'src'], [HTMLIFrameElement, 'src'], [HTMLImageElement, 'src']]) {
      const d = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
      if (!d || !d.set) continue;
      Object.defineProperty(Ctor.prototype, prop, {
        ...d,
        set(v) { if (isBlocked(v)) return fail(this, v); return d.set.call(this, v); },
      });
    }
    const setAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      if ((name === 'src' || name === 'href') && isBlocked(value) &&
          (this instanceof HTMLScriptElement || this instanceof HTMLIFrameElement ||
           this instanceof HTMLImageElement || this instanceof HTMLLinkElement)) {
        return fail(this, value);
      }
      return setAttr.call(this, name, value);
    };
    if (navigator.sendBeacon) {
      const beacon = navigator.sendBeacon.bind(navigator);
      navigator.sendBeacon = (url, data) => (isBlocked(url) ? true : beacon(url, data));
    }
  }
  /* ------------------------------------------------------------------ *
   * Chat filter: only me + the streamer
   * Live chat arrives as JSON over Kick's realtime websocket (Centrifugo, older builds: Pusher);
   * history comes from /api/v1/chat/{id}/history. Both are filtered before Kick renders them,
   * so the chat list has no gaps. Installed at document-start; toggling needs a reload.
   * ------------------------------------------------------------------ */
  const streamerSlug = () => {
    const s = (location.pathname.split('/')[1] || '').toLowerCase();
    return /^[\w-]+$/.test(s) ? s : '';
  };
  function chatAllowed(snd) {
    if (!snd || typeof snd !== 'object') return true;
    const names = [snd.slug, snd.username].filter(Boolean).map((x) => String(x).toLowerCase());
    const me = String(S.myName || '').trim().toLowerCase();
    if (me && names.some((n) => n === me || n.replace(/_/g, '-') === me.replace(/_/g, '-'))) return true;
    const st = streamerSlug();
    if (st && names.some((n) => n === st || n.replace(/_/g, '-') === st)) return true;
    const badges = [...((snd.identity && snd.identity.badges) || []), ...((snd.identity && snd.identity.badges_v2) || [])];
    return badges.some((b) => b && /broadcaster/i.test(String(b.type || b.badge_type || b.name || '')));
  }
  // Returns the frame text to deliver ('' = drop the whole frame).
  function filterChatFrame(raw) {
    if (typeof raw !== 'string' || raw.indexOf('ChatMessageEvent') === -1) return raw;
    const keep = raw.split('\n').filter((line) => {
      if (line.indexOf('ChatMessageEvent') === -1) return true;
      try {
        const f = JSON.parse(line);
        const ev = (f.push && f.push.pub && f.push.pub.data) || f;           // Centrifugo push or Pusher frame
        if (!/ChatMessageEvent$/.test(String(ev.event || ''))) return true;
        const d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        return chatAllowed(d && d.sender);
      } catch { return true; }
    });
    return keep.join('\n');
  }
  if (S.chatOnlyMe) {
    const NativeWS = window.WebSocket;
    const wrapped = new WeakMap();
    const wrap = (fn) => {
      if (typeof fn !== 'function') return fn;
      if (!wrapped.has(fn)) {
        wrapped.set(fn, function (e) {
          if (!e || typeof e.data !== 'string') return fn.call(this, e);
          const out = filterChatFrame(e.data);
          if (out === e.data) return fn.call(this, e);
          if (!out) return undefined;
          return fn.call(this, new MessageEvent('message', { data: out, origin: e.origin, lastEventId: e.lastEventId }));
        });
      }
      return wrapped.get(fn);
    };
    class KLWebSocket extends NativeWS {
      addEventListener(type, fn, opts) { return super.addEventListener(type, type === 'message' ? wrap(fn) : fn, opts); }
      removeEventListener(type, fn, opts) { return super.removeEventListener(type, type === 'message' && wrapped.has(fn) ? wrapped.get(fn) : fn, opts); }
      set onmessage(fn) { super.onmessage = wrap(fn); }
      get onmessage() { return super.onmessage; }
    }
    window.WebSocket = KLWebSocket;
    const nativeFetch = window.fetch;
    const klFetch = async function (input, init) {
      const res = await nativeFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (!/\/api\/v\d+\/chat\/\d+\/history/.test(url) || !res.ok) return res;
        const j = await res.clone().json();
        const list = j && j.data && j.data.messages;
        if (!Array.isArray(list)) return res;
        j.data.messages = list.filter((m) => chatAllowed(m && m.sender));
        return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: res.headers });
      } catch { return res; }
    };
    klFetch.toString = () => 'function fetch() { [native code] }';
    window.fetch = klFetch;
  }
  // Fallback for anything that still reaches the DOM (hidden rows may leave a small gap).
  function hideChatRow(row) {
    if (!S.chatOnlyMe || !row || !row.matches || !row.matches('#channel-chatroom [data-index]')) return;
    const u = row.querySelector('button[data-prevent-expand][title]');
    if (!u) return;
    const name = u.getAttribute('title');
    if (!chatAllowed({ username: name, slug: name })) row.style.display = 'none';
  }
  async function detectMyName() {
    if (S.myName || !getCookie('session_token')) return;
    for (const url of ['/api/auth/session', '/api/v1/user']) {
      try {
        const r = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json', Authorization: 'Bearer ' + getCookie('session_token') } });
        if (!r.ok) continue;
        const j = await r.json();
        const name = (j && (j.username || (j.user && (j.user.username || j.user.slug)) || j.slug)) || '';
        if (name) { S.myName = String(name); save(); log('detected username', S.myName); return; }
      } catch {}
    }
  }
  /* ------------------------------------------------------------------ *
   * SPA navigation events
   * ------------------------------------------------------------------ */
  for (const m of ['pushState', 'replaceState']) {
    const orig = history[m];
    history[m] = function (...a) {
      const r = orig.apply(this, a);
      window.dispatchEvent(new Event('kl:nav'));
      return r;
    };
  }
  window.addEventListener('popstate', () => window.dispatchEvent(new Event('kl:nav')));
  /* ------------------------------------------------------------------ *
   * Auto highest quality
   * ------------------------------------------------------------------ */
  // Kick stores the per-tab choice in sessionStorage as the height ("1080", "720", ...).
  const seedQuality = () => {
    try {
      if (S.afk) sessionStorage.setItem('stream_quality', '160');
      else if (S.autoQuality) sessionStorage.setItem('stream_quality', String(S.qualityCap || 1080));
    } catch {}
  };
  seedQuality();
  const parseQ = (t) => {
    const m = /(\d{3,4})p(\d{2,3})?/i.exec(t || '');
    return m ? { h: +m[1], fps: +(m[2] || 30) } : null;
  };
  let qBusy = false;
  let qDoneKey = '';
  function waitFor(fn, timeout = 1500, step = 50) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function tick() {
        const v = fn();
        if (v || Date.now() - t0 > timeout) return resolve(v || null);
        setTimeout(tick, step);
      })();
    });
  }
  async function ensureQuality(force = false) {
    if ((!S.autoQuality && !S.afk) || qBusy) return;
    const video = document.querySelector('#video-player') || document.querySelector('#injected-channel-player video');
    if (!video || video.readyState < 2) return;
    const player = video.closest('#injected-channel-player') || video.parentElement?.parentElement?.parentElement;
    if (!player) return;
    const key = location.pathname + '|' + (video.currentSrc || '');
    if (!force && key === qDoneKey) return;
    qBusy = true;
    const focusBack = document.activeElement;
    // Hide Kick's menu (desktop dropdown) / drawer (narrow layout) while we operate it.
    const hide = addStyle('[data-radix-popper-content-wrapper],[data-vaul-drawer],[data-vaul-overlay]{opacity:0!important;pointer-events:none!important}', 'kl-qhide');
    const ITEM = '[role^="menuitem"],[role="radio"]';
    const esc = (el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    // The row that belongs to a single option (so "Login required" badges next to it are seen).
    const rowOf = (el) => {
      let r = el;
      while (r.parentElement && r.parentElement.querySelectorAll(ITEM).length === 1) r = r.parentElement;
      return r;
    };
    try {
      // Player controls only mount while the pointer is over the video.
      const rect = video.getBoundingClientRect();
      for (const type of ['pointerover', 'pointerenter', 'pointermove', 'mousemove']) {
        video.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2, pointerType: 'mouse' }));
      }
      await waitFor(() => player.querySelector('button[aria-label]'), 1000);
      const btns = [...player.querySelectorAll('button')];
      const triggers = [
        ...btns.filter((b) => /qual|calidad|qualit|jakość|kalite/i.test(b.getAttribute('aria-label') || '')),
        ...btns.filter((b) => b.getAttribute('aria-haspopup') === 'menu' && !/qual/i.test(b.getAttribute('aria-label') || '')),
      ];
      for (const t of triggers) {
        if (t.getAttribute('aria-haspopup') === 'menu') {
          t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }));
        } else {
          t.click();
        }
        const box = await waitFor(() =>
          (t.id && document.querySelector(`[role="menu"][aria-labelledby="${CSS.escape(t.id)}"]`)) ||
          [...document.querySelectorAll('[role="dialog"][data-state="open"],[role="menu"][data-state="open"]')]
            .find((d) => [...d.querySelectorAll(ITEM)].some((i) => parseQ(i.value || i.textContent))));
        if (!box) continue;
        const opts = [...box.querySelectorAll(ITEM)].map((el) => {
          const row = rowOf(el);
          return {
            el,
            label: (el.value || el.textContent || '').trim(),
            q: parseQ(el.value || el.textContent),
            locked: /login|required|subscribe/i.test(row.textContent) || el.hasAttribute('data-disabled') ||
                    el.disabled || el.getAttribute('aria-disabled') === 'true',
            checked: el.getAttribute('aria-checked') === 'true',
          };
        }).filter((o) => o.q);
        if (!opts.length) { esc(box); await sleep(150); continue; }
        const pool = opts.filter((o) => !o.locked && (S.afk || !S.qualityCap || o.q.h <= S.qualityCap));
        const best = S.afk
          ? pool.sort((a, b) => a.q.h - b.q.h || a.q.fps - b.q.fps)[0]   // AFK: lowest = least data
          : pool.sort((a, b) => b.q.h - a.q.h || b.q.fps - a.q.fps)[0];
        if (best && !best.checked) {
          best.el.click();
          log('quality ->', best.label);
        }
        await sleep(150);
        if (box.isConnected && box.getAttribute('data-state') === 'open') esc(box);
        qDoneKey = key;
        break;
      }
    } catch (e) {
      log('quality error', e);
    } finally {
      await sleep(250);
      dropStyle('kl-qhide');
      if (focusBack && focusBack !== document.body && document.contains(focusBack)) {
        try { focusBack.focus({ preventScroll: true }); } catch {}
      }
      qBusy = false;
    }
  }
  let qTimer = 0;
  const queueQuality = (force) => { clearTimeout(qTimer); qTimer = setTimeout(() => ensureQuality(force), 1500); };
  document.addEventListener('playing', (e) => { if (e.target?.id === 'video-player') queueQuality(false); }, true);
  window.addEventListener('kl:nav', () => { qDoneKey = ''; queueQuality(false); });
  setInterval(() => ensureQuality(false), 20000);
  /* ------------------------------------------------------------------ *
   * Stop autoplay previews on listing pages (saves a lot of CPU/GPU)
   * ------------------------------------------------------------------ */
  const isListingPage = () => {
    const p = location.pathname.replace(/\/+$/, '') || '/';
    return p === '/' || /^\/(browse|categor(y|ies)|following)(\/|$)/i.test(p);
  };
  document.addEventListener('play', (e) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (S.stopPreviews && isListingPage()) { v.pause(); v.muted = true; return; }
    // Decorative looping videos (reward/streak animations etc.)
    if (S.reduceEffects && v.id !== 'video-player' && v.loop && !v.closest('#injected-channel-player')) v.pause();
  }, true);
  /* ------------------------------------------------------------------ *
   * Auto-claim: drops + daily / weekly challenges
   * ------------------------------------------------------------------ */
  const API = 'https://web.kick.com/api';
  const getCookie = (n) => {
    const m = document.cookie.match(new RegExp('(?:^|; )' + n.replace(/[.$?*|{}()[\]\\/+^-]/g, '\\$&') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  };
  async function api(path, method = 'GET', body) {
    const token = getCookie('session_token');
    if (!token) throw new Error('not logged in');
    const res = await fetch(API + path, {
      method,
      credentials: 'include',
      cache: 'no-cache',
      headers: {
        Accept: 'application/json',
        'x-app-platform': 'web',
        Authorization: 'Bearer ' + token,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 120)}`);
    try { return JSON.parse(text); } catch { return null; }
  }
  // Claim history (persisted, newest first, capped)
  const HKEY = 'kickLite:history';
  const HSEEN = 'kickLite:historySeen';
  const HMAX = 300;
  const readHistory = () => { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch { return []; } };
  function record(type, name, ok = true, detail = '') {
    const h = readHistory();
    h.unshift({ t: Date.now(), type, name: String(name || '').slice(0, 120), ok, detail: String(detail || '').slice(0, 160), ch: location.pathname.split('/')[1] || '' });
    try { localStorage.setItem(HKEY, JSON.stringify(h.slice(0, HMAX))); } catch {}
    updateBadges();
    if (shadow?.querySelector('.hist.open')) renderHistory();
  }
  const unseenCount = () => {
    const seen = Number(localStorage.getItem(HSEEN) || 0);
    return readHistory().filter((e) => e.ok && e.type !== 'AFK' && e.t > seen).length;
  };
  function walk(o, fn, seen = new Set()) {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    fn(o);
    for (const v of Object.values(o)) walk(v, fn, seen);
  }
  async function claimDrops() {
    const inv = await api('/v1/drops/progress');
    const todo = [];
    walk(inv, (c) => {
      if (c.id == null || !Array.isArray(c.rewards)) return;
      for (const r of c.rewards) {
        if (r && r.id != null && !r.claimed && Number(r.progress) >= 1) {
          todo.push({ reward_id: r.id, campaign_id: c.id, name: r.name || c.name });
        }
      }
    });
    let n = 0;
    for (const d of todo) {
      try {
        await api('/v1/drops/claim', 'POST', { reward_id: d.reward_id, campaign_id: d.campaign_id });
        n++;
        record('Drop', d.name || d.reward_id);
        toast(`Claimed drop: ${d.name || d.reward_id}`);
      } catch (e) { log('drop claim failed', e); record('Drop', d.name || d.reward_id, false, e.message); }
      await sleep(700);
    }
    return n;
  }
  async function claimChallenges() {
    const found = new Map();
    for (const q of ['', '?recurrence=daily', '?recurrence=weekly']) {
      try {
        const j = await api('/v1/gamification/challenges' + q);
        walk(j, (o) => {
          if (o.id != null && typeof o.status === 'string' &&
              ('recurrence' in o || 'active_period' in o || 'condition_type' in o)) found.set(o.id, o);
        });
      } catch (e) { log('challenges fetch failed', e); }
    }
    let n = 0;
    for (const c of found.values()) {
      if (c.status !== 'claimable') continue;
      try {
        await api(`/v1/gamification/challenges/${encodeURIComponent(c.id)}/claim`, 'POST');
        n++;
        const kind = c.recurrence ? c.recurrence[0].toUpperCase() + c.recurrence.slice(1).replace('_', '-') : 'Reward';
        record(kind, c.title || c.name || c.id);
        toast(`Claimed ${kind.toLowerCase()} reward: ${c.title || c.name || c.id}`);
      } catch (e) { log('challenge claim failed', e); record(c.recurrence || 'Reward', c.title || c.name || c.id, false, e.message); }
      await sleep(700);
    }
    return n;
  }
  // Fallback: click any visible "Claim" button Kick renders (chat drop banner, reward popovers).
  function clickClaimButtons() {
    let n = 0;
    for (const b of document.querySelectorAll('button:not([disabled])')) {
      const t = b.textContent.trim();
      if (/^claim( (reward|drop|now))?$/i.test(t) && b.offsetParent !== null && !b.closest('#kl-host')) {
        const ctx = (b.closest('[role="group"],[role="dialog"],li,article')?.innerText || '').replace(/\s+/g, ' ').replace(/claim.*$/i, '').trim();
        b.click();
        record('Button', ctx || 'Claim button on page');
        n++;
      }
    }
    return n;
  }
  let claimStatus = 'Not run yet';
  let claiming = false;
  async function runClaims(manual = false) {
    if (claiming || (!S.autoClaim && !manual)) return;
    if (!getCookie('session_token')) {
      claimStatus = 'Log in to Kick to auto-claim';
      renderStatus();
      return;
    }
    claiming = true;
    let drops = 0, ch = 0, dom = 0;
    try { drops = await claimDrops(); } catch (e) { log(e); }
    try { ch = await claimChallenges(); } catch (e) { log(e); }
    try { dom = clickClaimButtons(); } catch (e) { log(e); }
    claiming = false;
    claimStatus = `Last check ${new Date().toLocaleTimeString()} — drops: ${drops}, daily/weekly: ${ch}, buttons: ${dom}`;
    if (manual && !(drops + ch + dom)) toast('Nothing to claim right now');
    renderStatus();
  }
  let claimTimer = 0;
  function scheduleClaims() {
    clearInterval(claimTimer);
    if (!S.autoClaim) return;
    claimTimer = setInterval(runClaims, Math.max(1, S.claimEveryMin) * 60000);
  }
  onReady(() => { setTimeout(runClaims, 8000); scheduleClaims(); });
  /* ------------------------------------------------------------------ *
   * AFK watch-time farming
   * Kick credits watch time (and drop progress) while its player is PLAYING/BUFFERING:
   * the page sends "tracking.user.watch.livestream" over the viewer websocket every ~2 min.
   * Quality and visibility don't matter, so we hold 160p, muted, with the video hidden.
   * ------------------------------------------------------------------ */
  const RESERVED = new Set(['browse', 'categories', 'category', 'following', 'search', 'settings', 'drops',
    'subscriptions', 'dashboard', 'videos', 'clips', 'auth', 'login', 'signup', 'messages', 'notifications',
    'transactions', 'kicks', 'terms-of-service', 'privacy-policy', 'community-guidelines', 'dmca-policy']);
  const currentSlug = () => {
    const s = (location.pathname.split('/')[1] || '').toLowerCase();
    return /^[\w-]+$/.test(s) && !RESERVED.has(s) ? s : '';
  };
  const afkChannels = () => String(S.afkList || '').split(/[\s,]+/)
    .map((s) => s.trim().replace(/^https?:\/\/(www\.)?kick\.com\//i, '').replace(/[/?#].*$/, '').toLowerCase())
    .filter((s) => /^[\w-]+$/.test(s));
  const getJSON = async (url) => {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'include' });
    if (!r.ok) throw new Error(`${url} -> ${r.status}`);
    return r.json();
  };
  async function channelState(slug) {
    const j = await getJSON(`/api/v2/channels/${encodeURIComponent(slug)}`);
    const ls = j && j.livestream;
    if (!ls || ls.is_live === false) return { live: false, cats: [] };
    const cats = [...(ls.categories || []), ls.category].filter(Boolean).map((c) => Number(c.id));
    return { live: true, cats };
  }
  let campaignsCache = { t: 0, list: [] };
  async function activeCampaigns() {
    if (Date.now() - campaignsCache.t < 10 * 60000 && campaignsCache.list.length) return campaignsCache.list;
    const j = await getJSON(API + '/v1/drops/campaigns');
    const list = (j.data || j || []).filter((c) => c && c.status === 'active');
    campaignsCache = { t: Date.now(), list };
    return list;
  }
  async function liveInCategory(catId) {
    const j = await getJSON(`${API}/v1/livestreams?limit=24&sort=viewer_count_desc&category_id=${encodeURIComponent(catId)}`);
    const list = ((j.data && j.data.livestreams) || []).filter((l) => l.channel && l.channel.slug);
    // Prefer streams without the 18+ gate (already sorted by viewers within each group).
    list.sort((a, b) => Number(!!a.is_mature) - Number(!!b.is_mature));
    return list.map((l) => l.channel.slug.toLowerCase());
  }
  async function dropProgressText(campId) {
    try {
      const inv = await api('/v1/drops/progress');
      let out = '';
      walk(inv, (c) => {
        if (String(c.id) !== String(campId) || !Array.isArray(c.rewards)) return;
        out = c.rewards.map((r) => `${r.name} ${Math.floor(Math.min(1, Number(r.progress) || 0) * 100)}%${r.claimed ? ' ✓' : ''}`).join(' · ');
      });
      return out || '0% (starts counting after the first ~2 min)';
    } catch { return getCookie('session_token') ? '' : 'log in to earn drops'; }
  }
  let afkStatus = 'Off';
  let afkBusy = false;
  function renderAfk() { const el = shadow?.querySelector('[data-afk]'); if (el) el.textContent = afkStatus; }
  function applyAfk() {
    if (!S.afk) { dropStyle('kl-afk'); return; }
    addStyle(`
      #video-player { visibility: hidden !important; }
      #injected-channel-player::after {
        content: "AFK farming · 160p · muted · video hidden  (Alt+K to change)";
        position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
        color: #8b93a1; font: 600 14px/1.4 system-ui, sans-serif; pointer-events: none; z-index: 1;
      }
      ${S.afkHideChat ? '#channel-chatroom { display: none !important; }' : ''}
    `, 'kl-afk');
  }
  // Light keep-alive: stay muted and playing, dismiss "still watching?" prompts.
  function afkKeepAlive() {
    if (!S.afk) return;
    const v = document.querySelector('#video-player');
    if (v) {
      v.muted = true;
      if (v.paused && v.readyState >= 2) v.play().catch(() => {});
    }
    for (const b of document.querySelectorAll('button')) {
      if (b.offsetParent && /still (watching|here)|continue watching|keep watching|i'?m (still )?here/i.test(b.textContent)) b.click();
    }
  }
  async function afkTick(start = false) {
    if (!S.afk || afkBusy) return;
    afkBusy = true;
    try {
      afkKeepAlive();
      const cur = currentSlug();
      let candidates = afkChannels();
      let mustBeIn = null;  // channel whitelist for a campaign
      let needCat = null;   // category a campaign requires
      let camp = null;
      if (S.afkCampaign) {
        camp = (await activeCampaigns()).find((c) => String(c.id) === String(S.afkCampaign));
        if (!camp) { afkStatus = 'That drop campaign has ended. Pick another in settings.'; return; }
        const chans = (camp.channels || []).map((c) => (c.slug || '').toLowerCase()).filter(Boolean);
        if (chans.length) { mustBeIn = chans; candidates = chans; } else {
          needCat = Number(camp.category && camp.category.id);
          candidates = await liveInCategory(needCat);
        }
      }
      if (cur) {
        const st = await channelState(cur).catch(() => ({ live: false, cats: [] }));
        let ok = st.live;
        if (ok && camp) ok = mustBeIn ? mustBeIn.includes(cur) : st.cats.includes(needCat);
        else if (ok && start && candidates.length && !S.afkCampaign) ok = candidates.includes(cur);
        if (ok) {
          afkStatus = `Farming /${cur}` + (camp ? ` for "${camp.name}" · ${await dropProgressText(camp.id)}` : '') +
            ` · checked ${new Date().toLocaleTimeString()}`;
          return;
        }
        if (!S.afkSwitch && !start) {
          afkStatus = st.live ? `/${cur} doesn't count for this drop (switching is off)` : `/${cur} is offline (switching is off)`;
          return;
        }
      }
      for (const s of candidates) {
        if (s === cur) continue;
        // Category lists come back live already; named channels need a check.
        const st = needCat ? { live: true } : await channelState(s).catch(() => ({ live: false }));
        if (st.live) {
          afkStatus = `Switching to /${s}…`;
          renderAfk();
          record('AFK', `Switched to /${s}` + (camp ? ` for "${camp.name}"` : '') + (cur ? ` (left /${cur})` : ''));
          location.assign('/' + s);
          return;
        }
        await sleep(400);
      }
      afkStatus = camp
        ? `No live channels count for "${camp.name}" right now · rechecking every 2 min`
        : candidates.length ? `None of your ${candidates.length} channels are live · rechecking every 2 min`
          : 'Open a live channel, or add channels / pick a drop in settings';
    } catch (e) {
      log('afk error', e);
      afkStatus = 'AFK check failed, retrying in 2 min';
    } finally {
      afkBusy = false;
      renderAfk();
    }
  }
  /* ------------------------------------------------------------------ *
   * Static (non-animated) emotes
   * ------------------------------------------------------------------ */
  // Emotes (chat, picker, tooltips) and animated sub badges. Files are sniffed, so static ones are left alone.
  const EMOTE_SEL = [
    'img[src*="/emotes/"]', 'img[srcset*="/emotes/"]',
    'img[src*="channel_subscriber_badges"]', 'img[srcset*="channel_subscriber_badges"]',
  ].join(',');
  const stills = new Map();
  function stillOf(url) {
    if (!stills.has(url)) {
      stills.set(url, (async () => {
        const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (!r.ok) return null;
        const blob = await r.blob();
        // Kick's Content-Type is unreliable (animated PNGs come as binary/octet-stream),
        // so look at the file's own bytes to decide whether it can animate.
        const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
        const ascii = String.fromCharCode.apply(null, head.subarray(0, 4096));
        const isGif = ascii.startsWith('GIF8');
        const isWebp = ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP' && ascii.includes('ANIM');
        const isApng = ascii.startsWith('\x89PNG') && ascii.includes('acTL');
        const isAvifSeq = ascii.slice(4, 12) === 'ftypavis';
        if (!isGif && !isWebp && !isApng && !isAvifSeq) return null; // already static
        const bmp = await createImageBitmap(blob);           // first frame only
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d').drawImage(bmp, 0, 0);
        bmp.close();
        const png = await new Promise((res) => c.toBlob(res, 'image/png'));
        return png ? URL.createObjectURL(png) : null;
      })().catch(() => null));
    }
    return stills.get(url);
  }
  async function freeze(img) {
    const srcset = img.getAttribute('srcset') || '';
    const srcAttr = img.getAttribute('src') || '';
    if (srcAttr.startsWith('blob:')) return;
    const src = srcAttr || srcset.trim().split(/\s+/)[0];
    if (!src || !/^https?:/.test(src)) return;
    img.dataset.klOrig = src;
    const still = await stillOf(src);
    // Skip if the element was reused for something else while we worked.
    if (!still || !S.staticEmotes ||
        (img.getAttribute('src') || '') !== srcAttr || (img.getAttribute('srcset') || '') !== srcset) return;
    if (srcset) { img.dataset.klSrcset = srcset; img.removeAttribute('srcset'); }
    img.src = still;
  }
  function freezeIn(root) {
    if (!S.staticEmotes) return;
    if (root.matches?.(EMOTE_SEL)) freeze(root);
    else if (root.getElementsByTagName && root.getElementsByTagName('img').length) root.querySelectorAll(EMOTE_SEL).forEach(freeze);
  }
  function unfreezeAll() {
    document.querySelectorAll('img[data-kl-orig]').forEach((img) => {
      if (!img.getAttribute('src')?.startsWith('blob:')) return;
      if (img.dataset.klSrcset) { img.setAttribute('srcset', img.dataset.klSrcset); delete img.dataset.klSrcset; }
      img.src = img.dataset.klOrig;
    });
  }
  /* ------------------------------------------------------------------ *
   * Accent color (replaces Kick green everywhere)
   * ------------------------------------------------------------------ */
  const ctx2d = document.createElement('canvas').getContext('2d');
  function toHex(v) {
    if (!v || !/^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(v)) return null;
    ctx2d.fillStyle = '#010203';
    ctx2d.fillStyle = v;
    const h = String(ctx2d.fillStyle).toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(h)) return null;
    return h === '#010203' && !/^#010203$/i.test(v) ? null : h;
  }
  function hexToHsl(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
  }
  function hslToHex(h, s, l) {
    s = Math.min(1, Math.max(0, s));
    l = Math.min(1, Math.max(0, l));
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
    return '#' + [f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  const luminance = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  let greenVars = null;
  function scanGreenVars() {
    const cs = getComputedStyle(document.documentElement);
    const out = [];
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i];
      if (!p.startsWith('--') || p.startsWith('--kl-')) continue;
      const hex = toHex(cs.getPropertyValue(p).trim());
      if (!hex) continue;
      const [h, s, l] = hexToHsl(hex);
      if (h >= 80 && h <= 150 && s >= 0.45 && l >= 0.15 && l <= 0.92) out.push({ p, hex, s, l });
    }
    return out;
  }
  function applyAccent() {
    if (!S.accentOn) { dropStyle('kl-accent'); return; }
    if (!document.documentElement || !document.styleSheets.length) return;
    if (!greenVars || !greenVars.length) greenVars = scanGreenVars();
    const target = toHex(S.accent) || KICK_GREEN;
    const [th, ts, tl] = hexToHsl(target);
    const [, bs, bl] = hexToHsl(KICK_GREEN);
    const decl = [];
    for (const v of greenVars) {
      const brandish = /brand|neon|voltgreen|identity/i.test(v.p) || v.hex === KICK_GREEN;
      if (!brandish && !S.recolorAll) continue;
      const nv = v.hex === KICK_GREEN ? target : hslToHex(th, ts * (v.s / bs), v.l + (tl - bl));
      decl.push(`${v.p}:${nv}!important`);
    }
    const fg = luminance(target) > 0.4 ? '#090b0f' : '#ffffff';
    decl.push(`--color-brand-fg-default:${fg}!important`, `--edge-color-brand-fg-default:${fg}!important`, `--kl-accent:${target}`);
    const rot = Math.round(th - hexToHsl(KICK_GREEN)[0]);
    const logoFilter = ts < 0.12 ? `grayscale(1) brightness(${(0.4 + tl * 1.4).toFixed(2)})` : `hue-rotate(${rot}deg)`;
    addStyle(`
      :root:root, :root:root body { ${decl.join(';')} }
      #nprogress .bar { background: ${target} !important; }
      #nprogress .peg { box-shadow: 0 0 10px ${target}, 0 0 5px ${target} !important; }
      #nprogress .spinner-icon { border-top-color: ${target} !important; border-left-color: ${target} !important; }
      [fill="#53fc18" i] { fill: ${target} !important; }
      [stroke="#53fc18" i] { stroke: ${target} !important; }
      img[src*="kick-logo"] { filter: ${logoFilter}; }
      ::selection { background: ${target}; color: ${fg}; }
    `, 'kl-accent');
  }
  /* ------------------------------------------------------------------ *
   * Hide Subscribe / Gift subs / Get KICKs buttons
   * ------------------------------------------------------------------ */
  const MONEY_TEXT = /^(subscribe|subscribed|resubscribe|gift( a)? subs?|gift sub(scription)?s?|gift|get kicks|buy kicks|send kicks|kicks)$/i;
  const MONEY_ICON = /^(Gift|Kicks|KicksCoin|KickCoin)/;  // icon-only gift / KICKs buttons
  function hideMoneyButtons() {
    if (!S.hideMoney) return;
    for (const b of document.querySelectorAll('button:not([data-kl-money]), a:not([data-kl-money])')) {
      if (b.closest('#kl-host, .kl-menu')) continue;
      const text = b.textContent.trim();
      const label = b.getAttribute('aria-label') || '';
      const tid = b.getAttribute('data-testid') || '';
      const icon = (b.querySelector('svg[data-ds-icon]') || { getAttribute: () => '' }).getAttribute('data-ds-icon') || '';
      if (/sub-button|gift|kicks/i.test(tid) || MONEY_TEXT.test(text) || MONEY_TEXT.test(label) ||
          (MONEY_ICON.test(icon) && !text) || /^(gift|get|buy|send) (subs?|kicks)/i.test(label)) {
        b.setAttribute('data-kl-money', '');
      }
    }
  }
  function applyMoney() {
    if (S.hideMoney) {
      addStyle('[data-kl-money]{display:none!important}', 'kl-money');
      hideMoneyButtons();
    } else {
      dropStyle('kl-money');
      document.querySelectorAll('[data-kl-money]').forEach((b) => b.removeAttribute('data-kl-money'));
    }
  }
  /* ------------------------------------------------------------------ *
   * Performance CSS
   * ------------------------------------------------------------------ */
  function applyPerf() {
    if (!S.reduceEffects) { dropStyle('kl-perf'); return; }
    addStyle(`
      *, *::before, *::after {
        animation-duration: .001ms !important; animation-delay: 0s !important;
        animation-iteration-count: 1 !important;
        transition-duration: .001ms !important; transition-delay: 0s !important;
        scroll-behavior: auto !important;
      }
      * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
      [id^="div-gpt-ad"], iframe[id^="google_ads_iframe"] { display: none !important; }
    `, 'kl-perf');
  }
  /* ------------------------------------------------------------------ *
   * Settings panel (Shadow DOM so Kick's CSS can't touch it)
   * ------------------------------------------------------------------ */
  let host, shadow, toastBox;
  const SWATCHES = ['#53fc18', '#00e1ff', '#3b82f6', '#8b5cf6', '#ff4fd8', '#ff3b3b', '#ff8a00', '#ffd400', '#ffffff'];
  function ensureHost() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.id = 'kl-host';
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;inset:auto;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: Inter, system-ui, sans-serif; }
        .back { position: fixed; inset: 0; background: rgba(0,0,0,.55); display: none; align-items: center; justify-content: center; }
        .back.open { display: flex; }
        .panel { width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow: auto; background: #111418;
          color: #e7e9ee; border: 1px solid #2a2f37; border-radius: 16px; padding: 18px 18px 14px; box-shadow: 0 20px 60px rgba(0,0,0,.6); }
        h2 { margin: 0 0 4px; font-size: 18px; display: flex; align-items: center; justify-content: space-between; }
        h3 { margin: 16px 0 6px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #8b93a1; }
        label.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 0; font-size: 14px; cursor: pointer; }
        .sub { color: #8b93a1; font-size: 12px; display: block; margin-top: 2px; }
        input[type=checkbox] { appearance: none; width: 36px; height: 20px; border-radius: 20px; background: #2a2f37; position: relative; flex: none; cursor: pointer; transition: background .15s; }
        input[type=checkbox]::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: left .15s; }
        input[type=checkbox]:checked { background: var(--acc); }
        input[type=checkbox]:checked::after { left: 18px; }
        select, button { background: #1b1f25; color: #e7e9ee; border: 1px solid #2a2f37; border-radius: 8px; padding: 6px 10px; font-size: 13px; cursor: pointer; }
        button.primary { background: var(--acc); color: var(--accfg); border-color: transparent; font-weight: 600; }
        .x { background: none; border: none; font-size: 20px; color: #8b93a1; padding: 0 4px; }
        .colors { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 6px 0; }
        .sw { width: 26px; height: 26px; border-radius: 50%; border: 2px solid #2a2f37; padding: 0; }
        .sw.on { border-color: #fff; }
        input[type=color] { width: 40px; height: 30px; border: none; background: none; padding: 0; cursor: pointer; }
        .status { font-size: 12px; color: #8b93a1; margin: 6px 0 0; }
        .foot { margin-top: 14px; font-size: 12px; color: #8b93a1; display: flex; justify-content: space-between; align-items: center; }
        .toasts { position: fixed; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; }
        .hlist { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
        .hlist li { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; padding: 8px 10px; background: #1b1f25; border-radius: 10px; font-size: 13px; }
        .tag { grid-row: span 2; align-self: center; font-size: 11px; font-weight: 700; padding: 3px 7px; border-radius: 6px; background: var(--acc); color: var(--accfg); text-transform: uppercase; }
        .tag.bad { background: #ff3b3b; color: #fff; }
        .hname { overflow-wrap: anywhere; }
        .hmeta { color: #8b93a1; font-size: 11px; }
        .empty { color: #8b93a1; font-size: 13px; padding: 16px 0; text-align: center; }
        .row2 { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
        textarea { width: 100%; margin-top: 6px; background: #1b1f25; color: #e7e9ee; border: 1px solid #2a2f37; border-radius: 8px; padding: 8px; font: 13px/1.4 system-ui, sans-serif; resize: vertical; }
        .toast { background: #111418; color: #e7e9ee; border: 1px solid var(--acc); border-radius: 10px; padding: 10px 14px; font-size: 13px; box-shadow: 0 8px 24px rgba(0,0,0,.5); }
      </style>
      <div class="back" part="back">
        <div class="panel" role="dialog" aria-label="Kick Lite settings">
          <h2>Kick Lite <button class="x" data-act="close" aria-label="Close">×</button></h2>
          <h3>Video</h3>
          <label class="row"><span>Auto-select highest quality</span><input type="checkbox" data-k="autoQuality"></label>
          <label class="row"><span>Max quality</span>
            <select data-k="qualityCap"><option value="0">Best available</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="360">360p</option></select></label>
          <label class="row"><span>Stop autoplay previews<span class="sub">Home, browse and category pages</span></span><input type="checkbox" data-k="stopPreviews"></label>
          <h3>Rewards</h3>
          <label class="row"><span>Auto-claim drops + daily/weekly rewards</span><input type="checkbox" data-k="autoClaim"></label>
          <label class="row"><span>Check every</span>
            <select data-k="claimEveryMin"><option value="2">2 min</option><option value="5">5 min</option><option value="10">10 min</option><option value="15">15 min</option><option value="30">30 min</option></select></label>
          <div class="row2"><button data-act="claim">Claim now</button><button data-act="history">Claim history</button></div>
          <p class="status" data-status></p>
          <h3>Chat</h3>
          <label class="row"><span>Static emotes<span class="sub">Freeze animated emotes on their first frame</span></span><input type="checkbox" data-k="staticEmotes"></label>
          <label class="row"><span>Only show me + the streamer<span class="sub">Hides every other chatter · reload to apply</span></span><input type="checkbox" data-k="chatOnlyMe"></label>
          <label class="row"><span>My username<span class="sub">Filled in automatically when detected</span></span><input type="text" data-k="myName" data-type="str" placeholder="your Kick name" style="width:150px;background:#1b1f25;color:#e7e9ee;border:1px solid #2a2f37;border-radius:8px;padding:6px 8px;font-size:13px"></label>
          <label class="row"><span>Hide Subscribe, Gift subs and Get KICKs</span><input type="checkbox" data-k="hideMoney"></label>
          <h3>Theme</h3>
          <label class="row"><span>Custom accent color</span><input type="checkbox" data-k="accentOn"></label>
          <div class="colors" data-swatches></div>
          <label class="row"><span>Also recolor success greens</span><input type="checkbox" data-k="recolorAll"></label>
          <h3>AFK watch-time farming</h3>
          <label class="row"><span>AFK mode<span class="sub">160p, muted, video hidden · about 100 MB/hour · still counts as watching</span></span><input type="checkbox" data-k="afk"></label>
          <label class="row"><span>Farm a drop<span class="sub">Only watches channels that count for it</span></span>
            <select data-k="afkCampaign" data-type="str" style="max-width:190px"><option value="">None, use my list</option></select></label>
          <textarea data-k="afkList" data-type="str" rows="3" placeholder="Channels to farm, one per line (e.g. xqc). Used when no drop is picked."></textarea>
          <label class="row"><span>Switch when the stream ends<span class="sub">Or when it leaves the drop's category</span></span><input type="checkbox" data-k="afkSwitch"></label>
          <label class="row"><span>Hide chat while AFK<span class="sub">Less CPU and fewer emote downloads</span></span><input type="checkbox" data-k="afkHideChat"></label>
          <div class="row2"><button class="primary" data-act="afkstart">Start farming</button><button data-act="afkstop">Stop</button></div>
          <p class="status" data-afk></p>
          <h3>Performance & privacy</h3>
          <label class="row"><span>Reduce animations & blur</span><input type="checkbox" data-k="reduceEffects"></label>
          <label class="row"><span>Block trackers in-page<span class="sub">Backup for uBlock Origin · reload to apply</span></span><input type="checkbox" data-k="blockTelemetry"></label>
          <label class="row"><span>Block Stripe<span class="sub">Breaks buying subs/Kicks · reload to apply</span></span><input type="checkbox" data-k="blockStripe"></label>
          <div class="foot"><span>Alt+K opens this panel</span><button data-act="reset">Reset all</button></div>
        </div>
      </div>
      <div class="back hist">
        <div class="panel" role="dialog" aria-label="Auto-claim history">
          <h2>Claim history <button class="x" data-act="hclose" aria-label="Close">×</button></h2>
          <p class="status" data-hsum></p>
          <div class="row2">
            <button class="primary" data-act="hclaim">Claim now</button>
            <select data-hfilter><option value="ok">Claimed only</option><option value="all">Include failures</option></select>
            <button data-act="hclear">Clear</button>
          </div>
          <ul class="hlist"></ul>
        </div>
      </div>
      <div class="toasts"></div>`;
    document.documentElement.appendChild(host);
    toastBox = shadow.querySelector('.toasts');
    shadow.querySelectorAll('.back').forEach((back) => {
      back.addEventListener('click', (e) => { if (e.target === back) { closePanel(); closeHistory(); } });
    });
    shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePanel(); closeHistory(); } e.stopPropagation(); });
    shadow.querySelector('[data-act=history]').onclick = () => { closePanel(); openHistory(); };
    shadow.querySelector('[data-act=hclose]').onclick = closeHistory;
    shadow.querySelector('[data-act=hclaim]').onclick = () => runClaims(true);
    shadow.querySelector('[data-hfilter]').onchange = renderHistory;
    shadow.querySelector('[data-act=hclear]').onclick = () => {
      if (!confirm('Clear the Kick Lite claim history?')) return;
      try { localStorage.removeItem(HKEY); } catch {}
      renderHistory();
      updateBadges();
    };
    shadow.querySelectorAll('[data-k]').forEach((el) => {
      el.addEventListener('change', () => {
        const k = el.dataset.k;
        S[k] = el.type === 'checkbox' ? el.checked : el.dataset.type === 'str' ? el.value : Number(el.value);
        save();
        onSettingChanged(k);
      });
    });
    shadow.querySelector('[data-act=close]').onclick = closePanel;
    shadow.querySelector('[data-act=afkstart]').onclick = () => {
      S.afkList = shadow.querySelector('textarea[data-k=afkList]').value;
      S.afkCampaign = shadow.querySelector('select[data-k=afkCampaign]').value;
      S.afk = true;
      save();
      syncPanel();
      onSettingChanged('afk');
      afkStatus = 'Starting…';
      renderAfk();
      afkTick(true);
    };
    shadow.querySelector('[data-act=afkstop]').onclick = () => {
      S.afk = false;
      save();
      syncPanel();
      onSettingChanged('afk');
    };
    shadow.querySelector('[data-act=claim]').onclick = () => runClaims(true);
    shadow.querySelector('[data-act=reset]').onclick = () => {
      Object.assign(S, DEFAULTS);
      save();
      Object.keys(S).forEach(onSettingChanged);
      syncPanel();
    };
    syncPanel();
  }
  function renderSwatches() {
    const box = shadow.querySelector('[data-swatches]');
    box.innerHTML = '';
    for (const c of SWATCHES) {
      const b = document.createElement('button');
      b.className = 'sw' + (S.accent.toLowerCase() === c ? ' on' : '');
      b.style.background = c;
      b.title = c;
      b.onclick = () => setAccent(c);
      box.appendChild(b);
    }
    const pick = document.createElement('input');
    pick.type = 'color';
    pick.value = toHex(S.accent) || KICK_GREEN;
    pick.title = 'Pick any color';
    pick.oninput = () => setAccent(pick.value, false);
    pick.onchange = () => setAccent(pick.value);
    box.appendChild(pick);
  }
  function setAccent(c, rerender = true) {
    S.accent = c;
    S.accentOn = true;
    save();
    applyAccent();
    paintPanelAccent();
    shadow.querySelector('[data-k=accentOn]').checked = true;
    if (rerender) renderSwatches();
  }
  function paintPanelAccent() {
    const acc = S.accentOn ? (toHex(S.accent) || KICK_GREEN) : KICK_GREEN;
    host.style.setProperty('--acc', acc);
    host.style.setProperty('--accfg', luminance(acc) > 0.4 ? '#090b0f' : '#ffffff');
  }
  function syncPanel() {
    shadow.querySelectorAll('[data-k]').forEach((el) => {
      if (el.type === 'checkbox') el.checked = !!S[el.dataset.k];
      else el.value = String(S[el.dataset.k]);
    });
    renderSwatches();
    paintPanelAccent();
    renderStatus();
  }
  function renderStatus() {
    const el = shadow?.querySelector('[data-status]');
    if (el) el.textContent = claimStatus;
    if (shadow?.querySelector('.hist.open')) renderHistory();
  }
  function openPanel() {
    ensureHost();
    syncPanel();
    renderAfk();
    populateCampaigns();
    shadow.querySelector('.back:not(.hist)').classList.add('open');
  }
  async function populateCampaigns() {
    const sel = shadow?.querySelector('select[data-k=afkCampaign]');
    if (!sel) return;
    try {
      const list = await activeCampaigns();
      const keep = String(S.afkCampaign || '');
      sel.textContent = '';
      sel.add(new Option('None, use my list', ''));
      for (const c of list) {
        const reward = (c.rewards || []).map((r) => r.name).join(', ');
        sel.add(new Option(`${reward || c.name} · ${c.category ? c.category.name : 'any'} (${c.name})`.slice(0, 90), String(c.id)));
      }
      sel.value = keep;
      if (sel.value !== keep) sel.value = '';
    } catch (e) { log('campaigns', e); }
  }
  function closePanel() { shadow?.querySelector('.back:not(.hist)').classList.remove('open'); }
  function openHistory() {
    ensureHost();
    paintPanelAccent();
    renderHistory();
    shadow.querySelector('.hist').classList.add('open');
    try { localStorage.setItem(HSEEN, String(Date.now())); } catch {}
    updateBadges();
  }
  function closeHistory() { shadow?.querySelector('.hist')?.classList.remove('open'); }
  function renderHistory() {
    if (!shadow) return;
    const all = readHistory();
    const mode = shadow.querySelector('[data-hfilter]').value;
    const items = mode === 'all' ? all : all.filter((e) => e.ok);
    const ok = all.filter((e) => e.ok);
    const weekAgo = Date.now() - 7 * 864e5;
    shadow.querySelector('[data-hsum]').textContent =
      `${ok.length} claimed total · ${ok.filter((e) => e.t > weekAgo).length} in the last 7 days · ${claimStatus}`;
    const ul = shadow.querySelector('.hlist');
    ul.textContent = '';
    if (!items.length) {
      const li = document.createElement('div');
      li.className = 'empty';
      li.textContent = S.autoClaim ? 'Nothing claimed yet. Rewards show up here as they get claimed.' : 'Auto-claim is off (turn it on in settings).';
      ul.appendChild(li);
      return;
    }
    for (const e of items) {
      const li = document.createElement('li');
      const tag = document.createElement('span');
      tag.className = 'tag' + (e.ok ? '' : ' bad');
      tag.textContent = e.ok ? e.type : 'Failed';
      const name = document.createElement('span');
      name.className = 'hname';
      name.textContent = e.ok ? e.name : `${e.type}: ${e.name}`;
      const meta = document.createElement('span');
      meta.className = 'hmeta';
      meta.textContent = new Date(e.t).toLocaleString() + (e.ch ? ` · on /${e.ch}` : '') + (e.ok ? '' : ` · ${e.detail}`);
      li.append(tag, name, meta);
      ul.appendChild(li);
    }
  }
  function updateBadges() {
    const n = unseenCount();
    document.querySelectorAll('.kl-hist-badge').forEach((b) => {
      b.textContent = n > 99 ? '99+' : String(n);
      b.style.display = n ? 'flex' : 'none';
    });
  }
  function toast(msg) {
    log(msg);
    if (!document.documentElement) return;
    ensureHost();
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    toastBox.appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }
  function onSettingChanged(k) {
    switch (k) {
      case 'autoQuality': case 'qualityCap':
        seedQuality();
        if (S.autoQuality) ensureQuality(true);
        break;
      case 'afk': case 'afkHideChat':
        seedQuality();
        applyAfk();
        qDoneKey = '';
        ensureQuality(true);
        if (S.afk) afkTick(); else { afkStatus = 'Off'; renderAfk(); }
        break;
      case 'afkCampaign': case 'afkList': case 'afkSwitch': if (S.afk) afkTick(); break;
      case 'autoClaim': case 'claimEveryMin': scheduleClaims(); if (S.autoClaim) runClaims(); break;
      case 'staticEmotes': if (S.staticEmotes) freezeIn(document.body); else unfreezeAll(); break;
      case 'accentOn': case 'accent': case 'recolorAll': applyAccent(); if (shadow) paintPanelAccent(); break;
      case 'reduceEffects': applyPerf(); break;
      case 'hideMoney': applyMoney(); break;
      default: break;
    }
  }
  // Gear button in Kick's top bar (falls back to a small floating button).
  const GEAR = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const GIFT = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';
  const BADGE_CSS = 'position:absolute;top:2px;right:2px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:#ff3b3b;color:#fff;font:700 10px/16px system-ui,sans-serif;display:none;align-items:center;justify-content:center;pointer-events:none;';
  function makeBtn(cls, icon, title, onClick, baseClass) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls + ' ' + (baseClass || '');
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = icon;
    b.style.position = 'relative';
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); });
    return b;
  }
  function historyBtn(baseClass) {
    const b = makeBtn('kl-hist', GIFT, 'Auto-claim history', openHistory, baseClass);
    const badge = document.createElement('span');
    badge.className = 'kl-hist-badge';
    badge.style.cssText = BADGE_CSS;
    b.appendChild(badge);
    return b;
  }
  // Kick Lite entries inside Kick's own chat settings menu (the gear next to the chat box).
  function chatGear() {
    return document.querySelector('button[aria-label="Chat Settings"]') ||
      [...document.querySelectorAll('button')].find((b) => b.querySelector('svg[data-ds-icon="Settings"]') &&
        b.closest('[class*="chatroom"], [id*="chatroom"]'));
  }
  const OPEN_SEL = '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [data-radix-popper-content-wrapper]';
  let openBefore = new Set();
  document.addEventListener('pointerdown', (e) => {
    const g = chatGear();
    if (g && g.contains(e.target)) openBefore = new Set(document.querySelectorAll(OPEN_SEL));
  }, true);
  document.addEventListener('click', (e) => {
    const g = chatGear();
    if (!g || !g.contains(e.target)) return;
    const t0 = Date.now();
    (function look() {
      const box = [...document.querySelectorAll(OPEN_SEL)].find((el) => !openBefore.has(el) &&
        !el.matches('[data-testid="auth-modal"]') && !el.querySelector('[data-testid="auth-modal"]') &&
        el.getBoundingClientRect().width > 0);
      if (box) return keepInjected(box);
      if (Date.now() - t0 < 2000) setTimeout(look, 60);
    })();
  }, true);
  function keepInjected(box) {
    injectMenu(box);
    const iv = setInterval(() => {
      if (!box.isConnected || box.getAttribute('data-state') === 'closed') { clearInterval(iv); return; }
      injectMenu(box);
    }, 300);
  }
  function closeKickMenu() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }
  function injectMenu(box) {
    if (box.querySelector('.kl-menu')) return;
    const rows = [...box.querySelectorAll('button, a, label, [role^="menuitem"], [role="switch"]')]
      .filter((el) => el.getBoundingClientRect().width > 0);
    let row = rows[rows.length - 1];
    while (row && row.parentElement && row.parentElement !== box && row.parentElement.children.length === 1) row = row.parentElement;
    const parent = row ? row.parentElement : box;
    const sec = document.createElement('div');
    sec.className = 'kl-menu';
    sec.style.cssText = 'display:flex;flex-direction:column;gap:2px;margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.1);';
    const mkRow = (icon, label, fn, withBadge) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.cssText = 'display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:600;text-align:left;cursor:pointer;';
      b.innerHTML = icon.replace('width="20" height="20"', 'width="18" height="18"');
      const span = document.createElement('span');
      span.style.flex = '1';
      span.textContent = label;
      b.appendChild(span);
      if (withBadge) {
        const s = document.createElement('span');
        s.className = 'kl-hist-badge';
        s.style.cssText = BADGE_CSS.replace('position:absolute;top:2px;right:2px;', 'position:static;');
        b.appendChild(s);
      }
      b.addEventListener('mouseenter', () => { b.style.background = 'rgba(255,255,255,.08)'; });
      b.addEventListener('mouseleave', () => { b.style.background = 'transparent'; });
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeKickMenu();
        setTimeout(fn, 80); // let Kick's menu release focus/pointer locks first
      });
      return b;
    };
    sec.append(mkRow(GEAR, 'Kick Lite settings', openPanel), mkRow(GIFT, 'Claim history', openHistory, true));
    parent.appendChild(sec);
    updateBadges();
  }
  // Gift + gear buttons docked just left of Kick's chat gear (bottom right of the chat).
  // The dock is a fixed overlay outside Kick's React tree, so re-renders can't remove it.
  // With no chat on screen (AFK hides it, home page, etc.) it sits in the bottom-left corner.
  let dock = null;
  function ensureNavButton() {
    if (!document.body) return;
    if (!dock || !dock.isConnected) {
      dock = document.createElement('div');
      dock.id = 'kl-dock';
      const h = historyBtn('');
      const g = makeBtn('kl-gear', GEAR, 'Kick Lite settings (Alt+K)', openPanel, '');
      for (const b of [h, g]) {
        b.addEventListener('mouseenter', () => { b.style.background = 'rgba(255,255,255,.1)'; });
        b.addEventListener('mouseleave', () => { b.style.background = 'transparent'; });
      }
      dock.append(h, g);
      document.documentElement.appendChild(dock);
      updateBadges();
    }
    positionDock();
  }
  function positionDock() {
    if (!dock) return;
    const btnCss = (size) => `display:inline-flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;` +
      'border:0;border-radius:8px;background:transparent;color:#e7e9ee;cursor:pointer;padding:0;position:relative;';
    if (document.fullscreenElement) { dock.style.display = 'none'; return; }
    const g = chatGear();
    const r = g && g.getBoundingClientRect();
    const onScreen = r && r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0;
    if (onScreen) {
      const size = Math.max(28, Math.min(40, Math.round(r.height)));
      dock.style.cssText = `position:fixed;z-index:2147483640;display:flex;gap:2px;align-items:center;` +
        `top:${Math.round(r.top + (r.height - size) / 2)}px;left:${Math.round(r.left - size * 2 - 6)}px;`;
      for (const b of dock.children) b.style.cssText = btnCss(size);
    } else {
      dock.style.cssText = 'position:fixed;z-index:2147483640;display:flex;gap:2px;align-items:center;left:12px;bottom:12px;' +
        'padding:2px;background:#111418;border:1px solid #2a2f37;border-radius:12px;opacity:.9;';
      for (const b of dock.children) b.style.cssText = btnCss(34);
    }
  }
  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyK') { e.preventDefault(); openPanel(); }
  }, true);
  /* ------------------------------------------------------------------ *
   * Boot
   * ------------------------------------------------------------------ */
  applyPerf();
  onReady(() => {
    applyPerf();
    applyAccent();
    freezeIn(document.body);
    ensureNavButton();
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'attributes') {
          if (S.staticEmotes && m.target.matches?.(EMOTE_SEL)) freeze(m.target);
          continue;
        }
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          freezeIn(n);
          if (S.chatOnlyMe) {
            hideChatRow(n);
            if (n.querySelectorAll) n.querySelectorAll('[data-index]').forEach(hideChatRow);
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    setInterval(ensureNavButton, 500);
    window.addEventListener('resize', positionDock);
    document.addEventListener('fullscreenchange', positionDock);
    detectMyName();
    applyMoney();
    setInterval(hideMoneyButtons, 1500);
    applyAfk();
    setInterval(afkKeepAlive, 30000);
    setInterval(() => afkTick(), 120000);
    setTimeout(() => afkTick(), 10000);
    // Safety sweep for emotes React swapped in without a mutation we caught.
    setInterval(() => { if (S.staticEmotes) document.querySelectorAll(EMOTE_SEL).forEach(freeze); }, 3000);
  });
  window.addEventListener('load', () => { greenVars = null; applyAccent(); });
  window.addEventListener('kl:nav', () => setTimeout(() => { ensureNavButton(); if (S.accentOn && !greenVars?.length) { greenVars = null; applyAccent(); } }, 800));
})();
