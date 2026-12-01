// YouTube JSON3 captions give offsets for individual words on some tracks.
const sentenceEnd = /[.!?…。！？؟।]["'”’»）)]*$/u;

function captionSentences(events, language) {
  let text = "";
  const timings = [];
  const cues = [];
  for (const event of events) {
    if (!Number.isFinite(event.tStartMs) || !event.segs?.some(seg => seg.utf8?.trim())) continue;
    if (text) text += " ";
    const start = text.length;
    for (const seg of event.segs) {
      if (!seg.utf8) continue;
      timings.push({index: text.length, time: event.tStartMs + (seg.tOffsetMs || 0)});
      text += seg.utf8;
    }
    cues.push({start, end: text.length});
  }
  let timing = 0;
  function timeAt(index) {
    while (timing + 1 < timings.length && timings[timing + 1].index <= index) timing++;
    return timings[timing].time;
  }
  const sentences = [];
  function append(start, end) {
    const raw = text.slice(start, end);
    const sentence = raw.trim().replace(/\s+/gu, " ");
    if (!sentence) return;
    sentences.push({text: sentence, start: timeAt(start + raw.length - raw.trimStart().length),
      end: timeAt(start + raw.trimEnd().length - 1)});
  }
  let cue = 0;
  const segmenter = new Intl.Segmenter(language, {granularity: "sentence"});
  for (const {segment, index} of segmenter.segment(text)) {
    const end = index + segment.length;
    if (sentenceEnd.test(segment.trim())) {
      append(index, end);
    } else {
      while (cue < cues.length && cues[cue].end <= index) cue++;
      while (cue < cues.length && cues[cue].start < end) {
        const bounds = cues[cue];
        append(Math.max(bounds.start, index), Math.min(bounds.end, end));
        if (bounds.end > end) break;
        cue++;
      }
    }
  }
  return sentences;
}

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
  if (sentenceEnd.test(last)) return last;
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

const studyStyles = `
  * { box-sizing: border-box; }
  .study {
    --surface: #142044;
    --raised: #202f56;
    --line: #526589;
    --text: #f4f7ff;
    --muted: #c4d1ed;
    --accent: #ebf39c;
    color-scheme: dark;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 16px;
    box-shadow: 0 12px 36px #0008;
    display: flex;
    flex-direction: column;
    max-height: 100%;
    font: 14px/1.5 system-ui, sans-serif;
    pointer-events: auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 14px;
    background: linear-gradient(110deg,#253b86,#243161);
    border-radius: 15px 15px 0 0;
    border-bottom: 1px solid var(--line);
  }
  h2, h3, h4, p, dl, dd, fieldset { margin: 0; }
  h2 { font-size: 16px; }
  h3 { font-size: 20px; }
  h4 { font-size: 15px; }
  .study-body {
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-color: var(--line) var(--surface);
    scrollbar-width: thin;
    padding: 14px;
  }
  button, select, textarea { font: inherit; }
  button, select {
    min-height: 36px;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 6px 10px;
    color: var(--text);
    background: var(--raised);
  }
  button { cursor: pointer; font-weight: 650; }
  button:disabled { opacity: .65; cursor: default; }
  button:not(:disabled):hover { border-color: var(--accent); }
  .primary {
    color: #142044;
    background: var(--accent);
    border-color: var(--accent);
    width: 100%;
  }
  .primary:not(:disabled):hover { background: #f4f8c5; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .metadata, .destination { display: grid; gap: 10px; }
  .metadata { grid-template-columns: minmax(0, 1fr) auto; align-items: end; margin-bottom: 12px; }
  .sentence-nav { display: flex; align-items: center; gap: 5px; }
  .sentence-nav button { padding-inline: 8px; }
  time { color: var(--accent); padding: 7px 0; font-variant-numeric: tabular-nums; }
  .field { display: grid; gap: 4px; min-width: 0; font-size: 12px; color: var(--muted); }
  select { width: 100%; min-width: 0; font-size: 13px; }
  .subtitle {
    display: block;
    width: 100%;
    resize: vertical;
    min-height: 80px;
    max-height: 220px;
    padding: 10px 12px;
    color: var(--text);
    background: var(--raised);
    border: 1px solid var(--line);
    border-radius: 10px;
    font-size: 18px;
    text-align: start;
  }
  .subtitle::selection { color: #142044; background: var(--accent); }
  .hint, .muted, .status { color: var(--muted); }
  .hint { margin: 6px 0 10px; font-size: 12px; }
  .status { overflow-wrap: anywhere; }
  .status:not(:empty) { margin-top: 8px; }
  .error { color: #ffbdb3; }
  .success { color: var(--accent); font-weight: 650; }
  .result:not(:empty) { display: grid; gap: 12px; margin-top: 14px; }
  .phrase, .preview dd, .example p { overflow-wrap: anywhere; }
  .choices { border: 0; padding: 0; min-inline-size: 0; }
  legend { padding: 0; color: var(--muted); font-size: 12px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 100%;
    overflow-wrap: anywhere;
    padding: 4px 9px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--raised);
    cursor: pointer;
  }
  .chip:has(:checked) { border-color: var(--accent); color: var(--accent); background: #203c32; }
  .chip:has(:disabled) { cursor: default; }
  .chip:has(:disabled:not(:checked)) { opacity: .65; }
  .chip input { margin: 0; flex: none; accent-color: var(--accent); }
  .anki { padding: 12px; background: var(--raised); border: 1px solid var(--line); border-radius: 12px; }
  .preview, .destination { grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); }
  .preview { display: grid; gap: 8px; margin: 8px 0 10px; }
  .preview div { padding: 6px 9px; border-radius: 7px; background: var(--surface); }
  .preview dt { color: var(--muted); font-size: 12px; }
  .preview dd { font-weight: 650; }
  .destination { margin-bottom: 10px; }
  .anki select { background: var(--surface); }
  .examples { border-top: 1px solid var(--line); padding-top: 8px; }
  summary { cursor: pointer; font-weight: 650; }
  .example { margin-top: 8px; padding-inline-start: 9px; border-inline-start: 2px solid var(--line); }
  .example p { white-space: pre-wrap; }
  .source { color: var(--accent); width: fit-content; font-size: 12px; }
`;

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
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, action, className = "secondary") {
    const node = element("button", label, className);
    node.type = "button";
    node.onclick = action;
    return node;
  }

  function close() {
    session?.host.remove();
    session = null;
  }

  function field(label, control) {
    const node = element("label", label, "field");
    node.append(control);
    return node;
  }

  function status() {
    const node = element("p", "", "status");
    node.setAttribute("role", "status");
    return node;
  }

  function showStatus(node, message, tone = "") {
    node.className = ["status", tone].filter(Boolean).join(" ");
    node.textContent = message;
  }

  function directional(tag, text, className, lang) {
    const node = element(tag, text, className);
    node.dir = "auto";
    if (lang) node.lang = lang;
    return node;
  }

  function showDecks(container, code, card, choices, preview) {
    const languages = element("select");
    const deck = element("select");
    const destination = element("div", "", "destination");
    destination.append(field("Journal language", languages), field("Anki deck", deck));
    const feedback = status();
    const selected = () => Array.from(choices.querySelectorAll("input:checked"), input => input.value);
    let saving = false;
    let submitted = false;

    const save = button("Add to Anki", async () => {
      saving = true;
      save.textContent = "Saving…";
      showStatus(feedback, "Saving card…");
      updateChoices();
      try {
        const result = await send("save", {card: {
          ...card, back: selected().join(", "), language_id: Number(languages.value), deck: Number(deck.value)
        }});
        submitted = true;
        showStatus(feedback, result.state === "Queued" ? "Queued for Anki" : result.state,
          ["Queued", "Sent"].includes(result.state) ? "success" : "error");
      } catch (error) {
        showStatus(feedback, error.message, "error");
      } finally {
        saving = false;
        save.textContent = "Add to Anki";
        updateChoices();
      }
    }, "primary");
    container.append(destination, save, feedback);

    function updateChoices() {
      const translations = selected();
      preview.textContent = translations.join(", ") || "Choose a translation";
      languages.disabled = saving || submitted || languages.options.length < 2;
      choices.disabled = saving || submitted;
      deck.disabled = saving || submitted || !deck.value;
      save.disabled = saving || submitted || !translations.length || !deck.value;
      for (const check of choices.querySelectorAll("input")) {
        check.disabled = translations.length >= 2 && !check.checked;
      }
    }
    choices.onchange = updateChoices;

    let deckRequest = 0;
    async function loadDecks() {
      const request = ++deckRequest;
      const language = Number(languages.value);
      deck.replaceChildren(new Option(language ? "Loading decks…" : "Choose a language first", ""));
      showStatus(feedback, language ? "Loading Anki decks…" : "");
      updateChoices();
      if (!language) return;
      try {
        const decks = await send("decks", {language});
        if (request !== deckRequest || !container.isConnected) return;
        if (!decks.length) throw Error("Map an Anki deck to this language in Polyglotta.");
        deck.replaceChildren(...decks.map(item => new Option(item.name, item.id)));
        showStatus(feedback, "");
      } catch (error) {
        if (request !== deckRequest || !container.isConnected) return;
        deck.replaceChildren(new Option("No deck available", ""));
        showStatus(feedback, error.message, "error");
      }
      updateChoices();
    }
    languages.onchange = loadDecks;
    deck.onchange = updateChoices;

    async function loadLanguages() {
      languages.replaceChildren(new Option("Loading languages…", ""));
      deck.replaceChildren(new Option("Choose a language first", ""));
      showStatus(feedback, "Loading journal languages…");
      updateChoices();
      try {
        const {languages: list, preferred} = await send("languages", {code});
        if (!container.isConnected) return;
        if (!list.length) throw Error("Add a language in Polyglotta to save this card.");
        languages.replaceChildren(new Option("Choose journal language", ""),
          ...list.map(item => new Option(item.name, item.id)));
        languages.value = list.some(item => String(item.id) === String(preferred)) ? preferred : "";
        await loadDecks();
      } catch (error) {
        languages.replaceChildren(new Option("No language available", ""));
        showStatus(feedback, error.message, "error");
        updateChoices();
      }
    }
    void loadLanguages();
  }

  function showAnswer(result, answer, phrase, sentence, code, video, seconds) {
    const heading = directional("h3", phrase, "phrase", code);
    const choices = element("fieldset", "", "choices");
    choices.append(element("legend", "Choose one or two translations"));
    const chips = element("div", "", "chips");
    [...new Set(answer.translations)].forEach((word, index) => {
      const label = element("label", "", "chip");
      const check = element("input");
      check.type = "checkbox";
      check.value = word;
      check.checked = index === 0;
      label.append(check, directional("span", word));
      chips.append(label);
    });
    choices.append(chips);

    const anki = element("section", "", "anki");
    const preview = element("dl", "", "preview");
    const back = directional("dd", "");
    for (const [label, value] of [["Front", directional("dd", phrase, "", code)], ["Back", back]]) {
      const side = element("div");
      side.append(element("dt", label), value);
      preview.append(side);
    }
    anki.append(element("h4", "Anki card"), preview);
    result.replaceChildren(heading, choices, anki);
    const examples = element("details", "", "examples");
    const exampleList = element("div");
    const feedback = status();
    examples.append(element("summary", "Examples"), exampleList, feedback);
    result.append(examples);
    function renderExamples(entries) {
      for (const example of entries) {
        const pair = element("div", "", "example");
        pair.append(directional("p", example.source, "", code), directional("p", example.native, "muted"));
        exampleList.append(pair);
      }
    }
    if (answer.examples.length) {
      renderExamples(answer.examples);
    } else {
      async function loadExamples() {
        if (!examples.isConnected) return;
        exampleList.replaceChildren();
        showStatus(feedback, "Loading examples…");
        try {
          const reply = await send("translate", {phrase, sentence, code, mode: "examples"});
          if (!examples.isConnected) return;
          const entries = reply?.examples;
          if (!Array.isArray(entries) || !entries.length ||
              !entries.every(example => typeof example?.source === "string" && typeof example.native === "string")) {
            throw Error("No usage examples were available.");
          }
          showStatus(feedback, "");
          renderExamples(entries);
        } catch (error) {
          if (!examples.isConnected) return;
          showStatus(feedback, error.message, "error");
          exampleList.append(button("Retry examples", loadExamples));
        }
      }
      examples.ontoggle = () => {
        if (!examples.open) return;
        examples.ontoggle = null;
        void loadExamples();
      };
    }
    const source = element("a", "Open subtitle in YouTube", "source");
    source.href = "https://www.youtube.com/watch?v=" + video + "&t=" + seconds + "s";
    source.target = "_blank";
    source.rel = "noopener";
    result.append(source);
    showDecks(anki, code, {front: phrase, video, seconds, request_id: crypto.randomUUID()}, choices, back);
  }

  function studyText(container, sentence, code, video, seconds, focusSubtitle) {
    const input = directional("textarea", "", "subtitle", code);
    input.value = sentence;
    input.readOnly = true;
    input.rows = 2;
    input.setAttribute("aria-label", "Select a word or phrase");
    const instructions = element("p", "Click a word or select a phrase to translate.", "hint");
    instructions.id = "selection-help";
    input.setAttribute("aria-describedby", instructions.id);
    const feedback = status();
    const output = element("div", "", "result");
    let phrase = "";
    let translationRequest = 0;

    const translate = button("Translate selection", async () => {
      if (!phrase) return;
      const request = ++translationRequest;
      const selection = phrase;
      translate.disabled = true;
      translate.textContent = "Translating…";
      output.replaceChildren();
      showStatus(feedback, "Analyzing the selection…");
      try {
        const answer = studyAnswer(await send("translate", {phrase: selection, sentence, code, mode: "translation"}));
        if (request !== translationRequest || !container.isConnected) return;
        showStatus(feedback, "");
        showAnswer(output, answer, selection, sentence, code, video, seconds);
      } catch (error) {
        if (request === translationRequest && container.isConnected) {
          showStatus(feedback, error.message, "error");
        }
      } finally {
        if (request === translationRequest) {
          translate.disabled = false;
          translate.textContent = "Translate selection";
        }
      }
    }, "primary");
    translate.disabled = true;

    function updateSelection() {
      const selection = input.value.slice(input.selectionStart, input.selectionEnd).trim();
      if (selection === phrase) return;
      phrase = selection;
      ++translationRequest;
      translate.disabled = !phrase;
      translate.textContent = "Translate selection";
      output.replaceChildren();
      showStatus(feedback, "");
    }

    input.onclick = () => {
      if (input.selectionStart === input.selectionEnd) {
        const word = new Intl.Segmenter(code, {granularity: "word"}).segment(sentence).containing(input.selectionStart);
        if (word?.isWordLike) input.setSelectionRange(word.index, word.index + word.segment.length);
      }
      updateSelection();
    };
    for (const event of ["select", "selectionchange", "keyup"]) input.addEventListener(event, updateSelection);
    container.replaceChildren(input, instructions, translate, feedback, output);
    if (focusSubtitle) input.focus({preventScroll: true});
  }

  async function open() {
    const video = videoId(), parent = player(), media = parent?.querySelector("video");
    if (!video || !media || parent.matches(".ad-showing,.ad-interrupting")) return;
    media.pause();
    close();
    const host = element("div");
    host.style.cssText = "position:absolute;top:8px;right:8px;z-index:2147483647;width:min(424px,calc(100% - 16px));height:calc(100% - 16px);pointer-events:none";
    const root = host.attachShadow({mode: "closed"});
    const style = element("style", studyStyles);
    const panel = element("section", "", "study");
    panel.setAttribute("aria-labelledby", "study-title");
    for (const event of ["click", "dblclick", "keydown", "keyup", "pointerdown", "mousedown", "wheel"]) {
      panel.addEventListener(event, e => e.stopPropagation());
    }
    const header = element("header");
    const title = element("h2", "Study sentence");
    title.id = "study-title";
    const resume = button("Resume", () => {
      close();
      if (trigger?.isConnected) trigger.focus({preventScroll: true});
      media.play().catch(() => {});
    });
    header.append(title, resume);
    const body = element("div", "", "study-body");
    const loading = status();
    showStatus(loading, "Reading captions…");
    body.append(loading);
    panel.append(header, body);
    root.append(style, panel);
    parent.append(host);
    session = {host, video};
    resume.focus();
    try {
      const {tracks, audio} = await send("captions", {video});
      if (!host.isConnected) return;
      if (!tracks?.length) throw Error("No caption tracks are available for this video.");
      const choice = element("select");
      tracks.forEach((track, index) => choice.add(new Option(track.name + (track.auto ? " (automatic)" : ""), index)));
      const same = track => audio && track.code.split("-")[0] === audio.split("-")[0];
      const preferred = tracks.find(track => same(track) && !track.auto) || tracks.find(same) ||
        tracks.find(track => !track.auto) || tracks[0];
      choice.value = tracks.indexOf(preferred);
      const metadata = element("div", "", "metadata");
      const timestamp = element("time");
      const previous = button("←", () => move(-1));
      const next = button("→", () => move(1));
      previous.setAttribute("aria-label", "Previous sentence");
      next.setAttribute("aria-label", "Next sentence");
      previous.title = "Previous sentence";
      next.title = "Next sentence";
      previous.disabled = next.disabled = true;
      const navigation = element("div", "", "sentence-nav");
      navigation.append(previous, timestamp, next);
      metadata.append(field("Caption language", choice), navigation);
      const text = element("div");
      body.replaceChildren(metadata, text);
      let sentences = [], current = -1, code;

      function display(sentence, milliseconds, focusSubtitle = false) {
        const seconds = Math.floor(milliseconds / 1000);
        timestamp.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
        timestamp.dateTime = "PT" + seconds + "S";
        timestamp.setAttribute("aria-label", "Sentence position " + timestamp.textContent);
        previous.disabled = current <= 0;
        next.disabled = current >= sentences.length - 1;
        const region = element("div");
        text.replaceChildren(region);
        if (sentence) {
          studyText(region, sentence, code, video, seconds, focusSubtitle);
        } else {
          const feedback = status();
          region.append(feedback);
          showStatus(feedback, "No caption has started yet.");
        }
      }

      function move(step) {
        const index = current + step;
        const sentence = sentences[index];
        if (!sentence) return;
        media.pause();
        media.currentTime = sentence.start / 1000;
        current = index;
        display(sentence.text, sentence.start);
        const control = step < 0 ? previous : next;
        if (control.disabled) (step < 0 ? next : previous).focus({preventScroll: true});
      }

      async function load(focusSubtitle = false) {
        const milliseconds = media.currentTime * 1000;
        previous.disabled = next.disabled = true;
        timestamp.textContent = "";
        const region = element("div");
        const progress = status();
        showStatus(progress, "Reading captions…");
        region.append(progress);
        text.replaceChildren(region);
        const index = Number(choice.value);
        try {
          const {events} = await send("captions", {video, index});
          if (!region.isConnected) return;
          if (!events?.length) throw Error("The caption track could not be read. Try another track.");
          code = tracks[index].code;
          sentences = captionSentences(events, code);
          if (!sentences.length) throw Error("The caption track could not be read. Try another track.");
          current = sentences.findLastIndex(sentence => sentence.start <= milliseconds);
          const heard = heardSentence(events, milliseconds, code);
          const matching = sentences.findLastIndex(sentence =>
            sentence.end <= milliseconds && sentence.text === heard);
          if (matching >= 0) current = matching;
          display(heard, sentences[current]?.start ?? milliseconds, focusSubtitle && root.activeElement === resume);
        } catch (error) {
          showStatus(progress, error.message, "error");
        }
      }
      choice.onchange = () => load();
      await load(true);
    } catch (error) {
      showStatus(loading, error.message, "error");
    }
  }

  function mount() {
    const parent = player(), video = videoId();
    if (session && (session.video !== video || session.host.parentNode !== parent)) close();
    const controls = video && parent?.querySelector(".ytp-left-controls");
    if (trigger && trigger.parentNode !== controls) { trigger.remove(); trigger = null; }
    if (!controls || trigger) return;
    trigger = button("Study sentence",open);
    trigger.style.cssText = "align-self:center;cursor:pointer;color:#ebf39c;background:#142044;border:1px solid #526589;border-radius:999px;padding:5px 10px;margin-inline:4px;font:600 12px/1.25 system-ui,sans-serif;white-space:nowrap";
    controls.append(trigger);
  }
  ext.runtime.onMessage.addListener(msg => { if (msg.type === "study-open") open(); });
  document.addEventListener("yt-navigate-start",close);
  document.addEventListener("yt-navigate-finish",mount);
  setInterval(mount,1000);
  mount();
})();
