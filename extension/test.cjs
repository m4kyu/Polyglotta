// Exercise the same scripts that run in the extension, using a controlled media clock.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const vm = require("node:vm");
const {webcrypto} = require("node:crypto");
function load(name, environment) {
  const context = vm.createContext(environment);
  vm.runInContext(readFileSync(__dirname + "/" + name, "utf8"), context);
  return context;
}
test("midnight, ambiguous journals, late detection and remembered mappings", () => {
  const event = {addListener() {}};
  const bg = load("background.js", {crypto: webcrypto, navigator: {languages:["en"]},
    chrome: {storage: {}, tabs: {onRemoved:event}, runtime:{onMessage:event},
      alarms:{onAlarm:event, get:async () => true}}});
  const state = {languages:[{id:1,name:"French"}, {id:2,name:"français"}]};
  assert.equal(bg.matchLanguage("fr",state), null);
  state.mappings = {fr:2};
  const records = {};
  const midnight = new Date(2026,2,2,0,0,0).getTime();
  const sample = {video:"abcdefghijk",title:"Lecture",ms:40000,end:midnight+15000,code:""};
  bg.accumulate(records,sample,state);
  bg.accumulate(records,{...sample,code:"fr",end:midnight+55000},state);
  const rows = Object.values(records);
  assert.equal(rows.length,2);
  assert.equal(rows[0].ms,25000);
  assert.equal(rows[1].ms,55000);
  assert.equal(rows[1].language_id,2);
});
test("counts real time at double speed, excluding seeks, pauses, buffering and ads", async () => {
  let now = 0, sample, listener, ad = false;
  const media = {currentTime:0,playbackRate:2,readyState:4};
  const player = {querySelector:() => media, matches:() => ad};
  const samples = [];
  load("tracker.js", {URL, location:{href:"https://www.youtube.com/watch?v=abcdefghijk"},
    chrome:{runtime:{onMessage:{addListener(fn){listener=fn;}},async sendMessage(msg){
      if (msg.samples) samples.push(...msg.samples);
      return {value:false};
    }}}, Date:{now:()=>now}, window:{addEventListener(){},removeEventListener(){}},
    document:{title:"Video",querySelector:()=>player,addEventListener(){},removeEventListener(){}},
    setInterval(fn,delay){if(delay===1000) sample=fn; return delay;}, clearInterval(){}});
  listener({type:"start"}, {}, ()=>{});
  function tick(advance=2) {now+=1000;media.currentTime+=advance;sample();}
  tick(); tick(); tick(100); tick();
  media.paused=true; tick(0); media.paused=false; tick();
  media.readyState=2; tick(0); media.readyState=4; tick();
  ad=true; tick(); ad=false; tick(); tick();
  await new Promise(resolve=>listener({type:"stop"}, {},resolve));
  assert.equal(samples.reduce((sum,s)=>sum+s.ms,0),4000);
});

test("detects selected dub and refuses ambiguous caption tracks", () => {
  const event = {addListener() {}};
  const player = {
    querySelector:() => null,
    getVideoData:() => ({video_id:"aaaaaaaaaaa",title:"Video"}),
    getAudioTrack:() => ({audioTrackInfo:{id:"de.2"}}),
    getPlayerResponse:() => ({
      videoDetails:{videoId:"aaaaaaaaaaa"},
      captions:{playerCaptionsTracklistRenderer:{
        audioTracks:[{}],captionTracks:[{kind:"asr",languageCode:"fr"},{languageCode:"en"}]
      }}
    })
  };
  const bg = load("background.js", {document:{querySelector:()=>player},
    chrome:{storage:{},tabs:{onRemoved:event},runtime:{onMessage:event},alarms:{get:async()=>true,onAlarm:event}}});
  assert.equal(bg.playerMetadata().code,"de");
  player.getAudioTrack=()=>null;
  assert.equal(bg.playerMetadata().code,"fr");
  const response=player.getPlayerResponse();
  response.captions.playerCaptionsTracklistRenderer.audioTracks.push({});
  player.getPlayerResponse=()=>response;
  assert.equal(bg.playerMetadata().code,"");
});

test("offline sync retains time and replays the same checkpoint after reconnect", async () => {
  const event = {addListener() {}};
  const record = {record_id:"uuid",title:"Video",video:"aaaaaaaaaaa",language_id:1,
    revision:2,synced:0,ms:80900,day:"2026-03-02",code:"de"};
  const stored = {origin:"https://journal.test",token:"device",records:{uuid:record}};
  const payloads=[];
  let offline=true;
  const bg=load("background.js",{AbortSignal,chrome:{
    storage:{local:{get:async()=>structuredClone(stored),set:async value=>Object.assign(stored,value)}},
    tabs:{onRemoved:event},runtime:{onMessage:event},alarms:{get:async()=>true,onAlarm:event}},
    fetch:async (url,options)=>{
      if (url.endsWith("/languages")) return {ok:true,json:async()=>[{id:1,name:"German"}]};
      payloads.push(JSON.parse(options.body));
      if (offline) throw Error("Offline");
      return {ok:true,status:204};
    }});
  await bg.synchronize();
  assert.equal(stored.records.uuid.synced,0);
  offline=false;
  await bg.synchronize();
  await bg.synchronize();
  assert.equal(stored.records.uuid.synced,2);
  assert.equal(payloads.length,2);
  assert.deepEqual(payloads[0],payloads[1]);
  assert.equal(payloads[0].seconds,80);
});

test("study sentence follows pause time, including offsets and unpunctuated fragments", () => {
  const bg = load("study.js", {chrome:{runtime:{onMessage:{addListener(){}}}}, document:{
    addEventListener(){},querySelector:()=>null}, location:{pathname:"/"}, setInterval(){}});
  const events = [
    {tStartMs:1000,segs:[{utf8:"Nous sommes"}]},
    {tStartMs:1900,segs:[{utf8:"en route."},{tOffsetMs:900,utf8:" Il fait"},{tOffsetMs:1600,utf8:" beau."}]}];
  for (const [time,expected] of [[500,""],[1100,"Nous sommes"],[2900,"Nous sommes en route."],[4000,"Il fait beau."]])
    assert.equal(bg.heardSentence(events,time,"fr"),expected);
});

test("caption navigation indexes sentences, word offsets and unpunctuated cues", () => {
  const study = load("study.js", {chrome:{runtime:{onMessage:{addListener(){}}}}, document:{
    addEventListener(){},querySelector:()=>null}, location:{pathname:"/"}, setInterval(){}});
  const index = (events, language) => Array.from(study.captionSentences(events, language),
    sentence => [sentence.text, sentence.start]);
  assert.deepEqual(index([
    {tStartMs:1000,segs:[{utf8:"Nous sommes"}]},
    {tStartMs:1900,segs:[{utf8:"en route."},{tOffsetMs:900,utf8:" Il fait beau."}]},
    {tStartMs:4500,segs:[{utf8:"Deux phrases. Même instant."}]},
    {tStartMs:6000,segs:[{utf8:"sans ponctuation"}]},
    {tStartMs:8000,segs:[{utf8:"autre sous-titre"}]}
  ], "fr"), [["Nous sommes en route.",1000],["Il fait beau.",2800],["Deux phrases.",4500],
    ["Même instant.",4500],["sans ponctuation",6000],["autre sous-titre",8000]]);
  assert.deepEqual(index([{tStartMs:0,segs:[{utf8:"  "}]},{tStartMs:1}], "en"), []);
});

test("translation sends phrase context to the paired backend", async () => {
  const event = {addListener(){}};
  let answer = {translations:["underway","on the way","traveling","underway"],examples:[{source:"En route !",native:"Let's go!"},
    {source:"Je suis en route.",native:"I'm on my way."}]};
  const bg = load("background.js",{AbortSignal,chrome:{storage:{local:{get:async()=>({native:"English",model:"local",origin:"https://journal.test",token:"device"})}},
    runtime:{onMessage:event},tabs:{onRemoved:event},alarms:{get:async()=>true,onAlarm:event}},
    fetch:async(url,options)=>{
      assert.equal(url,"https://journal.test/api/extension/translate");
      assert.equal(options.headers.Authorization,"Bearer device");
      const body=JSON.parse(options.body);
      assert.equal(body.phrase,"en route");
      assert.equal(body.mode,"translation");
      return {ok:true,json:async()=>answer};
    }});
  const request={type:"study:translate",phrase:"en route",code:"fr",sentence:"Je suis en route.",mode:"translation"};
  assert.deepEqual(Array.from((await bg.studyRequest(request,5)).translations),answer.translations);
});

test("caption lookup uses embedded transcript timestamps when timed text is empty", async () => {
  const event = {addListener(){}};
  const video = "jNQXAC9IVRw";
  const tracks = ["en","de"].map(languageCode=>({languageCode,baseUrl:"https://www.youtube.com/api/timedtext"}));
  const player = {getPlayerResponse:()=>({videoDetails:{videoId:video},
    captions:{playerCaptionsTracklistRenderer:{captionTracks:tracks}}})};
  const data = {currentVideoEndpoint:{watchEndpoint:{videoId:video}},
    transcriptSegmentViewModel:{timestamp:"1:04",simpleText:"The elephants."}};
  const bg = load("background.js",{URL,AbortSignal,location:{origin:"https://www.youtube.com"},
    document:{querySelector:selector=>selector==="ytd-watch-flexy"?{data}:player},
    fetch:async()=>({ok:true,json:async()=>{throw Error("Empty track");}}),window:{},
    chrome:{storage:{},tabs:{onRemoved:event},runtime:{onMessage:event},alarms:{get:async()=>true,onAlarm:event}}});
  const result = await bg.readCaptions(video,0);
  assert.equal(result.events[0].tStartMs,64000);
  assert.equal(result.events[0].segs[0].utf8,"The elephants.");
  assert.equal((await bg.readCaptions(video,1)).events,undefined);
});

test("study shortcut opens the active YouTube tab even without a tracking session", async () => {
  let command, received;
  const event = {addListener(){}};
  load("background.js",{chrome:{commands:{onCommand:{addListener(fn){command=fn;}}},
    storage:{},runtime:{onMessage:event},alarms:{get:async()=>true,onAlarm:event},
    tabs:{onRemoved:event,query:async()=>[{id:17,url:"https://www.youtube.com/watch?v=jNQXAC9IVRw"}],
      sendMessage:async(id,msg)=>{received=[id,msg.type];}}}});
  await command("study-sentence");
  assert.deepEqual(received,[17,"study-open"]);
});

test("study panel accepts old and new translation replies and explains missing choices", () => {
  const panel = load("study.js", {chrome:{runtime:{onMessage:{addListener(){}}}},
    document:{addEventListener(){},querySelector:()=>null}, location:{pathname:"/"}, setInterval(){}});
  const examples = [{source:"Bonjour !",native:"Hello!"}];
  assert.deepEqual(Array.from(panel.studyAnswer({translation:"hello",examples}).translations),["hello"]);
  assert.deepEqual(Array.from(panel.studyAnswer({translations:["hello","hey there"],examples}).translations),["hello","hey there"]);
  assert.throws(() => panel.studyAnswer({examples}),/Reload Polyglotta/);
  assert.throws(() => panel.studyAnswer({translation:"a whole sentence",examples}),/Reload Polyglotta/);
});
