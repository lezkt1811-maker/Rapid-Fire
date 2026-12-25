/* FreeSpeak playback engine.
 *
 * Reads a string aloud with the browser's own speech engine, one short piece
 * at a time. The pieces are plain slices of the original string: joined back
 * together they always equal it exactly. Nothing is corrected or rewritten.
 *
 * Pause does not use speechSynthesis.pause(), because Android browsers treat
 * it as "stop" and cannot resume. Pausing here remembers the position and
 * cancels; resuming speaks again from the start of that word (or, for voices
 * that do not report word positions, from the start of the current piece).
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

  function split(text, max) {
    var out = [], pos = 0;
    while (pos < text.length) {
      var end = chunkEnd(text, pos, max);
      out.push(text.slice(pos, end));
      pos = end;
    }
    return out;
  }

  // Slower speech gets shorter pieces, so no piece runs long enough to be cut off.
  // Voices on the device have no such limit, so theirs stay long enough to flow well.
  function maxFor(rate, online) { return Math.max(online ? 40 : 100, Math.round(170 * Math.min(1.3, rate))); }

  function Player(synth, Utterance, on) {
    var state = 'idle', text = '', pos = 0, base = 0, end = 0;
    var voice = null, rate = 1, guess = true, breaks = [];
    var run = 0;          // bumped on every cancel, so late events are ignored
    var utter = null;     // kept referenced: Chrome can drop it otherwise
    var lastCancel = 0, tries = 0, startTimer = 0, watch = 0, goTimer = 0, sounded = false;

    function set(s, info) { state = s; on.state(s, info || {}); }
    function size() { return maxFor(rate, voice && voice.localService === false); }
    // End of the piece starting at `from`: the next guessed sentence end, if it comes first.
    function pieceEnd(from) {
      var stop = chunkEnd(text, from, size());
      for (var i = 0; guess && i < breaks.length && breaks[i] < stop; i++) if (breaks[i] > from) return breaks[i];
      return stop;
    }
    function progress(word) { on.progress({ text: text, pos: pos, base: base, end: end, word: word }); }

    function silence() {
      run++;
      clearTimeout(startTimer); clearTimeout(goTimer); clearInterval(watch);
      if (synth.speaking || synth.pending) { synth.cancel(); lastCancel = Date.now(); }
      utter = null;
    }

    // Some browsers drop speech requested in the instant after a cancel.
    function go() {
      var wait = 120 - (Date.now() - lastCancel);
      clearTimeout(goTimer);
      if (wait > 0) goTimer = setTimeout(speak, wait); else speak();
    }

    function finish() { silence(); pos = 0; set('idle', { done: true }); }

    function fail(code) {
      silence();
      set('paused', { error: code });
    }

    function speak() {
      if (state !== 'playing') return;
      // Whitespace-only pieces have nothing to say.
      while (pos < text.length && !text.slice(pos, pieceEnd(pos)).trim()) {
        pos = pieceEnd(pos);
      }
      if (pos >= text.length) return finish();

      base = pos;
      end = pieceEnd(pos);
      var id = ++run, started = false, quiet = 0;
      var u = utter = new Utterance(text.slice(base, end));
      if (voice) { u.voice = voice; u.lang = voice.lang.replace('_', '-'); }
      u.rate = rate;

      function live() { return id === run && state === 'playing'; }
      function begin() { started = sounded = true; tries = 0; clearTimeout(startTimer); }

      function next() {
        clearInterval(watch); clearTimeout(startTimer);
        tries = 0; pos = end; run++;
        progress(false);
        // A short breath between guessed sentences.
        if (guess && breaks.indexOf(pos) >= 0) goTimer = setTimeout(speak, 180 / rate); else speak();
      }
      function retry(code, delay) {
        silence();
        if (tries++ < 2) goTimer = setTimeout(speak, delay); else { tries = 0; fail(code); }
      }

      u.onstart = function () { if (live()) { begin(); progress(false); } };
      u.onboundary = function (e) {
        if (!live()) return;
        if (!started) begin();
        var i = base + e.charIndex;
        if (!(i >= pos && i < end)) return;
        while (i > base && /\S/.test(text[i - 1])) i--;
        pos = Math.max(pos, i);
        progress(e.name !== 'sentence');
      };
      u.onend = function () { if (live()) next(); };
      u.onerror = function (e) {
        if (!live()) return;
        var code = e.error || 'unknown';
        // Symbols or emoji only: some engines report an error instead of silence.
        if (!/[\p{L}\p{N}]/u.test(u.text) && /^(synthesis-failed|unknown|invalid-argument)$/.test(code)) return next();
        if (/^(canceled|interrupted)$/.test(code) && started) return fail('interrupted');
        if (/^(not-allowed|network|language-unavailable|voice-unavailable)$/.test(code)) return fail(code);
        retry(code, 300);
      };

      synth.resume();
      synth.speak(u);

      // The engine never began.
      startTimer = setTimeout(function () { if (live() && !started) retry('no-start', 200); }, 7000);

      // The engine went quiet without telling us it finished: pick up from the last known word.
      watch = setInterval(function () {
        if (!live() || !started) return;
        quiet = (synth.speaking || synth.pending) ? 0 : quiet + 1;
        if (quiet < 4) return;
        if (root.document && document.hidden) return;
        silence();
        // Repeating part of a sentence is better than skipping any of it.
        if (speak.lostAt === base) { speak.lostAt = -1; pos = end; } else speak.lostAt = base;
        speak();
      }, 500);
    }

    return {
      get state() { return state; },
      get sounded() { return sounded; },
      play: function (t) {
        silence();
        text = t; breaks = guessBreaks(t); pos = 0; base = 0; end = 0; tries = 0; speak.lostAt = -1;
        set('playing');
        progress(false);
        go();
      },
      pause: function () { if (state === 'playing') { silence(); set('paused'); } },
      resume: function () { if (state === 'paused') { tries = 0; set('playing'); go(); } },
      stop: function () { silence(); pos = base = end = 0; if (state !== 'idle') set('idle', { stopped: true }); },
      // Applies straight away, carrying on from the current word.
      setup: function (v, r, g) {
        if (v === voice && r === rate && g === guess) return;
        voice = v; rate = r; guess = g;
        if (state === 'playing') { silence(); go(); }
      }
    };
  }

  root.FreeSpeak = { Player: Player, split: split, guessBreaks: guessBreaks, chunkEnd: chunkEnd, maxFor: maxFor };
})(typeof window !== 'undefined' ? window : globalThis);
