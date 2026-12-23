// Queue plus the YouTube IFrame player. The UI listens through onChange.
const state = { queue: [], index: -1, playing: false, loading: false, finished: false, from: '' };
let yt = null;
let ready = false;
let failures = 0;
let startTimer = 0;
let onChange = () => {};
let onNotice = () => {};

export const player = {
  state,
  get current() { return state.queue[state.index]; },

  init(listeners) {
    ({ onChange, onNotice } = listeners);
    window.onYouTubeIframeAPIReady = () => {
      yt = new YT.Player('yt', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: { onReady, onStateChange, onError },
      });
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => onNotice('unavailable');
    document.head.append(script);
  },

  play(tracks, start = 0, from = '') {
    const wanted = tracks[start];
    state.queue = tracks.filter((t) => t.video);
    state.from = from;
    if (!state.queue.length) return false;
    failures = 0;
    load(Math.max(0, state.queue.indexOf(wanted)));
    return true;
  },
  /** Replaces everything after the current track. */
  replaceRest(tracks) {
    state.queue = [...state.queue.slice(0, state.index + 1), ...tracks.filter((t) => t.video)];
    onChange();
  },
  get rest() { return state.queue.slice(state.index + 1); },
  toggle() {
    if (!ready || !this.current) return;
    if (state.playing) yt.pauseVideo(); else yt.playVideo();
  },
  next() { failures = 0; advance(); },
  jump(index) { failures = 0; if (state.queue[index]) load(index); },
  seek(sec) { if (ready) yt.seekTo(sec, true); },
  time() {
    if (!ready || !yt.getDuration) return { now: 0, total: 0 };
    return { now: yt.getCurrentTime() || 0, total: yt.getDuration() || 0 };
  },
};

function load(index) {
  state.index = index;
  state.loading = true;
  state.finished = false;
  if (ready) {
    yt.loadVideoById(player.current.video);
    // Mobile browsers may refuse to start sound until the video itself is tapped.
    clearTimeout(startTimer);
    startTimer = setTimeout(() => {
      if (![YT.PlayerState.PLAYING, YT.PlayerState.BUFFERING].includes(yt.getPlayerState())) {
        state.loading = false;
        onChange();
        onNotice('tap');
      }
    }, 3500);
  }
  onChange();
}

function advance() {
  if (state.index + 1 < state.queue.length) return load(state.index + 1);
  state.playing = false;
  state.loading = false;
  state.finished = true;
  if (ready) yt.pauseVideo();
  onChange();
}

function onReady() {
  ready = true;
  if (player.current) load(state.index);
}

function onStateChange({ data }) {
  const S = YT.PlayerState;
  if (data === S.PLAYING) { failures = 0; clearTimeout(startTimer); }
  // After the last track the card stays, waiting for a verdict.
  if (data === S.ENDED && player.rest.length) return advance();
  state.playing = data === S.PLAYING;
  state.loading = data === S.BUFFERING || (data === S.UNSTARTED && state.loading);
  onChange();
}

function onError() {
  clearTimeout(startTimer);
  // Skip removed or non-embeddable videos, but stop if everything fails: that is a VPN or network problem.
  if (++failures >= 4) {
    state.playing = false;
    state.loading = false;
    onChange();
    onNotice('blocked');
    return;
  }
  onNotice('skipped');
  const broken = state.index;
  setTimeout(() => { if (state.index === broken) advance(); }, 900);
}
