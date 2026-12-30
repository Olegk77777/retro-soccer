// Все записи комментаторов звучат через один выход. Никаких обращений к синтезу во время матча.
import { CONFIG } from './config.js';
import { audioLive, onAudioUnlock, tvOutput } from './audioctx.js';
import { underVoice } from './crowd.js';
import { sequence } from './match-random.js';

async function read(url) {
  const response=await fetch(url);
  if (!response.ok) throw Error(url+' '+response.status);
  return response;
}

export class Voice {
  constructor(pack) {
    this.pack=pack;
    this.clips=new Map();
    this.recent=new Map();
    this.roll=sequence(Date.now()^0x1998);
    this.volume=CONFIG.audio.commentary.volume;
    this.sample=0;
    this.fixture=null;
    this.venue=false;
    this.current=null;
    onAudioUnlock(()=>{ if(this.volume) this.load(); });
  }

  get ready() {
    return !!(this.volume && this.clips.size && !document.hidden && audioLive());
  }

  get now() { return this.ctx?.currentTime || 0; }
  get opening() { return this.clips.has('welcome'); }

  setVolume(value) {
    this.volume=value;
    if (!value) this.stop();
    if (this.bus) this.bus.gain.setTargetAtTime(value,this.now,.018);
    if (value && audioLive()) this.load();
  }

  async loadBank(bank,decoder) {
    const bytes=await (await read(bank.file)).arrayBuffer();
    const buffer=await decoder.decodeAudioData(bytes);
    for(const line of bank.cues) {
      if (!(line.at>=0 && line.duration>0 && line.at+line.duration<=buffer.duration+.01)) continue;
      if (!this.clips.has(line.cue)) this.clips.set(line.cue,[]);
      this.clips.get(line.cue).push({...line,buffer});
    }
  }

  async load() {
    const ctx=audioLive();
    if (!ctx || !this.volume) return;
    if (this.loading) return this.loading;
    this.ctx=ctx;
    // Декодируем моно в родных 24 кГц. Это вдвое меньше памяти на iPad.
    // OfflineAudioContext работает лишь как декодер, не открывая второй динамик.
    let decoder=ctx;
    try { decoder=new OfflineAudioContext(1,1,24000); } catch { /* старый Safari */ }
    this.bus=ctx.createGain();
    this.bus.gain.value=this.volume;
    this.bus.connect(tvOutput(ctx));
    const warn=e=>console.warn('[эфир] Пропущена запись',e);
    this.loading=(async()=>{
      const url='./data/commentary.json?v=voices352';
      const doc=await (await read(url)).json();
      const path=doc.packs[this.pack.id];
      const roster=async()=>{
        if (!path) return;
        const bank=await (await read(path)).json();
        if (bank.pack!==this.pack.id) return;
        if (this.pack.teams?.every((team,i)=>team.name===bank.teams[i])) {
          await this.loadBank(bank.fixture,decoder).catch(warn);
          if (this.clips.has('teams')) this.fixture='teams';
          this.venue=this.pack.venue===bank.venue && this.clips.has('welcome2');
        }
        // Каждый игрок в своём файле. Читаем малыми группами, чтобы
        // не занять все соединения до загрузки звуков матча.
        const names=new Set(this.pack.teams.flatMap(team=>team.squad.concat(team.bench||[]).map(p=>p.name)));
        const active=bank.players.filter(p=>names.has(p.name));
        for(let i=0;i<active.length;i+=4) {
          await Promise.all(active.slice(i,i+4).map(p=>this.loadBank(p,decoder).catch(warn)));
        }
      };
      // Короткое открытие первым. Не задерживаем розыгрыш, даже если один
      // из файлов недоступен. Фамилии читаем только из активного пака.
      const start=this.loadBank(doc.banks[0],decoder).catch(warn);
      const players=roster().catch(warn);
      await start;
      await Promise.all([players,...doc.banks.slice(1).map(b=>this.loadBank(b,decoder).catch(warn))]);
    })().catch(warn);
    return this.loading;
  }

  name(p,loud) {
    const id=p?.name;
    if (loud && this.clips.has('shout/'+id)) return 'shout/'+id;
    return this.clips.has('name/'+id) ? 'name/'+id : null;
  }

  pick(key,limit) {
    let pool=this.clips.get(key);
    if (!pool?.length) return null;
    if (Number.isFinite(limit)) {
      const brief=pool.filter(c=>c.duration<=limit);
      if (brief.length) pool=brief;
    }
    // Сначала проигрываем все варианты. На границе двух кругов без дубля.
    const oldest=Math.min(...pool.map(c=>this.recent.get(c) ?? -1));
    const choices=pool.filter(c=>(this.recent.get(c)??-1)===oldest);
    return choices[Math.floor(this.roll()*choices.length)];
  }

  speak(key,urgent=false,monitor=false,limit=Infinity) {
    if (!this.ready) return 0;
    const line=this.pick(key,limit);
    if (!line) return 0;
    const ctx=this.ctx, now=this.now;
    let start=now+.012;
    if (this.current) {
      if (this.current.end>now && !urgent) return 0;
      if (this.current.end>now) { this.stop(); start=now+.055; }
    }
    const src=ctx.createBufferSource(), fade=ctx.createGain();
    const end=start+line.duration;
    const part={src,fade,line,end,monitor};
    this.current=part;
    src.buffer=line.buffer;
    src.connect(fade);
    fade.connect(this.bus);
    fade.gain.setValueAtTime(0,start);
    fade.gain.linearRampToValueAtTime(1,start+.008);
    fade.gain.setValueAtTime(1,end-.019);
    fade.gain.linearRampToValueAtTime(0,end);
    if (!monitor) this.recent.set(line,now);
    src.onended=()=>{
      src.disconnect(); fade.disconnect();
      if(this.current===part) this.current=null;
    };
    src.start(start,line.at,line.duration);
    underVoice(this.volume,end);
    return end-now;
  }

  async preview() {
    const n=++this.sample;
    if (!this.opening) await this.load();
    if(n===this.sample) this.speak('welcome',true,true);
  }

  stop() {
    this.sample++;
    const part=this.current;
    if (!part) return;
    this.current=null;
    const t=this.now, g=part.fade.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value,t);
    g.linearRampToValueAtTime(0,t+.036);
    part.src.stop(t+.04);
    underVoice(0,t);
  }
}
