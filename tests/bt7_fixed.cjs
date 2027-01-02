// FIXED VERSION (Jan 1 2027) of bt7.cjs. Run:  TF=15 node bt7_fixed.cjs <candle folder>      (Windows PowerShell: $env:TF=15; node bt7_fixed.cjs <candle folder>)
// What changed (the entry model itself is the same):
//  1. Coin flips: each trade is now compared with random entries in the same pair, same time of day, within 90 days, same stop size and costs.
//     The old flips entered on the model's own fill candle, whose high/low was often made BEFORE the fill, so they lost unfairly.
//  2. Previous day = the trading day that ends 17:00 New York. Monday now uses Friday, not Sunday evening.
//  3. A previous-day level counts as "taken" only if price crossed it since that day ended. Before, it looked back 300 candles (about 3 days),
//     so a previous-day high was ignored unless it was also the highest high of those days.
//     Also new: a working random number generator. The old one repeated itself after a short while, so its flips were not random.
//  4. Two fill modes: "touch" (as before) and "bid/ask" (a buy limit fills when the ask reaches it and exits at the bid; a sell is the mirror;
//     the spread is not charged a second time).
//  5. Prints the real break-even win rate and the range luck alone could give, and saves every trade to bt7_fixed_trades.csv.
// Options (env): LEVELS=old  -> previous-day levels as in the old bt7 (touch results must then match the old totals exactly)
//                PRICE=mid (default) or PRICE=bid -> what the candle files hold
//                PAIRS=AUDUSD,USDCAD,...  -> test other pairs (needs PAIR_YEAR.json files in the folder)
// Pre-registered (Dec 31 2026) USER MODEL: sweep -> BOS (body close) -> FVG or IFVG in the move -> pullback -> Fib entry.
// TF = 5 or 15 (env). Buy (mirror for sell): a candle sweeps an untaken previous-day low or 1H swing low (last 24h); within W candles
// a candle CLOSES above the last swing high (3-candle fractal) formed in the 24 candles before the sweep, while the sweep low holds;
// the sweep->BOS move left a bullish FVG (c3.low > c1.high) or closed above a bearish FVG (IFVG). Then a limit at the Fib level
// (0.705 / 0.786) of the leg sweep low -> highest high since the sweep, filled within W candles after the BOS (price must come down
// to/below the FVG/IFVG top). Stop 1 pip below the sweep low, targets 1:2 and 1:1, exit by 16:00 NY, sweeps 03:00-12:00 NY.
const path=require('path'),DIR=process.argv[2],TF=+(process.env.TF||5),PAIRS=(process.env.PAIRS||'EURUSD,GBPUSD,USDJPY').split(',').map(x=>x.trim().toUpperCase()),OLDLV=process.env.LEVELS==='old',PRICE=(process.env.PRICE||'mid').toLowerCase(),YRS=[2019,2020,2021,2022,2023,2024,2025,2026],COMM=0.5,MID=Date.UTC(2023,0,1)/1e3,EX=960,W=TF===5?24:8;
if(!['mid','bid'].includes(PRICE)){console.error('PRICE must be mid or bid');process.exit(1)}
// Jan 2 2027: spreads are used as recorded (a negative spread from crossed quotes counts as 0). Before, a 0 spread became 1 pip.
// A missing spread stops the run (NaN check below) instead of being filled in.
const AO=PRICE==='mid'?.5:1,BO=PRICE==='mid'?-.5:0; // ask = candle price + AO x spread, bid = candle price + BO x spread
console.log(`Candle prices treated as ${PRICE.toUpperCase()} · previous-day levels: ${OLDLV?'old':'fixed'} · ${PAIRS.join(', ')} · ${TF}m`);
const pip=k=>k.endsWith('JPY')?0.01:0.0001;
const dstC={};function nyOff(t){const y=new Date(t*1e3).getUTCFullYear();if(!dstC[y]){const m=new Date(Date.UTC(y,2,1)).getUTCDay(),s=Date.UTC(y,2,1+((7-m)%7)+7,7)/1e3,n=new Date(Date.UTC(y,10,1)).getUTCDay(),e=Date.UTC(y,10,1+((7-n)%7),6)/1e3;dstC[y]=[s,e]}const[s,e]=dstC[y];return t>=s&&t<e?-4:-5}
function load(k){const B=[];for(const y of YRS){let r;try{r=require(path.join(DIR,`${k}_${y}.json`)).chart.result[0]}catch(e){continue}const q=r.indicators.quote[0];for(let i=0;i<r.timestamp.length;i++){if(q.open[i]==null)continue;const t=r.timestamp[i],o=nyOff(t),d=new Date((t+o*3600)*1e3);B.push({t,o:q.open[i],h:q.high[i],l:q.low[i],c:q.close[i],sp:Math.max(0,r.spread&&r.spread[i]!=null?r.spread[i]:NaN),day:d.toISOString().slice(0,10),td:new Date((t+(o+7)*3600)*1e3).toISOString().slice(0,10),m:d.getUTCHours()*60+d.getUTCMinutes(),dow:d.getUTCDay()})}}if(B.some(b=>isNaN(b.sp)))throw new Error(k+": candles without a spread");B.sort((a,b)=>a.t-b.t);const out=[];let lt=0;for(const b of B)if(b.t>lt){out.push(b);lt=b.t}
  if(TF===5)return out;const C=[];for(const b of out){const q=Math.floor(b.t/900)*900,L=C[C.length-1];if(L&&L.t===q){L.h=Math.max(L.h,b.h);L.l=Math.min(L.l,b.l);L.c=b.c}else C.push({...b,t:q,m:b.m-(b.m%15)})}return C}
// Plays a trade out. xs = shift from the candle price to the price this trade exits at (bid for a buy, ask for a sell). atOpen = entered at the candle's open.
function walk(B,i,dir,en,st,tg,xs=0,atOpen=false){const day=B[i].day;for(let j=i;j<B.length;j++){const b=B[j];if(b.day!==day||b.m>=EX)return (B[j-1].c+xs-en)*dir;
 const h=b.h+xs,l=b.l+xs,c=b.c+xs,hs=dir>0?l<=st:h>=st,ht=dir>0?h>=tg:l<=tg;if(hs)return (st-en)*dir;if(ht&&(atOpen||j>i||(dir>0?c>=tg:c<=tg)))return (tg-en)*dir}return (B[B.length-1].c+xs-en)*dir}
const s=a=>{const n=a.length;if(!n)return'    0 tr';const w=a.filter(x=>x>0).length,t=a.reduce((x,y)=>x+y,0);return`${String(n).padStart(5)} tr ${String(Math.round(100*w/n)).padStart(3)}% won ${(t/n).toFixed(3).padStart(7)}R/tr tot ${t.toFixed(1).padStart(8)}R`};
// Proper random generator (mulberry32). The old one lost digits in JavaScript and soon repeated the same short list of numbers.
let seed=9;const rnd=()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const res={};const add=(n,k,t,r,alt,lv,dir)=>{(res[n]=res[n]||[]).push({k,t,r,alt,lv,dir})};
const NALT=40,SLOT={}; // SLOT[pair][minute of day] = candle indexes, to draw random entries at the same time of day
function trade(n,k,B,i,dir,en,st,real,lv){const P=pip(k),sd=Math.abs(en-st);if(sd<3*P||sd>60*P)return;
 // random entries: same time of day, within 90 days, never the same candle
 const S=SLOT[k][B[i].m],near=S.filter(q=>q!==i&&Math.abs(B[q].t-B[i].t)<=90*86400),pick=[];for(let z=0;z<NALT&&near.length;z++)pick.push([near[Math.floor(rnd()*near.length)],rnd()<.5?1:-1]);
 const play=(q,d,e,rr,atOpen)=>{const sp=B[q].sp*P,cost=(real?COMM:B[q].sp+COMM)*P;return (walk(B,q,d,e,e-d*sd,e+d*rr*sd,real?(d>0?BO:AO)*sp:0,atOpen)-cost)/sd};
 for(const rr of [2,1]){const r=play(i,dir,en,rr,false),alt=pick.map(([q,d])=>play(q,d,B[q].o+(real?(d>0?AO:BO)*B[q].sp*P:0),rr,true));add(n+` · 1:${rr} · ${real?'bid/ask':'touch'} fills`,k,B[i].t,r,alt,lv,dir)}}
for(const k of PAIRS){const B=load(k),P=pip(k);if(!B.length){console.log(`No candles found for ${k}`);continue}
 const SL=SLOT[k]={};for(let i=30;i<B.length-1;i++)if(B[i].dow>0&&B[i].dow<6)(SL[B[i].m]=SL[B[i].m]||[]).push(i);
 const DK=OLDLV?'day':'td',dayFirst=new Map();for(let i=0;i<B.length;i++)if(!dayFirst.has(B[i][DK]))dayFirst.set(B[i][DK],i);
 const H=[];const hOf=new Int32Array(B.length);for(let i=0;i<B.length;i++){const b=B[i],q=Math.floor(b.t/3600)*3600,L=H[H.length-1];if(L&&L.q===q){L.h=Math.max(L.h,b.h);L.l=Math.min(L.l,b.l);L.last=i}else H.push({q,h:b.h,l:b.l,first:i,last:i});hOf[i]=H.length-1}
 const dayHL=new Map();for(const b of B){const x=dayHL.get(b[DK]);if(!x)dayHL.set(b[DK],{h:b.h,l:b.l});else{x.h=Math.max(x.h,b.h);x.l=Math.min(x.l,b.l)}}const dl=[...dayHL.keys()],prevD=new Map();for(let d=1;d<dl.length;d++)prevD.set(dl[d],dayHL.get(dl[d-1]));
 const used={};
 for(let i=30;i<B.length-1;i++){const b=B[i];if(b.m<180||b.m>=720||b.dow===0||b.dow===6)continue;const hx=hOf[i];if(hx<30)continue;
  const pd=prevD.get(b[DK]),lv=[];if(pd)lv.push({p:pd.h,s:1},{p:pd.l,s:-1});
  for(let x=hx-24;x<hx-2;x++){const c=H[x];if(c.h>=Math.max(H[x-1].h,H[x-2].h,H[x+1].h,H[x+2].h))lv.push({p:c.h,s:1,x});if(c.l<=Math.min(H[x-1].l,H[x-2].l,H[x+1].l,H[x+2].l))lv.push({p:c.l,s:-1,x})}
  for(const L of lv){const dir=-L.s;if(used[dir+b.day])continue;if(!(L.s>0?b.h>L.p:b.l<L.p))continue;
   const s0=L.x!=null?H[L.x+3].first:(OLDLV?Math.max(0,i-300):dayFirst.get(b.td));let taken=false;for(let j=s0;j<i;j++)if(L.s>0?B[j].h>L.p:B[j].l<L.p){taken=true;break}if(taken)continue;
   // last swing point before the sweep (opposite side): for a buy, the last 3-candle swing high in the 24 candles before i
   let sw=null;for(let q=i-2;q>=i-24&&q>=1;q--){const c=B[q];if(dir>0?(c.h>B[q-1].h&&c.h>B[q+1].h):(c.l<B[q-1].l&&c.l<B[q+1].l)){sw=dir>0?c.h:c.l;break}}if(sw==null)continue;
   // BOS within W candles, sweep extreme may extend until BOS
   let ext=dir>0?b.l:b.h,bos=-1;for(let j=i+1;j<B.length&&j<=i+W;j++){const x=B[j];if(x.day!==b.day||x.m>=EX)break;if(dir>0?x.l<ext:x.h>ext)ext=dir>0?x.l:x.h;if(dir>0?x.c>sw:x.c<sw){bos=j;break}}if(bos<0)continue;
   // FVG or IFVG in the sweep..BOS move
   let gap=null;for(let q=i+1;q<=bos;q++){if(q<2)continue;const c1=B[q-2],c3=B[q];if(dir>0&&c3.l>c1.h){gap={top:c3.l,kind:'FVG'}}if(dir<0&&c3.h<c1.l){gap={bot:c3.h,kind:'FVG'}}}
   if(!gap){for(let q=Math.max(2,i-6);q<=bos;q++){const c1=B[q-2],c3=B[q];if(dir>0&&c3.h<c1.l){const top=c1.l;if(B.slice(q+1,bos+1).some(x=>x.c>top)){gap={top,kind:'IFVG'};break}}if(dir<0&&c3.l>c1.h){const bot=c1.h;if(B.slice(q+1,bos+1).some(x=>x.c<bot)){gap={bot,kind:'IFVG'};break}}}}
   if(!gap)continue;used[dir+b.day]=1;const st=ext-dir*P;
   for(const real of [false,true])for(const fl of [0.705,0.786]){let hi=dir>0?-Infinity:Infinity;for(let j=i;j<=bos;j++)hi=dir>0?Math.max(hi,B[j].h):Math.min(hi,B[j].l);
    for(let j=bos+1;j<B.length&&j<=bos+W;j++){const x=B[j];if(x.day!==b.day||x.m>=EX)break;const lvl=hi-dir*fl*Math.abs(hi-ext),gEdge=dir>0?gap.top:gap.bot;
     if(dir>0?(x.l+(real?AO*x.sp*P:0)<=lvl&&lvl<=gEdge):(x.h+(real?BO*x.sp*P:0)>=lvl&&lvl>=gEdge)){trade(`Sweep → BOS → ${'FVG/IFVG'} → Fib ${fl} entry (${TF}m)`,k,B,j,dir,lvl,st,real,L.x==null?'previous day':'1H swing');break}
     if(dir>0?x.l+(real?BO*x.sp*P:0)<=st:x.h+(real?AO*x.sp*P:0)>=st)break;hi=dir>0?Math.max(hi,x.h):Math.min(hi,x.l)}}
   break}}}
const sum=a=>a.reduce((x,y)=>x+y,0),CSV=['setup,time_utc,pair,direction,swept_level,result_R,won'];
for(const n of Object.keys(res).sort()){const T=res[n],R=T.map(x=>x.r),tot=sum(R);let beat=0;for(let z=0;z<1000;z++){let a=0;for(const x of T)if(x.alt.length)a+=x.alt[Math.floor(rnd()*x.alt.length)];if(tot>a)beat++}
 const h1=T.filter(x=>x.t<MID),h2=T.filter(x=>x.t>=MID),t1=sum(h1.map(x=>x.r)),t2=sum(h2.map(x=>x.r)),pass=tot>0&&t1>0&&t2>0&&beat>=950;
 const w=R.filter(r=>r>0),l=R.filter(r=>r<=0),aw=w.length?sum(w)/w.length:0,al=l.length?-sum(l)/l.length:0,be=100*al/(aw+al||1);
 const bs=[];for(let z=0;z<2000;z++){let a=0;for(let q=0;q<R.length;q++)a+=R[Math.floor(rnd()*R.length)];bs.push(a)}bs.sort((a,b)=>a-b);const fa=T.flatMap(x=>x.alt);
 console.log(`\n${n}\n  ALL     ${s(R)}  random entries beaten ${beat}/1000 => ${pass?'PASS':'FAIL'}\n  won ${(100*w.length/R.length).toFixed(1)}%, break-even ${be.toFixed(1)}% · average win ${aw.toFixed(2)}R, loss ${al.toFixed(2)}R · 95% luck range ${bs[50].toFixed(0)}R to ${bs[1949].toFixed(0)}R · random entries average ${(sum(fa)/(fa.length||1)).toFixed(3)}R\n  2019-22 ${s(h1.map(x=>x.r))}\n  2023-26 ${s(h2.map(x=>x.r))}`);
 for(const k of PAIRS){const a=T.filter(x=>x.k===k);if(a.length)console.log(`    ${k} ${s(a.map(x=>x.r))}`)}
 for(const v of ['1H swing','previous day']){const a=T.filter(x=>x.lv===v);if(a.length)console.log(`    ${v.padEnd(12)} ${s(a.map(x=>x.r))}`)}
 for(const x of T)CSV.push([n.replace('Sweep → BOS → FVG/IFVG → ',''),new Date(x.t*1e3).toISOString(),x.k,x.dir>0?'buy':'sell',x.lv,x.r.toFixed(3),x.r>0?1:0].join(','))}
require('fs').writeFileSync('bt7_fixed_trades.csv','\uFEFF'+CSV.join('\n'));
