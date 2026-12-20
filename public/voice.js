'use strict';

window.createVoiceNotes = function ({ state, toast, onMessage, clearReply, stopTyping, closeMentionSuggestions }) {
  const format = window.voiceFormat;
  const byId = id => document.getElementById(id);
  const composer = byId('composer');
  const controls = byId('voice-composer');
  const start = byId('voice-start');
  const cancel = byId('voice-cancel');
  const live = byId('voice-live');
  const level = byId('voice-level');
  const status = byId('voice-status');
  const clock = byId('voice-clock');
  const review = byId('voice-review');
  const stop = byId('voice-stop');
  const send = byId('voice-send');
  const audio = new Audio();
  let selected = null, draft = null;
  const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  const duration = seconds => time(Math.max(1, Math.round(seconds)));

  function bars(peaks) {
    return peaks.map(peak => {
      const bar = document.createElement('i');
      bar.style.height = Math.max(12, peak) + '%';
      return bar;
    });
  }

  // A shared player keeps its position when reactions redraw the chat.
  function paint(id) {
    if (id === null) return;
    const playing = selected === id && !audio.paused;
    const position = selected === id && !audio.ended ? audio.currentTime : 0;
    for (const box of document.querySelectorAll('.voice-player[data-voice="' + id + '"]')) {
      const toggle = box.querySelector('.voice-toggle');
      toggle.setAttribute('aria-label', playing ? 'Pause audio' : 'Play audio');
      box.classList.toggle('is-playing', playing);
      const slider = box.querySelector('input');
      slider.value = position;
      slider.setAttribute('aria-valuetext', time(position) + ' de ' + duration(+slider.max));
      box.querySelector('.voice-time').textContent = position || playing ? time(position) : duration(+slider.max);
      const progress = position / Number(slider.max);
      box.querySelectorAll('i').forEach((bar, i) => bar.classList.toggle('played', i < progress * 48));
    }
  }

  function resetPlayback() {
    const previous = selected;
    if (previous === null) return;
    selected = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    paint(previous);
  }
  for (const name of ['timeupdate', 'pause', 'play', 'ended', 'seeked']) {
    audio.addEventListener(name, () => paint(selected));
  }
  audio.addEventListener('error', () => {
    if (selected === null || !audio.error) return;
    resetPlayback();
    toast('Audio unavailable. Check your connection and channel access.');
  });

  function player(id, voice) {
    const box = document.createElement('div');
    box.className = 'voice-player';
    box.dataset.voice = String(id);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'voice-toggle';
    toggle.setAttribute('aria-label', 'Play audio');
    const track = document.createElement('span');
    track.className = 'voice-track';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.setAttribute('aria-label', 'Playback position');
    slider.min = '0'; slider.max = String(voice.durationMs / 1000); slider.step = '0.1'; slider.value = '0';
    track.append(...bars(voice.peaks), slider);
    const label = document.createElement('span');
    label.className = 'voice-time';
    label.textContent = duration(voice.durationMs / 1000);
    box.append(toggle, track, label);
    function select() {
      if (selected === id) return;
      resetPlayback();
      selected = id;
      audio.src = id === 'preview' ? draft.url : '/api/messages/' + id + '/voice';
    }
    toggle.addEventListener('click', () => {
      if (draft && !draft.url) return toast('Stop recording before playing audio.');
      select();
      if (!audio.paused) { audio.pause(); return; }
      audio.play().catch(e => {
        if (e.name !== 'AbortError' && selected === id) toast('Could not play audio.');
      });
    });
    slider.addEventListener('input', () => {
      if (draft && !draft.url) return;
      select();
      audio.currentTime = Number(slider.value);
      paint(id);
    });
    if (selected === id) queueMicrotask(() => paint(id));
    return box;
  }

  function release(d) {
    clearTimeout(d.timer);
    if (d.node) {
      d.node.port.onmessage = null;
      d.node.disconnect();
      d.node = null;
    }
    d.stream?.getTracks().forEach(track => track.stop());
    d.context?.close().catch(() => {});
    d.context = null;
  }

  function discard() {
    if (!draft) return;
    const d = draft;
    draft = null;
    release(d);
    if (selected === 'preview') resetPlayback();
    if (d.url) URL.revokeObjectURL(d.url);
    review.replaceChildren();
    controls.hidden = true;
    composer.hidden = false;
  }

  function finish() {
    const d = draft;
    if (!d || d.url || !d.node) return;
    release(d);
    if (d.length < format.minSamples) {
      discard();
      return toast('Record at least half a second of audio.');
    }
    const bytes = new Uint8Array(44 + d.length * 2);
    bytes.set(format.header(d.length));
    const pcm = new DataView(bytes.buffer, 44);
    let offset = 0;
    for (const chunk of d.chunks) {
      for (const sample of chunk) { pcm.setInt16(offset, sample, true); offset += 2; }
    }
    d.chunks = [];
    d.blob = new Blob([bytes], { type: 'audio/wav' });
    d.url = URL.createObjectURL(d.blob);
    review.replaceChildren(player('preview', format.describe(bytes)));
    live.hidden = stop.hidden = true;
    review.hidden = send.hidden = false;
    review.querySelector('button').focus({ preventScroll: true });
  }

  async function record() {
    if (draft || state.sending || !state.current) return;
    if (state.pending) return toast('Remove the image before recording a voice note.');
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode || !window.AudioContext) {
      return toast('Recording requires a supported browser and HTTPS or localhost.');
    }
    resetPlayback();
    closeMentionSuggestions();
    stopTyping();
    const d = draft = { room: state.current, length: 0, chunks: [] };
    composer.hidden = stop.hidden = review.hidden = send.hidden = true;
    controls.hidden = live.hidden = cancel.disabled = false;
    status.textContent = 'Starting microphone…';
    clock.textContent = '';
    level.replaceChildren();
    cancel.focus({ preventScroll: true });
    try {
      const context = d.context = new AudioContext();
      await context.resume();
      if (draft !== d) return;
      await context.audioWorklet.addModule('/voice-worklet.js');
      if (draft !== d) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      if (draft !== d) { stream.getTracks().forEach(track => track.stop()); return; }
      d.stream = stream;
      const source = context.createMediaStreamSource(stream);
      const node = d.node = new AudioWorkletNode(context, 'voice-capture', { processorOptions: { rate: format.rate } });
      const meter = bars(Array(36).fill(0));
      level.append(...meter);
      node.port.onmessage = ({ data }) => {
        if (draft !== d || !d.node) return;
        d.chunks.push(data);
        d.length += data.length;
        const peak = data.reduce((high, sample) => Math.max(high, Math.abs(sample)), 0);
        const bar = level.firstElementChild;
        bar.style.height = Math.max(12, Math.min(100, Math.sqrt(peak / 14000) * 100)) + '%';
        level.append(bar);
        clock.textContent = time(d.length / format.rate);
        if (d.length >= format.maxSamples) finish();
      };
      node.onprocessorerror = () => {
        if (draft === d && d.node) { discard(); toast('Recording interrupted. Please try again.'); }
      };
      stream.getAudioTracks()[0].addEventListener('ended', () => { if (draft === d) finish(); });
      source.connect(node).connect(context.destination);
      status.textContent = 'Recording';
      clock.textContent = '0:00';
      stop.hidden = false;
      d.timer = setTimeout(finish, format.maxSamples / format.rate * 1000);
    } catch (e) {
      if (draft !== d) return;
      discard();
      toast(e.name === 'NotAllowedError' ? 'Allow microphone access to record.' : 'Could not start the microphone.');
    }
  }

  async function upload() {
    const d = draft;
    if (!d?.blob || d.room !== state.current || send.disabled) return;
    if (!state.socket?.connected) return toast('You are offline. Try again when reconnected.');
    send.disabled = cancel.disabled = true;
    send.textContent = 'Sending…';
    const reply = state.replyTo;
    try {
      const url = '/api/rooms/' + encodeURIComponent(d.room) + '/voice' + (reply ? '?replyTo=' + reply.id : '');
      const res = await fetch(url, { method: 'POST', credentials: 'same-origin', body: d.blob });
      if (res.status === 401) { location.href = '/login'; return; }
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.message) throw new Error(result.error || 'Could not send audio.');
      onMessage(result.message);
      if (draft === d) {
        if (reply === state.replyTo) clearReply();
        discard();
      }
    } catch (e) {
      if (draft === d) toast(e.message === 'Failed to fetch' ? 'Connection lost. Please try again.' : e.message);
    } finally {
      send.disabled = cancel.disabled = false;
      send.textContent = 'Send';
    }
  }

  function leave() { discard(); resetPlayback(); }
  byId('pins-dialog').addEventListener('close', () => {
    if (selected !== null && !document.querySelector('#messages .voice-player[data-voice="' + selected + '"]')) resetPlayback();
  });
  start.addEventListener('click', record);
  cancel.addEventListener('click', () => { discard(); start.focus(); });
  stop.addEventListener('click', finish);
  send.addEventListener('click', upload);
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !draft || draft.url) return;
    if (draft.node) finish(); else discard();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && draft && !send.disabled && !document.querySelector('dialog[open]')) discard();
  });
  return { player, leave, busy: () => !!draft, removed(id) { if (id === selected) resetPlayback(); } };
};
