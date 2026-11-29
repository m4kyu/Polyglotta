// Only the tab selected in the popup runs the sampler.
(() => {
  const ext = globalThis.browser ?? globalThis.chrome;
  if (globalThis.polyglottaTracker) return;
  globalThis.polyglottaTracker = true;
  let timer, previous, metadataTimer, metadata, generation = 0;
  let pending = [];
  let sending = Promise.resolve();
  const send = message => ext.runtime.sendMessage(message);
  function videoId() {
    const url = new URL(location.href);
    return url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/shorts\/([\w-]{11})/)?.[1];
  }
  function sample(finishing = false) {
    const id = videoId();
    const player = document.querySelector("ytd-reel-video-renderer[is-active] #movie_player") ||
      document.querySelector("#movie_player");
    const media = player?.querySelector("video");
    const now = Date.now();
    if (!id || !media || media.seeking ||
        (!finishing && (media.paused || media.ended || media.readyState < 3)) ||
        player.matches(".ad-showing,.ad-interrupting")) { previous = null; return; }
    const point = {id, media, time: media.currentTime, rate: media.playbackRate, now};
    if (previous?.id === id && previous.media === media) {
      const elapsed = now - previous.now;
      const advanced = (point.time - previous.time) * 1000 / previous.rate;
      if (elapsed > 0 && advanced > 0 && Math.abs(advanced - elapsed) < 900) {
        const info = metadata?.video === id ? metadata : {};
        pending.push({video: id, title: info.title || document.title.replace(/ - YouTube$/, "") || id,
          code: info.code || "", end: now, ms: Math.min(elapsed, advanced)});
      }
    }
    previous = point;
  }
  const reset = () => { previous = null; };
  function mediaChanged(event) {
    if (previous && event.target !== previous.media) return;
    if (["pause", "ended", "waiting", "ratechange"].includes(event.type)) sample(true);
    reset();
    if (["playing", "ratechange", "seeked"].includes(event.type)) sample();
  }
  const events = ["seeking", "seeked", "waiting", "pause", "ended", "playing", "ratechange", "emptied"];
  function flush() {
    if (!pending.length) return sending;
    const samples = pending;
    pending = [];
    sending = sending.then(async () => {
      try {
        const result = await send({type: "samples", samples});
        if (result?.error) pending.unshift(...samples);
      } catch { pending.unshift(...samples); }
    });
    return sending;
  }
  async function readMetadata() {
    const version = generation;
    const reply = await send({type: "metadata"}).catch(() => null);
    if (generation === version) metadata = reply?.value;
  }
  function stop() {
    clearInterval(timer);
    clearInterval(metadataTimer);
    timer = metadataTimer = null;
    generation++;
    events.forEach(name => document.removeEventListener(name, mediaChanged, true));
    window.removeEventListener("pagehide", flush);
    reset();
    return flush();
  }
  function start() {
    if (timer) return;
    metadata = null;
    sample();
    readMetadata();
    metadataTimer = setInterval(readMetadata, 5000);
    events.forEach(name => document.addEventListener(name, mediaChanged, true));
    window.addEventListener("pagehide", flush);
    timer = setInterval(() => { sample(); if (pending.length >= 4) flush(); }, 1000);
  }
  ext.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg.type === "start") start();
    else if (msg.type === "stop") { sample(); stop().then(() => respond(true)); return true; }
    else return;
    respond(true);
  });
  send({type: "resume"}).then(reply => { if (reply?.value) start(); }).catch(() => {});
})();
