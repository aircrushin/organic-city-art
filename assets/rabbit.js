// The painting sets travel and reach. The record sets the time of each landing.
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = x => Math.max(0, Math.min(1, x));
  const ease = t => t * t * (3 - 2 * t);
  const motion = { state: 'run', charge: 0, steer: 0, follow: 0, pace: 1, stride: 0,
    run: 0, drive: 0, drums: 0.6, accent: 0, step: false,
    gazeX: 0, gazeY: 0, time: 0, flight: 0, warp: 0, impact: 0, rest: 0, distance: 0, reduced: false };
  let view, rhythm, pressAt = null, lastInput = performance.now(), age = 0;
  let targetX = 0, throttle = 1, power = 0, duration = 0, recovery = 0.32;
  let gazeX = 0, gazeY = 0;

  function lookAtHand(x, y) {
    // Drop any previous mouse steering when the camera takes over.
    targetX = 0;
    throttle = 1;
    gazeX = clamp(x) * 2 - 1;
    gazeY = clamp(y) * 2 - 1;
  }

  function enter(state) {
    if (state === motion.state) return;
    motion.state = state;
    age = 0;
    window.organicAudio?.triggerRabbitState(state, 0.5 + motion.steer * 0.24,
      motion.charge, performance.now() - lastInput < 9000);
  }

  function move(x, y) {
    lastInput = performance.now();
    targetX = clamp(x) * 2 - 1;
    throttle = 1 + (0.5 - clamp(y)) * 1.55;
  }

  function press() {
    if (!view || pressAt !== null || !window.zoomPlayer?.getState().playing) return;
    lastInput = performance.now();
    if (motion.state === 'run') pressAt = lastInput;
  }

  function cancel() {
    gazeX = gazeY = 0;
    pressAt = null;
    if (motion.state === 'charge') enter('run');
  }

  function release() {
    if (pressAt === null) return;
    lastInput = performance.now();
    const held = (lastInput - pressAt) / 1000;
    pressAt = null;
    // Power chooses the journey, not the starting pose. Keep the last drawn
    // crouch on short taps too; update() releases it continuously in flight.
    power = held >= 0.34 ? clamp(held / 1.55) : 0;
    duration = rhythm.flightDuration(power > 0, window.organicAudio?.getPulse());
    enter(power ? 'warp' : 'jump');
  }

  function update(dt, playing, speed) {
    if (!view) return null;
    const m = motion;
    const now = performance.now();
    const smooth = rate => 1 - Math.exp(-rate * dt);
    m.reduced = reduced.matches;
    m.time += dt;
    age += dt;
    if (pressAt !== null) {
      const held = (now - pressAt) / 1000;
      if (held > 0.12) enter('charge');
      m.charge = clamp(held / 1.55);
    }
    // A pause stops the journey, not the pose clock. Finish airborne moves first.
    if (!playing && m.state === 'run') enter('sleep');
    if (playing && m.state === 'sleep') enter('run');
    const sleeping = m.state === 'sleep';
    m.rest += ((sleeping ? 1 : 0) - m.rest) * smooth(sleeping ? 1.8 : 5);
    const cruise = !playing || (pressAt === null && m.state === 'run' && now - lastInput > 3000);
    m.steer += ((cruise ? 0 : targetX) - m.steer) * smooth(cruise ? 1.6 : 6);
    const gazeEase = smooth(m.reduced ? 5 : 9);
    m.gazeX += (gazeX - m.gazeX) * gazeEase;
    m.gazeY += (gazeY - m.gazeY) * gazeEase;
    m.follow += (m.steer - m.follow) * smooth(3.2);
    const pace = playing ? (cruise ? 1 : throttle) * Math.abs(speed / 9) * (1 - 0.91 * m.charge) : 0;
    m.pace += (pace - m.pace) * smooth(cruise ? 1.6 : 4);

    // Integrate a smooth displacement, not a frame-dependent speed impulse.
    const warp = m.state === 'warp';
    let advance = 0;
    if (warp || m.state === 'jump') {
      const prev = m.flight;
      m.flight = clamp(age / duration);
      if (warp) {
        advance = (ease(m.flight) - ease(prev)) * (1 + 0.65 * power);
        m.warp = Math.sin(Math.PI * m.flight);
      }
      if (m.flight === 1) {
        m.flight = m.warp = 0;
        m.impact = 1;
        recovery = rhythm.landingRecovery(window.organicAudio?.getPulse());
        enter('land');
      }
    } else if (m.state === 'land') {
      m.impact = 1 - clamp(age / recovery);
      if (!m.impact) enter('run');
    }
    if (pressAt === null) m.charge *= Math.exp(-dt * 5);
    window.organicAudio?.updateRabbitPresence(m.state, m.charge, 0.5 + m.steer * 0.24);
    return {
      delta: (Math.sign(speed) * m.pace * 0.3375 * dt + advance) * (m.reduced ? 0.32 : 1),
      warp: m.reduced ? 0 : m.warp,
      pan: m.follow * (m.reduced ? 0.012 : 0.036)
    };
  }

  function draw(dt, delta, sample) {
    if (!view) return;
    const m = motion;
    m.distance = delta;
    rhythm.advanceStride(m, dt, delta, window.organicAudio);
    view(m, dt, sample);
  }

  window.rabbitController = {
    update, draw, move, lookAtHand, press, release, cancel,
    jump() { press(); release(); },
    getState: () => ({ ...motion, chargeLevel: motion.charge, ready: !!view })
  };
  Promise.all([import('./rabbit-rhythm.js'), import('./rabbit-view.js').then(module => module.createView())])
    .then(([clock, render]) => {
      rhythm = clock;
      view = render;
      lastInput = performance.now();
    }).catch(error => console.warn('Rabbit unavailable; continuing with painting only.', error));
})();
