const ext = globalThis.browser ?? globalThis.chrome;
const el = id => document.getElementById(id);
let state;
async function send(type, fields = {}) {
  const reply = await ext.runtime.sendMessage({type, ...fields});
  if (reply.error) throw Error(reply.error);
  return reply.value;
}
function renderRecord(row) {
  const article = document.createElement("article");
  const title = document.createElement("a");
  title.textContent = row.title;
  title.href = "https://www.youtube.com/watch?v=" + row.video;
  title.target = "_blank";
  title.rel = "noopener";
  const details = document.createElement("small");
  const sync = !row.language_id ? "Choose language" : row.synced !== row.revision ? "Pending sync" : "Synced";
  details.textContent = [row.day, Math.floor(row.ms/60000) + "m " + Math.floor(row.ms/1000)%60 + "s", row.code, sync].filter(Boolean).join(" · ");
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Journal language for " + row.title);
  select.add(new Option("Choose language", ""));
  for (const lang of state.languages) select.add(new Option(lang.name, lang.id));
  select.value = row.language_id || "";
  select.onchange = run(() => send("assign", {id: row.record_id, language: Number(select.value)}));
  article.append(title, details, select);
  return article;
}
async function render() {
  state = await send("status");
  el("account").hidden = state.connected && !state.pending;
  el("connect").hidden = state.connected;
  el("exchange").hidden = !state.pending;
  el("journal").hidden = !state.connected;
  el("origin").value = state.origin || "";
  el("tracking").textContent = state.active == null ? "Tracking stopped" : "Tracking one YouTube tab";
  el("toggle").textContent = state.active == null ? "Start tracking" : "Stop tracking";
  const rows = state.records.sort((a,b) => Number(Boolean(a.language_id))-Number(Boolean(b.language_id)) || b.day.localeCompare(a.day));
  const now=new Date();
  const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  const seconds=Math.floor(rows.filter(row=>row.day===today).reduce((sum,row)=>sum+row.ms,0)/1000);
  el("recorded-time").textContent=Math.floor(seconds/60)+"m "+seconds%60+"s today";
  el("records").replaceChildren(...rows.map(renderRecord));
  if (!rows.length) el("records").textContent = "No listening time recorded yet.";
  el("message").textContent = state.error || (state.connected && !state.languages.length ? "Add a language in Polyglotta, then sync." : "");
}
function run(action) {
  return async event => {
    event.preventDefault();
    const control = event.submitter || event.currentTarget;
    control.disabled = true;
    try { await action(); await render(); }
    catch (error) { el("message").textContent = error.message; }
    finally { control.disabled = false; }
  };
}
el("connect").onsubmit = run(async () => {
  const url = new URL(el("origin").value);
  if (url.protocol !== "https:" && !["http://127.0.0.1", "http://127.0.0.1:8000"].includes(url.origin)) throw Error("Enter an HTTPS address or the local development address.");
  const allowed = await ext.permissions.request({origins: [url.protocol + "//" + url.hostname + "/*"]});
  if (!allowed) throw Error("Allow access to your Polyglotta host to connect.");
  await send("pair", {origin: url.origin});
});
el("exchange").onsubmit = run(() => send("exchange", {code: el("code").value.trim()}));
el("toggle").onclick = run(() => send(state.active == null ? "start" : "stop"));
el("sync").onclick = run(() => send("sync"));
el("disconnect").onclick = run(async () => {
  if (confirm("Disconnect and clear recorded videos from this browser? Unsynced time will be lost.")) await send("disconnect");
});
render().catch(error => { el("message").textContent = error.message; });

ext.storage.local.get(["native","model"]).then(settings => {
  el("native").value = settings.native || navigator.language;
  el("model").add(new Option(settings.model || "Load installed models", settings.model || ""));
});
el("models").onclick = async () => {
  try {
    const models = await send("models");
    if (!models.length) throw Error("Install a local model with ollama pull, then load models again.");
    const current = el("model").value;
    el("model").replaceChildren(...models.map(m => new Option(m, m, false, m === current)));
    el("message").textContent = "";
  } catch (error) { el("message").textContent = error.message; }
};
el("study-settings").onsubmit = async event => {
  event.preventDefault();
  await ext.storage.local.set({native:el("native").value.trim() || navigator.language, model:el("model").value});
  el("message").textContent = "Study settings saved.";
};
