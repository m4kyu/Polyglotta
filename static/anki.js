const ratings = ["Again", "Hard", "Good", "Easy"];
const answers = row => row.slice(0, 4).reduce((sum, value) => sum + value, 0);

function studyTime(milliseconds) {
  const seconds = Math.round(milliseconds / 1000);
  return seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + seconds % 60 + "s";
}

export function progressPanel(info, escape, action, days, showMapping=true) {
  const header = '<section class="panel anki"><div class="panelhead"><h2>Anki progress</h2>';
  if (!info?.linked) return header+action("anki-connect","Connect Anki")+'</div><p>Connect your collection to see reviews for this language.</p></section>';
  const manage = showMapping && info.decks.length ? action("anki-decks","Manage mapped decks") : "";
  const notice = info.message ? '<p role="status">'+escape(info.message)+'</p>' : "";
  if (!info.updated) return header+'</div>'+notice+'<p>Waiting for the first collection sync.</p></section>';
  const updated = '<small>'+ (info.stale ? 'Snapshot delayed · ' : '')+'Updated '+escape(new Date(info.updated*1000).toLocaleString())+'</small>';
  if (!info.mapped.length) return header+manage+'</div>'+notice+'<p>Choose decks for this language to see your reviews.</p>'+updated+'</section>';

  const series = Object.entries(info.days).slice(-days);
  const peak = Math.max(1,...series.map(([,row])=>answers(row)));
  const [lastDay,today] = series.at(-1);
  const ranges = [7, 30, 90, 180].map(value =>
    action("anki-range", value + "D", value, value === days ? "active" : "")
  ).join("");
  const bars = series.map(([date,row])=>{
    const label = date+' · '+ratings.map((r,i)=>r+' '+row[i]).join(', ');
    return '<div class="anki-day" tabindex="0" aria-label="'+label+'" title="'+label+'">'+row.slice(0,4).map((n,i)=>'<i class="rating-'+i+'" style="height:'+100*n/peak+'%"></i>').join('')+'</div>';
  }).join('');
  const active = series.filter(([,row])=>answers(row)>0).length;
  const legend = ratings.map((name,index)=>'<span><i class="anki-key rating-'+index+'"></i>'+name+'</span>').join('');
  return header+'<div class="seg">'+ranges+'</div></div>'+notice+'<div class="anki-summary"><div><small>Study day · '+lastDay+'</small><strong>'+answers(today)+' reviews</strong></div>'+
    '<div><small>Recorded study time</small><strong>'+studyTime(today[4])+'</strong></div>'+
    '<div><small>Active study days</small><strong>'+active+' / '+series.length+'</strong></div></div>'+
    '<div class="anki-bars" data-days="'+days+'">'+bars+'</div><div class="anki-axis"><small>'+series[0][0]+'</small><small>'+lastDay+'</small></div>'+
    '<div class="anki-legend">'+legend+'</div>'+'<div class="anki-footer">'+updated+manage+'</div></section>';
}

const count = value => value.toLocaleString();
const metric = (name, value) => `<div><small>${name}</small><strong>${value}</strong></div>`;

function comparisonBars(items) {
  const peak = Math.max(1, ...items.map(item => item.value));
  return items.map(({label, value, display, color}) => `<div class="anki-comparison">
    <span>${label}</span><div class="anki-track"><i class="${color}" style="width:${100*value/peak}%"></i></div>
    <b>${display}</b></div>`).join("");
}

function wordRing(states) {
  const colors = ["#7487a8","#da993e","#44836a","#c16b60","#807687"];
  const total = states.reduce((sum,item)=>sum+item.value,0);
  let end = 0;
  const stops = states.map(({value},i)=>{
    const start = end;
    end += total ? 100*value/total : 0;
    return colors[i]+" "+start+"% "+end+"%";
  });
  const fill = total ? "conic-gradient("+stops.join(",")+")" : "var(--line)";
  return `<div class="word-ring" aria-hidden="true" style="background:${fill}"></div>
    <ul class="word-states">${states.map(({label,display},i)=>`<li><i style="background:${colors[i]}"></i>${label} · ${display}</li>`).join("")}</ul>`;
}

function vocabularyPanels(info, days) {
  const data = info?.vocabulary;
  const today = metric("Added today through the extension",count(info?.extension_today ?? 0));
  if (!data) {
    const saved = info?.saved_words ?? 0;
    return `<div class="anki-charts"><section class="panel"><h2>Vocabulary</h2><div class="anki-summary">
      ${metric("Total words saved in Polyglotta",count(saved))}${today}</div></section>
      <section class="panel"><h2>Current word states</h2>${wordRing([{label:"Unknown",value:0,display:count(saved)}])}
      <p class="sub">Anki has not reported collection totals or learning states for these words.</p></section></div>`;
  }
  const daily = Object.entries(data.additions).slice(-days);
  const added = daily.reduce((sum, [,n]) => sum+n, 0);
  const peak = Math.max(1, ...daily.map(([,n]) => n));
  const bars = daily.map(([day,n]) => {
    const label = day+" · "+count(n)+" added";
    return `<div class="anki-day" tabindex="0" title="${label}" aria-label="${label}"><i class="rating-2" style="height:${100*n/peak}%"></i></div>`;
  }).join("");
  const states = ["New","Learning","Review","Relearning","Suspended"].map(label => {
    const value = data.states[label];
    return {label, value, display:count(value)+" · "+(data.total ? Math.round(100*value/data.total) : 0)+"%", color:""};
  });
  return `<div class="anki-charts"><section class="panel"><h2>Vocabulary growth</h2><div class="anki-summary">
    ${metric("Total words in Anki",count(data.total))}${today}${metric("Added in "+days+" days",count(added))}</div>
    <div class="anki-bars" data-days="${days}">${bars}</div><div class="anki-axis"><small>${daily[0][0]}</small><small>${daily.at(-1)[0]}</small></div></section>
    <section class="panel"><h2>Current word states</h2>${wordRing(states)}
    <p class="sub">Each note counts once. Across its mapped cards, relearning takes priority, followed by learning, review and new. A word is suspended when all its mapped cards are suspended.</p></section></div>`;
}

export function analyticsPanel(info, escape, action, days) {
  const trend = progressPanel(info, escape, action, days, false);
  if (!info?.updated || !info.mapped?.length) return vocabularyPanels(info,days)+trend;

  const series = Object.entries(info.days).slice(-days);
  const totals = [0, 0, 0, 0];
  const weekdays = Array.from({length:7}, () => ({reviews:0, days:0}));
  let reviews = 0, millis = 0, active = 0, run = 0, longest = 0;
  let best = {day:"", reviews:0};
  for (const [day, row] of series) {
    const n = answers(row);
    reviews += n;
    millis += row[4];
    row.slice(0,4).forEach((value,i) => totals[i] += value);
    const weekday = weekdays[(new Date(day+"T12:00:00").getDay()+6)%7];
    weekday.days++;
    weekday.reviews += n;
    if (n) active++;
    run = n ? run+1 : 0;
    longest = Math.max(longest,run);
    if (n > best.reviews) best = {day, reviews:n};
  }
  const ratingBars = ratings.map((label,i) => ({
    label,value:totals[i],display:count(totals[i])+" · "+(reviews ? Math.round(100*totals[i]/reviews) : 0)+"%",color:"rating-"+i
  }));
  const weeklyBars = weekdays.map(({reviews,days},i) => {
    const average = days ? reviews/days : 0;
    return {label:["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i],value:average,display:count(Math.round(average*10)/10),color:""};
  });
  const periods = ["Night", "Morning", "Afternoon", "Evening"];
  const periodTotals = [0, 0, 0, 0];
  for (const [day] of series) {
    info.dayparts?.[day]?.forEach((n, i) => periodTotals[i] += n);
  }
  const periodBars = periods.map((label, i) => ({
    label, value:periodTotals[i], display:count(periodTotals[i]), color:""
  }));
  const timeChart = `<section class="panel anki-dayparts"><h2>Reviews by time of day</h2>
    ${info.dayparts ? `<p class="sub">Review counts in six-hour periods starting at midnight, 06:00, noon and 18:00 (Anki sync server time).</p>${comparisonBars(periodBars)}`
      : '<p class="sub">Time-of-day counts will appear after the next Anki sync.</p>'}</section>`;
  const offset = (new Date(series[0][0]+"T12:00:00").getDay()+6)%7;
  const heat = series.map(([day,row]) => {
    const n = answers(row);
    const level = n ? Math.ceil(4*Math.sqrt(n/best.reviews)) : 0;
    return `<span class="heat-${level}" title="${day} · ${count(n)} reviews"></span>`;
  }).join("");
  const words = info.weekly_words;
  const weekly = words == null ? "" : `<section class="panel"><h2>${count(words)} new ${words === 1 ? "word" : "words"} learned this week</h2>
    <div class="sub">Since Monday · Each Anki note counts once, on its first Good or Easy answer.</div></section>`;
  return `${weekly}<section class="anki-overview" aria-label="Selected period totals">
    ${metric("Reviews in "+days+" days",count(reviews))}
    ${metric("Study time",studyTime(millis))}
    ${metric("Time per answer",reviews ? (millis/reviews/1000).toFixed(1)+"s" : "—")}
    ${metric("Longest streak",longest+" days")}
  </section>${vocabularyPanels(info, days)}${trend}
  <div class="anki-charts"><section class="panel"><h2>Answer distribution</h2>${comparisonBars(ratingBars)}</section>
    <section class="panel"><h2>Reviews by weekday</h2><p class="sub">Daily average, including days off</p>${comparisonBars(weeklyBars)}</section>
    ${timeChart}</div>
  <section class="panel"><h2>Study calendar</h2><p class="sub">${active} active days${best.reviews ? " · Peak of "+count(best.reviews)+" reviews on "+best.day : " · No reviews in this period"}</p>
    <div class="anki-calendar"><div class="anki-weeklabels"><span>Mon</span><span>Thu</span><span>Sun</span></div>
    <div class="anki-heat">${"<i></i>".repeat(offset)}${heat}</div></div>
    <div class="anki-axis"><small>${series[0][0]}</small><small>${series.at(-1)[0]}</small></div></section>`;
}
