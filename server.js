const express=require('express'),http=require('http'),crypto=require('crypto'),fs=require('fs');
const {Server}=require('socket.io');
const {BOT_TOKEN='',WEBAPP_URL='',APP_LINK='',ALLOW_GUEST='',PORT=3000,DB='rating.json',ADMIN_ID='',TURN_URLS='',TURN_USER='',TURN_PASS='',UPSTASH_REDIS_REST_URL:UP='',UPSTASH_REDIS_REST_TOKEN:UPT=''}=process.env;
const app=express();app.get('/',(q,res)=>res.sendFile(__dirname+'/index.html'));
app.get('/ice',(q,res)=>{const urls=TURN_URLS.split(',').map(x=>x.trim()).filter(Boolean);
  res.json([{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']},...(urls.length?[{urls,username:TURN_USER,credential:TURN_PASS}]:[])])});
app.get('/m/:code/:id',(q,res)=>{
  const f=rooms.get(String(q.params.code).toUpperCase())?.file;
  if(!f||f.id!==q.params.id)return res.sendStatus(404);
  const n=f.buf.length;res.set({'Content-Type':f.mime,'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  const m=/bytes=(\d*)-(\d*)/.exec(q.headers.range||'');
  if(!m)return res.set('Content-Length',n).end(f.buf);
  const a=m[1]?+m[1]:0,b=Math.min(m[2]?+m[2]:n-1,n-1);if(a>b)return res.sendStatus(416);
  res.status(206).set({'Content-Range':`bytes ${a}-${b}/${n}`,'Content-Length':b-a+1}).end(f.buf.subarray(a,b+1));
});
const srv=http.createServer(app),io=new Server(srv,{maxHttpBufferSize:9e6}),rooms=new Map();
const LETTERS={kk:'АӘБДЕЖЗКҚМНОСТҰШ',ru:'АБВГДКЛМНОПРСТ'};
const MODES={classic:[5,90],friends:[5,120],fast:[3,40],rating:[5,75],team:[5,90]};
const N=8,VOTE=60;
let db={users:{},log:[],banned:{},st:{rooms:0,games:0,rounds:0,dau:{}}};
async function load(){try{
  const raw=UP?(await(await fetch(UP+'/get/adamzat',{headers:{Authorization:'Bearer '+UPT}})).json()).result:fs.readFileSync(DB,'utf8');
  if(raw){const j=JSON.parse(raw);if(Array.isArray(j))db.log=j;else db={...db,...j,st:{...db.st,...(j.st||{})}}}
}catch(e){console.error('load',e.message)}}
let dirty=false;const save=()=>{dirty=true};
setInterval(()=>{if(!dirty)return;dirty=false;const d=JSON.stringify(db);
  if(UP)fetch(UP+'/set/adamzat',{method:'POST',headers:{Authorization:'Bearer '+UPT},body:d}).catch(()=>{});
  else fs.writeFile(DB,d,()=>{})},5000);
const tgApi=(m,b)=>fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${m}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(x=>x.json());
const day=t=>new Date(t+5*36e5).toISOString().slice(0,10);
function upsert(id,name,un,chat){
  id=String(id);const isNew=!db.users[id];
  const x=db.users[id]||(db.users[id]={id,first:Date.now(),games:0});
  if(name)x.name=name;if(un)x.un=un;if(chat)x.chat=chat;x.last=Date.now();
  const dau=(db.st.dau??={}),k=day(x.last);(dau[k]??={})[id]=1;
  for(const d in dau)if(d<day(x.last-30*864e5))delete dau[d];
  save();
  if(isNew&&ADMIN_ID&&id!==String(ADMIN_ID)&&BOT_TOKEN)tgApi('sendMessage',{chat_id:ADMIN_ID,text:`🆕 Жаңа қолданушы: ${x.name||''} ${x.un?'@'+x.un:''}\nID: ${id}`}).catch(()=>{});
  return x}
const summary=()=>`📊 Adam Zat\n🟢 Онлайн: ${io.engine.clientsCount}\n🎮 Белсенді бөлме: ${rooms.size}\n👥 Қолданушы: ${Object.keys(db.users).length} (бүгін ${Object.keys(db.st.dau?.[day(Date.now())]||{}).length})\n🕹 Ойын: ${db.st.games}, раунд: ${db.st.rounds}`;

function auth(d){
  if(d.initData&&BOT_TOKEN){
    const p=new URLSearchParams(d.initData),hash=p.get('hash');p.delete('hash');
    const s=[...p].map(([k,v])=>k+'='+v).sort().join('\n');
    const key=crypto.createHmac('sha256','WebAppData').update(BOT_TOKEN).digest();
    if(crypto.createHmac('sha256',key).update(s).digest('hex')!==hash)return null;
    if(Date.now()/1000-p.get('auth_date')>86400)return null;
    const u=JSON.parse(p.get('user'));return{id:String(u.id),name:u.first_name,un:u.username||''};
  }
  if(ALLOW_GUEST&&d.guest)return{id:'g'+d.guest,name:String(d.name||'Қонақ').slice(0,20)};
  return null;
}
const norm=s=>s.trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ');
const list=r=>[...r.players.values()];
const online=r=>list(r).filter(p=>p.online);
function send(r){
  const base={code:r.code,mode:r.mode,lang:r.lang,host:r.host,phase:r.phase,round:r.round,total:r.total,
    letter:r.letter,pub:!!r.pub,voice:[...r.voice],auto:r.auto?Math.max(0,r.auto-Date.now()):0,cats:r.cats,time:r.time,music:r.music,now:Date.now(),left:Math.max(0,r.end-Date.now()),link:APP_LINK?APP_LINK+'?startapp='+r.code:'',
    players:list(r).map(p=>({id:p.id,name:p.name,team:p.team,score:p.score,bonus:p.bonus,online:p.online,done:p.done}))};
  if(r.phase==='vote'||r.phase==='result')
    base.answers=list(r).filter(p=>p.answers).map(p=>({id:p.id,a:p.answers,k:p.answers.map((a,i)=>status(r,a,i)),
      v:p.answers.map((_,i)=>{const m=[...(r.votes.get(p.id+':'+i)||[])];return[m.filter(e=>e[1]==='y').map(e=>e[0]),m.filter(e=>e[1]==='n').map(e=>e[0])]}),pts:p.last}));
  for(const p of online(r))io.to(p.sid).emit('state',{...base,you:p.id,mine:p.answers});
}
function timer(r,sec,fn){clearTimeout(r.t);r.end=Date.now()+sec*1000;r.t=setTimeout(()=>{fn(r);send(r)},sec*1000)}
function begin(r){clearTimeout(r.at);r.auto=0;
  for(const p of list(r))Object.assign(p,{score:0,bonus:0,streak:0});
  r.round=0;r.used=[];db.st.games++;for(const p of online(r)){const x=db.users[p.id];if(x)x.games++}save();startRound(r)}
function autoCheck(r){ // ашық бөлмеде 2 адам болса, 25 секундтан кейін ойын өзі басталады
  if(!r.pub||r.phase!=='lobby')return;const n=online(r).length;
  if(n>=2&&!r.auto){r.auto=Date.now()+25000;r.at=setTimeout(()=>{r.auto=0;if(r.phase==='lobby'&&online(r).length>=2){begin(r)}send(r)},25000)}
  if(n<2&&r.auto){clearTimeout(r.at);r.auto=0}}
function startRound(r){db.st.rounds++;save();
  r.round++;r.stopAt=0;r.phase='play';r.votes=new Map();
  const free=[...LETTERS[r.lang]].filter(l=>!r.used.includes(l));
  r.letter=free[crypto.randomInt(free.length)];r.used.push(r.letter);
  for(const p of list(r))Object.assign(p,{answers:Array(r.cats.length).fill(''),done:false,doneAt:0,last:null});
  timer(r,r.time||3600,startVote);
}
const EX=require('./words2.js'),W0=require('./words.js'),D3=require('./words3.js');
const KEYS0=['name','animal','city','thing','cloth','car','brand','job'];
const CATKEYS=['name','animal','city','country','plant','food','brand','movie','job','thing','cloth','car'],DEF_CATS=['name','animal','city','thing','cloth','car','brand','job'];
const DICT={};KEYS0.forEach((k,i)=>DICT[k]=new Set([...W0[i],...(EX[i]||[])].map(norm)));
for(const k in D3)DICT[k]=new Set(D3[k].split(/\s+/).filter(Boolean).map(norm));
function settings(d){const m=d.mode,def=MODES[m];let total=def[0],time=def[1],cats=DEF_CATS;
  if(m!=='rating'){const c=Array.isArray(d.cats)?CATKEYS.filter(k=>d.cats.includes(k)):[];if(c.length>=2)cats=c;
    if(m!=='fast'){if([3,5,7,10].includes(d.rounds))total=d.rounds;if(d.time===0)time=0;else if(d.time>=20&&d.time<=180)time=Math.round(d.time)}}
  return{total,time,cats}}
// 1 = сөздікте бар, 2 = әріп сәйкес емес немесе бос, 0 = сөздікте жоқ (дауыс беру керек)
const status=(r,a,i)=>{const w=norm(a);if(w.length<2||w[0]!==r.letter.toLowerCase())return 2;return DICT[r.cats[i]]&&DICT[r.cats[i]].has(w)?1:0};
function startVote(r){
  if(list(r).filter(p=>p.answers).every(p=>p.answers.every((a,i)=>status(r,a,i)!==0)))return finishRound(r);r.phase='vote';list(r).forEach(p=>p.done=false);timer(r,VOTE,finishRound)}
function finishRound(r){
  clearTimeout(r.t);r.phase='result';
  const ps=list(r).filter(p=>p.answers);
  const ok=(p,i)=>{
    const st=status(r,p.answers[i],i);
    if(st!==0)return st===1;
    let y=0,n=0;(r.votes.get(p.id+':'+i)||new Map()).forEach(v=>v==='y'?y++:n++);
    return n<=y; // ✗ дауыс ✓-тан көп болса ғана қате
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
  for(const p of list(r))db.log.push({id:p.id,name:p.name,t:Date.now(),
    pts:p.score+p.bonus+(p.score+p.bonus===top?20:0)});
  db.log=db.log.filter(x=>Date.now()-x.t<31*864e5);save();
}
io.on('connection',s=>{
  let u,r,me;
  const isAdm=()=>!!(u&&ADMIN_ID&&u.id===String(ADMIN_ID));
  const on=(e,f)=>s.on(e,(d,cb)=>{try{f(d||{},typeof cb==='function'?cb:()=>{})}catch(x){console.error(x)}});
  const join=room=>{
    if(room.kicked&&room.kicked.has(u.id))return s.emit('err','kicked');
    if(!room.players.has(u.id)&&room.phase!=='lobby')return s.emit('err','started');
    if(!room.players.has(u.id)&&room.players.size>=20)return s.emit('err','full');
    if(r&&r!==room&&me)leaveRoom();
    let p=room.players.get(u.id);
    if(!p){
      if(room.players.size>=20)return s.emit('err','full');
      p={id:u.id,name:u.name,score:0,bonus:0,streak:0,team:room.players.size%2,done:false};
      room.players.set(u.id,p);
    }
    r=room;me=p;p.sid=s.id;p.online=true;autoCheck(r);send(r);
  };
  on('auth',(d,cb)=>{u=auth(d);
    if(u&&db.banned[u.id]){u=null;return cb({banned:true})}
    if(u)upsert(u.id,u.name,u.un);
    cb(u&&{...u,admin:isAdm()})});
  const doCreate=d=>{
    if(!u||!MODES[d.mode])return;
    let code;do code=crypto.randomBytes(3).toString('hex').slice(0,4).toUpperCase();while(rooms.has(code));
    const cfg=settings(d);const room={code,mode:d.mode,lang:d.lang==='ru'?'ru':'kk',host:u.id,pub:!!d.pub,kicked:new Set(),voice:new Set(),music:{track:-1,allow:false,name:'',id:'',at:0},phase:'lobby',total:cfg.total,time:cfg.time,cats:cfg.cats,round:0,used:[],players:new Map(),end:0,votes:new Map()};
    rooms.set(code,room);db.st.rooms++;save();join(room);
  };
  on('create',doCreate);
  on('quick',()=>{
    if(!u)return;
    const open=[...rooms.values()].filter(x=>x.pub&&x.phase==='lobby'&&online(x).length>0&&online(x).length<20&&!x.kicked.has(u.id)).sort((a,b)=>online(b).length-online(a).length)[0];
    open?join(open):doCreate({mode:'classic',lang:'kk',pub:true});
  });
  on('rooms',(d,cb)=>{
    if(!u)return;
    cb([...rooms.values()].filter(x=>x.pub&&x.phase==='lobby'&&online(x).length>0&&online(x).length<20).slice(0,30).map(x=>({
      code:x.code,mode:x.mode,n:online(x).length,total:x.total,time:x.time,cats:x.cats,auto:!!x.auto,host:x.players.get(x.host)?.name||'?'})));
  });
  on('kick',d=>{
    if(!mine()||r.host!==me.id||r.phase!=='lobby'||String(d.id)===me.id)return;
    const p=r.players.get(String(d.id));if(!p)return;
    r.players.delete(p.id);r.voice.delete(p.id);for(const q of online(r))io.to(q.sid).emit('v:left',p.id);r.kicked.add(p.id);io.to(p.sid).emit('closed','kick');autoCheck(r);send(r);
  });
  on('join',d=>{if(!u)return;const room=rooms.get(String(d.code).toUpperCase());room?join(room):s.emit('err','noroom')});
  const mine=()=>me&&me.sid===s.id;
  on('team',()=>{if(mine()&&r.phase==='lobby'){me.team^=1;send(r)}});
  const leaveRoom=()=>{
    if(!mine())return;const room=r,id=me.id;room.players.delete(id);room.voice.delete(id);r=null;me=null;
    const left=online(room);for(const p of left)io.to(p.sid).emit('v:left',id);
    if(!left.length){clearTimeout(room.t);rooms.delete(room.code);return}
    if(room.host===id)room.host=left[0].id;
    if(room.phase==='play'&&left.every(p=>p.done))startVote(room);
    else if(room.phase==='vote'&&left.every(p=>p.done))finishRound(room);
    autoCheck(room);send(room);
  };
  on('leave',leaveRoom);
  on('rounds',d=>{if(mine()&&r.host===me.id&&r.mode==='friends'&&r.phase==='lobby'&&[3,5,8].includes(d.n)){r.total=d.n;send(r)}});
  on('start',()=>{
    if(!mine()||r.host!==me.id)return;
    if(r.phase==='lobby'||r.phase==='end'){
      if(online(r).length<2)return s.emit('err','few');
      if(r.mode==='team'&&new Set(online(r).map(p=>p.team)).size<2)return s.emit('err','teams');
      begin(r);
    }else if(r.phase==='result')r.round<r.total?startRound(r):finish(r);
    send(r);
  });
  on('answers',d=>{
    if(!mine()||r.phase!=='play'||me.done||!me.answers||!Array.isArray(d.a))return;
    me.answers=Array.from({length:r.cats.length},(_,i)=>String(d.a[i]||'').slice(0,30));
    if(d.done){me.done=true;me.doneAt=Date.now();if(online(r).every(p=>p.done))startVote(r);else if(!r.stopAt){r.stopAt=1;if(r.end-Date.now()>10000)timer(r,10,startVote)}send(r)}
  });
  on('vote',d=>{
    if(!mine()||r.phase!=='vote'||d.id===me.id||!r.players.has(d.id)||!(d.i>=0&&d.i<r.cats.length)||!['y','n'].includes(d.v))return;
    const k=d.id+':'+(d.i|0),m=r.votes.get(k)||new Map();
    m.get(me.id)===d.v?m.delete(me.id):m.set(me.id,d.v);r.votes.set(k,m);send(r);
  });
  on('music',d=>{if(mine()&&r.phase==='lobby'&&(r.host===me.id||r.music.allow)&&Number.isInteger(d.t)&&((d.t>=-1&&d.t<5)||(d.t===100&&r.file))){r.music.track=d.t;r.music.at=Date.now();send(r)}});
  on('upload',d=>{
    if(!mine()||r.phase!=='lobby'||!(r.host===me.id||r.music.allow))return;
    if(!Buffer.isBuffer(d.buf)||!String(d.mime).startsWith('audio/'))return s.emit('err','badfile');
    if(d.buf.length>8e6)return s.emit('err','big');
    r.file={id:crypto.randomBytes(4).toString('hex'),name:String(d.name||'музыка').slice(0,60),mime:String(d.mime),buf:d.buf};
    r.music={track:100,allow:r.music.allow,name:r.file.name,id:r.file.id,at:Date.now()};send(r);
  });
  on('musicperm',()=>{if(mine()&&r.host===me.id){r.music.allow=!r.music.allow;send(r)}});
  on('ready',()=>{if(mine()&&r.phase==='vote'){me.done=true;if(online(r).every(p=>p.done))finishRound(r);send(r)}});
  on('react',d=>{
    if(!mine()||!['😂','💀','🔥','🤡','🗿','😭','🤯','👏'].includes(d.e)||Date.now()-(me.re||0)<700)return;
    me.re=Date.now();for(const p of online(r))io.to(p.sid).emit('react',{e:d.e,n:me.name});
  });
  on('top',(d,cb)=>{
    const days={day:1,week:7,month:30}[d.period]||1,m={};
    for(const x of db.log)if(Date.now()-x.t<days*864e5){(m[x.id]??={name:x.name,pts:0}).pts+=x.pts;m[x.id].name=x.name}
    cb(Object.values(m).sort((a,b)=>b.pts-a.pts).slice(0,20));
  });
  // дауыстық чат: WebRTC (дыбыс ойыншылар арасында тікелей жүреді, сервер тек сигнал таратады)
  on('v:join',(d,cb)=>{
    if(!mine())return cb({ok:false});
    if(!r.voice.has(me.id)&&r.voice.size>=8)return cb({ok:false,err:'full'});
    const peers=[...r.voice].filter(id=>id!==me.id&&r.players.get(id)&&r.players.get(id).online);
    r.voice.add(me.id);cb({ok:true,peers});send(r);
  });
  on('v:sig',d=>{
    if(!mine()||!r.voice.has(me.id))return;
    const p=r.players.get(String(d.to));
    if(p&&p.online&&r.voice.has(p.id))io.to(p.sid).emit('v:sig',{from:me.id,d:d.d});
  });
  on('v:leave',()=>{
    if(!mine()||!r.voice.delete(me.id))return;
    for(const p of online(r))if(p.id!==me.id)io.to(p.sid).emit('v:left',me.id);send(r);
  });
  on('adm:stats',(d,cb)=>{
    if(!isAdm())return;const now=Date.now(),us=Object.values(db.users),dau=db.st.dau||{};
    cb({online:io.engine.clientsCount,total:us.length,today:Object.keys(dau[day(now)]||{}).length,
      newToday:us.filter(x=>day(x.first)===day(now)).length,week:us.filter(x=>now-x.last<7*864e5).length,
      bot:us.filter(x=>x.chat).length,games:db.st.games,rounds:db.st.rounds,roomsTotal:db.st.rooms,
      days:[...Array(7)].map((_,i)=>{const k=day(now-(6-i)*864e5);return{d:k.slice(5),n:Object.keys(dau[k]||{}).length}}),
      rooms:[...rooms.values()].map(x=>({code:x.code,mode:x.mode,phase:x.phase,round:x.round,total:x.total,players:list(x).map(p=>({name:p.name,on:p.online}))})),
      recent:us.sort((a,b)=>b.last-a.last).slice(0,15).map(x=>({id:x.id,name:x.name,un:x.un,last:x.last,games:x.games,bot:!!x.chat})),
      top:us.filter(x=>x.games>0).sort((a,b)=>b.games-a.games).slice(0,5).map(x=>({name:x.name,games:x.games})),
      banned:Object.keys(db.banned).map(id=>({id,name:db.users[id]?.name||id}))});
  });
  on('adm:close',(d,cb)=>{
    if(!isAdm())return;const x=rooms.get(String(d.code));
    if(x){clearTimeout(x.t);for(const p of online(x))io.to(p.sid).emit('closed');rooms.delete(x.code)}cb({})});
  on('adm:ban',(d,cb)=>{
    if(!isAdm())return;const id=String(d.id);if(id===String(ADMIN_ID))return cb({});
    db.banned[id]=1;save();
    for(const x of rooms.values()){const p=x.players.get(id);if(p){io.to(p.sid).emit('err','banned');io.sockets.sockets.get(p.sid)?.disconnect();x.players.delete(id);send(x)}}
    cb({})});
  on('adm:unban',(d,cb)=>{if(!isAdm())return;delete db.banned[String(d.id)];save();cb({})});
  on('adm:broadcast',async(d,cb)=>{
    if(!isAdm())return;const text=String(d.text||'').slice(0,1000);let n=0;
    if(text&&BOT_TOKEN)for(const x of Object.values(db.users)){
      if(!x.chat)continue;const r=await tgApi('sendMessage',{chat_id:x.chat,text}).catch(()=>null);
      if(r&&r.ok)n++;await new Promise(f=>setTimeout(f,60))}
    cb({n})});
  s.on('disconnect',()=>{
    if(!mine())return;me.online=false;r.voice.delete(me.id);for(const q of online(r))io.to(q.sid).emit('v:left',me.id);
    const left=online(r);
    if(!left.length){const old=r;setTimeout(()=>{if(!online(old).length){clearTimeout(old.t);rooms.delete(old.code)}},6e5);return}
    if(r.host===me.id)r.host=left[0].id;
    autoCheck(r);send(r);
  });
});
async function bot(){
  const api=tgApi;
  let offset=0;
  for(;;){try{
    const res=await api('getUpdates',{offset,timeout:50});
    if(!res.ok)throw new Error(res.description);
    for(const up of res.result){
      offset=up.update_id+1;const m=up.message;
      if(m&&m.from&&m.chat&&m.chat.type==='private')upsert(m.from.id,m.from.first_name,m.from.username,m.chat.id);
      if(m?.text==='/id')await api('sendMessage',{chat_id:m.chat.id,text:'Сенің Telegram ID: '+m.from.id});
      if(m?.text==='/admin'&&ADMIN_ID&&String(m.from.id)===String(ADMIN_ID))await api('sendMessage',{chat_id:m.chat.id,text:summary()});
      if(m?.text?.startsWith('/start'))await api('sendMessage',{chat_id:m.chat.id,parse_mode:'HTML',text:'🎮 <b>Adam Zat: достармен ойнайтын сөз ойыны!</b>\n\n<b>Қалай ойнайды:</b>\n1️⃣ Бөлме ашасың немесе достың кодымен кіресің\n2️⃣ Кездейсоқ әріп шығады. Сол әріпке 8 санат бойынша сөз жазасың: адам есімі, жануар, қала, зат, киім, машина, бренд, мамандық\n3️⃣ Достарың жауаптарыңды тексеріп, қате болса ❌ қояды\n\n<b>Ұпай:</b>\n✅ Ешкімде жоқ сөз: +10\n🔁 Қайталанған сөз: +5\n🎁 Барлық санат дұрыс болса: +10 бонус\n⚡ Ең бірінші бітірсең: +3 бонус\n\nКім көп ұпай жинаса, сол жеңеді 🏆\n\nБастау үшін төмендегі батырманы бас 👇',
        reply_markup:{inline_keyboard:[[{text:'🎮 Ойынды ашу',web_app:{url:WEBAPP_URL}}]]}});
    }
  }catch(e){console.error(e.message);await new Promise(f=>setTimeout(f,3000))}}
}
load().then(()=>{srv.listen(PORT,()=>console.log('http://localhost:'+PORT));if(BOT_TOKEN&&WEBAPP_URL)bot()});
