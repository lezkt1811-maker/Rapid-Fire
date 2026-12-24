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
  function maxFor(rate) { return Math.round(170 * Math.min(1.3, rate)); }

  function Player(synth, Utterance, on) {
    var state = 'idle', text = '', pos = 0, base = 0, end = 0;
    var voice = null, rate = 1;
    var run = 0;          // bumped on every cancel, so late events are ignored
    var utter = null;     // kept referenced: Chrome can drop it otherwise
    var lastCancel = 0, tries = 0, startTimer = 0, watch = 0, goTimer = 0, sounded = false;

    function set(s, info) { state = s; on.state(s, info || {}); }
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
      while (pos < text.length && !text.slice(pos, chunkEnd(text, pos, maxFor(rate))).trim()) {
        pos = chunkEnd(text, pos, maxFor(rate));
      }
      if (pos >= text.length) return finish();

      base = pos;
      end = chunkEnd(text, pos, maxFor(rate));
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
        speak();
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
        text = t; pos = 0; base = 0; end = 0; tries = 0; speak.lostAt = -1;
        set('playing');
        progress(false);
        go();
      },
      pause: function () { if (state === 'playing') { silence(); set('paused'); } },
      resume: function () { if (state === 'paused') { tries = 0; set('playing'); go(); } },
      stop: function () { silence(); pos = base = end = 0; if (state !== 'idle') set('idle', { stopped: true }); },
      // Applies straight away, carrying on from the current word.
      setup: function (v, r) {
        if (v === voice && r === rate) return;
        voice = v; rate = r;
        if (state === 'playing') { silence(); go(); }
      }
    };
  }

  root.FreeSpeak = { Player: Player, split: split, chunkEnd: chunkEnd, maxFor: maxFor };
})(typeof window !== 'undefined' ? window : globalThis);
