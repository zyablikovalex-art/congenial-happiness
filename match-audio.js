"use strict";

// Самостоятельные стереодорожки двора и гола. Короткие эффекты синтезируем
// локально, чтобы менять тембр и громкость в зависимости от контакта.
window.MatchAudio = (() => {
  let ctx, bus, crowd, hiss;
  const pending = new Set();
  let live = false, paused = false, enabled = true;
  const clips = {};
  const button = document.getElementById("soundBtn");
  try { enabled = localStorage.getItem("matchSound") !== "off"; } catch (_) {}

  function sync() {
    button.setAttribute("aria-pressed", String(enabled));
    button.setAttribute("aria-label", enabled ? "Выключить звук" : "Включить звук");
    if (!ctx) return;
    const audible = enabled && !document.hidden && !paused;
    bus.gain.setTargetAtTime(audible ? 0.88 : 0, ctx.currentTime, 0.024);
    if (live && clips.yard && !crowd) {
      crowd = ctx.createBufferSource();
      crowd.buffer = clips.yard;
      crowd.loop = true;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.115, ctx.currentTime + 1.15);
      crowd.connect(gain); gain.connect(bus);
      crowd.start();
      crowd.volume = gain;
    } else if (!live && crowd) {
      crowd.volume.gain.cancelScheduledValues(ctx.currentTime);
      crowd.volume.gain.setTargetAtTime(0, ctx.currentTime, 0.09);
      crowd.stop(ctx.currentTime + 0.5);
      crowd = null;
    }
  }

  // Вызывается из обработчика жеста, в том числе у гостя до подключения.
  function unlock() {
    if (!enabled) return;
    try {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        bus = ctx.createGain();
        bus.connect(ctx.destination);
        hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const samples = hiss.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (ctx.state !== "running") ctx.resume().catch(() => {});
      for (const name of ["yard", "cheer"]) {
        if (clips[name] || pending.has(name)) continue;
        pending.add(name);
        fetch("./assets/audio/" + name + ".mp3")
          .then(r => r.arrayBuffer()).then(data => ctx.decodeAudioData(data))
          .then(buffer => { clips[name] = buffer; sync(); })
          .catch(() => {}).finally(() => pending.delete(name));
      }
      sync();
    } catch (_) { /* На устройствах без Web Audio матч остаётся доступен. */ }
  }

  function start() {
    live = true;
    sync();
  }
  function stop() {
    live = false;
    sync();
  }
  function pause(value) {
    if (paused !== value) { paused = value; sync(); }
  }

  function cheer() {
    if (!ctx || !live || !enabled || !clips.cheer?.duration) return;
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = clips.cheer;
    src.playbackRate.value = 0.96 + Math.random() * 0.09;
    gain.gain.value = 0.68;
    src.connect(gain); gain.connect(bus);
    src.start();
  }

  function hit(speed, metal = false, footstep = false) {
    if (!ctx || !enabled || !live || paused || document.hidden) return;
    const t = ctx.currentTime;
    const level = Math.min(0.19, speed * 0.00017);
    const tone = ctx.createOscillator(), gain = ctx.createGain();
    tone.frequency.setValueAtTime(metal ? 860 : footstep ? 106 : 185, t);
    tone.frequency.exponentialRampToValueAtTime(metal ? 680 : 52, t + 0.07);
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (metal ? 0.32 : 0.13));
    tone.connect(gain); gain.connect(bus);
    tone.start(t); tone.stop(t + 0.34);
    const attack = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), env = ctx.createGain();
    attack.buffer = hiss;
    filter.type = "bandpass";
    filter.frequency.value = (footstep ? 700 : 1650) + Math.random() * 540;
    env.gain.setValueAtTime(level * 1.8, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
    attack.connect(filter); filter.connect(env); env.connect(bus);
    attack.start(t, Math.random() * 0.8, 0.08);
  }

  function whistle(final = false) {
    if (!ctx || !enabled) return;
    for (const delay of final ? [0, 0.2, 0.42] : [0]) {
      const t = ctx.currentTime + delay;
      const duration = final && delay < 0.4 ? 0.15 : 0.41;
      for (const hz of [2140, 2176]) {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.frequency.setValueAtTime(hz * 0.88, t);
        osc.frequency.linearRampToValueAtTime(hz, t + 0.035);
        osc.frequency.linearRampToValueAtTime(hz * 0.96, t + duration);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.036, t + 0.02);
        g.gain.setValueAtTime(0.03, t + duration * 0.72);
        g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
        osc.connect(g); g.connect(bus); osc.start(t); osc.stop(t + duration);
      }
    }
  }

  button.addEventListener("click", () => {
    enabled = !enabled;
    try { localStorage.setItem("matchSound", enabled ? "on" : "off"); } catch (_) {}
    if (enabled) unlock();
    sync();
  });
  document.addEventListener("visibilitychange", sync);
  sync();
  return { unlock, start, stop, pause, hit, cheer, whistle };
})();
