(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var box = $('text'), playBtn = $('play'), stopBtn = $('stop'), pauseBtn = $('pause'), replayBtn = $('replay');
  var copyBtn = $('copy'), clearBtn = $('clear');
  var status = $('status'), now = $('now'), bar = $('bar');
  var played = false, cleared = null, lock = null, wanted = false;
  var supported = !!(window.Worker && window.WebAssembly && window.Audio);

  // Storage can be blocked; the site works without it.
  function load(store, key) { try { return window[store].getItem(key); } catch (e) { return null; } }
  function save(store, key, val) { try { window[store].setItem(key, val); } catch (e) {} }

  function say(msg, bad) { status.textContent = msg || ''; status.classList.toggle('bad', !!bad); }

  var ERRORS = {
    interrupted: 'Something else on your phone took over the sound. Press RESUME to carry on.',
    blocked: 'Your browser blocked the sound. Press RESUME to allow it.'
  };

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
    replayBtn.disabled = !(played && n);
  }
  function keep() { save('sessionStorage', 'freespeak-draft', box.value); }
  box.addEventListener('input', function () {
    cleared = null;
    if (!queued) { queued = true; requestAnimationFrame(refresh); }
    clearTimeout(saveTimer); saveTimer = setTimeout(keep, 400);
    voice.begin();
    clearTimeout(aheadTimer); aheadTimer = setTimeout(ahead, 350);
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
      player.stop();
      cleared = box.value; box.value = ''; say('Cleared.');
    }
    keep(); refresh(); ahead(); box.focus();
  });

  /* ---------- the voice ---------- */
  var aheadTimer = 0, tailTimer = 0;
  // Make the audio while the person is still typing, so START answers at once.
  function ahead() {
    clearTimeout(tailTimer);
    if (!supported || player.state !== 'idle') return;
    var list = FreeSpeak.plan(box.value, $('guess').checked);
    // The last piece is still being typed: wait for a pause before making it.
    voice.want(list.slice(0, -1));
    tailTimer = setTimeout(function () { if (player.state === 'idle') voice.want(list); }, 900);
  }
  function loadingText(part) {
    var pct = part === undefined ? '' : ' ' + Math.min(99, Math.floor(part * 100)) + '%';
    say('Downloading the voice' + pct + '. This happens once, about 95 MB.' + (wanted ? ' I\'ll start reading when it\'s ready.' : ' Keep typing.'));
  }
  var debug = /[?&]debug\b/.test(location.search), log = [];
  var firstTime = load('localStorage', 'freespeak-voice-ready') !== '1';
  var voice = FreeSpeak.Voice({
    progress: function (part) { if (firstTime) loadingText(part); },
    ready: function () {
      if (firstTime) say(wanted ? '' : 'The voice is ready.');
      firstTime = false;
      save('localStorage', 'freespeak-voice-ready', '1');
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    },
    failed: function (msg) {
      if (debug) log.push(msg);
      say('The voice couldn\'t load. Check your internet connection, then press START to try again.', true);
    },
    made: function (d) {
      if (!debug) return;
      log.push(d.seconds.toFixed(1) + 's of speech made in ' + d.took.toFixed(1) + 's');
      document.querySelector('.note').textContent = 'cores ' + (window.crossOriginIsolated ? 'many' : 'one') + ' | ' + log.slice(-12).join(' | ');
    }
  });
  var waitTimer = 0;
  var player = FreeSpeak.Player(voice, {
    state: onState,
    progress: onProgress,
    failed: function () {},
    waiting: function (on) {
      wanted = on;
      clearTimeout(waitTimer);
      if (!on) { if (!status.classList.contains('bad')) say(''); return; }
      waitTimer = setTimeout(function () { if (!firstTime) say('Getting her voice ready…'); }, 400);
    }
  });

  /* ---------- speed dial ---------- */
  // Percent of the voice's normal speed. The dial sweeps 270 degrees, open at the bottom.
  var MIN = 50, MAX = 150, STEP = 5, speed = 100, dial = $('dial');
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
    save('localStorage', 'freespeak-pace', speed);
    player.speed(speed / 100); // heard straight away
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
  $('guess').addEventListener('change', function () { save('localStorage', 'freespeak-guess', this.checked ? '1' : '0'); ahead(); });

  /* ---------- playback ---------- */
  function start() {
    if (!box.value.trim()) { say('Type something first, then press START.'); box.focus(); return; }
    played = true;
    say('');
    if (firstTime) loadingText();
    player.play(box.value, $('guess').checked); // exactly as typed
    refresh();
  }

  playBtn.addEventListener('click', function () {
    if (player.state === 'paused') { say(''); player.resume(); }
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
    if (info.error) say(ERRORS[info.error] || 'That part didn\'t come through. Press RESUME to try again.', true);
    wake(state === 'playing');
    if (state === 'idle' && !info.done) wanted = false;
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
  setSpeed(Number(load('localStorage', 'freespeak-pace')) || speed);
  player.speed(speed / 100);

  // A small helper unlocks all the processor cores for the voice. It takes effect
  // after one reload, done only on a first visit and only before any typing.
  var reloading = false;
  function getGoing() {
    if (reloading) return;
    // Later visits load the saved voice right away. A first visit waits for a tap
    // on the typing area, so nobody downloads 95 MB just by looking.
    if (!firstTime) { voice.begin(); ahead(); }
  }
  if (!supported) {
    playBtn.disabled = true;
    say('This browser can\'t run the voice. Try the latest Chrome, Edge or Safari. You can still type and copy.', true);
  } else {
    box.addEventListener('focus', function () { if (!reloading) voice.begin(); });
    if (!window.crossOriginIsolated && navigator.serviceWorker && window.isSecureContext && !load('sessionStorage', 'freespeak-cores')) {
      navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function () {
        if (voice.started || document.activeElement === box) return;
        save('sessionStorage', 'freespeak-cores', '1');
        if (load('sessionStorage', 'freespeak-cores') !== '1') return getGoing();
        reloading = true; keep(); location.reload();
      }).catch(getGoing);
      setTimeout(getGoing, 3000);
    } else getGoing();
  }
  window.addEventListener('pagehide', function () { keep(); player.stop(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) keep();
    else if (player.state === 'playing') { lock = null; wake(true); } // the browser drops the lock when hidden
  });
  refresh();
})();
