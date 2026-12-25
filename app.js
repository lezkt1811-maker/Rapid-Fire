(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var box = $('text'), playBtn = $('play'), stopBtn = $('stop'), pauseBtn = $('pause'), replayBtn = $('replay');
  var copyBtn = $('copy'), clearBtn = $('clear'), voiceSel = $('voice'), onlineBox = $('online');
  var status = $('status'), now = $('now'), bar = $('bar');
  var synth = window.speechSynthesis;
  var supported = !!(synth && window.SpeechSynthesisUtterance);
  var player = null, voices = [], waiting = false, searching = supported, played = false, cleared = null, lock = null;

  // Storage can be blocked; the site works without it.
  function load(store, key) { try { return window[store].getItem(key); } catch (e) { return null; } }
  function save(store, key, val) { try { window[store].setItem(key, val); } catch (e) {} }

  function say(msg, bad) { status.textContent = msg || ''; status.classList.toggle('bad', !!bad); }

  var ERRORS = {
    'interrupted': 'Something else on your phone took over the sound. Press RESUME to carry on.',
    'not-allowed': 'Your browser blocked the sound. Press RESUME to allow it.',
    'network': 'This voice needs the internet. Choose another voice, then press RESUME.',
    'language-unavailable': 'This voice isn\'t installed. Choose another voice, then press RESUME.',
    'voice-unavailable': 'This voice isn\'t installed. Choose another voice, then press RESUME.'
  };
  var NO_VOICES = 'No voices found on this device, so I can\'t read aloud yet. On Android, open Settings, search for "text-to-speech", install a voice, then reload this page. You can still type and copy.';

  /* ---------- typing ---------- */
  var queued = false, saveTimer = 0;
  function refresh() {
    queued = false;
    var words = box.value.match(/\S+/g), n = words ? words.length : 0;
    $('count').textContent = n.toLocaleString();
    $('countLabel').textContent = n === 1 ? 'word' : 'words';
    copyBtn.disabled = !box.value;
    clearBtn.disabled = !box.value && cleared === null;
    clearBtn.textContent = cleared !== null ? 'Undo clear' : 'Clear';
    replayBtn.disabled = !(played && n && voices.length);
  }
  function keep() { save('sessionStorage', 'freespeak-draft', box.value); }
  box.addEventListener('input', function () {
    cleared = null;
    if (!queued) { queued = true; requestAnimationFrame(refresh); }
    clearTimeout(saveTimer); saveTimer = setTimeout(keep, 400);
  });

  copyBtn.addEventListener('click', function () {
    function ok() { say('Copied.'); }
    function old() {
      var a = box.selectionStart, b = box.selectionEnd;
      box.focus(); box.select();
      var done = false;
      try { done = document.execCommand('copy'); } catch (e) {}
      box.setSelectionRange(a, b);
      if (done) ok(); else say('Couldn\'t copy. Press and hold your text to copy it.', true);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(box.value).then(ok, old);
    else old();
  });

  clearBtn.addEventListener('click', function () {
    if (cleared !== null) { box.value = cleared; cleared = null; say(''); }
    else {
      waiting = false;
      if (player) player.stop();
      cleared = box.value; box.value = ''; say('Cleared.');
    }
    keep(); refresh(); box.focus();
  });

  /* ---------- voices ---------- */
  function key(v) { return v.voiceURI + '|' + v.lang; }
  function lang(v) { return v.lang.replace('_', '-'); }
  function langName(code) {
    try { return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }).of(code) || code; } catch (e) { return code; }
  }
  function isEnglish(v) { return /^en\b/i.test(lang(v)); }

  function chosen() {
    return voices.filter(function (v) { return key(v) === voiceSel.value; })[0] || null;
  }
  function applySettings() { if (player && chosen()) player.setup(chosen(), speed / 100, $('guess').checked); }

  function fillVoices() {
    var all = synth.getVoices() || [];
    var online = all.filter(function (v) { return v.localService === false; });
    $('onlineRow').hidden = !online.length;
    voices = onlineBox.checked ? all.slice() : all.filter(function (v) { return v.localService !== false; });
    if (!voices.length) {
      voiceSel.disabled = true;
      voiceSel.replaceChildren(new Option(searching && !all.length ? 'Loading voices…' : 'No voices found'));
      if (online.length) say('This device only has online voices. To use one, tick "Show online voices too".', true);
      refresh();
      return;
    }

    var home = (navigator.language || 'en').toLowerCase();
    function rank(v) { return (lang(v).toLowerCase() === home ? 0 : 1) + (v.default ? 0 : .5); }
    var sorted = voices.slice().sort(function (a, b) {
      return isEnglish(b) - isEnglish(a) ||
        (isEnglish(a) ? rank(a) - rank(b) : langName(lang(a)).localeCompare(langName(lang(b)))) ||
        a.name.localeCompare(b.name);
    });
    var groups = [document.createElement('optgroup'), document.createElement('optgroup')];
    groups[0].label = 'English'; groups[1].label = 'Other languages';
    var seen = {};
    sorted.forEach(function (v) {
      if (seen[key(v)]) return;
      seen[key(v)] = true;
      var label = v.name + ' (' + langName(lang(v)) + ')' + (v.localService === false ? ', online' : '');
      groups[isEnglish(v) ? 0 : 1].append(new Option(label, key(v)));
    });
    var want = voiceSel.disabled ? load('localStorage', 'freespeak-voice') : voiceSel.value;
    voiceSel.replaceChildren.apply(voiceSel, groups.filter(function (g) { return g.children.length; }));
    voiceSel.value = want && seen[want] ? want : key(sorted[0]);
    voiceSel.disabled = false;
    searching = false;
    if (status.textContent === NO_VOICES || /online voices/.test(status.textContent)) say('');
    applySettings();
    refresh();
    if (waiting) { waiting = false; start(); }
  }

  voiceSel.addEventListener('change', function () {
    save('localStorage', 'freespeak-voice', voiceSel.value);
    applySettings();
  });

  /* ---------- speed dial ---------- */
  // Percent of the voice's normal speed. The dial sweeps 270 degrees, open at the bottom.
  var MIN = 30, MAX = 150, STEP = 5, speed = 70, dial = $('dial'), settle = 0;
  function setSpeed(v) {
    speed = Math.max(MIN, Math.min(MAX, Math.round(v / STEP) * STEP));
    var turn = (speed - MIN) / (MAX - MIN) * 270;
    $('dialFill').setAttribute('stroke-dasharray', turn + ' ' + (360 - turn));
    $('dialKnob').setAttribute('transform', 'rotate(' + (135 + turn) + ' 60 60)');
    $('dialValue').textContent = speed + '%';
    dial.setAttribute('aria-valuemin', MIN);
    dial.setAttribute('aria-valuemax', MAX);
    dial.setAttribute('aria-valuenow', speed);
    dial.setAttribute('aria-valuetext', speed + ' percent of normal speed');
    $('slower').disabled = speed === MIN;
    $('faster').disabled = speed === MAX;
  }
  function changeSpeed(v) {
    setSpeed(v);
    save('localStorage', 'freespeak-dial', speed);
    // Wait until the dial settles, so the voice doesn't stutter while it turns.
    clearTimeout(settle); settle = setTimeout(applySettings, 300);
  }
  function turnTo(e, first) {
    var r = dial.getBoundingClientRect();
    var x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    if (Math.hypot(x, y) < r.width * .15) return; // too close to the middle to tell
    var turn = (Math.atan2(y, x) * 180 / Math.PI - 135 + 720) % 360;
    if (turn > 270) turn = turn > 315 ? 0 : 270;
    var v = MIN + turn / 270 * (MAX - MIN);
    // Dragging past an end stays there instead of flipping to the other end.
    if (!first && Math.abs(v - speed) > (MAX - MIN) / 2) return;
    changeSpeed(v);
  }
  var turning = false;
  dial.addEventListener('pointerdown', function (e) {
    if (e.button) return;
    turning = true;
    try { dial.setPointerCapture(e.pointerId); } catch (x) {}
    turnTo(e, true);
  });
  dial.addEventListener('pointermove', function (e) { if (turning) turnTo(e, false); });
  ['pointerup', 'pointercancel'].forEach(function (t) { dial.addEventListener(t, function () { turning = false; }); });
  dial.addEventListener('keydown', function (e) {
    var to = { ArrowUp: speed + STEP, ArrowRight: speed + STEP, ArrowDown: speed - STEP, ArrowLeft: speed - STEP, Home: MIN, End: MAX }[e.key];
    if (to === undefined) return;
    e.preventDefault(); changeSpeed(to);
  });
  $('slower').addEventListener('click', function () { changeSpeed(speed - STEP); });
  $('faster').addEventListener('click', function () { changeSpeed(speed + STEP); });
  $('guess').addEventListener('change', function () { save('localStorage', 'freespeak-guess', this.checked ? '1' : '0'); applySettings(); });
  onlineBox.addEventListener('change', function () {
    if (player) player.stop();
    fillVoices();
  });

  /* ---------- playback ---------- */
  function start() {
    if (!box.value.trim()) { say('Type something first, then press START.'); box.focus(); return; }
    if (!voices.length) {
      fillVoices();
      if (!voices.length) {
        if (searching) { waiting = true; say('Loading voices. I\'ll start as soon as they\'re ready.'); }
        else if ($('onlineRow').hidden) say(NO_VOICES, true);
        return;
      }
    }
    played = true;
    say('');
    applySettings();
    player.play(box.value); // exactly as typed
    refresh();
  }

  playBtn.addEventListener('click', function () {
    if (player.state === 'paused') { say(''); applySettings(); player.resume(); }
    else start();
  });
  pauseBtn.addEventListener('click', function () { player.pause(); });
  stopBtn.addEventListener('click', function () { player.stop(); });
  replayBtn.addEventListener('click', start);

  // Keep the screen awake while speaking: a sleeping phone cuts the voice off.
  function wake(on) {
    if (!navigator.wakeLock) return;
    if (on && !lock) {
      lock = navigator.wakeLock.request('screen');
      lock.catch(function () { lock = null; });
    } else if (!on && lock) {
      var l = lock; lock = null;
      l.then(function (x) { x.release(); }, function () {});
    }
  }

  function onState(state, info) {
    document.body.dataset.state = state;
    playBtn.textContent = state === 'paused' ? 'RESUME' : 'START';
    playBtn.disabled = state === 'playing';
    pauseBtn.disabled = state !== 'playing';
    stopBtn.disabled = state === 'idle';
    now.hidden = state === 'idle';
    if (state === 'idle') bar.style.transform = 'scaleX(' + (info.done ? 1 : 0) + ')';
    if (info.done) say('Finished.');
    if (info.error) say(ERRORS[info.error] || 'The voice stopped responding. Press RESUME to try again, or choose another voice.', true);
    wake(state === 'playing');
  }

  function onProgress(p) {
    bar.style.transform = 'scaleX(' + (p.text.length ? p.pos / p.text.length : 0) + ')';
    var piece = p.text.slice(p.pos, p.end);
    if (!p.word) { now.textContent = piece; return; }
    var word = (piece.match(/^\S+/) || [''])[0], b = document.createElement('b');
    b.textContent = word;
    now.replaceChildren(b, piece.slice(word.length));
  }

  /* ---------- start up ---------- */
  box.value = load('sessionStorage', 'freespeak-draft') || box.value;
  $('guess').checked = load('localStorage', 'freespeak-guess') !== '0';
  setSpeed(Number(load('localStorage', 'freespeak-dial')) || speed);

  if (!supported) {
    playBtn.disabled = true;
    voiceSel.replaceChildren(new Option('Not available'));
    say('This browser can\'t read text aloud. Try opening this page in Chrome, Edge or Safari. You can still type and copy.', true);
  } else {
    player = FreeSpeak.Player(synth, window.SpeechSynthesisUtterance, { state: onState, progress: onProgress });
    synth.cancel(); // silence anything left over from a previous visit
    if (synth.addEventListener) synth.addEventListener('voiceschanged', fillVoices);
    else synth.onvoiceschanged = fillVoices;
    fillVoices();
    // Not every browser announces its voices, so also look for them.
    var looks = 0, poll = setInterval(function () {
      if (voices.length) return clearInterval(poll);
      if (++looks === 20) {
        clearInterval(poll);
        searching = waiting = false;
        fillVoices();
        if (!voices.length && $('onlineRow').hidden) say(NO_VOICES, true);
      } else if ((synth.getVoices() || []).length) fillVoices();
    }, 250);
    window.addEventListener('pagehide', function () { keep(); player.stop(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) keep();
      else if (player.state === 'playing') { lock = null; wake(true); } // the browser drops the lock when hidden
    });
  }
  refresh();
})();
