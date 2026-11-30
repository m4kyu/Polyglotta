// YouTube JSON3 captions give offsets for individual words on some tracks.
function heardSentence(events, milliseconds, language) {
  const lines = [];
  for (const event of events) {
    if (!event.segs || event.tStartMs > milliseconds) continue;
    const text = event.segs.filter(s => event.tStartMs + (s.tOffsetMs || 0) <= milliseconds)
      .map(s => s.utf8).join("").trim();
    if (text) lines.push(text);
  }
  if (!lines.length) return "";
  const words = lines.join(" ").replace(/\s+/g, " ");
  const parts = Array.from(new Intl.Segmenter(language, {granularity:"sentence"}).segment(words));
  const last = parts.at(-1).segment.trim();
  const end = /[.!?…。！？؟।]["'”’»）)]*$/u;
  if (end.test(last)) return last;
  if (parts.length > 1) return parts.at(-2).segment.trim();
  return lines.slice(-3).join(" ").replace(/\s+/g, " ");
}

function studyAnswer(reply) {
  const candidates = Array.isArray(reply?.translations) ? reply.translations : [reply?.translation];
  const translations = candidates.filter(word => typeof word === "string")
    .map(word => word.trim().replace(/\s+/gu, " ")).filter(choice => {
      const words = choice.split(" ");
      return words.length <= 2 && words.every(word => /^[\p{L}\p{M}]+(?:[-’'ʼ][\p{L}\p{M}]+)*$/u.test(word));
    });
  if (!translations.length || !Array.isArray(reply?.examples) ||
      !reply.examples.every(example => typeof example?.source === "string" && typeof example.native === "string")) {
    throw Error("Missing translation choices or examples. Reload Polyglotta in your browser, refresh this YouTube tab, and translate again.");
  }
  return {translations, examples:reply.examples};
}

(() => {
  const ext = globalThis.browser ?? globalThis.chrome;
  const videoId = () => location.pathname === "/watch" ? new URL(location.href).searchParams.get("v") :
    location.pathname.match(/^\/shorts\/([\w-]{11})/)?.[1];
  const player = () => document.querySelector("ytd-reel-video-renderer[is-active] #movie_player") ||
    document.querySelector("#movie_player");
  let session, trigger;

  async function send(action, args) {
    const reply = await ext.runtime.sendMessage({type:"study:" + action, ...args});
    if (reply.error) throw Error(reply.error);
    return reply.value;
  }
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function button(label, action) {
    const node = element("button", label);
    node.onclick = action;
    return node;
  }
  function close() {
    session?.host.remove();
    session = null;
  }
  function select(label) {
    const node = element("select");
    node.setAttribute("aria-label",label);
    return node;
  }

  async function showDecks(container, code, card, choices) {
    const status = element("p");
    const languages = select("Journal language");
    const destinations = element("div");
    container.append(languages, destinations, status);
    async function loadDecks() {
      const language = Number(languages.value);
      const region = element("div");
      destinations.replaceChildren(region);
      if (!language) return;
      try {
        const decks = await send("decks",{language});
        if (!decks.length) throw Error("Map an Anki deck to this language in Polyglotta.");
        const deck = select("Anki deck");
        decks.forEach(d => deck.add(new Option(d.name,d.id)));
        const save = button("Add to Anki", async () => {
          const selected = Array.from(choices.querySelectorAll("input:checked"), input => input.value);
          if (!selected.length) { status.textContent = "Choose a translation first."; return; }
          save.disabled = deck.disabled = languages.disabled = choices.disabled = true;
          try {
            const result = await send("save",{card:{...card,back:selected.join(", "),language_id:language,deck:Number(deck.value)}});
            status.textContent = result.state === "Queued" ? "Queued for Anki" : result.state;
          } catch (e) {
            status.textContent = e.message;
            save.disabled = deck.disabled = languages.disabled = choices.disabled = false;
          }
        });
        region.append(deck,save);
      } catch (e) { region.textContent = e.message; }
    }
    try {
      const {languages:list, preferred} = await send("languages",{code});
      if (!list.length) throw Error("Add a language in Polyglotta to save this card.");
      languages.add(new Option("Choose journal language",""));
      list.forEach(l => languages.add(new Option(l.name,l.id)));
      languages.value = preferred || "";
      languages.onchange = loadDecks;
      await loadDecks();
    } catch (e) { languages.hidden = true; status.textContent = e.message; }
  }

  function studyText(container, sentence, code, video, seconds) {
    const input = element("textarea");
    input.value = sentence;
    input.readOnly = true;
    input.rows = 3;
    input.lang = code;
    input.setAttribute("aria-label","Select a word or phrase");
    const output = element("div");
    const translate = button("Translate selection", async () => {
      const phrase = input.value.slice(input.selectionStart,input.selectionEnd).trim();
      if (!phrase) { output.textContent = "Click a word or select a phrase first."; return; }
      const result = element("div","Translating…");
      output.replaceChildren(result);
      try {
        const answer = studyAnswer(await send("translate",{phrase,sentence,code}));
        const choices = element("fieldset");
        choices.append(element("legend","Choose one or two translations for Anki"));
        for (const word of answer.translations) {
          const label = element("label");
          const check = element("input");
          check.type = "checkbox";
          check.value = word;
          check.checked = word === answer.translations[0];
          label.append(check,word);
          choices.append(label);
        }
        choices.onchange = () => {
          const full = choices.querySelectorAll("input:checked").length >= 2;
          for (const check of choices.querySelectorAll("input")) check.disabled = full && !check.checked;
        };
        const examples = answer.examples.map(e => element("p",e.source + "\n" + e.native));
        const source = element("a","YouTube source · " + Math.floor(seconds/60) + ":" + String(seconds%60).padStart(2,"0"));
        source.href = "https://www.youtube.com/watch?v=" + video + "&t=" + seconds + "s";
        source.target = "_blank";
        source.rel = "noopener";
        result.replaceChildren(element("strong",phrase),choices,...(examples.length ? [element("strong","Examples"),...examples] : []),source);
        if (result.isConnected) await showDecks(result,code,{front:phrase,video,seconds,request_id:crypto.randomUUID()},choices);
      } catch (e) { result.textContent = e.message; }
    });
    input.onclick = () => {
      if (input.selectionStart !== input.selectionEnd) return;
      const word = new Intl.Segmenter(code,{granularity:"word"}).segment(sentence).containing(input.selectionStart);
      if (word?.isWordLike) input.setSelectionRange(word.index,word.index + word.segment.length);
    };
    input.onselect = () => output.replaceChildren();
    container.replaceChildren(input,translate,output);
    input.focus();
  }

  async function open() {
    const video = videoId(), parent = player(), media = parent?.querySelector("video");
    if (!video || !media || parent.matches(".ad-showing,.ad-interrupting")) return;
    media.pause();
    close();
    const time = media.currentTime;
    const host = element("div");
    host.style.cssText = "position:absolute;top:8px;right:8px;z-index:2147483647;width:min(380px,94%);max-height:90%;overflow:auto";
    const root = host.attachShadow({mode:"closed"});
    const style = element("style",`section{font:15px/1.45 system-ui;color:#173b32;background:#fafaf6;padding:16px;border-radius:8px}
      textarea,select,button{font:inherit;padding:6px;border-radius:4px;margin:4px 4px 4px 0;max-width:100%}
      textarea{width:100%;box-sizing:border-box;resize:vertical}button{background:#205d49;color:white;cursor:pointer}
      p{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#205d49}header{display:flex;align-items:center;justify-content:space-between}`);
    const panel = element("section");
    for (const event of ["click","dblclick","keydown","keyup","pointerdown","mousedown","wheel"])
      panel.addEventListener(event,e => e.stopPropagation());
    const header = element("header"), resume = button("Resume",() => { close(); media.play().catch(() => {}); });
    header.append(element("strong","Study sentence"),resume);
    const body = element("div","Reading captions…");
    panel.append(header,body);
    root.append(style,panel);
    parent.append(host);
    session = {host,video};
    resume.focus();
    try {
      const {tracks,audio} = await send("captions",{video});
      if (!tracks?.length) throw Error("No caption tracks are available for this video.");
      const choice = select("Caption language");
      tracks.forEach((t,i) => choice.add(new Option(t.name + (t.auto ? " (automatic)" : ""),i)));
      const same = t => audio && t.code.split("-")[0] === audio.split("-")[0];
      const preferred = tracks.find(t => same(t) && !t.auto) || tracks.find(same) || tracks.find(t => !t.auto) || tracks[0];
      choice.value = tracks.indexOf(preferred);
      const text = element("div");
      body.replaceChildren(choice,text);
      async function load() {
        const region = element("div","Reading captions…");
        text.replaceChildren(region);
        const index = Number(choice.value), code = tracks[index].code;
        try {
          const {events} = await send("captions",{video,index});
          if (!events?.length) throw Error("The caption track could not be read. Try another track.");
          const sentence = heardSentence(events,time*1000,code);
          if (!sentence) throw Error("No caption has started yet.");
          if (region.isConnected) studyText(region,sentence,code,video,Math.floor(time));
        } catch (e) { region.textContent = e.message; }
      }
      choice.onchange = load;
      await load();
    } catch (e) { body.textContent = e.message; }
  }

  function mount() {
    const parent = player(), video = videoId();
    if (session && (session.video !== video || session.host.parentNode !== parent)) close();
    const controls = video && parent?.querySelector(".ytp-left-controls");
    if (trigger && trigger.parentNode !== controls) { trigger.remove(); trigger = null; }
    if (!controls || trigger) return;
    trigger = button("Study sentence",open);
    trigger.style.cssText = "align-self:center;cursor:pointer;color:white;background:#205d49;border:0;border-radius:4px;padding:4px 8px";
    controls.append(trigger);
  }
  ext.runtime.onMessage.addListener(msg => { if (msg.type === "study-open") open(); });
  document.addEventListener("yt-navigate-start",close);
  document.addEventListener("yt-navigate-finish",mount);
  setInterval(mount,1000);
  mount();
})();
