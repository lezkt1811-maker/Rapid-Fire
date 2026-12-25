/* FreeSpeak playback.
 *
 * The text is cut into pieces that are plain slices of the original: joined
 * together they always equal it exactly. A background worker turns each piece
 * into sound on this device, ahead of time, and the player plays them in order.
 */
(function (root) {
  'use strict';

  // Where the piece that starts at `pos` should end. Always > pos.
  function chunkEnd(text, pos, max) {
    if (text.length - pos <= max) return text.length;
    var win = text.slice(pos, pos + max);
    var min = Math.floor(max * 0.4);
    var patterns = [/\n+|[.!?…]+["'”’)\]]*\s+|[。！？]+/g, /[,;:—，、；：]\s+|[，、；：]/g, /\s+/g];
    for (var i = 0; i < patterns.length; i++) {
      var m, best = 0;
      while ((m = patterns[i].exec(win))) best = m.index + m[0].length;
      if (best && (best >= min || i === 2)) return pos + best;
    }
    // One enormous unbroken word: cut between whole characters, never inside one.
    var cut = 0;
    if (root.Intl && Intl.Segmenter) {
      var it = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.slice(pos, pos + max + 40));
      for (var s of it) { if (s.index > max) break; cut = s.index; }
    }
    if (!cut) {
      cut = max;
      if (/[\uD800-\uDBFF]/.test(text[pos + cut - 1])) cut--;
    }
    return pos + cut;
  }

  /* ---------- guessing where sentences end ----------
   * For text typed without full stops. This only returns positions where the
   * voice should take a breath; the text itself is never touched. It looks for
   * words that usually open a new English thought ("i went", "but", "why did")
   * and leaves alone the ones that carry on the last ("i think i", "if you").
   */
  function set(s) { return new Set(s.split(' ')); }
  var SUBJECT = set("i we he she they i'm im i've ive i'll i'd we're we've we'll he's hes she's shes they're theyre they've they'll");
  var MAYBE = set("you it this that there you're youre you've youll you'll it's its that's thats there's theres it'll my");
  var VERB = set("am is are was were be been have has had do does did don't dont doesn't doesnt didn't didnt can can't cant cannot could couldn't couldnt will won't wont would wouldn't wouldnt should shouldn't shouldnt might must may gonna gotta wanna want wants wanted need needs needed think thinks thought know knows knew feel feels felt love loves loved like likes liked hate hates hated just really never always still also only even ever actually probably kinda went go goes got get gets came come see saw said says say told guess hope wish mean make makes made take took keep keeps kept try tried looks look sounds seems seemed feels started start used wonder remember forgot ate woke");
  var ASK = set("what why how who when where");
  var AUX = set("is are was were am do does did can could will would should have has isn't dont don't didn't didnt can't cant");
  // After these words a new subject is still part of the same thought.
  var HOLD = set("a an the my your his her our their its of to in on at by for from with without about into onto over under between through during against than as like if when while where why how who whom which what that because cause cuz since until till before after though although unless whether whenever wherever whatever whoever and or but nor so then yet think thinks thought know knows knew say says said feel feels felt hope hopes hoped guess wish believe mean means tell tells told sure swear bet remember forget forgot realize realized wonder wondering see saw heard hear is are was were am be been do does did don't dont didn't didnt can could will would should might must have has had not just really very too also only even everything anything something nothing all everyone every each any no maybe perhaps well ok okay oh anyway anyways yeah yes now actually honestly basically suddenly sometimes i we he she they you");
  var OPEN = set("anyway anyways okay ok oh yeah honestly basically suddenly actually sometimes maybe however plus");

  function openerScore(w, i) {
    var a = w[i - 1], b = w[i], c = w[i + 1] || '';
    function subject(x) { return SUBJECT.has(x) || MAYBE.has(x); }
    if (b === 'and') return SUBJECT.has(c) || c === 'then' || c === 'so' || (MAYBE.has(c) && VERB.has(w[i + 2])) ? 2.4 : 0.8;
    if (b === 'but') return 2.6;
    if (b === 'so' || b === 'then' || b === 'now' || b === 'well' || b === 'also') {
      return a !== 'and' && a !== 'but' && !(b === 'so' && HOLD.has(a) && AUX.has(a)) && (subject(c) || ASK.has(c)) ? 2.8 : 0;
    }
    if (b === 'because' || b === 'cuz' || b === 'which') return 0.9;
    if (HOLD.has(a)) return 0;
    var a2 = w[i - 2] || '', a3 = w[i - 3] || '';
    // "told me they", "the time i went", "the one she wanted" run on.
    if (/^(me|him|her|us|them)$/.test(a) && /^(tell|tells|told|show|showed|promised|asked)$/.test(a2)) return 0;
    if (/^(things?|way|times?|day|ones?)$/.test(a) && a3 !== 'all' && /^(the|a|an|every|any|this|that|first|last|next|only)$/.test(a2)) return 0;
    if (OPEN.has(b)) return 2.6;
    if (ASK.has(b)) return AUX.has(c) ? 2.8 : 0;
    if (SUBJECT.has(b)) {
      var s = b.length > 2 && /'|^(im|ive|hes|shes|theyre)$/.test(b) || VERB.has(c) ? 3 : 2;
      // "the dog i saw": the subject belongs to the thing just named.
      return /^(the|a|an|every|any|this|that)$/.test(a2) && !/^(on|in|at|to|all)$/.test(a3) ? s - 1.4 : s;
    }
    if (MAYBE.has(b)) {
      if (/^(it's|that's|thats|there's|theres|you're|youre|you've|you'll|it'll)$/.test(b)) return 2.8;
      if (b === 'its' && /^(the|a|an|not|so|just|been|like|too|really)$/.test(c)) return 2.6;
      if (b === 'my') return VERB.has(w[i + 2]) ? 2.2 : 0;
      return b !== 'its' && VERB.has(c) ? 2.4 : 0;
    }
    return 0;
  }

  function guessBreaks(text) {
    var out = [], span = [], m, re = /\S+/g, last = 0;
    function flush(ended) {
      var n = span.length;
      // Short runs, and ordinary sentences that already have a full stop, stay whole.
      if (n >= (ended ? 26 : 8)) {
        var w = span.map(function (t) { return t.w; }), from = 0, best = 0, bestScore = 0;
        for (var i = 1; i <= n - 3; i++) {
          var len = i - from;
          if (len < 4) continue;
          var s = openerScore(w, i);
          if (!s) continue;
          s += Math.min(len, 16) * 0.1;
          if (s >= bestScore) { best = i; bestScore = s; }
          if (s >= 3) { out.push(span[i].at); from = i; best = bestScore = 0; }
          else if (len >= 20 && best && bestScore >= 2) { out.push(span[best].at); i = from = best; best = bestScore = 0; }
        }
      }
      span = [];
    }
    while ((m = re.exec(text))) {
      // A new line is a new thought.
      if (m.index && text.slice(last, m.index).indexOf('\n') >= 0) { flush(false); out.push(m.index); }
      span.push({ at: m.index, w: m[0].toLowerCase().replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '') });
      last = m.index + m[0].length;
      if (/[.!?…。！？]["'”’)\]]*$/.test(m[0])) flush(true);
    }
    flush(false);
    return out;
  }

  // Where each full stop, question mark or exclamation mark ends a sentence.
  function sentenceEnds(text) {
    var out = [], m, re = /(\S+)\s+(?=\S)/g;
    while ((m = re.exec(text))) {
      if (/[.!?…]["'”’)\]]*$/.test(m[1]) && !/^["'“‘(]*(mr|mrs|ms|dr|st|vs|jr|sr|[a-z])\.$/i.test(m[1])) out.push(re.lastIndex);
    }
    return out;
  }

  var FIRST = 90, REST = 170;

  // Cut the text into the pieces that will be spoken. Joined together they are the text.
  function plan(text, guess) {
    var stops = sentenceEnds(text);
    if (guess) stops = stops.concat(guessBreaks(text));
    stops.sort(function (a, b) { return a - b; });
    var out = [], pos = 0, s = 0;
    while (pos < text.length) {
      // A short first piece gets the voice going sooner.
      var end = chunkEnd(text, pos, out.length ? REST : FIRST), stop = end === text.length;
      while (s < stops.length && stops[s] <= pos) s++;
      if (s < stops.length && stops[s] <= end) { end = stops[s]; stop = true; }
      var raw = text.slice(pos, end);
      out.push({ start: pos, end: end, say: spoken(raw, stop), tail: stop ? 0.28 : 0.04 });
      pos = end;
    }
    return out;
  }

  // What the voice engine is handed. The words are untouched; a piece with no
  // punctuation gets a closing mark so her tone falls, or rises for a question.
  function spoken(raw, stop) {
    var t = raw.replace(/\s+/g, ' ').trim();
    if (!/[\p{L}\p{N}]/u.test(t)) return ''; // nothing but symbols or emoji
    if (/[.!?…,;:]["'”’)\]]*$/.test(t)) return t;
    if (!stop) return t + ',';
    var w = t.toLowerCase().replace(/[‘’]/g, "'").split(' ');
    while (w.length > 2 && /^(and|but|so|ok|okay|then|well|now)$/.test(w[0])) w.shift();
    var asks = ASK.has(w[0]) && AUX.has(w[1]) || /^(is|are|do|does|did|can|could|will|would|should|have|has|am)$/.test(w[0]) && (SUBJECT.has(w[1]) || MAYBE.has(w[1]));
    return t + (asks ? '?' : '.');
  }

  /* ---------- the voice ---------- */
  function Voice(on) {
    var worker = null, ready = false, busy = null, wants = [], made = new Map(), waiting = new Map(), n = 0;

    function key(p) { return p.tail + '|' + p.say; }
    function begin() {
      if (worker) return;
      worker = new Worker('voice-worker.js?v=4', { type: 'module' });
      worker.onmessage = function (e) {
        var d = e.data;
        if (d.type === 'progress') return on.progress(d.part);
        if (d.type === 'ready') { ready = true; on.ready(); return pump(); }
        if (d.type === 'made') {
          if (busy && busy.id === d.id) {
            var k = busy.key; busy = null;
            var item = { url: URL.createObjectURL(new Blob([d.buffer], { type: 'audio/wav' })), seconds: d.seconds };
            made.set(k, item);
            on.made && on.made(d);
            settle(k, null, item);
            trim();
          }
          return pump();
        }
        fail(d.message, d.id);
      };
      worker.onerror = function (e) { e.preventDefault && e.preventDefault(); fail(e.message || 'worker'); };
      worker.postMessage({ type: 'load' });
    }
    function settle(k, err, item) {
      var list = waiting.get(k) || []; waiting.delete(k);
      list.forEach(function (f) { f(err, item); });
    }
    function fail(msg, id) {
      if (ready && id !== undefined) { // one piece failed
        if (busy && busy.id === id) { var k = busy.key; busy = null; settle(k, 'piece'); }
        return pump();
      }
      if (worker) worker.terminate();
      worker = null; ready = false; busy = null; wants = [];
      on.failed(msg);
      Array.from(waiting.keys()).forEach(function (k) { settle(k, 'load'); });
    }
    function pump() {
      if (!ready || busy) return;
      while (wants.length) {
        var p = wants.shift();
        if (!p.say || made.has(key(p))) continue;
        busy = { id: ++n, key: key(p) };
        worker.postMessage({ type: 'make', id: n, text: p.say, tail: p.tail });
        return;
      }
    }
    // Forget the oldest audio so a long session doesn't fill the phone's memory.
    function trim() {
      var it = made.keys();
      while (made.size > 500) { var k = it.next().value; URL.revokeObjectURL(made.get(k).url); made.delete(k); }
    }
    return {
      get ready() { return ready; },
      get started() { return !!worker; },
      begin: begin,
      // Make these next, in this order. Replaces any earlier list.
      want: function (list) { wants = list.slice(); pump(); },
      get: function (p, cb) {
        var k = key(p), hit = made.get(k);
        if (hit) { made.delete(k); made.set(k, hit); return cb(null, hit); }
        waiting.set(k, (waiting.get(k) || []).concat(cb));
        begin(); pump();
      },
      has: function (p) { return !p.say || made.has(key(p)); }
    };
  }

  // A moment of silence, played on the first tap so the browser allows sound afterwards.
  var HUSH = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAwF0AAIC7AAACABAAZGF0YQIAAAAAAA==';

  function Player(voice, on) {
    var audio = new Audio(), state = 'idle', text = '', pieces = [], i = 0, run = 0, rate = 1, loaded = -1, unlocked = false, tick = 0;
    audio.preservesPitch = audio.webkitPreservesPitch = true;

    function set(s, info) {
      state = s; on.state(s, info || {});
      clearInterval(tick);
      if (s === 'playing') tick = setInterval(where, 120);
    }
    function pace() { audio.defaultPlaybackRate = audio.playbackRate = rate; }
    function where() {
      var p = pieces[i];
      if (!p) return;
      var pos = p.start, on_ = loaded === i && audio.duration > 0;
      if (on_) {
        var speech = Math.max(0.1, audio.duration - p.tail);
        pos = p.start + Math.floor(Math.min(0.999, audio.currentTime / speech) * (p.end - p.start));
        while (pos > p.start && /\S/.test(text[pos - 1])) pos--;
      }
      on.progress({ text: text, pos: pos, end: p.end, word: on_ });
    }
    function sound() {
      pace();
      var id = run, r = audio.play();
      if (r) r.catch(function (e) {
        if (id !== run || state !== 'playing' || e.name === 'AbortError') return;
        set('paused', { error: e.name === 'NotAllowedError' ? 'blocked' : 'sound' });
      });
    }
    function step() {
      while (i < pieces.length && !pieces[i].say) i++;
      if (i >= pieces.length) { i = 0; loaded = -1; run++; return set('idle', { done: true }); }
      var id = ++run, at = i;
      loaded = -1;
      voice.want(pieces.slice(i));
      where();
      if (!voice.has(pieces[i])) on.waiting(true);
      voice.get(pieces[i], function (err, item) {
        if (id !== run) return;
        on.waiting(false);
        if (err === 'load') { set('idle', {}); return on.failed(); }
        if (err) return set('paused', { error: 'piece' });
        audio.src = item.url; loaded = at;
        if (state === 'playing') sound();
      });
    }
    audio.addEventListener('ended', function () { if (state === 'playing' && loaded === i) { i++; step(); } });
    // A phone call or another app stopped the sound.
    audio.addEventListener('pause', function () {
      if (state === 'playing' && loaded === i && !audio.ended && audio.currentTime < audio.duration - 0.05) set('paused', { error: 'interrupted' });
    });

    return {
      get state() { return state; },
      get audio() { return audio; },
      play: function (t, guess) {
        if (!unlocked) { unlocked = true; audio.src = HUSH; var r = audio.play(); if (r) r.catch(function () {}); }
        else audio.pause();
        run++; loaded = -1;
        text = t; pieces = plan(t, guess); i = 0;
        set('playing');
        step();
      },
      pause: function () { if (state === 'playing') { set('paused'); audio.pause(); } },
      resume: function () {
        if (state !== 'paused') return;
        set('playing');
        if (loaded === i) sound(); else step();
      },
      stop: function () {
        run++; loaded = -1; i = 0;
        if (state !== 'idle') set('idle', { stopped: true });
        audio.pause(); on.waiting(false);
      },
      speed: function (r) { rate = r; pace(); }
    };
  }

  root.FreeSpeak = { Player: Player, Voice: Voice, plan: plan, guessBreaks: guessBreaks, chunkEnd: chunkEnd };
})(typeof window !== 'undefined' ? window : globalThis);
