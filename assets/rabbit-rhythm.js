// Time is measured in complete bounds. The counter never wraps with the MP3:
// only the fractional part has to agree with the record.
const clamp = x => Math.max(0, Math.min(1, x));
const wrap = x => x - Math.round(x);

export function advanceStride(m, dt, delta, audio) {
  const pulse = audio?.getPulse();
  const previous = m.stride;
  const tick = dt * (pulse?.rate ?? 1 / (audio?.beatDuration ?? 0.5));
  const expected = previous + tick;
  const error = pulse ? wrap(pulse.beat - expected) : 0;
  // Correct towards the nearest beat, never rewind a leg or cut a stride
  // short on unlock, seeks or dropped frames. Coast through silent frames.
  const limit = tick * 0.42;
  const correction = error * (1 - Math.exp(-dt * 16));
  m.stride = expected + Math.max(-limit, Math.min(limit, correction));

  // Distance controls the reach, not cadence. A blocked tile, long press or
  // pause should bring the feet to rest even with the music still playing.
  const velocity = Math.abs(delta) / Math.max(dt, 0.001);
  const moving = clamp(velocity / 0.16) * (1 - clamp(m.charge * 3.4)) * (1 - m.rest);
  m.run += (moving - m.run) * (1 - Math.exp(-dt * 13));
  m.drive += (Math.min(1.6, velocity / 0.3375) - m.drive) * (1 - Math.exp(-dt * 6));
  m.drums += ((pulse?.drums ?? 0.6) - m.drums) * (1 - Math.exp(-dt * 6));

  // Lean a little harder into the kick pattern of the eight-second phrase.
  // Shape the whole push, not just a single frame of the impact.
  const beat = pulse ? pulse.beat - wrap(pulse.beat - m.stride) : m.stride;
  const index = (Math.round(beat) % 16 + 16) % 16;
  const kick = index === 0 || index === 5 || index === 8 || index === 9;
  const weight = kick ? 1 : index % 2 === 0 ? 0.5 : 0.16;
  m.accent = weight * m.drums * (0.5 + 0.5 * Math.cos(2 * Math.PI * m.stride));
  m.step = Math.floor(previous) !== Math.floor(m.stride) && m.state === 'run' &&
    !m.reduced && m.run > 0.45 && moving > 0.25 && m.charge < 0.05;
  if (m.step && pulse && Math.abs(error) < 0.075) {
    audio.rabbitFootfall(m.steer, (0.64 + 0.36 * m.accent) * m.run);
  }
}

// Finish compression before the next plant. Round to the closest subdivision
// so landing a few ms before an integer beat still gets a full recovery.
export function landingRecovery(pulse) {
  if (!pulse) return 0.32;
  const next = Math.floor(pulse.beat + 0.25) + 1;
  return Math.max(0.14, Math.min(0.32, (next - pulse.beat) * 0.8 / pulse.rate));
}

// Release immediately. Borrow at most an eighth of a second from the arc
// to land on a pulse or its subdivision, never wait for input quantization.
export function flightDuration(warp, pulse) {
  const duration = warp ? 1.05 : 0.52;
  if (!pulse) return duration;
  const end = pulse.beat + duration * pulse.rate;
  const shift = (Math.round(end * 2) / 2 - end) / pulse.rate;
  return duration + Math.max(-0.125, Math.min(0.125, shift));
}
