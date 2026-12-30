/**
 * Single authoritative queue & playback state operations.
 */

export function createQueueState(chatId) {
  return {
    chat_id: chatId,
    status: 'idle',
    current: null,
    queue: [],
    loop_count: 0,
    autoplay: true,
    position_sec: 0,
    fence_token: 0,
  };
}

export function enqueueTrack(state, track) {
  const next = { ...state, queue: [...state.queue] };
  if (!next.current) {
    next.current = track;
    next.status = 'playing';
    next.position_sec = 0;
    next.fence_token += 1;
    return { state: next, slot: 0, startedImmediately: true };
  }
  next.queue.push(track);
  return { state: next, slot: next.queue.length, startedImmediately: false };
}

export function advanceQueue(state) {
  const next = { ...state, queue: [...state.queue], fence_token: state.fence_token + 1 };
  if (next.loop_count > 0 && next.current) {
    next.loop_count -= 1;
    next.position_sec = 0;
    next.status = 'playing';
    return { state: next, track: next.current, looped: true };
  }
  const upcoming = next.queue.shift() || null;
  next.current = upcoming;
  next.position_sec = 0;
  next.status = upcoming ? 'playing' : 'idle';
  return { state: next, track: upcoming, looped: false };
}

export function shuffleQueue(state, rng = Math.random) {
  const items = [...state.queue];
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return { ...state, queue: items };
}

export function stopPlayback(state) {
  return {
    ...state,
    status: 'idle',
    current: null,
    queue: [],
    position_sec: 0,
    loop_count: 0,
    fence_token: state.fence_token + 1,
  };
}
