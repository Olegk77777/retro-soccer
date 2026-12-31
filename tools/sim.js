import { matchRandom, sequence } from '../src/match-random.js';
import { CONFIG } from '../src/config.js';

// Стенд автосимуляции AI vs AI (Фаза 3, пункт CONCEPT.md «скрипт автосимуляции
// матчей для замера баланса»). Работает ПРЯМО В ИГРЕ: берёт живой матч из
// window.DBG, отключает человека, гоняет кадры без рендера и считает воронку
// «владение → финальная треть → штрафная → удар → гол».
//
// Правило проекта: «баланс счёта проверяем автосимуляцией, не на глаз».
// Числа отсюда — единственный честный аргумент в разговоре про баланс.
//
// Как запустить (консоль браузера на открытой игре):
//   const { runSim } = await import('./tools/sim.js');
//   await runSim({ matches: 4, seed: 98 }); // результат ещё и в window.SIM
// Для сравнения сборок задаём seed на свежей вкладке. Перед началом
// очередного матча заново запускаем генератор и чередуем первый розыгрыш.
//
// Ничего в игре не остаётся сломанным: все патчи снимаются в finally, после
// прогона матч перезапускается с центра.

// Шаг симуляции по умолчанию. Это ИГРОВОЕ время, а не реальное: множитель
// темпа (CONFIG.gameSpeed) стенд НЕ применяет, поэтому эталоны баланса
// сравнимы при любой настройке «Темп игры». Шаг 1/60 с общий с main.js.
// Параметр opts.frame оставлен для проверки чувствительности к размеру шага.
const DEFAULT_FRAME = 1 / 60;

// Ключи Match.stats, которые ведёт сам движок (Team.bump)
// ВНИМАНИЕ: новый ключ обязан появляться в match.stats и здесь СИНХРОННО —
// иначе агрегация падает на undefined[0] (записанная грабля проекта)
const STAT_KEYS = ['foul','yellow','red','penalty','offside','block','pass', 'passOk', 'lob', 'lobOk', 'shot', 'cross', 'save', 'hold', 'parry', 'loose',
  'stickFeint','autoFeint','airWon','airFoot','airThigh','airChest','airHead',
  'feint', 'feintFail', 'run', 'third', 'overlap', 'short',
  // Осмысленность атаки: серии владения и метание (31.07.2026)
  'seq', 'seqPass', 'seqTime', 'seqProg', 'seqLong', 'shotAfter3', 'switchPass', 'flips',
  'oneTwo', 'passKept', 'chain', 'wallOk', 'thirdOk', 'firstPass', 'firstOk', 'diagonal', 'diagonalOk', 'cutback', 'cutbackOk',
  // Ведение: решений «оставляю мяч себе» и из них — в свободную зону
  'carry', 'carryFree', 'steal', 'clear'];

function zero2() {
  return [0, 0];
}

// Пустая копилка замера: всё, что не считает движок, считаем здесь
function newProbe() {
  return {
    style: [0,1].map(()=>({attack:0,high:0,central:0,wideBacks:0,deepBacks:0,shots:{}})),
    shotDist: [[], []],      // дистанция каждого удара до чужих ворот
    shotBox: zero2(),        // ударов из штрафной (< 16.5 м по глубине)
    shotKill: zero2(),       // ударов из убойной зоны (< 14 м до ворот)
    boxTouch: zero2(),       // касаний мяча в чужой штрафной
    boxFrames: zero2(),      // кадров, когда мяч в чужой штрафной
    thirdFrames: zero2(),    // кадров, когда мяч в финальной трети
    possFrames: zero2(),     // кадров владения
    liveFrames: 0,           // кадров живой игры (мяч в игре)
    tackles: zero2(),        // подкатов начато
    contacts:zero2(), midContacts:zero2(), // вплотную к ведущему мяч сопернику
    freeKicks:zero2(), midFreeKicks:zero2(), // в пользу команды, без пенальти
    lastContact:new Map(),
    play: newPlay(),
    // Кадров по состояниям матча: первый признак, что стенд где-то завис
    // (например, стандарт ждёт кнопку, которую в симуляции никто не нажмёт)
    states: {},
  };
}

// Матч → номер команды
function teamIdx(match, team) {
  return match.teams.indexOf(team);
}

// РИСУНОК ИГРЫ: где теряют мяч, у кого он бывает, какого размера блок и как
// плотно встречают. Счёт восьми матчей гуляет на полгола, а эти величины
// повторяются от серии к серии, поэтому о правке ИИ судим по ним.
const PLAY = {
  every: 30,    // шагов между отсчётами: полсекунды игры
  middle: 17.5, // м от центра поля: мяч в средней трети, блок уже встал
  press: 10.5,  // м за центром: 60 % поля, где считаем передачи на отбор
  loft: 3,      // м/с вверх на отпускании: передача ушла верхом
};
const LINES = ['GK','CB','FB','DM','CM','AM','ST'];

function newPlay() {
  return {
    frame:0, owner:null, ownerAt:0, holder:null, kickAt:[-99,-99], header:false, headGoals:zero2(),
    teams:[0,1].map(()=>({feet:0, passed:0, touches:0, held:new Map(), near:[],
      block:{n:0,length:0,width:0,far:0}, press:{hold:0,jump:0,recover:0,close:0},
      mode:null, jumpAt:-999, jumps:0, jumpWon:0, allowed:0, actions:0, passes:0, lofted:0,
      ideas:{}, idea:0, left:0, shotIdea:null, long:0, longWon:0, longAt:-999})),
  };
}

const deep = (team,x) => team.side*x > -PLAY.press;

// Работа тренера. Замысел: сколько раз выбран, сыгран передачей, ударов и голов. Гол
// относим к замыслу, который был у команды на ударе.
const ideaRow = (row,kind) => row.ideas[kind ?? 'нет'] ??= {picked:0,used:0,shots:0,goals:0};
function watchCoach(match,play) {
  match.teams.forEach((t,i)=>{
    const row=play.teams[i], r=t.idea, {mode}=t.rhythm;
    // Бросок из строя по поводу. Удался, если мяч наш за три с половиной секунды.
    if(row.mode==='hold' && mode==='jump') {row.jumps++;row.jumpAt=play.frame;}
    if(match.toucher?.team===t && play.frame-row.jumpAt<210) {row.jumpWon++;row.jumpAt=-999;}
    row.mode=mode;
    if(!r.kind)return;
    if(r.until!==row.idea) {
      row.idea=r.until;
      row.left=r.left;
      ideaRow(row,r.kind).picked++;
    }
    ideaRow(row,r.kind).used+=row.left-r.left;
    row.left=r.left;
  });
}

// Мяч ушёл от команды сразу после передачи или был потерян при ведении.
function watchOwner(match,ball,play) {
  play.frame++;
  if(match.state!=='play' || !match.toucher)return;
  const p=match.toucher, last=play.owner;
  if(last && last.team!==p.team) {
    const i=teamIdx(match,p.team), from=play.teams[1-i];
    from[play.kickAt[1-i]>=play.ownerAt-3 ? 'passed' : 'feet']++;
    if(deep(p.team,ball.mesh.position.x))play.teams[i].actions++;
  }
  // Кто первым взял мяч после длинной на форварда
  for(const row of play.teams) {
    if(row.longAt<0 || play.frame-row.longAt<20)continue;
    if(play.frame-row.longAt<300 && play.teams[teamIdx(match,p.team)]===row)row.longWon++;
    row.longAt=-999;
  }
  play.owner=p;
  play.ownerAt=play.frame;
}

function samplePlay(match,ball,play) {
  if(play.frame%PLAY.every || match.state!=='play')return;
  const b=ball.mesh.position, p=match.toucher;
  if(p) {
    const t=play.teams[teamIdx(match,p.team)], row=t.held.get(p) || {time:0,spells:0};
    row.time++;
    if(play.holder!==p) {row.spells++;t.touches++;}
    t.held.set(p,row);
  }
  play.holder=p ?? null;
  if(!match.possession)return;
  const own=teamIdx(match,match.possession), foes=match.teams[1-own];
  if(p?.team===match.possession) {
    let near=99;
    for(const o of foes.fieldPlayers)
      near=Math.min(near,Math.hypot(o.group.position.x-b.x,o.group.position.z-b.z));
    play.teams[own].near.push(near);
  }
  // Вне ритма остаётся обычная оборона у своих ворот.
  play.teams[1-own].press[foes.rhythm.mode ?? 'close']++;
  if(Math.abs(b.x)>PLAY.middle || foes.fieldPlayers.length<10)return;
  let back=99,front=-99,left=99,right=-99;
  for(const o of foes.fieldPlayers) {
    const x=foes.side*o.group.position.x, z=o.group.position.z;
    back=Math.min(back,x); front=Math.max(front,x);
    left=Math.min(left,z); right=Math.max(right,z);
  }
  const k=play.teams[1-own].block;
  k.n++; k.length+=front-back; k.width+=right-left;
  k.far+=CONFIG.field.width/2+(b.z>=0 ? left : -right);
}

function playReport(play,matches) {
  const round=(v,n=1)=>+(v || 0).toFixed(n), per=v=>round(v/matches);
  return play.teams.map((t,i)=>{
    const time=[...t.held.values()].reduce((a,r)=>a+r.time,0) || 1, spells=t.touches || 1;
    const near=t.near.sort((a,b)=>a-b), n=near.length || 1, k=t.block, foe=play.teams[1-i];
    const share=test=>round(100*[...t.held].reduce((a,[p,r])=>a+(test(p) ? r.spells : 0),0)/spells);
    const top=[...t.held].map(([p,r])=>({who:p.name || p.number,line:p.look?.profile?.position,
      creator:!!p.ability.traits.creator,share:round(100*r.spells/spells),time:round(100*r.time/time)}))
      .sort((a,b)=>b.share-a.share);
    return {
      lostFeet:per(t.feet), lostPass:per(t.passed),
      // Разыгрывающий и форвард берутся по самому загруженному игроку
      // своей роли: у части сборных таких двое.
      creator:Math.max(0,...top.filter(r=>r.creator).map(r=>r.share)),
      forward:Math.max(0,...top.filter(r=>r.line==='ST').map(r=>r.share)),
      lines:Object.fromEntries(LINES.map(line=>[line,share(p=>p.look?.profile?.position===line)])), top,
      near3:round(100*near.filter(v=>v<3).length/n), near5:round(100*near.filter(v=>v<5).length/n),
      nearMedian:round(near[Math.floor(near.length/2)]),
      block:k.n ? {length:round(k.length/k.n),width:round(k.width/k.n),far:round(k.far/k.n)} : null,
      ppda:round(foe.allowed/Math.max(1,t.actions)),
      press:(()=>{const all=Object.values(t.press).reduce((a,v)=>a+v,0) || 1;
        return Object.fromEntries(Object.entries(t.press).map(([k,v])=>[k,Math.round(100*v/all)]));})(),
      jumps:per(t.jumps), jumpWon:round(100*t.jumpWon/Math.max(1,t.jumps)),
      lofted:round(100*t.lofted/Math.max(1,t.passes)),
      headGoals:play.headGoals[i],
      ideas:Object.fromEntries(Object.entries(t.ideas).map(([k,v])=>[k,{...v,picked:per(v.picked),used:per(v.used)}])),
      long:per(t.long), longWon:round(100*t.longWon/Math.max(1,t.long)),
    };
  });
}

export async function runSim(opts = {}) {
  const matches = opts.matches != null ? opts.matches : 3;
  // Кадров между передышками. Крупный кусок нарочно: в фоновой вкладке
  // браузер душит setTimeout до 1 раза в секунду, и мелкие куски растянули бы
  // прогон в десятки раз. 5400 кадров = 90 секунд игры за один заход.
  const chunk = opts.chunk != null ? opts.chunk : 5400;
  const quiet = !!opts.quiet;
  const FRAME = opts.frame != null ? opts.frame : DEFAULT_FRAME;

  const DBG = window.DBG;
  if (!DBG || !DBG.match) throw new Error('Матч ещё не загрузился — подожди секунду и повтори');
  const { match, ball, goals } = DBG;

  // Уровень сложности: runSim({ difficulty: 'pro' }) — чтобы А/Б по уровням
  // делался одной строкой, а не правкой конфига руками. Прежний уровень
  // возвращаем в finally, как и всё остальное, что стенд патчит.
  // ВНИМАНИЕ: множитель темпа (CONFIG.gameSpeed) стенд по-прежнему НЕ
  // применяет — он меряет игровое время, и эталоны сравнимы при любом темпе
  let diff = null;
  let diffBack = null;
  if (opts.difficulty) {
    diff = await import('../src/difficulty.js');
    const was = diff.currentLevel();
    diffBack = was ? was.id : null;
    diff.applyDifficulty(opts.difficulty);
  }

  const F = CONFIG.field;
  const boxDepth = 16.5;
  const boxHalfZ = 20.16;

  // --- Сохраняем всё, что будем патчить ---
  const saved = {
    beginRestart: match.beginRestart,
    onDelivery: match.onDelivery,
    setControlled: match.setControlled,
    updateSwitching: match.updateSwitching,
    startIntro: match.startIntro,
    startReplay: match.startReplay,
    humanTeam: match.humanTeam,
    resetDelay: CONFIG.goal.resetDelay,
    celebTime: CONFIG.celebration.time,
    controlled: match.controlled,
  };
  const TeamProto = Object.getPrototypeOf(match.teams[0]);
  const origBump = TeamProto.bump;
  const origCommit = TeamProto.commitPass;
  const PlayerProto = Object.getPrototypeOf(match.teams[0].players[1]);
  const origTackle = PlayerProto.startTackle;

  const probe = newProbe();
  const perMatch = [];

  // Главный цикл main.js крутит СВОИ match.update — на время замера его надо
  // остановить, иначе кадры считаются дважды. Хука для паузы в main.js нет и
  // заводить его ради стенда не нужно: перехватываем requestAnimationFrame,
  // ловим отложенный колбэк и возвращаем цикл к жизни в finally.
  const origRAF = window.requestAnimationFrame.bind(window);
  const random = matchRandom.next;
  function initSeed(i) {
    if (!Number.isFinite(opts.seed)) return;
    matchRandom.next = sequence(opts.seed + i);
    match.drawDay(opts.seed + i);
  }
  let pendingFrame = null;
  window.requestAnimationFrame = (cb) => { pendingFrame = cb; return 0; };

  try {
    // --- Человека в симуляции нет: курсор пуст, переключений нет ---
    match.setControlled = function () { this.controlled = null; };
    match.updateSwitching = function () { this.input.consumeSwitch(); };
    match.controlled = null;
    // Человеческой команды в симуляции нет ВООБЩЕ. Это важнее, чем кажется:
    // розыгрыш с центра, аут и угловой «человеческой» команды ждут нажатия
    // кнопки (updateRestart → humanTakes), и матч намертво зависает на первом
    // же ауте. Подставляем пустышку: ни одна из двух команд ей не равна.
    match.humanTeam = { players: [], fieldPlayers: [], receiver: null, receiveTimer: 0 };
    // Ни заставки, ни повторов: нам нужен футбол, а не эфир
    match.startIntro = function () { this.state = 'kickoff'; this.stateTimer = 0; };
    match.startReplay = function () { return false; };
    CONFIG.goal.resetDelay = 0.2;
    CONFIG.celebration.time = 0.1;

    // --- Хуки замера поверх счётчиков движка ---
    TeamProto.bump = function (key, n = 1) {
      origBump.call(this, key, n);
      const i = teamIdx(match, this);
      if (i < 0) return;
      const {play}=probe, x=ball.mesh.position.x;
      if (key === 'pass' || key === 'shot' || key === 'cross') play.kickAt[i]=play.frame+1;
      if (key === 'pass') {
        play.teams[i].passes++;
        if(ball.vel.y>PLAY.loft)play.teams[i].lofted++;
        if(deep(match.teams[1-i],x))play.teams[i].allowed++;
      }
      if (key === 'foul' && deep(this,x))play.teams[i].actions++;
      if (key === 'shot') {
        const row=play.teams[i];
        row.shotIdea=this.idea.kind;
        ideaRow(row,row.shotIdea).shots++;
        const shooter=match.shotBy;
        if (shooter?.team===this) {
          const shots=probe.style[i].shots;
          shots[shooter.number]=(shots[shooter.number] || 0)+n;
        }
        const bp = ball.mesh.position;
        const d = Math.hypot(this.attackGoalX - bp.x, bp.z);
        probe.shotDist[i].push(Math.round(d * 10) / 10);
        if (this.side * bp.x > F.length / 2 - boxDepth && Math.abs(bp.z) < boxHalfZ) {
          probe.shotBox[i]++;
        }
        if (d < CONFIG.ai.shootBest) probe.shotKill[i]++;
      }
    };
    TeamProto.commitPass = function (pass, ...rest) {
      const row=probe.play.teams[teamIdx(match,this)];
      if(row && pass.kind==='long') {row.long++;row.longAt=probe.play.frame;}
      return origCommit.call(this,pass,...rest);
    };
    // Учитываем назначение после возврата к месту нарушения.
    // Сыгранное преимущество остаётся фолом без штрафного.
    match.beginRestart = function (type,team,x,z) {
      if(type==='free') {
        const i=teamIdx(match,team);
        probe.freeKicks[i]++;
        if(Math.abs(x)<=F.length/6)probe.midFreeKicks[i]++;
      }
      return saved.beginRestart.call(this,type,team,x,z);
    };
    PlayerProto.startTackle = function (...args) {
      const i = this.team ? teamIdx(match, this.team) : -1;
      if (i >= 0) {
        probe.tackles[i]++;
        if(deep(this.team,ball.mesh.position.x))probe.play.teams[i].actions++;
      }
      return origTackle.apply(this, args);
    };
    match.onDelivery = function (p,header=false) {
      probe.play.header=header;
      return saved.onDelivery.call(this,p,header);
    };

    initSeed(0);
    match.score = [0, 0];
    match.clock = 0;
    match.stoppage = 0;
    if(CONFIG.weather.wet)match.scene.userData.rain.reset();
    match.kickoff(0);
    match.state = 'kickoff';
    match.stateTimer = 0;

    const t0 = performance.now();
    for (let m = 0; m < matches; m++) {
      const before = { stats: snapStats(match), probe: snapProbe(probe) };
      const startGoals = [...match.score];
      let frames = 0, recovery = null;
      probe.lastContact.clear();
      // Страховка от зависания. Считается ОТ ШАГА, а не от 60 кадров в
      // секунду: на мелком шаге кадров на тот же матч уходит больше, и
      // фиксированный потолок обрубал бы матч до финального свистка.
      // При заменах часы стоят. На коротком матче в старый запас
      // могли не поместиться шесть выходов и несколько карточек.
      const {realMinutes,changes,discipline}=CONFIG.match;
      const stops=2*changes.max*changes.footage+2*(11-discipline.minimum)*discipline.duration;
      let limit = Math.ceil((realMinutes*60*1.15+stops)/FRAME);

      // Гоняем ровно один игровой матч: до финального свистка
      while (match.state !== 'fulltime' && frames < limit) {
        for (let k = 0; k < chunk && match.state !== 'fulltime' && frames < limit; k++) {
          step(match, ball, goals, probe, F, boxDepth, boxHalfZ, FRAME);
          frames++;
          // Вставание при мёртвом мяче останавливает часы. Добавляем
          // только длину начатого плана один раз, зависание всё ещё ловим.
          const view=match.restart?.recovery;
          if(view && view!==recovery) {
            recovery=view;
            limit+=Math.ceil(view.span/FRAME);
          }
        }
        await new Promise((r) => setTimeout(r, 0));
      }

      if (match.state!=='fulltime') throw new Error('Матч не завершился: '+match.state);
      const res = {
        score: [match.score[0] - startGoals[0], match.score[1] - startGoals[1]],
        frames,
        target: [match.fixture.onTarget(0), match.fixture.onTarget(1)],
        stats: diffStats(snapStats(match), before.stats),
        probe: diffProbe(snapProbe(probe), before.probe),
      };
      perMatch.push(res);
      if (!quiet) console.log(`матч ${m + 1}: ${res.score[0]}:${res.score[1]}`, res.stats);

      // В серии прогонов пропускаем эфирную паузу и чередуем первый пас.
      match.hud.statsCard.classList.remove('show');
      match.score = [0, 0];
      match.clock = 0;
      match.stoppage = 0;
      goals.reset();
      initSeed(m+1);
      if(CONFIG.weather.wet)match.scene.userData.rain.reset();
      match.kickoff((m+1)%2);
      match.state = 'kickoff';
      match.stateTimer = 0;
    }

    const report = summarize(perMatch, probe, performance.now() - t0);
    window.SIM = { report, perMatch, probe, seed:opts.seed };
    if (!quiet) console.log(format(report));
    return report;
  } finally {
    matchRandom.next = random;
    // --- Возвращаем игру человеку ---
    if (diff && diffBack) diff.applyDifficulty(diffBack);
    window.requestAnimationFrame = origRAF;
    if (pendingFrame) origRAF(pendingFrame); // главный цикл продолжается
    TeamProto.bump = origBump;
    TeamProto.commitPass = origCommit;
    PlayerProto.startTackle = origTackle;
    match.beginRestart = saved.beginRestart;
    match.onDelivery = saved.onDelivery;
    match.setControlled = saved.setControlled;
    match.updateSwitching = saved.updateSwitching;
    match.startIntro = saved.startIntro;
    match.startReplay = saved.startReplay;
    match.humanTeam = saved.humanTeam;
    CONFIG.goal.resetDelay = saved.resetDelay;
    CONFIG.celebration.time = saved.celebTime;
    match.score = [0, 0];
    match.clock = 0;
    match.stoppage = 0;
    goals.reset();
    if(CONFIG.weather.wet)match.scene.userData.rain.reset();
    match.kickoff(0);
  }
}

// Один кадр симуляции: то же, что делает главный цикл в main.js, но без
// рендера и камеры. Под дождём опоры и срезы влияют на физику мяча.
function step(match, ball, goals, probe, F, boxDepth, boxHalfZ, FRAME) {
  // Считаем тесные единоборства по дистанции, независимо от решения
  // судьи и анимации. Полсекунды рядом — один эпизод для той же пары.
  const b=match.toucher;
  if(match.state==='play' && b?.keptTouch && !b.isKeeper && !b.duel &&
     b.downT<=0 && ball.mesh.position.y<.3) {
    const v=b.group.position;
    for(const a of b.team.opponents) {
      if(a.isKeeper || a.downT>0 || a.tackleT>0 || a.duel)continue;
      const p=a.group.position;
      if(Math.hypot(p.x-v.x,p.z-v.z)>CONFIG.player.challenge.reach)continue;
      const pair=match.roster.indexOf(a)*match.roster.length+match.roster.indexOf(b);
      const prev=probe.lastContact.get(pair), t=match.replay.elapsed;
      if(prev==null || t-prev>.5+1e-6) {
        const i=teamIdx(match,a.team);
        probe.contacts[i]++;
        if(Math.abs(v.x)<=F.length/6)probe.midContacts[i]++;
      }
      probe.lastContact.set(pair,t);
    }
  }
  match.update(FRAME);
  if (CONFIG.weather.wet) {
    match.scene.userData.divots.step(match);
    match.scene.userData.rain.step(match);
  }
  if (match.state === 'halftime') {
    probe.states.halftime = (probe.states.halftime || 0) + 1;
    match.nextPeriod();
    return;
  }
  const replaying = match.state === 'replay' || match.state === 'celebration' || match.interval || !!match.inCut;
  const event = replaying ? null : ball.update(FRAME);
  if (!replaying) goals.update(FRAME,match.allPlayers);
  if (event === 'goal') match.onGoal();
  if (event === 'goal' && match.state==='goalpause') {
    const {play}=probe, i=match.teams.findIndex(t=>t.side*ball.mesh.position.x>0);
    if(play.header)play.headGoals[i]++;
    ideaRow(play.teams[i],play.teams[i].shotIdea).goals++;
  }
  watchCoach(match,probe.play);
  watchOwner(match,ball,probe.play);
  samplePlay(match,ball,probe.play);

  probe.states[match.state] = (probe.states[match.state] || 0) + 1;
  if (match.state !== 'play' && match.state !== 'kickoff') return;
  probe.liveFrames++;
  const bp = ball.mesh.position;
  for (let i = 0; i < 2; i++) {
    const t = match.teams[i];
    const depth = t.side * bp.x;
    if (depth > F.length / 2 - 35) probe.thirdFrames[i]++;
    if (depth > F.length / 2 - boxDepth && Math.abs(bp.z) < boxHalfZ) {
      probe.boxFrames[i]++;
      if (match.toucher && match.toucher.team === t) probe.boxTouch[i]++;
    }
    if (match.possession === t) probe.possFrames[i]++;
    // Координаты нормализованы по направлению атаки, включая второй тайм.
    // Считаем только установившиеся игровые фазы и владение на чужой половине.
    if (match.state==='play' && t.attacking) {
      const r=probe.style[i];
      r.attack++;
      if(depth>0) {
        r.high++;
        if(Math.abs(bp.z)<14) r.central++;
      }
      for (const p of t.players) {
        if (p.look?.profile ? p.look.profile.position!=='FB' : ![1,4].includes(p.homeIdx)) continue;
        const pos=p.group.position;
        if (t.side*pos.x>F.length/2-F.length/3) r.deepBacks++;
        if (Math.abs(pos.z)>20) r.wideBacks++;
      }
    }
  }
}

function snapStats(match) {
  const o = {};
  for (const k of STAT_KEYS) o[k] = [...match.stats[k]];
  return o;
}

function diffStats(now, before) {
  const o = {};
  for (const k of STAT_KEYS) o[k] = [now[k][0] - before[k][0], now[k][1] - before[k][1]];
  return o;
}

function snapProbe(p) {
  return {
    shotBox: [...p.shotBox], shotKill: [...p.shotKill], boxTouch: [...p.boxTouch],
    boxFrames: [...p.boxFrames], thirdFrames: [...p.thirdFrames],
    possFrames: [...p.possFrames], liveFrames: p.liveFrames, tackles: [...p.tackles],
    contacts:[...p.contacts], midContacts:[...p.midContacts],
    freeKicks:[...p.freeKicks], midFreeKicks:[...p.midFreeKicks],
    shotDist: [p.shotDist[0].length, p.shotDist[1].length],
  };
}

function diffProbe(now, before) {
  const o = {};
  for (const k of Object.keys(now)) {
    o[k] = Array.isArray(now[k])
      ? [now[k][0] - before[k][0], now[k][1] - before[k][1]]
      : now[k] - before[k];
  }
  return o;
}

function sum2(list, key) {
  return list.reduce((a, r) => [a[0] + r[key][0], a[1] + r[key][1]], [0, 0]);
}

function summarize(perMatch, probe, ms) {
  const n = perMatch.length || 1;
  const add = (k, from) => {
    const s = perMatch.reduce((a, r) => [a[0] + from(r)[k][0], a[1] + from(r)[k][1]], [0, 0]);
    return [s[0] / n, s[1] / n];
  };
  const st = (k) => add(k, (r) => r.stats);
  const pr = (k) => add(k, (r) => r.probe);
  const scores = perMatch.map((r) => `${r.score[0]}:${r.score[1]}`);
  const totalGoals = perMatch.reduce((a, r) => a + r.score[0] + r.score[1], 0);
  const live = perMatch.reduce((a, r) => a + r.probe.liveFrames, 0) / n || 1;
  const allDist = [...probe.shotDist[0], ...probe.shotDist[1]].sort((a, b) => a - b);
  return {
    matches: perMatch.length,
    scores,
    goalsPerMatch: totalGoals / n,
    // Доля времени атак через центр, среднее число фулбеков высоко / широко
    // и авторы ударов. При сравнении стилей счёт сам по себе малоинформативен.
    style:probe.style.map(r=>({
      centralPct:r.high ? +(100*r.central/r.high).toFixed(1) : null,
      fullbacksHigh:r.attack ? +(r.deepBacks/r.attack).toFixed(3) : null,
      fullbacksWide:r.attack ? +(r.wideBacks/r.attack).toFixed(3) : null,
      shotsByNumber:r.shots,
    })),
    // Выбивания в удары не входят, в створ идут сейвы и голы (fixture.js)
    shots: st('shot'), onTarget: sum2(perMatch, 'target').map((v) => v / n), clears: st('clear'),
    shotsBox: pr('shotBox'),
    shotsKill: pr('shotKill'),
    shotMedianDist: allDist.length ? allDist[Math.floor(allDist.length / 2)] : null,
    fouls: st('foul'), yellows: st('yellow'), reds: st('red'), penalties: st('penalty'), offsides: st('offside'), blocks: st('block'),
    passes: st('pass'),
    passAcc: (() => {
      const p = sum2(perMatch.map((r) => r.stats), 'pass');
      const ok = sum2(perMatch.map((r) => r.stats), 'passOk');
      return [p[0] ? Math.round((ok[0] / p[0]) * 100) : 0, p[1] ? Math.round((ok[1] / p[1]) * 100) : 0];
    })(),
    // Две разные точности: «дошёл ровно адресату» и «остался у своих»
    passKeptAcc: (() => {
      const p = sum2(perMatch.map((r) => r.stats), 'pass');
      const ok = sum2(perMatch.map((r) => r.stats), 'passKept');
      return [p[0] ? Math.round((ok[0] / p[0]) * 100) : 0,
        p[1] ? Math.round((ok[1] / p[1]) * 100) : 0];
    })(),
    lobs: st('lob'), lobsReceived:st('lobOk'),
    crosses: st('cross'),
    saves: st('save'),
    holds: st('hold'),
    parries: st('parry'),
    loose: st('loose'),
    // Финты (31.07.2026): без этих двух чисел разговор «не слишком ли дёшево
    // даётся обыгрыш» снова превратился бы в «мне показалось». Ablation
    // делается числом в конфиге (CONFIG.ai.feint.rate = 0), без правки кода
    feints: st('feint'),
    feintFails: st('feintFail'),
    stickFeints: st('stickFeint'), autoFeints: st('autoFeint'),
    airWon:st('airWon'),
    airControl:{foot:st('airFoot'),thigh:st('airThigh'),chest:st('airChest'),head:st('airHead')},
    // Комбинации «тренера»: забеги за спину и стеночки, игра третьего,
    // подключения фулбека, приходы в ноги. Без этих чисел жалоба «у AI нет
    // комбинаций» неизмерима — связки взводились, но не считались нигде
    runs: st('run'),
    oneTwos: st('oneTwo'),
    wallOk:st('wallOk'),thirdOk:st('thirdOk'),firstPass:st('firstPass'),firstOk:st('firstOk'),
    diagonal:st('diagonal'),diagonalOk:st('diagonalOk'),
    cutback:st('cutback'),cutbackOk:st('cutbackOk'),
    thirds: st('third'),
    overlaps: st('overlap'),
    shorts: st('short'),
    tackles: pr('tackles'),
    contacts:pr('contacts'), midContacts:pr('midContacts'),
    freeKicks:pr('freeKicks'), midFreeKicks:pr('midFreeKicks'),
    boxTouchPct: pr('boxTouch').map((v) => Math.round((v / live) * 1000) / 10),
    finalThirdPct: pr('thirdFrames').map((v) => Math.round((v / live) * 1000) / 10),
    possessionPct: pr('possFrames').map((v) => Math.round((v / live) * 1000) / 10),
    states: probe.states,
    // ОСМЫСЛЕННОСТЬ АТАКИ (31.07.2026). Серия владения — единица осмысленной
    // атаки, и меряется она НЕ голами: голы шумят на ±0.6 при восьми матчах,
    // а вот «сколько передач живёт наша атака» держится ровно между выборками.
    // Эталоны реального футбола для сравнения: серия АПЛ живёт 9.6–10.4 с,
    // продвигает мяч на 12.1–12.6 м, «прямолинейность» (продвижение ÷ время)
    // 1.4 м/с у Манчестер Сити и 2.1 м/с у Ноттингем Форест
    seqs: st('seq'),
    seqPassAvg: (() => {
      const s = sum2(perMatch.map((r) => r.stats), 'seq');
      const p = sum2(perMatch.map((r) => r.stats), 'seqPass');
      return [s[0] ? Math.round((p[0] / s[0]) * 100) / 100 : 0,
        s[1] ? Math.round((p[1] / s[1]) * 100) / 100 : 0];
    })(),
    seqTimeAvg: (() => {
      const s = sum2(perMatch.map((r) => r.stats), 'seq');
      const t = sum2(perMatch.map((r) => r.stats), 'seqTime');
      return [s[0] ? Math.round((t[0] / s[0])) / 10 : 0,
        s[1] ? Math.round((t[1] / s[1])) / 10 : 0];
    })(),
    seqProgAvg: (() => {
      const s = sum2(perMatch.map((r) => r.stats), 'seq');
      const g = sum2(perMatch.map((r) => r.stats), 'seqProg');
      return [s[0] ? Math.round((g[0] / s[0]) * 10) / 10 : 0,
        s[1] ? Math.round((g[1] / s[1]) * 10) / 10 : 0];
    })(),
    seqLong: st('seqLong'),
    shotAfter3: st('shotAfter3'),
    switches: st('switchPass'),
    flips: st('flips'),
    chain: st('chain'),
    carry: st('carry'),
    carryFree: st('carryFree'),
    play: playReport(probe.play,n),
    seconds: Math.round(ms / 100) / 10,
  };
}

function format(r) {
  const p = (a) => `${Math.round(a[0] * 10) / 10} / ${Math.round(a[1] * 10) / 10}`;
  const q = f => r.play.map(f).join(' / ');
  return [
    `=== АВТОСИМУЛЯЦИЯ: ${r.matches} матч(ей) за ${r.seconds} с ===`,
    `счета: ${r.scores.join(', ')}   голов за матч: ${Math.round(r.goalsPerMatch * 100) / 100}`,
    `удары: ${p(r.shots)}  из штрафной: ${p(r.shotsBox)}  из убойной зоны: ${p(r.shotsKill)}  медиана дистанции: ${r.shotMedianDist} м`,
    `пасы: ${p(r.passes)}  точно адресату %: ${r.passAcc.join(' / ')}  осталось у своих %: ${r.passKeptAcc.join(' / ')}  навесы: ${p(r.crosses)}`,
    `сейвы: ${p(r.saves)}  намертво: ${p(r.holds)}  отбой: ${p(r.parries)}  в опасную зону: ${p(r.loose)}`,
    `подкаты: ${p(r.tackles)}  финты: ${p(r.feints)}  из них провалено: ${p(r.feintFails)}`,
    `контакты с ведущим мяч: ${p(r.contacts)}  в средней трети: ${p(r.midContacts)}  нарушения: ${p(r.fouls)}`,
    `штрафные: ${p(r.freeKicks)}  в средней трети: ${p(r.midFreeKicks)}  пенальти: ${p(r.penalties)}  ЖК: ${p(r.yellows)}  КК: ${p(r.reds)}`,
    `принятые ответы — стенка: ${p(r.wallOk)}  через третьего: ${p(r.thirdOk)}  в касание: ${p(r.firstOk)} из ${p(r.firstPass)}  диагонали верхом: ${p(r.diagonalOk)} из ${p(r.diagonal)}  прострел назад: ${p(r.cutbackOk)} из ${p(r.cutback)}`,
    `открывания — забеги за спину: ${p(r.runs)}  стеночки: ${p(r.oneTwos)}  игра третьего: ${p(r.thirds)}  подключения: ${p(r.overlaps)}  приход в ноги: ${p(r.shorts)}`,
    `владение %: ${r.possessionPct.join(' / ')}  финальная треть %: ${r.finalThirdPct.join(' / ')}  мяч под контролем в чужой штрафной %: ${r.boxTouchPct.join(' / ')}`,
    `--- осмысленность ---`,
    `серий владения: ${p(r.seqs)}  передач в серии: ${r.seqPassAvg.join(' / ')}  длительность серии с: ${r.seqTimeAvg.join(' / ')}  продвижение серии м: ${r.seqProgAvg.join(' / ')}`,
    `серий 4+ передач: ${p(r.seqLong)}  ударов после 3+ передач: ${p(r.shotAfter3)}  переводов фланга: ${p(r.switches)}  перерешений (метание): ${p(r.flips)}`,
    `горизонт (цепочка поменяла адресата): ${p(r.chain)}`,
    `ведение — решений «веду»: ${p(r.carry)}  из них в свободную зону: ${p(r.carryFree)}`,
    `--- рисунок игры ---`,
    `потери за матч — в ногах: ${q(t=>t.lostFeet)}  после паса: ${q(t=>t.lostPass)}`,
    `средний блок, м: ${q(t=>t.block ? `${t.block.length} × ${t.block.width}, до дальней бровки ${t.block.far}` : 'нет')}`,
    `соперник у мяча ближе 3 м, %: ${q(t=>t.near3)}  ближе 5 м: ${q(t=>t.near5)}  медиана, м: ${q(t=>t.nearMedian)}`,
    `ритм обороны, % — ждём: ${q(t=>t.press.hold)}  бросок: ${q(t=>t.press.jump)}  возврат: ${q(t=>t.press.recover)}  у своих ворот: ${q(t=>t.press.close)}  бросков из строя: ${q(t=>t.jumps)}, с отбором %: ${q(t=>t.jumpWon)}`,
    `передач соперника на отбор (PPDA): ${q(t=>t.ppda)}  верховых передач, %: ${q(t=>t.lofted)}  голов головой: ${q(t=>t.headGoals)}`,
    `замысел (выбран и сыгран за матч, ударов и голов всего): ${q(t=>Object.entries(t.ideas).map(([k,v])=>`${k} ${v.picked}·${v.used}·${v.shots}·${v.goals}`).join(', '))}`,
    `длинных на форварда: ${q(t=>t.long)}  мяч остался у своих, %: ${q(t=>t.longWon)}`,
    `касания, % — разыгрывающий: ${q(t=>t.creator)}  форвард: ${q(t=>t.forward)}  ${LINES.map(k=>`${k} ${q(t=>t.lines[k])}`).join('  ')}`,
  ].join('\n');
}

// Удобство для консоли: window.runSim() без импорта
if (typeof window !== 'undefined') window.runSim = runSim;
