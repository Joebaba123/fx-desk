// Morning Sell, retested with the fixed engine and NO rule changes (Jan 2027). Version 2 (Jan 2 2027): cost-model fixes only.
// Exact rules of the original test (bt4.cjs, variant "EUR sell 02:00 NY, exit 08:00, safety stop 2x avg move (R = stop)"):
//  - EUR/USD only, Monday-Friday (New York calendar days).
//  - Entry: SELL at the open of the first 5-minute candle at or after 02:00 New York.
//  - Exit: at the close of the last candle before 08:00 New York, unless the safety stop is hit first.
//  - Safety stop = 2 x the average of |08:00 open - 02:00 open| over the previous 20 such days (needs 20 days of history). No target.
//  - R = the stop distance.
// Prices: FXCM 5-minute MID candles with the average spread of each candle in pips. Spreads are used as recorded; a negative
// spread (crossed quotes in FXCM's data) counts as 0. Nothing is filled in. (Version 1 turned a 0 spread into 1 pip: removed.)
// Costs (FILL=bidask, the default): sell at the bid (mid - spread/2 of the 02:00 candle), buy back at the ask (mid + spread/2 of the
// exit candle), so the full spread is paid exactly once per trade, half at each end; plus 0.5 pip commission once per trade; plus
// EXTRA pips (env, default 0) once per trade for worse fills than FXCM's. The safety stop triggers when the ASK reaches it.
// (Version 1 had the bid and ask swapped, which gave the spread back instead of charging it: its +46.3R / +115.1R were wrong.)
// FILL=spread is the original bt4 way: mid prices in and out, the 02:00 spread + 0.5 pip charged once at entry.
// Fixed engine (same as bt7_fixed.cjs): mulberry32 random generator; each trade is compared with 40 random entries on other days within
// 90 days at the same time (02:00), random direction, same stop size, same exit and costs. Pass: total > 0, both halves > 0, >= 950/1000.
// Env: YEARS (e.g. 2012-2018; default 2019-2026), SPLIT (first year of the second half; default 2023), EXTRA (pips), SHOW (trades to print).
// Run: node morning_sell_fixed.cjs <candle folder>
const path=require('path'),DIR=process.argv[2],FILL=(process.env.FILL||'bidask'),YR=(process.env.YEARS||'2019-2026').split('-').map(Number),YRS=Array.from({length:YR[1]-YR[0]+1},(_,i)=>YR[0]+i),SPLIT=+(process.env.SPLIT||2023),COMM=0.5,EXTRA=+(process.env.EXTRA||0),SHOW=+(process.env.SHOW||0),MID=Date.UTC(SPLIT,0,1)/1e3,NALT=40,k='EURUSD',P=0.0001;
const dstC={};function nyOff(t){const y=new Date(t*1e3).getUTCFullYear();if(!dstC[y]){const m=new Date(Date.UTC(y,2,1)).getUTCDay(),s=Date.UTC(y,2,1+((7-m)%7)+7,7)/1e3,n=new Date(Date.UTC(y,10,1)).getUTCDay(),e=Date.UTC(y,10,1+((7-n)%7),6)/1e3;dstC[y]=[s,e]}const[s,e]=dstC[y];return t>=s&&t<e?-4:-5}
let missing=0;
function load(k){const B=[];for(const y of YRS){let r;try{r=require(path.join(DIR,`${k}_${y}.json`)).chart.result[0]}catch(e){continue}const q=r.indicators.quote[0];for(let i=0;i<r.timestamp.length;i++){if(q.open[i]==null)continue;const t=r.timestamp[i],o=nyOff(t),d=new Date((t+o*3600)*1e3),raw=r.spread?r.spread[i]:null;if(raw==null)missing++;B.push({t,o:q.open[i],h:q.high[i],l:q.low[i],c:q.close[i],sp:Math.max(0,raw==null?0:raw),raw,day:d.toISOString().slice(0,10),m:d.getUTCHours()*60+d.getUTCMinutes(),dow:d.getUTCDay()})}}B.sort((a,b)=>a.t-b.t);const out=[];let lt=0;for(const b of B)if(b.t>lt){out.push(b);lt=b.t}return out}
let seed=9;const rnd=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const B=load(k);if(missing)throw new Error(missing+' candles have no spread');
// One trade. dir -1 = sell, +1 = buy. Returns the result in pips after all costs and the details.
// Entry: a sell fills at the bid (mid - half spread), a buy at the ask. Exit (08:00 or the day's last candle): a sell buys back at the
// ask (close + half spread), a buy sells at the bid. Stop: a sell's stop fills when the ask high reaches it, a buy's when the bid low does.
// Same walk as bt4.cjs: exit at the previous candle's close once the day changes or 08:00 is reached; the stop is checked first.
function trade(i,dir,sd){const ba=FILL==='bidask',half=x=>ba?x.sp*P/2:0,en=B[i].o+dir*half(B[i]),st=en-dir*sd,day=B[i].day;let ex=null,why='',xi=i;
  for(let j=i;j<B.length;j++){const b=B[j];if(b.day!==day||b.m>=480){const x=B[j-1];ex=x.c-dir*half(x);why='08:00';xi=j-1;break}if(dir>0?b.l-half(b)<=st:b.h+half(b)>=st){ex=st;why='stop';xi=j;break}}
  if(ex==null){const x=B[B.length-1];ex=x.c-dir*half(x);why='end';xi=B.length-1}
  const cost=(ba?0:B[i].sp)+COMM+EXTRA,pips=(ex-en)*dir/P-cost;return {pips,r:pips*P/sd,en,ex,why,xi,cost}}
const days=new Map();B.forEach((b,i)=>{if(!days.has(b.day))days.set(b.day,[]);days.get(b.day).push(i)});const dl=[...days.keys()],mv=[],D=[];
for(let di=1;di<dl.length;di++){const I=days.get(dl[di]);if(B[I[0]].dow===0||B[I[0]].dow===6)continue;const at=m=>I.find(i=>B[i].m>=m);const a=at(120),b=at(480);if(a==null||b==null)continue;
 if(mv.length>=20)D.push({a,sd:2*mv.slice(-20).reduce((x,y)=>x+y,0)/20});mv.push(Math.abs(B[b].o-B[a].o))}
const T=D.map(x=>{const near=D.filter(y=>y.a!==x.a&&Math.abs(B[y.a].t-B[x.a].t)<=90*86400),alt=[];for(let z=0;z<NALT&&near.length;z++){const y=near[Math.floor(rnd()*near.length)];alt.push(trade(y.a,rnd()<.5?1:-1,x.sd).r)}const tr=trade(x.a,-1,x.sd);return {t:B[x.a].t,a:x.a,sd:x.sd,...tr,alt}});
const sum=a=>a.reduce((x,y)=>x+y,0),R=T.map(x=>x.r),tot=sum(R);let beat=0;for(let z=0;z<1000;z++){let s=0;for(const x of T)s+=x.alt[Math.floor(rnd()*x.alt.length)];if(tot>s)beat++}
const h1=T.filter(x=>x.t<MID),h2=T.filter(x=>x.t>=MID),t1=sum(h1.map(x=>x.r)),t2=sum(h2.map(x=>x.r)),pass=tot>0&&t1>0&&t2>0&&beat>=950;
const w=R.filter(r=>r>0),l=R.filter(r=>r<=0),aw=sum(w)/w.length,al=-sum(l)/l.length;const bs=[];for(let z=0;z<2000;z++){let s=0;for(let q=0;q<R.length;q++)s+=R[Math.floor(rnd()*R.length)];bs.push(s)}bs.sort((a,b)=>a-b);
// worst losing stretch = the biggest drop in running total R from a high to a later low
let run=0,hi=0,dd=0,ddS=0,ddE=0,hiT=T[0].t;for(const x of T){run+=x.r;if(run>hi){hi=run;hiT=x.t}if(hi-run>dd){dd=hi-run;ddS=hiT;ddE=x.t}}
const f=v=>(v>=0?'+':'')+v.toFixed(1),dt=t=>new Date(t*1e3).toISOString().slice(0,10);
const row=a=>`${a.length} tr ${(100*a.filter(x=>x.r>0).length/a.length).toFixed(1)}% won ${f(sum(a.map(x=>x.r)))}R, ${(sum(a.map(x=>x.pips))/a.length).toFixed(2)} pips a trade`;
console.log(`MORNING SELL v2 (exact bt4 rules, fixed engine) · fills: ${FILL=='bidask'?'bid/ask (full spread once + 0.5 pip commission)':'original: spread + 0.5 pip at entry'} · extra cost ${EXTRA} pip · ${YRS[0]}-${YRS.at(-1)}, halves split at ${SPLIT}
  ALL     ${row(T)} (${(tot/R.length).toFixed(3)}R a trade)  random entries beaten ${beat}/1000 => ${pass?'PASS':'FAIL'}
  break-even ${(100*al/(aw+al)).toFixed(1)}% · average win ${aw.toFixed(2)}R, loss ${al.toFixed(2)}R · average stop ${(sum(T.map(x=>x.sd))/T.length/P).toFixed(1)} pips · 95% luck range ${bs[50].toFixed(0)}R to ${bs[1949].toFixed(0)}R
  worst losing stretch ${f(-dd)}R (${dt(ddS)} to ${dt(ddE)}) · stops hit ${T.filter(x=>x.why==='stop').length}
  first half (to ${SPLIT-1}) ${row(h1)}
  second half (${SPLIT} on) ${row(h2)}`);
const ys=[];for(const y of YRS){const a=T.filter(x=>new Date(x.t*1e3).getUTCFullYear()===y);if(a.length)ys.push(`${y} ${f(sum(a.map(x=>x.r)))}R (${(sum(a.map(x=>x.pips))/a.length).toFixed(2)} pips)`)}console.log('  by year: '+ys.join(' · '));
if(SHOW){const step=Math.floor(T.length/SHOW);console.log('  sample trades (every '+step+'th): date | mid 02:00 open, spread | entry (bid) | exit time, mid, spread | exit (ask) | commission+extra | result');
 for(let q=0;q<SHOW;q++){const x=T[q*step],A=B[x.a],X=B[x.xi];console.log(`  ${dt(x.t)} | mid ${A.o.toFixed(5)} sp ${A.raw.toFixed(2)} | sell ${x.en.toFixed(5)} | ${x.why} ${new Date((X.t+nyOff(X.t)*3600)*1e3).toISOString().slice(11,16)} NY mid close ${X.c.toFixed(5)} sp ${X.raw.toFixed(2)} | buy ${x.ex.toFixed(5)} | ${x.cost.toFixed(2)} pip | ${f(x.pips)} pips = ${x.r>=0?'+':''}${x.r.toFixed(3)}R (stop ${(x.sd/P).toFixed(1)} pips)`)}}
