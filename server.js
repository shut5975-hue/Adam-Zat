const express=require('express'),http=require('http'),crypto=require('crypto'),fs=require('fs');
const {Server}=require('socket.io');
const {BOT_TOKEN='',WEBAPP_URL='',APP_LINK='',ALLOW_GUEST='',PORT=3000,DB='rating.json'}=process.env;
const app=express();app.get('/',(q,res)=>res.sendFile(__dirname+'/index.html'));
const srv=http.createServer(app),io=new Server(srv),rooms=new Map();
const LETTERS={kk:'АӘБДЕЖЗКҚМНОСТҰШ',ru:'АБВГДКЛМНОПРСТ'};
const MODES={classic:[5,90],friends:[5,120],fast:[3,40],rating:[5,75],team:[5,90]};
const N=8,VOTE=60;
let log=[];try{log=JSON.parse(fs.readFileSync(DB))}catch{}

function auth(d){
  if(d.initData&&BOT_TOKEN){
    const p=new URLSearchParams(d.initData),hash=p.get('hash');p.delete('hash');
    const s=[...p].map(([k,v])=>k+'='+v).sort().join('\n');
    const key=crypto.createHmac('sha256','WebAppData').update(BOT_TOKEN).digest();
    if(crypto.createHmac('sha256',key).update(s).digest('hex')!==hash)return null;
    if(Date.now()/1000-p.get('auth_date')>86400)return null;
    const u=JSON.parse(p.get('user'));return{id:String(u.id),name:u.first_name};
  }
  if(ALLOW_GUEST&&d.guest)return{id:'g'+d.guest,name:String(d.name||'Қонақ').slice(0,20)};
  return null;
}
const list=r=>[...r.players.values()];
const online=r=>list(r).filter(p=>p.online);
function send(r){
  const base={code:r.code,mode:r.mode,lang:r.lang,host:r.host,phase:r.phase,round:r.round,total:r.total,
    letter:r.letter,left:Math.max(0,r.end-Date.now()),link:APP_LINK?APP_LINK+'?startapp='+r.code:'',
    players:list(r).map(p=>({id:p.id,name:p.name,team:p.team,score:p.score,bonus:p.bonus,online:p.online,done:p.done}))};
  if(r.phase==='vote'||r.phase==='result')
    base.answers=list(r).filter(p=>p.answers).map(p=>({id:p.id,a:p.answers,
      no:p.answers.map((_,i)=>[...(r.votes.get(p.id+':'+i)||[])]),pts:p.last}));
  for(const p of online(r))io.to(p.sid).emit('state',{...base,you:p.id,mine:p.answers});
}
function timer(r,sec,fn){clearTimeout(r.t);r.end=Date.now()+sec*1000;r.t=setTimeout(()=>{fn(r);send(r)},sec*1000)}
function startRound(r){
  r.round++;r.phase='play';r.votes=new Map();
  const free=[...LETTERS[r.lang]].filter(l=>!r.used.includes(l));
  r.letter=free[crypto.randomInt(free.length)];r.used.push(r.letter);
  for(const p of list(r))Object.assign(p,{answers:Array(N).fill(''),done:false,doneAt:0,last:null});
  timer(r,MODES[r.mode][1],startVote);
}
function startVote(r){r.phase='vote';list(r).forEach(p=>p.done=false);timer(r,VOTE,finishRound)}
const norm=s=>s.trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ');
function finishRound(r){
  clearTimeout(r.t);r.phase='result';
  const ps=list(r).filter(p=>p.answers);
  const ok=(p,i)=>{
    const a=norm(p.answers[i]);
    if(a.length<2||a[0]!==r.letter.toLowerCase())return false;
    const others=online(r).filter(x=>x.id!==p.id).length;
    return (r.votes.get(p.id+':'+i)?.size||0)*2<=others; // көпшілік ❌ болса ғана қате
  };
  const valid=ps.map(p=>p.answers.map((_,i)=>ok(p,i)));
  ps.forEach((p,k)=>{
    const base=p.answers.map((a,i)=>!valid[k][i]?0:
      ps.some((q,j)=>j!==k&&valid[j][i]&&norm(q.answers[i])===norm(a))?5:10);
    p.last={base,all:valid[k].every(Boolean)?10:0,fast:0,streak:0};
  });
  const fast=ps.filter(p=>p.doneAt&&p.answers.every(a=>a.trim())&&p.last.base.some(x=>x))
    .sort((a,b)=>a.doneAt-b.doneAt)[0];
  if(fast)fast.last.fast=3;
  const sum=a=>a.reduce((x,y)=>x+y,0),best=Math.max(0,...ps.map(p=>sum(p.last.base)));
  for(const p of ps){
    p.streak=best&&sum(p.last.base)===best?p.streak+1:0;
    if(p.streak===3){p.last.streak=5;p.streak=0}
    const b=p.last.all+p.last.fast+p.last.streak;
    p.score+=sum(p.last.base);p.bonus+=b;
  }
}
function finish(r){
  r.phase='end';clearTimeout(r.t);
  if(r.mode!=='rating')return;
  const top=Math.max(...list(r).map(p=>p.score+p.bonus));
  for(const p of list(r))log.push({id:p.id,name:p.name,t:Date.now(),
    pts:p.score+p.bonus+(p.score+p.bonus===top?20:0)});
  log=log.filter(x=>Date.now()-x.t<31*864e5);
  fs.writeFile(DB,JSON.stringify(log),e=>e&&console.error(e));
}
io.on('connection',s=>{
  let u,r,me;
  const on=(e,f)=>s.on(e,(d,cb)=>{try{f(d||{},typeof cb==='function'?cb:()=>{})}catch(x){console.error(x)}});
  const join=room=>{
    if(r&&r!==room&&me){me.online=false;send(r)}
    let p=room.players.get(u.id);
    if(!p){
      if(room.players.size>=20)return s.emit('err','full');
      p={id:u.id,name:u.name,score:0,bonus:0,streak:0,team:room.players.size%2,done:false};
      room.players.set(u.id,p);
    }
    r=room;me=p;p.sid=s.id;p.online=true;send(r);
  };
  on('auth',(d,cb)=>{u=auth(d);cb(u)});
  on('create',d=>{
    if(!u||!MODES[d.mode])return;
    let code;do code=crypto.randomBytes(3).toString('hex').slice(0,4).toUpperCase();while(rooms.has(code));
    const room={code,mode:d.mode,lang:d.lang==='ru'?'ru':'kk',host:u.id,phase:'lobby',total:MODES[d.mode][0],round:0,used:[],players:new Map(),end:0,votes:new Map()};
    rooms.set(code,room);join(room);
  });
  on('join',d=>{if(!u)return;const room=rooms.get(String(d.code).toUpperCase());room?join(room):s.emit('err','noroom')});
  const mine=()=>me&&me.sid===s.id;
  on('team',()=>{if(mine()&&r.phase==='lobby'){me.team^=1;send(r)}});
  on('leave',()=>{
    if(!mine())return;const room=r,id=me.id;room.players.delete(id);r=null;me=null;
    const left=online(room);
    if(!left.length){clearTimeout(room.t);rooms.delete(room.code);return}
    if(room.host===id)room.host=left[0].id;
    if(room.phase==='play'&&left.every(p=>p.done))startVote(room);
    else if(room.phase==='vote'&&left.every(p=>p.done))finishRound(room);
    send(room);
  });
  on('rounds',d=>{if(mine()&&r.host===me.id&&r.mode==='friends'&&r.phase==='lobby'&&[3,5,8].includes(d.n)){r.total=d.n;send(r)}});
  on('start',()=>{
    if(!mine()||r.host!==me.id)return;
    if(r.phase==='lobby'||r.phase==='end'){
      if(online(r).length<2)return s.emit('err','few');
      if(r.mode==='team'&&new Set(online(r).map(p=>p.team)).size<2)return s.emit('err','teams');
      for(const p of list(r))Object.assign(p,{score:0,bonus:0,streak:0});
      r.round=0;r.used=[];startRound(r);
    }else if(r.phase==='result')r.round<r.total?startRound(r):finish(r);
    send(r);
  });
  on('answers',d=>{
    if(!mine()||r.phase!=='play'||me.done||!me.answers||!Array.isArray(d.a))return;
    me.answers=Array.from({length:N},(_,i)=>String(d.a[i]||'').slice(0,30));
    if(d.done){me.done=true;me.doneAt=Date.now();if(online(r).every(p=>p.done))startVote(r);send(r)}
  });
  on('vote',d=>{
    if(!mine()||r.phase!=='vote'||d.id===me.id||!r.players.has(d.id)||!(d.i>=0&&d.i<N))return;
    const k=d.id+':'+(d.i|0),set=r.votes.get(k)||new Set();
    set.has(me.id)?set.delete(me.id):set.add(me.id);r.votes.set(k,set);send(r);
  });
  on('ready',()=>{if(mine()&&r.phase==='vote'){me.done=true;if(online(r).every(p=>p.done))finishRound(r);send(r)}});
  on('react',d=>{
    if(!mine()||!['😂','🔥','👏','🤔','😱'].includes(d.e)||Date.now()-(me.re||0)<700)return;
    me.re=Date.now();for(const p of online(r))io.to(p.sid).emit('react',{e:d.e,n:me.name});
  });
  on('top',(d,cb)=>{
    const days={day:1,week:7,month:30}[d.period]||1,m={};
    for(const x of log)if(Date.now()-x.t<days*864e5){(m[x.id]??={name:x.name,pts:0}).pts+=x.pts;m[x.id].name=x.name}
    cb(Object.values(m).sort((a,b)=>b.pts-a.pts).slice(0,20));
  });
  s.on('disconnect',()=>{
    if(!mine())return;me.online=false;
    const left=online(r);
    if(!left.length){const old=r;setTimeout(()=>{if(!online(old).length){clearTimeout(old.t);rooms.delete(old.code)}},6e5);return}
    if(r.host===me.id)r.host=left[0].id;
    send(r);
  });
});
async function bot(){
  const api=(m,b)=>fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${m}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(x=>x.json());
  let offset=0;
  for(;;){try{
    const res=await api('getUpdates',{offset,timeout:50});
    if(!res.ok)throw new Error(res.description);
    for(const up of res.result){
      offset=up.update_id+1;const m=up.message;
      if(m?.text?.startsWith('/start'))await api('sendMessage',{chat_id:m.chat.id,parse_mode:'HTML',text:'🎮 <b>Adam Zat: достармен ойнайтын сөз ойыны!</b>\n\n<b>Қалай ойнайды:</b>\n1️⃣ Бөлме ашасың немесе достың кодымен кіресің\n2️⃣ Кездейсоқ әріп шығады. Сол әріпке 8 санат бойынша сөз жазасың: адам есімі, жануар, қала, зат, киім, машина, бренд, мамандық\n3️⃣ Достарың жауаптарыңды тексеріп, қате болса ❌ қояды\n\n<b>Ұпай:</b>\n✅ Ешкімде жоқ сөз: +10\n🔁 Қайталанған сөз: +5\n🎁 Барлық санат дұрыс болса: +10 бонус\n⚡ Ең бірінші бітірсең: +3 бонус\n\nКім көп ұпай жинаса, сол жеңеді 🏆\n\nБастау үшін төмендегі батырманы бас 👇',
        reply_markup:{inline_keyboard:[[{text:'🎮 Ойынды ашу',web_app:{url:WEBAPP_URL}}]]}});
    }
  }catch(e){console.error(e.message);await new Promise(f=>setTimeout(f,3000))}}
}
srv.listen(PORT,()=>console.log('http://localhost:'+PORT));
if(BOT_TOKEN&&WEBAPP_URL)bot();
