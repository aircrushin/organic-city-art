(function () {
  "use strict";

  // One-second slots cut from Orion's Belt at 0.475, 0.985, 4.46 and 22.748 s.
  const EB = 0, G = 1, BB = 2, KICK = 3;
  const NOTES = [BB, EB, G];
  // Orion's Belt: 144 seconds, 288 half-second pulses. Hat peaks sit on
  // the grid (median +2 ms); syncopated kicks are accents, not a new tempo.
  const BPM = 120;
  const BEAT = 60 / BPM;
  const EFFECT_LEVEL = 0.16;

  function createOrganicAudio() {
    const music = document.getElementById("background-music");
    const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let reducedMotion = Boolean(motionQuery?.matches);
    let enabled = true;
    let audioCtx, musicGain, effects, effectOutput, airGain, airFilter, airPanner;
    let musicDuck;
    let cues;
    const voices = new Set();
    let lastGlide = -Infinity;
    let lastAccent = -Infinity;
    let lastRabbitState = null;

    function smooth(param, value, time = 0.2) {
      param.setTargetAtTime(value, audioCtx.currentTime, time);
    }

    async function loadCues() {
      try {
        const response = await fetch("assets/music/orions-belt-cues.wav");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        cues = await audioCtx.decodeAudioData(await response.arrayBuffer());
      } catch (error) {
        console.warn("Using soft tones instead of samples", error);
      }
    }

    function setup() {
      const compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 18;
      compressor.ratio.value = 3.2;
      compressor.attack.value = 0.012;
      compressor.release.value = 0.45;
      compressor.connect(audioCtx.destination);

      if (music) {
        musicGain = audioCtx.createGain();
        musicGain.gain.value = 0;
        audioCtx.createMediaElementSource(music).connect(musicGain);
        musicDuck = audioCtx.createGain();
        musicGain.connect(musicDuck).connect(compressor);
      }

      effects = audioCtx.createGain();
      effectOutput = audioCtx.createGain();
      effectOutput.gain.value = EFFECT_LEVEL;
      effects.connect(effectOutput).connect(compressor);
      // A single quiet, dark repeat rather than a feedback loop.
      const delay = audioCtx.createDelay();
      delay.delayTime.value = BEAT * 0.75;
      const lowpass = audioCtx.createBiquadFilter();
      lowpass.frequency.value = 720;
      const wet = audioCtx.createGain();
      wet.gain.value = 0.13;
      effects.connect(delay).connect(lowpass).connect(wet).connect(effectOutput);

      // Only a breath of filtered noise follows motion; leave the bass to the record.
      const noise = audioCtx.createBufferSource();
      noise.buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
      const data = noise.buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noise.loop = true;
      airFilter = audioCtx.createBiquadFilter();
      airFilter.type = "bandpass";
      airFilter.frequency.value = 410;
      airFilter.Q.value = 0.8;
      airGain = audioCtx.createGain();
      airGain.gain.value = 0;
      noise.connect(airFilter).connect(airGain);
      if (audioCtx.createStereoPanner) {
        airPanner = audioCtx.createStereoPanner();
        airGain.connect(airPanner).connect(effects);
      } else {
        airGain.connect(effects);
      }
      noise.start();
      loadCues();
    }

    function ensureContext() {
      if (!enabled) return false;
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return false;
        audioCtx = new Ctx();
        setup();
      }
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      if (music && music.paused) {
        musicGain.gain.setValueAtTime(0, audioCtx.currentTime);
        smooth(musicGain.gain, 0.36, 0.35);
        music.play().catch((error) => {
          if (error.name !== "AbortError" && error.name !== "NotAllowedError") {
            console.warn("Background music unavailable", error);
          }
        });
      }
      return true;
    }

    function playCue(slot, volume, x, { rate = 0.5, delay = 0, duration = 1.35 } = {}) {
      if (!enabled || !audioCtx || voices.size >= 8) return;
      const start = audioCtx.currentTime + delay;
      // Give foreground hits room without pumping on footsteps or delayed notes.
      if (!delay && volume >= 0.05) {
        volume *= 1.2;
        if (musicDuck) {
          const gain = musicDuck.gain;
          gain.cancelScheduledValues(start);
          gain.setTargetAtTime(0.92, start, 0.02);
          gain.setTargetAtTime(1, start + 0.16, 0.22);
        }
      }
      const length = Math.min(duration, 1 / rate);
      const source = cues ? audioCtx.createBufferSource() : audioCtx.createOscillator();
      if (cues) {
        source.buffer = cues;
        source.playbackRate.value = rate;
      } else {
        // Immediate feedback while the small sample bank is decoding.
        source.frequency.value = [622, 784, 466, 65][slot] * rate;
        volume *= 0.22;
      }
      const envelope = audioCtx.createGain();
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(volume, start + (slot === KICK ? 0.016 : 0.055));
      envelope.gain.setTargetAtTime(0, start + length * 0.25, length * 0.15);
      source.connect(envelope);
      if (audioCtx.createStereoPanner) {
        const panner = audioCtx.createStereoPanner();
        panner.pan.value = (x * 2 - 1) * (reducedMotion ? 0.12 : 0.42);
        envelope.connect(panner).connect(effects);
      } else {
        envelope.connect(effects);
      }
      voices.add(source);
      source.onended = () => voices.delete(source);
      if (cues) source.start(start, slot);
      else source.start(start);
      source.stop(start + length);
    }

    function noteFor(sample) {
      const hue = ((sample.h % 360) + 360) % 360;
      return NOTES[Math.floor(hue / 120)];
    }

    function beginAccent() {
      if (!ensureContext() || audioCtx.currentTime - lastAccent < 0.15) return false;
      lastAccent = audioCtx.currentTime;
      return true;
    }

    function triggerResonance(sample, x) {
      if (beginAccent()) playCue(noteFor(sample), 0.105, x);
    }

    function triggerSupernova(sample, x, power) {
      if (!beginAccent()) return;
      const first = NOTES.indexOf(noteFor(sample));
      const level = 0.08 + Math.min(1, power) * 0.035;
      for (let i = 0; i < (reducedMotion ? 2 : 3); i++) {
        playCue(NOTES[(first + i) % 3], level * 0.7 ** i, x, { delay: i * BEAT / 2 });
      }
    }

    function triggerEcho(sample, x) {
      if (!beginAccent()) return;
      playCue(noteFor(sample), 0.085, x, { rate: 0.25, duration: 1.7 });
      if (!reducedMotion) playCue(EB, 0.035, 1 - x, { delay: BEAT });
    }

    function triggerGlideSpark(sample, x, speed) {
      if (!enabled || !audioCtx) return;
      const now = audioCtx.currentTime;
      if (now - lastGlide < (reducedMotion ? BEAT : BEAT / 2) || now - lastAccent < 0.2) return;
      lastGlide = now;
      playCue(noteFor(sample), 0.018 + Math.min(1, speed) * 0.018, x, { rate: 1, duration: 0.55 });
    }

    function triggerRabbitState(state, x = 0.72, charge = 0, engaged = true) {
      const previous = lastRabbitState;
      lastRabbitState = state;
      if (state === previous || !ensureContext()) return;
      const level = engaged ? 1 : 0.32;
      if (state === "land") {
        playCue(KICK, 0.09 * level, x, { rate: 1.35, duration: 0.19 });
      } else if (state === "jump" || state === "warp") {
        const gain = audioCtx.currentTime - lastAccent < 0.2 ? 0.025 : 0.055;
        playCue(G, gain * level, x, { duration: 0.65 + charge * 0.45 });
      } else if (state === "charge" || state === "sleep") {
        playCue(BB, 0.04 * level, x, { rate: 0.25 });
      } else if (state === "run" && previous === "sleep") {
        playCue(EB, 0.04 * level, x);
      }
    }

    // Read the transport, not AudioContext uptime. The record can start long
    // after the painting, stall, loop or resume at a completely different time.
    function getPulse() {
      if (!enabled || !music || music.paused || music.seeking || music.readyState < 3 ||
          audioCtx?.state !== "running" || !(music.playbackRate > 0)) return null;
      const time = music.currentTime;
      const beat = time / BEAT;
      // Drums drop out for the intro, the eight-second break and the outro.
      // Ease into the next downbeat rather than switching poses on the cut.
      const ramp = t => Math.min(1, Math.max(0, t));
      const drums = Math.max(ramp(time - 15) * ramp(65 - time), ramp(time - 71) * ramp(129 - time));
      return { beat, rate: music.playbackRate / BEAT, drums };
    }

    function rabbitFootfall(steer, weight = 1) {
      if (!reducedMotion) playCue(KICK, 0.018 * weight, 0.5 + steer * 0.24, { rate: 1.8, duration: 0.13 });
    }

    function updateAtmosphere(velocity, hold, hue) {
      if (!enabled || !audioCtx) return;
      const motion = Math.min(1, Math.abs(velocity) + hold) * (reducedMotion ? 0.28 : 1);
      smooth(airFilter.frequency, 350 + 400 * motion, 0.4);
      smooth(airGain.gain, 0.002 + motion * 0.012, 0.35);
      if (airPanner) smooth(airPanner.pan, Math.sin(hue * Math.PI / 180) * motion * 0.2, 0.8);
    }

    function updateRabbitPresence(state, charge, x) {
      if (!enabled || !audioCtx || !airPanner || reducedMotion || state === "sleep") return;
      if (charge > 0.01 || state === "jump") smooth(airPanner.pan, x - 0.5, 0.32);
    }

    function setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      if (enabled) ensureContext();
      else music?.pause();
      if (!audioCtx) return;
      smooth(effectOutput.gain, enabled ? EFFECT_LEVEL : 0, 0.025);
      if (!enabled) {
        for (const source of voices) source.stop(audioCtx.currentTime + 0.08);
      }
    }

    function setReducedMotion(value) {
      reducedMotion = Boolean(value);
    }
    const onMotionChange = event => setReducedMotion(event.matches);
    if (motionQuery?.addEventListener) motionQuery.addEventListener("change", onMotionChange);
    else motionQuery?.addListener(onMotionChange);

    return {
      unlock: ensureContext,
      isEnabled: () => enabled,
      isReducedMotion: () => reducedMotion,
      setEnabled,
      setReducedMotion,
      triggerResonance,
      triggerSupernova,
      triggerEcho,
      triggerGlideSpark,
      triggerRabbitState,
      getPulse,
      beatDuration: BEAT,
      rabbitFootfall,
      updateAtmosphere,
      updateRabbitPresence
    };
  }

  window.createOrganicAudio = createOrganicAudio;
})();
