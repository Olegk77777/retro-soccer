// Матч: 22 игрока, две команды, счёт, таймер, розыгрыш с центра,
// переключение управляемого игрока. Оркестратор — сам никого не «думает»:
// решения принимают тренеры (ai/team.js) и головы игроков (ai/*.js),
// человек управляет одним игроком через прежний Player.update.

import { aggregate,tieLead } from './europe.js';
import { matchRandom } from './match-random.js';
import * as THREE from 'three';
import { sanction, positionsForKick, aimKick, kickAxis, runUpDistance } from './free-kick.js';
import { takeSnapshot, flagged } from './line.js';
import { playOn } from './advantage.js';
import { buildUp } from './highlights.js';
import { MatchBook } from './discipline.js';
import { Changes } from './changes.js';
import { recoverAfterFoul, releaseAtWhistle } from './foul-view.js';
import { CardScene } from './card-scene.js';
import { rebuildTeam } from './roles.js';
import { stir, settle, roar } from './momentum.js';
import { Haptics } from './haptics.js';
import { prepareDuel,advanceDuel,clearDuel } from './air-duel.js';
import { meetChallenge,closeQuarters } from './challenge.js';
import { Shootout } from './shootout.js';
import { penaltyAim } from './penalties.js';
import { invitePass } from './pass-call.js';
import { chaseCost, directedSwitch, feetPass } from './ai/shape.js';
import { separateBodies, reachFor, shotBlock, rebound } from './ground.js';
import { attackHeat, missStrength, restartHeat } from './match-sound.js';
import { CONFIG } from './config.js';
import { PACK } from './pack.js';
import { clockText, goalMinute, paintFlag } from './telecast.js';
import { Fixture, stoppageTime } from './fixture.js';
import { presentReport } from './match-report.js';
import { Player, setLookTarget } from './player.js';
import {requestSupport,supportAim} from './ai/request.js';
import { Team } from './ai/team.js';
import { updateFieldPlayer } from './ai/fieldplayer.js';
import { updateKeeper, returnFromKick } from './ai/goalkeeper.js';
import { outlet, freeWing } from './ai/save.js';
import { distToBall, freeSpace, passPower, passTime, separation } from './ai/steering.js';
import { solveSpacePass } from './ai/passing.js';
import { specialist } from './ai/patterns.js';
import { pickCornerRoutine, spotToWorld } from './setpieces.js';
import {
  playWhistle, setCrowdIntensity, crowdCheer, flareHiss,
  crowdGasp, crowdApplause, ballBlock, shoulderSound,
} from './sfx.js';
import { Replay } from './replay.js';
import { Officials } from './officials.js';
import { Celebration } from './celebration.js';

// Куда встаёт мяч, пока он в руках вбрасывающего — без аллокаций в кадре
const _ballHands = new THREE.Vector3();

// Плавная кривая 0..1 (smoothstep): кино-движение камеры интро без рывков
function smooth01(t) {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
}

function createControlledMarker() {
  const starPath = (tipRadius, notchRadius, clockwise = false) => {
    const path = clockwise ? new THREE.Path() : new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const radius = i % 2 === 0 ? tipRadius : notchRadius;
      const angle = Math.PI / 2 + (clockwise ? -1 : 1) * i * Math.PI / 5;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    return path;
  };

  const hollowStar = (outerTip, outerNotch, innerTip, innerNotch) => {
    const shape = starPath(outerTip, outerNotch);
    shape.holes.push(starPath(innerTip, innerNotch, true));
    return shape;
  };

  const marker = new THREE.Group();
  const material = (color, opacity) => new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Полый центр оставляет газон видимым. Тёмная печатная кайма удерживает
  // огненно-жёлтый контур после 240p и CRT-размытия, особенно на белых линиях.
  const outline = new THREE.Mesh(
    new THREE.ShapeGeometry(hollowStar(0.86, 0.41, 0.56, 0.265)),
    material(0x6b3d00, 0.82),
  );
  const fire = new THREE.Mesh(
    new THREE.ShapeGeometry(hollowStar(0.78, 0.37, 0.60, 0.285)),
    material(0xffb800, 0.98),
  );
  fire.position.z = 0.008;
  outline.renderOrder = 3;
  fire.renderOrder = 4;
  marker.add(outline, fire);
  marker.rotation.x = -Math.PI / 2;
  marker.position.y = 0.045;
  return marker;
}

export class Match {
  // teamsData: [home.json, away.json]. Человек — команда 0, атакует +X.
  constructor(scene, ball, goals, input, teamsData) {
    this.scene = scene;   // нужна для атмосферы: вспышки трибун реагируют на гол
    this.ball = ball;
    this.goals = goals;
    this.input = input;
    // Куда все смотрят головой. Вектор позиции мяча живой (мутируется на
    // месте), поэтому отдаём его слою анимации один раз — дальше он читает сам
    setLookTarget(ball.mesh.position);

    const mkPlayers=data=>CONFIG.formation.roles.map((_,i)=>
      Player.inKit(scene,data,data.squad?.[i] || null,i===0));
    this.teams = [
      new Team(this, +1, teamsData[0], mkPlayers(teamsData[0])),
      new Team(this, -1, teamsData[1], mkPlayers(teamsData[1])),
    ];
    this.humanTeam = this.teams[0];
    this.fixture = new Fixture();
    this.book=new MatchBook();
    this.roster=this._all=[...this.teams[0].players, ...this.teams[1].players];
    // Рикошет разрешает физика в точке контакта. Матч отвечает за свисток,
    // автора касания и статистику. После рикошета удар больше не активен.
    ball.findBlock = dt => this.state === 'play' && this.shotBy &&
      shotBlock(this._all, this.shotBy, ball, dt);
    ball.onBlock = hit => {
      if (this.checkOffside(hit.p)) return;
      ballBlock(ball.vel.length());
      rebound(ball, hit);
      this.lastTouch = hit.p;
      this.shotBy = this.kickedBy = null;
      hit.p.team.bump('block');
      this.fixture.result(1-this.teams.indexOf(hit.p.team),'blocked');
      hit.p.trapCushion = CONFIG.player.ground.trapTime;
    };

    this.controlled = null;   // игрок под управлением человека
    this.possession = this.teams[0];
    this.toucher = null;      // кто из 22 сейчас у мяча (арбитраж владения)
    this.lastTouch = null;    // последнее касание — решает, чей аут/угловой
    this._lost = Infinity;    // сколько секунд мяч не у команды человека
    this.touchLog = [];       // журнал касаний: по нему ищем автора гола
    this.restart = null;      // активный стандарт: аут / угловой / удар от ворот
    this.score = [0, 0];
    this.clock = 0;           // игровые секунды (0..90×60 плюс добавка)
    this.stoppage = 0;        // копилка добавленного времени (игровые секунды)
    this._possFrames = [0, 0]; // кадры владения — для плашки статистики
    // Статистика матча (Фаза 3: «баланс проверяем автосимуляцией, не на глаз»).
    // Индекс — номер команды в this.teams. Считать дёшево, а без чисел любой
    // разговор о балансе превращается в «мне показалось»
    this.stats = {
      offside: [0,0], block: [0,0], foul: [0,0], penalty: [0,0],
      yellow:[0,0], red:[0,0],
      pass: [0, 0], passOk: [0, 0], shot: [0, 0], clear: [0, 0], cross: [0, 0],
      lob:[0,0], lobOk:[0,0],
      airWon:[0,0], airFoot:[0,0], airThigh:[0,0], airChest:[0,0], airHead:[0,0],
      save: [0, 0], hold: [0, 0], parry: [0, 0], loose: [0, 0], steal: [0, 0],
      // Финты: сколько исполнено и сколько провалено. Без этих двух чисел
      // разговор «не слишком ли дёшево даётся обыгрыш» снова превратился бы
      // в «мне показалось» — а автосимуляция считает именно по ним
      feint: [0, 0], feintFail: [0, 0], stickFeint:[0,0], autoFeint:[0,0],
      // Комбинации «тренера» (31.07.2026). Жалоба заказчика «у AI вообще нет
      // комбинаций» была неизмерима: связки взводились, но ни одна из них не
      // инкрементила ничего, и проверить «стало больше» было нечем. Теперь
      // считаем каждую: стеночка и забег за спину (run), игра третьего
      // (third), подключение фулбека (overlap), приход в ноги (short)
      run: [0, 0], third: [0, 0], overlap: [0, 0], short: [0, 0],
      // ОСМЫСЛЕННОСТЬ АТАКИ (31.07.2026). Жалоба «играет сумбурно» была
      // неизмерима ровно так же, как до этого «нет комбинаций»: счёт голов
      // сумбур не ловит вовсе (замер до правок дал 1.5 гола за матч при
      // 74 рывках и точности паса 38 %). Считаем СЕРИЯМИ ВЛАДЕНИЯ — это и
      // есть единица осмысленной атаки:
      //   seq        — серий владения (началось владение мячом)
      //   seqPass    — сумма передач по сериям (среднее = передач в серии)
      //   seqTime    — сумма длительностей серий, десятые доли секунды
      //   seqProg    — сумма продвижения серий вперёд, метры
      //   seqLong    — серий из 4+ передач (в АПЛ таких 11 %)
      //   shotAfter3 — ударов, подготовленных серией из 3+ передач
      //   switchPass — переводов фланга (пас поперёк дальше switchMinZ)
      //   flips      — сколько раз владелец сменил ВИД решения на соседних
      //                тактах: прямая мера метания
      seq: [0, 0], seqPass: [0, 0], seqTime: [0, 0], seqProg: [0, 0],
      seqLong: [0, 0], shotAfter3: [0, 0], switchPass: [0, 0], flips: [0, 0],
      // Стеночка отдельно от забегания за спину: они делят один слот `runner`,
      // и пока обе бумпили общий ключ `run`, было не видно, что стеночка
      // вытеснила забегание почти начисто
      oneTwo: [0, 0], passKept: [0, 0],
      diagonal:[0,0], diagonalOk:[0,0],
      // Мяч, отнятый у соперника полевым игроком: отбор или перехват.
      won:[0,0],
      wallOk:[0,0], thirdOk:[0,0], firstPass:[0,0], firstOk:[0,0], cutback:[0,0], cutbackOk:[0,0],
      // chain — сколько раз ГОРИЗОНТ (поиск цепочек действий, passModel.
      // chainWeight) реально поменял лучшего кандидата на пас. Прямая мера
      // механики: косвенные метрики «пас под пас» не различают
      chain: [0, 0],
      // ВЕДЕНИЕ (31.07.2026). Жалоба Олега «игроки пытаются максимально быстро
      // избавиться от мяча, а если есть свободная зона — можно же бежать» была
      // неизмерима теми же счётчиками: серия владения считает ПЕРЕДАЧИ, и рывок
      // с мячом её не удлиняет, а укорачивает. Считаем отдельно:
      //   carry     — решений «веду» (владелец сознательно оставил мяч себе)
      //   carryFree — из них тех, где впереди был чистый коридор (carry.freeTo)
      // Второе число и есть прямая мера просьбы: бежит ли команда в свободную
      // зону вместо того, чтобы сбросить мяч
      carry: [0, 0], carryFree: [0, 0],
    };
    this._savesHeard = [0,0]; // по факту спасённого удара, без дубля за отбой
    this.state = 'kickoff';   // kickoff | play | goalpause | fulltime
    this.stateTimer = 0;
    this.kickoffTeam = 0;
    this.switchCd = 0;
    this.flashTimer = 0;

    // «Мяч в центре» — подставной объект на паузы (после гола настоящий мяч
    // лежит в сетке; AI строится к центру, а не толпится у ворот).
    // Пустышки strike/afterTouch обязательны: игрок, застигнутый паузой в
    // подкате или замахе, честно доигрывает действие и бьёт по ЭТОМУ объекту —
    // без них падало «ball.strike is not a function» (поймано симуляцией 24.07)
    this._centerBall = {
      mesh: { position: new THREE.Vector3(0, CONFIG.ball.radius, 0) },
      vel: new THREE.Vector3(),
      spin: 0,
      afterTouch: 0,
      strike() { /* фантомный мяч — по нему нельзя сыграть */ },
    };

    // Полая огненно-жёлтая звезда — как курсор в футсимах 90-х.
    this.controlledMarker = createControlledMarker();
    scene.add(this.controlledMarker);

    // Табло-телеграфика
    this.hud = {
      home: document.getElementById('sb-home'),
      away: document.getElementById('sb-away'),
      score: document.getElementById('sb-score'),
      total: document.getElementById('sb-total'),
      advantage: document.getElementById('sb-advantage'),
      time: document.getElementById('sb-time'),
      period: document.getElementById('sb-period'),
      foul: document.getElementById('foul-call'),
      flash: document.getElementById('goal-flash'),
      statsCard: document.getElementById('stats-card'),
      statsBody: document.getElementById('stats-body'),
      hint: document.getElementById('hint'),
      // Титры трансляции: заставка «кто с кем» и плашка автора гола
      card: document.getElementById('goal-card'),
      cardMark: document.getElementById('gc-mark'),
      cardTeam: document.getElementById('gc-team'),
      cardNumber: document.getElementById('gc-num'),
      cardMin: document.getElementById('gc-min'),
      matchcard: document.getElementById('matchcard'),
      // Плашка игрока с мячом (номер + фамилия) — как в футсимах
      plate: document.getElementById('nameplate'),
      plateMark: document.getElementById('np-mark'),
      plateNum: document.getElementById('np-num'),
      plateName: document.getElementById('np-name'),
      plateForm: document.getElementById('np-form'),
      plateEnergy: document.getElementById('np-energy'),
      lineups: document.getElementById('lineups'),
    };
    this._plateKey = '';
    this.hud.home.textContent = teamsData[0].short;
    this.hud.away.textContent = teamsData[1].short;

    // Цвет формы для фанатского сектора и флаг для эфира берём из пака.
    this._teamColors = teamsData.map((t) => (t.colors && t.colors.primary) || '#cccccc');
    for (const [side, team] of teamsData.entries()) {
      const which = side ? 'away' : 'home';
      document.getElementById('ps-' + which).textContent = team.name;
      for (const id of ['sb','mc','st','ps'])
        paintFlag(document.getElementById(id + '-' + which + '-mark'), team);
    }
    const mcHome = document.getElementById('mc-home');
    const mcAway = document.getElementById('mc-away');
    const mcVenue = document.getElementById('mc-venue');
    if (mcHome) mcHome.textContent = teamsData[0].name;
    if (mcAway) mcAway.textContent = teamsData[1].name;
    if (mcVenue) mcVenue.textContent = PACK.venue || CONFIG.match.venue;
    this._teamNames = teamsData.map((t) => t.name);
    this.goalCardTimer = 0;
    this._hintHTML = this.hud.hint ? this.hud.hint.innerHTML : '';
    this._keeperHintShown = false;
    this._gkOrderHintShown = false;  // подсказка про выход вратаря — один раз за матч
    this._tempHint = false;

    // ТВ-заставка: параметрическая камера интро ({pos, look, mix, fading})
    this.introCam = null;
    this.introPhase = null;
    this.introT = 0;
    this._hudSecond = -1;
    this._hudScore = '';
    this._phase = ''; // фаза для контекстных тач-кнопок (атака/оборона)

    // Пас-ассист для игроков человека (AI пасует своим умом в team.js).
    // ЧЕТВЁРТЫЙ АРГУМЕНТ (направление стика) РАНЬШЕ ТЕРЯЛСЯ ЗДЕСЬ. Стрелка
    // писала намерение в pendingStrike.aim, player.js честно передавал его
    // пятым параметром — а эта стрелочная функция принимала только три и
    // молча его роняла. Конус поиска адресата строился вокруг ВЗГЛЯДА игрока,
    // и пока корпус доворачивался (turnMax 11 рад/с, разворот на 180° — 0.29 с),
    // пас искал партнёра там, куда игрок ещё смотрел, а не туда, куда его
    // послали. Ровно это и читалось как «не свободен выкатить в любом
    // направлении» (фидбек Олега 28.07.2026)
    this._assist = this.resolvePass.bind(this);
    for (const p of this.humanTeam.players) p.passAssist = this._assist;

    this.officials = new Officials(scene);
    this.discipline=new CardScene(this);

    // Повтор гола: кольцевая запись поз всех тел, включается после гола
    // Судьи тоже возвращаются в позицию эпизода. Порядок двух составов
    // впереди неизменен, по нему определяется автор гола.
    const refs = [this.officials.referee, ...this.officials.lines];
    this.replay = new Replay([...this._all, ...refs.map(official=>official.body)], ball);
    this.replayTag = document.getElementById('replay-tag');
    // Празднование: живой эпизод после гола, он же попадает в повтор
    this.celebration = new Celebration();
    this.changes=new Changes(this);
    this.haptics=new Haptics(input);

    this.drawDay();
    this.kickoff(0);
    this.startIntro(); // первый матч начинается с представления команд
  }

  get allPlayers() {
    return this._all;
  }

  otherTeam(t) {
    return t === this.teams[0] ? this.teams[1] : this.teams[0];
  }

  // Форма дня меняется только от матча к матчу. Номер встречи турнира стоит
  // в адресе страницы, поэтому после перезагрузки стрелки остаются прежними.
  // Число в ?day= закрепляет форму, чтобы стенд мог повторить партию.
  drawDay(day) {
    if(day===undefined) {
      const q=new URLSearchParams(location.search);
      const [seed,round]=(q.get('cup') || q.get('league') || '').split('-');
      day=q.has('day') ? +q.get('day') || 0 :
        round ? seed^Math.imul(+round+1,0x9e3779b9) : Math.random()*4294967296;
    }
    for(const [i,t] of this.teams.entries()) {
      t.day=(day^Math.imul(i+1,0x85ebca6b))>>>0;
      rebuildTeam(t);
    }
  }

  // Расстановка на розыгрыш с центра. kickingIdx — кто разыгрывает.
  get inCut() {return this.restart?.recovery || this.discipline?.cam || this.changes?.cam;}
  get watching() { return !this.teams.includes(this.humanTeam); }
  // Турнир приходит с обложки, когда команды уже расставлены. Он помнит, кто
  // сколько отыграл накануне. В товарищеском матче все выходят свежими.
  get cup() {return this._cup;}
  set cup(event) {
    this._cup=event;
    if(this.clock===0)for(const p of this._all)this.rest(p);
  }
  // Силы к выходу на поле, одинаково для старта и для замены.
  rest(p) {
    p.fitness.reset();
    const start=this._cup?.condition?.(this.teams.indexOf(p.team),p.number) ?? 1;
    if(start===1)return;
    p.fitness.condition=start;
    p.fitness.refresh();
  }
  get goldenGoal() {return this.cup?.knockout && !this.cup.first && this.fixture.period>2 && this.score[0]!==this.score[1];}
  get needsSeries() {return this.cup?.knockout && !this.fixture.abandoned && !this.fixture.series &&
    this.fixture.period===4 && !tieLead(this.cup.first,this.score);}
  get interval() { return this.state === 'halftime' || this.state === 'fulltime'; }

  chooseTeam(index) {
    this.input.clear();
    if(this.controlled?.atFeet)this.controlled.keeperFeet(false);
    this.controlled?.cancelBallApproach();
    this.controlled = null;
    this.humanTeam = this.teams[index] || null;
    for (const p of this.roster) p.passAssist = p.team === this.humanTeam ? this._assist : null;
    if (this.humanTeam) this.setControlled(this.nearestFieldPlayer(this.humanTeam),0);
    this.controlledMarker.visible = !!this.controlled && this.state !== 'intro' && !this.interval;
    document.body.classList.toggle('watching',this.watching);
    this.updateHUD();
  }

  // Досрочный выход возможен даже в середине повтора или серии. Закрываем
  // эти сцены без свистка и переносим на обложку только настройки команд.
  returnToCover() {
    this.shootout?.view.close();
    this.drill?.release();
    this.shootout=this.drill=null;
    this.celebration.stop();
    this._releaseKeeperHolds();
    this.replayTag.classList.remove('show');
    document.body.classList.remove('replaying');
    for(const box of [this.hud.statsCard,this.hud.flash,this.hud.card])box.classList.remove('show');
    this.flashTimer=this.goalCardTimer=this.hintTimer=this.switchCd=0;
    this._gkOrderHintShown=false;
    this.score=[0,0];
    this.clock=0;
    this._savesHeard.fill(0);
    for(const pair of Object.values(this.stats))pair.fill(0);
    this.goals.reset();
    this.drawDay();
    this.kickoff(0);
    this.onRematch?.();
    this.startIntro();
  }

  kickoff(kickingIdx) {
    if(this.celebration.active)this.celebration.stop();
    clearDuel(this);
    if (this.clock === 0) {
      this.changes.reset();
      this.discipline.clear();
      this.book.reset(this);
      this.fixture.abandoned=false;
      for(const el of [this.hud.home,this.hud.away]) delete el.dataset.out;
      if (this._all!==this.roster) {
        for (const t of this.teams) {
          t.players=t.roster;
          rebuildTeam(t);
        }
        this._all=this.roster;
        for(const p of this._all) p.group.visible=true;
      }
      this.fixture.reset(this,kickingIdx);
      this.replay.highlights.clear();
      this.scene.userData.divots?.reset();
      this.lastFrameHit=this.ball.frameImpact;
      for (const t of this.teams) t.plan='auto';
      for (const p of this._all) this.rest(p);
      this._possFrames = [0,0];
      for (const t of this.teams) { t.coach.reset(); t.memory.reset(); t.idea.last=null; }
      this._note=null;
      this._markStats();
      for (const t of this.teams) t.mood=0;
    }
    this.fixture.current = this.advantage = null;
    this.controlledMarker.visible = !this.watching;
    if (this.replay.count || this.replay.playing) this.replay.stop();
    this._restoreHint();
    this.changes.atCentre();
    this.officials.atCentre(this.teams[kickingIdx].side);
    this.state = 'kickoff';
    this.stateTimer = 0;
    this.kickoffTeam = kickingIdx;
    setCrowdIntensity(.12);
    this.opening = 0;
    this._lost = Infinity;
    this.restart = null;
    this.lastTouch = null;
    this.touchLog.length = 0; // касания прошлого эпизода к следующему голу не относятся
    this.ball.reset();
    this.kickedBy=null;
    this.shotBy=null;
    this._penaltyFlight=0;
    this.offside=null;
    this._possClaim=null;
    this._possT=0;

    for (const team of this.teams) {
      team.seqLive=false;
      team.autoDelay=0;
      team.autoDone=false;
      team.checkCall=0;
      team.seqPasses=0;
      team.seqT=0;
      team.recovery=0;
      team.trap=null;
      team.wingSeen=false;
      team.lastDiagonal=null;
      if(this.clock===0)team.wingRead=0;
      team.lineAge = Infinity;
      team._passWait=null;
      team._runCheckTimer=team._armCd=team._spotTimer=0;
      team.pressTime=team.passAge=0;
      team.phase='PROGRESS';
      team.phaseT=team.phaseLock=team.counterT=0;
      team.readPlan();
      team._passBest=0;
      team._trackPrev=null;
      team.angles.clear();
      team.lastPasser=null;
      team.shortRunner=team.dropped=null;
      team.idle=0;
      team._coachTimer=0;
      team.attacking = false; // расстановка — оборонительная, своя половина
      team.receiver = null;
      team.receiveSpace = false;
      team.receiveTarget = null;
      team.supporter = null;
      team.chaser = null;
      team.coverer = null;
      team.marks.clear();
      team.runner = null;
      team.runnerTarget = null;
      team.overlapper = null;
      team.overlapTarget = null;
      team.thirdMan = null;
      team.thirdManTarget = null;
      team.request = team.link = team._thirdArm = null;
      team.decoy = null;
      team.decoyTarget = null;
      team.bestSpot = null;
      team.boxRuns.clear();
      team.crossAir = 0;
      team.airGuards.clear();   // выход на подачу — такое же назначение
      team.airGuardT = 0;
      team.defLineX = team.defLineTarget(this._centerBall); // линия сразу на месте
      for (const p of team.players) {
        const home = team.homeTarget(p, this._centerBall);
        // Все за пределами центрального круга (форварды с defOff не в круге)
        const x = Math.min(team.side * home.x, -10) * team.side;
        p.reset(x, home.z, Math.atan2(team.side, 0)); // лицом к чужим воротам
      }
    }

    // Двое по разные стороны от точки, оба на своей половине.
    const kt = this.teams[kickingIdx];
    const {taker,mate} = CONFIG.match.centre;
    const [first,second] = kt.kickPair;
    first.reset(-kt.side*taker.back,taker.z,kt.side*(Math.PI/2+taker.turn));
    second.reset(-kt.side*mate.back,mate.z,kt.side*mate.turn);
    this.introCam=null;
    this.introPhase=null;
    this._introWhistled=true;

    this.possession = kt;
    this.toucher = null;
    for (const p of this._all) p.isToucher = false;

    // Человеку — ближнего к мячу полевого игрока
    if (!this.watching) {
      this.setControlled(this.nearestFieldPlayer(this.humanTeam), 0);
      const pos = this.controlled.group.position;
      this.controlledMarker.position.setX(pos.x).setZ(pos.z);
    }
  }

  // Представление команд → мяч → портрет → свисток и розыгрыш.
  // Одна шкала времени для камеры и титров. Пауза останавливает обе.
  get showingLineups() {
    return this.state === 'intro' && this.introPhase === 'lineups';
  }

  frameLineups(aspect = this._introAspect || 16/9) {
    this._introAspect = aspect;
    if (this.introPhase === 'wait' || (this.state==='kickoff' && this.introCam))
      this.framePair(this.state==='kickoff' ? this.stateTimer : this.introT);
    if (!this.showingLineups) return;
    // Составы занимают верхние 65% стекла. Держим центральную точку
    // под игроками. На высоком экране поднимаем кран над ближней бровкой,
    // чтобы крайние защитники оставались в кадре, а камера не ушла под крышу.
    const {lineups: shot, lineupTime} = CONFIG.intro;
    const k = smooth01(this.introT / lineupTime);
    const lens = Math.tan(THREE.MathUtils.degToRad(CONFIG.camera.fov) / 2);
    const distance = Math.max(shot.minDistance, shot.halfWidth / (lens * aspect)) * (shot.start - shot.dolly*k);
    const z = Math.min(CONFIG.field.width / 2 - shot.nearStand, distance * shot.depth);
    const h = Math.sqrt(distance * distance - z * z);
    const ballY = THREE.MathUtils.lerp(shot.portraitY, shot.ballY, THREE.MathUtils.smoothstep(aspect, shot.narrow, shot.wide));
    const pitch = Math.atan2(h, z) - Math.atan((2*ballY - 1) * lens);
    this.introCam.pos.set(shot.travel * (k - .5), h, z);
    this.introCam.look.set(0, h - Math.tan(pitch)*z, 0);
  }

  startIntro() {
    this.state = 'intro';
    this.stateTimer = 0;
    this.introPhase = 'lineups';
    this.introT = 0;
    this._introWhistled = false;
    this.skipLineups = false;
    this.introCam = {pos:new THREE.Vector3(), look:new THREE.Vector3(), mix:1};
    this.frameLineups();
    this.hud.lineups.classList.add('show');
    this.hud.matchcard.classList.remove('show');
    // Выход команд: оба фанатских сектора встречают своих пиротехникой.
    // Это самый узнаваемый кадр вечернего эфира 90-х — трибуна в дыму,
    // который сносит через лучи прожекторов.
    this.litFlares('intro');
    // ...и встречает аплодисментами. Первая попытка почти всегда уходит в
    // пустоту: до ответа на стартовый вопрос звук ещё спит, а банк зала мог
    // не доехать. Поэтому дальше их ДОБИРАЕТ updateIntro — как свисток.
    this._introClap = crowdApplause();
    this._clapCd = 0;
    this.controlledMarker.visible = false; // звезда не мельтешит в кино-кадре
    this._setTempHint('');
    // Заставку открывают между шагами физики. Табло уже должно быть скрыто.
    this.updateHUD();
  }

  updateIntro(dt) {
    const I = CONFIG.intro;
    this.introT += dt;

    // ЗАЛ ШУМИТ С ПЕРВОГО КАДРА, А НЕ С РОЗЫГРЫША (правило с 30.07.2026).
    // Раньше напряжение зала задавалось только в главной ветке update(), а
    // заставка выходит из неё раньше — то есть за всю заставку зал не получал
    // ни одного указания и стоял на нуле. Теперь у выхода команд своя ступень:
    // трибуна уже полна и встречает своих, но матч ещё не начался.
    // Указание доходит даже при спящем звуке: crowd.js запомнит его и заведёт
    // петли уже на этом уровне, как только звук разрешат.
    setCrowdIntensity(CONFIG.match.introHeat);

    // Аплодисменты выхода команд: добираем, пока не прозвучат. Редко — иначе
    // на заблокированном звуке событие молотило бы каждый кадр
    if (!this._introClap) {
      this._clapCd -= dt;
      if (this._clapCd <= 0) {
        this._clapCd = CONFIG.match.introClapRetry;
        this._introClap = crowdApplause();
      }
    }
    const s = this.teams[this.kickoffTeam].side; // кадры зеркалятся под сторону

    // Игроки стоят по местам и «дышат» (idle, вратарь — своей стойкой),
    // мяч мёртв на центральной точке
    const forward=this.teams[this.kickoffTeam].kickPair[0];
    forward.scanTarget=this.introCam.scan || null;
    const time=this.introPhase==='pull' ? this.introT :
      this.introPhase==='wait' ? I.pullTime+this.introT : null;
    this.standAtCentre(dt,time);
    this.ball.mesh.position.set(0, CONFIG.ball.radius, 0);
    this.ball.vel.set(0, 0, 0);

    // Гасим шальные события ввода; любая кнопка действия = «начали!»
    this.input.consumeSwitch();
    const start =
      this.input.pass.consume() !== null ||
      this.input.through.consume() !== null ||
      this.input.shot.consume() !== null ||
      !!this.input.consumeCross() ||
      !!this.input.consumeSwipe();
    if (start || this.skipLineups) {
      this.skipLineups = false;
      this.beginIntroKickoff();
      return;
    }

    // Новая камера отделяет монтажную склейку от плавной доводки.
    // На первом шаге нового плана ставим и объектив, и точку фокуса.
    if (this.introPhase === 'lineups' && this.introT >= I.lineupTime) {
      this.introPhase = 'ball';
      this.introT -= I.lineupTime;
      this.introCam = {pos:new THREE.Vector3(), look:new THREE.Vector3(), mix:1};
      this.hud.lineups.classList.remove('show');
      this.hud.matchcard.classList.add('show');
    } else if(this.introPhase==='ball' && this.introT>=I.ballTime) {
      this.introPhase='portrait';
      this.introT-=I.ballTime;
      this.introCam={pos:new THREE.Vector3(),look:new THREE.Vector3(),mix:1,
        scan:new THREE.Vector3(13*s,1.6,-4)};
    } else if(this.introPhase==='portrait' && this.introT>=I.portraitTime) {
      this.introPhase='pull';
      this.introT-=I.portraitTime;
      this.introCam={pos:new THREE.Vector3(),look:new THREE.Vector3(),mix:1};
      this._introWhistled=playWhistle();
      forward.scanTarget=null;
    }
    const cam=this.introCam;
    if (this.introPhase === 'lineups') {
      this.frameLineups();
    } else if (this.introPhase==='ball') {
      const k=smooth01(this.introT/I.ballTime);
      const A=I.closeA, B=I.closeB;
      cam.pos.set((A.x+(B.x-A.x)*k)*s, A.y+(B.y-A.y)*k, A.z+(B.z-A.z)*k);
      cam.look.set(0, I.closeLookY, 0);
    } else if(this.introPhase==='portrait') {
      const P=I.portrait, k=this.introT/I.portraitTime;
      const head=forward._headBoneLook;
      if(head) head.getWorldPosition(cam.look);
      else cam.look.copy(forward.group.position).setY(CONFIG.player.height);
      // Рывок глаз занимает доли секунды. Шея догоняет цель
      // обычным поворотом игрока. Перед розыгрышем взгляд опускается.
      const across=smooth01((k-.335)/.073);
      const down=smooth01((k-.784)/.089);
      cam.scan.z=-4+5.88*across+.72*down;
      cam.scan.y=1.6+.45*across-1.72*down;
      cam.pos.set(cam.look.x+s*(P.x+k*.08),cam.look.y+.021,cam.look.z+P.z-P.dolly*k);
      // На вертикальном экране оставляем лицо ближе к центру.
      const lead=smooth01(((this._introAspect||16/9)-.48)/.69);
      cam.look.x+=s*.095*lead;
      cam.look.y+=P.lift;
      cam.look.z-=.04*lead;
      cam.fov=THREE.MathUtils.lerp(P.startFov,P.endFov,smooth01(k));
    } else if (this.introPhase==='pull') {
      this.framePair(0,smooth01(this.introT/I.pullTime));
      if (this.introT >= I.pullTime) {
        this.introPhase = 'wait';
        this.introT = 0;
        if (this.teams[this.kickoffTeam] === this.humanTeam) {
          this._showKickoffHint();
        }
      }
    } else {
      // Ожидание розыгрыша: лёгкое «дыхание» камеры, как у живого оператора
      this.framePair(this.introT);
      const humanKick = this.teams[this.kickoffTeam] === this.humanTeam;
      if (!humanKick && this.introT >= I.aiWait) this.beginIntroKickoff();
    }
  }

  standAtCentre(dt,time) {
    const pair=this.teams[this.kickoffTeam].kickPair;
    this.officials.wait(dt);
    for (const p of this._all)
      p.aiUpdate(dt,{x:0,z:0},pair.includes(p) ? {centre:time} : {});
  }

  // В узком окне отходим, сохраняя обе фигуры внутри стекла. Оставляем
  // место сверху для титра матча, а после перерыва — для счёта и подсказки.
  framePair(t,k=1) {
    const I=CONFIG.intro,s=this.teams[this.kickoffTeam].side;
    const aspect=this._introAspect||16/9;
    const tall=1-THREE.MathUtils.smoothstep(aspect,.78,1.04);
    const restart=this.state==='kickoff';
    const b=Math.sin(t*.7)*I.breath;
    const cam=this.introCam ??= {pos:new THREE.Vector3(),look:new THREE.Vector3(),mix:1};
    const A=I.pull, B=I.mid;
    cam.pos.set((A.x+(B.x-A.x)*k+b*.6)*s,A.y+(B.y-A.y)*k+b*.35,A.z+(B.z-A.z)*k);
    cam.look.set(I.midLook.x*s,I.midLook.y+(restart ? .25 : .05)+tall*(restart ? .13 : .43),I.midLook.z);
    const room=Math.max(restart ? 1.13 : 1.035,1+tall*.28,.79/aspect);
    cam.pos.sub(cam.look).multiplyScalar(room).add(cam.look);
  }

  _showKickoffHint() {
    const direction = this.humanTeam.side > 0 ? 'АТАКУЕМ ВПРАВО →' : '← АТАКУЕМ ВЛЕВО';
    const pass = { touch: 'ПАС', pad: 'A' }[this.input.device] || 'S';
    this._setTempHint(direction + '  ·  ' + pass + ' — НАЧАТЬ');
  }

  // Розыгрыш из заставки: первый нападающий катит второму, камера доезжает
  // в игровую позицию плавным вытеснением (introCam.mix тает в update)
  beginIntroKickoff() {
    this._restoreHint();
    this.hud.matchcard.classList.remove('show');
    this.hud.lineups.classList.remove('show');
    this.controlledMarker.visible = !this.watching;
    this.teams[this.kickoffTeam].kickPair[0].scanTarget=null;
    if (this.state==='intro' && this.introPhase !== 'pull' && this.introPhase !== 'wait') this.introCam = null;
    else if (this.introCam) this.introCam.fading = true;
    this.introPhase = null;
    // Свисток мог молчать до первого жеста (автоплей) — добираем его сейчас
    if (!this._introWhistled) this._introWhistled = playWhistle(0.55);
    const kt=this.teams[this.kickoffTeam];
    const [first,second]=kt.kickPair;
    const C=CONFIG.match.centre;
    // Правило 8 сезона 1997/98. Первый касается вперёд. Партнёр
    // встречает пас за линией, уже оттуда можно вернуть полузащитнику.
    const target={x:kt.side*C.forward,z:-C.across};
    if (first.aiKick(this.ball,target,C.speed,0,0,'pass')) {
      kt.commitPass({mate:second,target,kind:'centre'},first);
      if (kt===this.humanTeam) this.setControlled(first,0);
      this.state='play';
    }
  }

  nearestFieldPlayer(team, except = null) {
    let best = null;
    let bestD = Infinity;
    for (const p of team.fieldPlayers) {
      if (p === except) continue;
      const d = this.state==='play'?chaseCost(p,this.ball):distToBall(p,this.ball);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // Автодобегание включаем только к действительно свободному мячу или к
  // явной ошибке соперника. На уверенно владеющего соперника не наводимся:
  // иначе переключение превращалось бы в бесплатный отбор.
  armControlledApproach(p) {
    p.cancelBallApproach();
    if (this.state !== 'play' && this.state !== 'kickoff') return;
    const bp = this.ball.mesh.position;
    if (bp.y > CONFIG.player.approach.maxBallY) return;

    const owner = this.toucher;
    let loose = !owner;
    if (owner && owner !== p && owner.team !== p.team) {
      const op = owner.group.position;
      const ownerGap = Math.hypot(bp.x - op.x, bp.z - op.z);
      loose = ownerGap > CONFIG.ai.defence.badTouchDist;
    }
    if (owner === p || (owner && owner.team === p.team) || !loose) return;
    p.beginBallApproach('switch', this.ball);
  }

  validateControlledApproach() {
    const p = this.controlled;
    const a = p && p.ballApproach;
    if (!a) return;
    if ((this.state !== 'play' && this.state !== 'kickoff') ||
        p.downT > 0 || p.kickCooldown > 0) {
      p.cancelBallApproach();
      return;
    }

    const owner = this.toucher;
    if (!owner || owner === p) return;
    if (a.kind === 'dribble' || owner.team === p.team) {
      p.cancelBallApproach();
      return;
    }
    const bp = this.ball.mesh.position;
    const op = owner.group.position;
    const ownerGap = Math.hypot(bp.x - op.x, bp.z - op.z);
    if (ownerGap <= CONFIG.ai.defence.badTouchDist) p.cancelBallApproach();
  }

  setControlled(p, cd = CONFIG.ai.switch.cooldown) {
    const taking=this.restart?.type==='free' && this.restart.taker===p;
    if (!p || (p.isKeeper && !p.ai?.holding && !taking)) return;
    if (p === this.controlled) {
      this.switchCd = cd;
      this.armControlledApproach(p);
      return;
    }
    if (this.controlled) {
      if(this.controlled.atFeet)this.controlled.keeperFeet(false);
      this.controlled.cancelBallApproach();
      this.controlled.challenge=null;
      if (this.controlled.ai) this.controlled.ai.onBall = false;
    }
    this.input.turn?.reset();
    this.controlled = p;
    p.challenge=null;
    this.switchCd = cd;
    p.pendingStrike = null;
    p.strikeContactLock = false;
    p.chargeRun = false;
    if (p.ai) p.ai.dribDir = null;
    this.armControlledApproach(p);
  }

  update(dt) {
    const request=this.input.consumeRequest?.(this.state==='play' && !this.watching &&
      this.humanTeam===this.possession && !this.shootout && !this.inCut);
    const M = CONFIG.match;
    if (!this.replay.playing && !this.interval) this.replay.elapsed += dt;
    this.stateTimer += dt;
    this._penaltyFlight = Math.max(0,this._penaltyFlight-dt);
    if (this.switchCd > 0) this.switchCd -= dt;

    // «ГОЛ!» на экране гаснет сам
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.hud.flash.classList.remove('show');
    } else if (this._note && this.state === 'play' && this.opening > 1.5) {
      this.hud.flash.textContent = this._note;
      this.hud.flash.classList.add('show');
      this.flashTimer = CONFIG.restart.noteTime;
      this._note = null;
    }
    // Плашка автора гола висит дольше крика — как титр в трансляции
    if (this.goalCardTimer > 0) {
      this.goalCardTimer -= dt;
      if (this.goalCardTimer <= 0 && this.hud.card) this.hud.card.classList.remove('show');
    }

    if (this.shootout) {
      this.shootout.update(dt);
      return;
    }
    if (this.drill?.hold(dt)) {
      this.updateHUD();
      return;
    }

    // Шпаргалка управления гаснет, когда игра пошла: кадр остаётся чистым,
    // как в эфире. Временная подсказка (стандарт, вратарь) зажжёт её снова.
    if (this._hintTTL>0) {
      this._hintTTL-=dt;
      if(this._hintTTL<=0) this._restoreHint();
    }
    if (this.hud.hint && !this._tempHint && this.state !== 'intro') {
      this.hintTimer = (this.hintTimer || 0) + dt;
      if (this.hintTimer > CONFIG.match.hintFade) this.hud.hint.classList.add('dim');
    }

    // Хвост ТВ-заставки: интро-камера дотаивает уже по живой игре (mix 1→0),
    // затем руль полностью у обычной ТВ-логики в main.js
    if (this.introCam && this.introCam.fading) {
      this.introCam.mix -= dt / CONFIG.intro.goTime;
      if (this.introCam.mix <= 0) this.introCam = null;
    }
    if (this.state === 'intro') {
      // Запись уже отсчитывает шаги, пока команды выходят и ждут паса.
      // Оставим всё выбранное время суток на сам матч, включая реванш.
      this.fixture.started = this.replay.elapsed;
      this.updateIntro(dt);
      this.updateHUD();
      return;
    }

    // С пересечения линии до повтора игроки делают один непрерывный забег.
    // Пока мяч доигрывает в сетке, сохраняем свисток, титр и запрет пропуска.
    if (this.state === 'goalpause' || this.state === 'celebration') {
      if (this.state === 'goalpause' && this.stateTimer > CONFIG.goal.resetDelay) {
        this.state = 'celebration';
        this.stateTimer = 0;
      }
      const alive = this.celebration.update(dt, this._all);
      if (this.airDuel) advanceDuel(this,dt);
      this.officials.update(dt, this._centerBall, this.teams);
      this.replay.record(dt, -1);
      if (this.state === 'celebration' && (!alive || this._actionPressed())) {
        this.celebration.stop();
        if (!this.startReplay()) {
          if(this.goldenGoal)return this.fullTime();
          this.goals.reset();
          this.kickoff(this.kickoffTeam);
          playWhistle('kickoff'); // возобновление с центра
        }
      }
      this.updateHUD();
      return;
    }

    // Серия повторов: игра стоит, тела расставляет запись. Кнопка действия
    // пропускает ТЕКУЩИЙ ракурс — как в трансляции режиссёр уходит дальше.
    if (this.state === 'replay') {
      const skip = this._actionPressed();
      const alive = skip ? this.replay.skipSegment() : this.replay.update(dt);
      if (!alive) this.endReplay();
      else if (this.replayTag) {
        this.replayTag.textContent = this.replay.segmentCount > 1
          ? `ПОВТОР ${this.replay.segmentNumber}/${this.replay.segmentCount}`
          : 'ПОВТОР';
      }
      this.updateHUD();
      return;
    }

    if (this.interval) {
      const delay = this.state === 'halftime' ? M.halftimePause : M.fulltimePause;
      if (this.watching && this.stateTimer >= delay && (!this.cup || this.state==='halftime' || this.needsSeries)) this.nextPeriod();
      return;
    }
    if (this.state==='restart' && this.restart?.phase==='dead' &&
        this.restart.t+dt>=CONFIG.restart.outDelay &&
        ((this.restart.victim && recoverAfterFoul(this,dt)) || this.discipline.step(dt))) {
      this.updateHUD();
      return;
    }
    if(!this.drill && this.changes.step(dt)) {
      this.updateHUD();
      return;
    }
    if (this.state === 'play' || this.state === 'restart') {
      if (this.drill ? this.drill.clock(dt) : this.fixture.advance(this,dt)) {
        this.endPeriod(this.fixture.intervalAfter(this.cup?.knockout,this.score,this.cup?.first));
        return;
      }
      // Владение для плашки статистики — по кадрам живой игры, как в sim.js
      if (this.possession) {
        this._possFrames[this.teams.indexOf(this.possession)]++;
      }
    }

    // До свистка никто не выбегает из своей половины. И человек,
    // и компьютер открывают оба тайма одним коротким пасом.
    if (this.state === 'kickoff') {
      const mine=this.teams[this.kickoffTeam]===this.humanTeam;
      this.framePair(this.stateTimer);
      this.controlledMarker.visible=false;
      if (mine) this._showKickoffHint();
      if (mine ? this._actionPressed() : this.stateTimer>M.kickoffDelay) this.beginIntroKickoff();
      else {
        this.standAtCentre(dt,this.stateTimer);
        this.updateHUD();
        return;
      }
    }

    if (this.state === 'play') {
      const frame=this.ball.frameImpact;
      if(frame && frame!==this.lastFrameHit) {
        this.lastFrameHit=frame;
        const shot=this.fixture.current;
        if(shot) {
          this.keepMoment(frame.kind==='post'?'post':'bar',3,shot.name,this.teams[shot.team]);
          stir(this.teams[shot.team],'post');
          if(!this.watching) this.haptics.pulse('post');
        }
      }
      this.checkOutOfPlay();
      if (this.state === 'goalpause') return; // первый шаг реакции со следующего такта
    }
    if (this.state === 'restart' && this.restart) this.updateRestart(dt);

    if (this.state === 'fulltime' || this.state === 'kickoff' || this.state === 'intro') {
      for (const p of this._all) if (!p.duel) p.aiUpdate(dt, { x: 0, z: 0 });
      if (this.airDuel) advanceDuel(this,dt);
      this.officials.update(dt, this._centerBall, this.teams);
      this.updateHUD();
      return;
    }
    const aiBall = this.ball;
    if (this.state === 'play') {
      // Фиксируем адресата на первом шаге после отпускания. Выбор
      // не зависит от частоты отрисовки белой стрелки и радара.
      const order=this.input.releasedCross;
      if(order && !order.from && this.controlled) {
        order.from=this.controlled;
        order.mate=this.passPreview()?.mate;
      }
      this.opening += dt;
      this.updateToucher(dt);
      this.readButtons(dt);
      if (this.advantage) this.updateAdvantage(dt);
    }
    for (const p of this._all) {
      p.touchCd=Math.max(0,p.touchCd-dt);
      if (!p.isToucher) {
        p.keptTouch=false;
        p.controlling=false;
        p.hasBall=false;
      }
    }
    this.validateControlledApproach();

    for (const team of this.teams) team.update(dt, aiBall);

    this.updateSwitching();
    // Приказ вратарю читаем ДО обхода игроков: goalkeeper.js увидит его в
    // этом же кадре, а не в следующем
    if (this.state === 'play') {
      this.updateKeeperOrder();
      if(request)requestSupport(this,request);
      invitePass(this);
    }
    prepareDuel(this,dt);

    for (const team of this.teams) {
      for (const p of team.players) {
        if(p.duel)continue;
        // Замыкание в одно касание: замах играет, мяч подлетает и
        // перенаправляется в момент контакта (до движения игрока)
        if (p.aerialStrike && this.state === 'play') p.updateAerialStrike(dt, this.ball);
        if (p.fall) p.aiUpdate(dt,{x:0,z:0});
        else if (this.restart?.direct) this.updateFreePlayer(p,dt);
        else if (this.restart && p === this.restart.taker) this.updateTaker(p, dt);
        else if (p.isKeeper && p.ai && p.ai.holding) this.updateKeeperHold(p, dt);
        else if (p === this.controlled && this.state === 'play') p.update(dt, this.input, this.ball);
        else if (p.isKeeper && this.state === 'restart') p.aiUpdate(dt, {x:0,z:0});
        else if (p.isKeeper) updateKeeper(p, dt, aiBall);
        else updateFieldPlayer(p, dt, aiBall);
      }
    }

    this.feelKick();

    // На паузе, в заставке и в повторе сюда не попадаем. После аута и
    // гола перестановка фигур не должна обнулять нагрузку всего матча.
    if (this.state === 'play' || this.state === 'restart') {
      for (const p of this._all) {
        if (!p.isKeeper) p.fitness.step(dt, this.state === 'play' ? Math.hypot(p.vel.x, p.vel.z) : 0, p.sprintBoost);
      }
      for (const t of this.teams) settle(t,dt);
    }

    // Установленный мяч стандарта не сдвигают ни физика, ни чужие касания.
    // В замахе вбрасывания мяч живёт в руках над головой исполнителя.
    // В фазе follow мяч уже выпущен и летит — его ведёт обычная физика
    if (this.state === 'restart' && this.restart &&
        this.restart.phase !== 'dead' && this.restart.phase !== 'follow') {
      const r = this.restart;
      if (r.phase === 'throw' && r.pending) {
        // МЯЧ ЖИВЁТ В КИСТЯХ, А НЕ В ТОЧКЕ НАД ГОЛОВОЙ (правка 28.07.2026).
        // Раньше он на всё время замаха прикалывался к постоянной высоте
        // releaseY = 1.85 в 0.25 м перед корпусом. А кисти в клипе ходят: замер
        // по риггу дал 0.90 м внизу за спиной (0.5 с), 2.07 м над головой
        // (1.22 с) и вынос на 1.57 м вперёд к 1.66 с. То есть мяч ВИСЕЛ, а руки
        // летали вокруг него — ровно «мяч не синхронно улетает с броском руки».
        // Теперь он едет с кистями, и выпуск получается сам собой.
        const T = CONFIG.restart.throwIn;
        const h = r.taker.handsWorldPoint(_ballHands);
        if (h) {
          this.ball.mesh.position.set(
            h.x + r.pending.dir.x * T.handAhead,
            h.y + T.handLift,
            h.z + r.pending.dir.z * T.handAhead,
          );
        } else {
          const tp = r.taker.group.position;
          this.ball.mesh.position.set(
            tp.x + r.pending.dir.x * 0.25, T.releaseY, tp.z + r.pending.dir.z * 0.25);
        }
      } else {
        this.ball.mesh.position.set(r.x, CONFIG.ball.radius, r.z);
      }
      this.ball.vel.set(0, 0, 0);
    }

    // Звезда следует за управляемым
    if (this.state==='play') {
      const jumper=this.controlled?.duel;
      const contact=advanceDuel(this,dt);
      if(contact) {
        shoulderSound(contact.power,contact.position);
        if(jumper) this.haptics.pulse('shoulder',contact.power);
      }
      // У человека и первого защитника один момент контакта. До него
      // известна скорость сближения, после него разводим оставшиеся пары.
      const presser=this.toucher && this.otherTeam(this.toucher.team).chaser;
      for(const p of this._all) if(p.challenge || p===presser) {
        const mine=this.controlled && (p===this.controlled || this.toucher===this.controlled);
        const hit=meetChallenge(this,p);
        if(hit) {
          shoulderSound(hit.power,hit.position);
          if(mine) this.haptics.pulse('shoulder',hit.power);
        }
      }
      if(this.state==='play') separateBodies(this._all,closeQuarters);
    }
    if (this.controlled) {
      const cp = this.controlled.group.position;
      this.controlledMarker.position.x = cp.x;
      this.controlledMarker.position.z = cp.z;
    }

    // Бригада арбитров живёт своей жизнью — на паузах тоже (они не замирают,
    // пока мяч в сетке), но в повторе стоят: там кадром правит запись
    this.officials.update(dt, aiBall, this.teams);

    if (this.state === 'play') {
      setCrowdIntensity(attackHeat(this)*roar(this.shotBy?.team || this.possession));
      // Только удар в створ. Снятый навес и отбой кулаком тоже дают
      // parry, но не являются сейвами. При добивании трибуна ахает один раз.
      for (let i=0; i<2; i++) {
        const saves=this.stats.save[i];
        if (saves>this._savesHeard[i]) {
          const last=this.teams[i].keeper.gk?.last;
          const held=last?.outcome==='catch';
          const reach=Math.min(1,last?.rel ?? 0);
          this.keepMoment('save',1+reach+(held?0:.5),this.teams[i].keeper.name,this.teams[1-i]);
          stir(this.teams[i],'save');
          if (held && reach<CONFIG.audio.events.saveReach) crowdApplause(.28,'catch');
          else crowdGasp(.63+.37*reach,'save');
        }
        this._savesHeard[i]=saves;
      }
    }

    // Кольцевая запись для повтора: пишем позы уже ПОСЛЕ движения всех тел,
    // вместе с тем, чья была атака — по ней потом отматываем комбинацию.
    // Паузу после гола тоже пишем: мяч в сетке и первая реакция — часть эпизода.
    const kick = (this.shotBy || this.kickedBy) && this.ball.strikeAge === 0;
    const firstTouch = this.lastTouch?.steps?.receivedAt === this.replay.elapsed;
    this.replay.record(dt, this.teams.indexOf(this.possession), kick || firstTouch);

    this.updateHUD();
  }

  // Флаг только при участии отмеченного игрока. Отскок от штанги или
  // сейв не переводят линию. Следующий намеренный розыгрыш её обновляет.
  checkOffside(p) {
    if (this.state!=='play' || !flagged(this.offside,p)) return false;
    const b=this.ball.mesh.position;
    const F=CONFIG.field;
    p.team.bump('offside');
    this.beginRestart('offside',this.otherTeam(p.team),
      Math.max(-F.length/2+1,Math.min(F.length/2-1,b.x)),
      Math.max(-F.width/2+1,Math.min(F.width/2-1,b.z)));
    this._placeBall(this.restart.x,this.restart.z);
    return true;
  }

  // Свой пас и удар отзываются в руках. Удар отмечает recordShot уже после
  // касания, поэтому решаем, когда обе команды сделали шаг.
  feelKick() {
    const p=this._kicked;
    this._kicked=null;
    if(p) {
      const [slow,fast]=CONFIG.haptics.shotSpeed;
      if(this.shotBy===p || this.restart?.direct)
        this.haptics.pulse('shot',.36+.64*Math.max(0,(this.ball.vel.length()-slow)/(fast-slow)));
      else this.haptics.pulse('pass');
    } else if(this.controlled && this.input.chargeLevel>1) this.haptics.pulse('over');
  }

  onDelivery(p, header = false) {
    if (this.advantage) {
      if (p.team!==this.advantage.team || flagged(this.offside,p)) return this.recallFoul();
      this.advantage=null; // Отдал следующий пас или пробил сам.
    }
    if (this.checkOffside(p)) return false;
    this.fixture.current = null;
    this.shotBy = null;
    // Возврат головой можно принять руками, обратный пас ногой и аут нельзя.
    this.kickedBy=header ? null : p;
    this.offside=takeSnapshot(p,this.ball.mesh.position.x,this.restart?.type);
    this.lastTouch=p;
    this._recordTouch(p);
    // Стик докручивает только свой удар. Мяч соперника и партнёра летит сам.
    this.ball.guided=p===this.controlled;
    if(this.ball.guided) this._kicked=p;
    return true;
  }

  _recordTouch(p) {
    for (const team of this.teams) team.finishPass(p);
    if (this.possession !== p.team && !p.isKeeper) p.team.bump('won');
    this.possession = p.team;
    this._possT = 0;
    this._possClaim = null;
    const log=this.touchLog;
    if (!log.length || log[log.length-1].p!==p) {
      log.push({p,t:this.clock,at:this.replay.elapsed});
      if(log.length>12) log.shift();
    }
  }

  contact(p) {
    // Право сыграть определяется до движения, событие касания — при
    // фактической игре мячом. Пробегающий под навесом автором не становится.
    if (this.advantage && (p.team!==this.advantage.team || flagged(this.offside,p)))
      return this.recallFoul();
    if (this.checkOffside(p)) return false;
    this.offside = null;
    this.kickedBy = null;
    this.shotBy = null;
    this.lastTouch = p;
    this._recordTouch(p);
    return true;
  }

  // Мяч выигран у соперника ногой, стоя или в подкате.
  steal(p) {
    p.team.bump('steal');
    stir(p.team,'tackle');
  }

  updateToucher(dt = 0) {
    const P = CONFIG.player, bp = this.ball.mesh.position;
    const holder = this.toucher;
    const fastShot = this.shotBy && Math.hypot(this.ball.vel.x, this.ball.vel.z) >= P.block.speed;
    const low = !fastShot && bp.y < CONFIG.ball.radius * 2.2;
    let best = null, bestD = Infinity;
    // Партнёр за спиной не забирает мяч у ведомого посреди финта и пока тот
    // выходит из него: на развороте мяч катится прямо в набегающего.
    const own = this.controlled;
    const mine = own && (own.feint || own.feintCd>0) && this.lastTouch===own &&
      distToBall(own,this.ball)<P.controlKeepRadius ? own.team : null;
    for (const p of this._all) {
      if (p.isKeeper && p.ai?.holding) { best = p; break; }
      if (mine===p.team && p!==own) continue;
      if (!low || p.kickCooldown>0 || p.downT>0 || p.tackleT>0 || p.diveT>0 ||
          p.slideRecover || p.ai?.feint || p.aerialStrike || p.duel || p.jumpT>0) continue;
      const d = distToBall(p,this.ball);
      const reach = p.keptTouch ? P.controlKeepRadius : reachFor(p,this.ball);
      if (d>=reach) continue;
      if (holder?.keptTouch && holder.team!==p.team && holder.kickCooldown<=0 &&
          holder.downT<=0 && holder.tackleT<=0) {
        const a=holder.group.position, q=p.group.position;
        const back=(bp.x-a.x)*(q.x-a.x)+(bp.z-a.z)*(q.z-a.z);
        if (back<-.06 && Math.hypot(bp.x-a.x,bp.z-a.z)<P.stickyRadius) continue;
      }
      // При равном шансе контролирующий мяч успевает первым.
      const cost=d-(p===holder && p.keptTouch ? P.ground.shield : 0);
      if (cost<bestD) { bestD=cost; best=p; }
    }
    this.toucher = best;
    for (const p of this._all) p.isToucher = p === best;
    if (!best || best.team === this.possession) {
      this._possT = 0;
      this._possClaim = null;
    } else {
      if (this._possClaim!==best.team) {
        this._possClaim=best.team;
        this._possT=0;
      }
      this._possT+=dt;
      const slow=Math.hypot(this.ball.vel.x,this.ball.vel.z)<CONFIG.ai.possessionSlow;
      if (slow || best.keptTouch || best.ai?.holding || this._possT>=CONFIG.ai.possessionHold) {
        this.possession=best.team;
        this._possT=0;
        this._possClaim=null;
      }
    }
    if (best?.ai?.holding && best !== holder) this.contact(best);
    if (best && best.team!==this.humanTeam && holder===this.controlled &&
        this.controlled?.downT<=0) this.switchCd=Math.max(this.switchCd,CONFIG.ai.switch.duelTime);
  }

  // Соперник, задевший мяч на такт-другой, его ещё не отнял.
  get ballOurs() { return this._lost<=CONFIG.player.button.grace; }

  readButtons(dt) {
    const team=this.controlled?.team || this.humanTeam;
    const foe=!!this.toucher && this.toucher.team!==team;
    this._lost=this.possession===team && !foe ? 0 : this._lost+dt;
    this.input.settle(this.ballOurs ? 'attack' : foe ? 'defend' : null,
      foe && this._lost>CONFIG.player.button.lost);
  }

  findScorer(scorerIdx) {
    const team = this.teams[scorerIdx];
    for (let i = this.touchLog.length - 1; i >= 0; i--) {
      const p = this.touchLog[i].p;
      // Исполнитель штрафного уже бежит к своим воротам. Касание
      // чужой перчатки могло снять shotBy, но автор удара тот же.
      if (p.team===team && (!p.isKeeper || p===this.shotBy || p.gk?.returning)) return p;
    }
    let best = null;
    let bestD = Infinity;
    const bp = this.ball.mesh.position;
    for (const p of team.players) {
      if (p.isKeeper) continue;
      const d = distToBall(p, this.ball) + Math.abs(p.group.position.x - bp.x) * 0.1;
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  // Предварительный и окончательный выбор пользуются одной ТВ-проекцией.
  // Во время своего паса первым остаётся адресат, даже при жесте в сторону.
  switchTarget(request) {
    const team=this.humanTeam,p=this.controlled;
    if(!request || !team || !p || p.isToucher || p.hasBall || this.toucher===p) return null;
    if(this.state!=='play' && this.state!=='restart') return null;
    if(this.state==='restart' && this.restart?.team===team && this.restart.type!=='goalkick') return null;
    if(this.toucher?.team===team) return this.toucher.isKeeper ? null : this.toucher;
    if(!this.toucher && team.receiver && !team.receiver.isKeeper && team.receiveTimer>0) {
      if(team.receiver!==p) return team.receiver;
      if(request!==true) return null;
    }
    if(request===true) return this.nearestFieldPlayer(team,p);
    if(this.state!=='play' || p.isKeeper) return null;
    return directedSwitch(team.fieldPlayers,p,request,this.switchView);
  }

  // Переключение управляемого игрока: Q/LB — вручную (ближний к мячу),
  // авто — партнёр принял мяч, или мяч свободен/у соперника, а сосед
  // ощутимо ближе текущего (с кулдауном против дёрганья)
  updateSwitching() {
    if (!this.humanTeam) { this.input.consumeSwitch(); return; }
    const SW = CONFIG.ai.switch;
    const team = this.humanTeam;

    // Свой стандарт: курсор прибит к исполнителю до розыгрыша
    if (this.state === 'restart' && this.restart &&
        this.restart.team === team && this.restart.type !== 'goalkick') {
      this.input.consumeSwitch();
      return;
    }
    // После самостоятельного выхода ногами вратарь остаётся управляемым
    // до передачи или потери. Чужой удар снова встречает вратарская логика.
    const gk=this.controlled;
    if(gk?.atFeet && (this.state!=='play' || this.lastTouch!==gk ||
       (this.toucher && this.toucher!==gk) || this.kickedBy===gk ||
       distToBall(gk,this.ball)>CONFIG.player.controlKeepRadius+1.1)) {
      this.setControlled(team.receiver || this.nearestFieldPlayer(team),.24);
    }
    const manual = this.input.consumeSwitch();
    if(this.state==='play' && this.controlled?.fall) {
      const mate=this.toucher?.team===team && !this.toucher.isKeeper ? this.toucher :
        this.nearestFieldPlayer(team,this.controlled);
      if(mate)this.setControlled(mate,SW.handoffCd);
      return;
    }

    if(manual) {
      const target=this.switchTarget(manual);
      if(target) this.setControlled(target,SW.manualHold);
      return;
    }
    // Первое реальное касание своего важнее задержки автоматической смены.
    if (this.toucher?.team===team && !this.toucher.isKeeper && this.toucher!==this.controlled) {
      this.setControlled(this.toucher,.28);
      return;
    }
    if (this.switchCd > 0 || this.controlled?.duel?.action==='down') return;
    // До прыжка передаём управление тому, кто успевает вступить
    // в борьбу. Ручной выбор и подготавливаемую смену не перебиваем.
    if (this.airDuel && !this.airDuel.done) {
      const q=this.airDuel.pair.find(q=>q.p.team===team);
      if(q && q.p!==this.controlled && !this.input.switchPreview)
        this.setControlled(q.p,SW.handoffCd);
      return;
    }

    // ---- ПЕРЕДАЧА КУРСОРА АДРЕСАТУ: ЗАРАНЕЕ, А НЕ ПО КАСАНИЮ ----
    // (правило с 29.07.2026, фидбек Олега «игроки не всегда успевают
    // переключиться, когда на них резко пас или навес идёт»).
    //
    // Пока мяч летит, курсор вёл адресат-AI, а человек получал управление
    // только когда партнёр УЖЕ коснулся мяча (ветка ниже). Замер стенда
    // switch-rig: пас в ноги на 12 м — курсор переходил на 0.97 с при встрече
    // с мячом на 0.97 с, то есть ЗАПАС 0.00 с; на 22 м — курсор на 1.48 при
    // встрече на 1.47, то есть −0.02 с, управление приходило уже ПОСЛЕ мяча.
    // На таком запасе человек физически не успевает ничего: зрительная реакция
    // сама по себе 0.20–0.25 с (то же число заложено вратарю).
    //
    // Но и переключать в момент паса нельзя — на этом обжигались 22.07:
    // адресат, ставший controlled сразу, терял автоприём и убегал от мяча.
    // Поэтому курсор передаётся ЗА handoff секунд до встречи: большую часть
    // полёта мяч ведёт AI (он и бежит на приём), а последние полсекунды с
    // лишним человек уже правит сам и успевает решить — принять, отпустить
    // под удар или сыграть в касание.
    if (team.receiver && !team.receiver.isKeeper && team.receiveTimer > 0 && !this.toucher &&
        Math.hypot(this.ball.vel.x, this.ball.vel.z) > 2) {
      const lead = this.receiverLead(team.receiver);
      if (lead == null || lead > SW.handoff) return;
      if (team.receiver !== this.controlled) {
        this.setControlled(team.receiver, SW.handoffCd);
      }
      return;
    }

    // Не смещаем начало жеста до отпускания, если нет своего приёма.
    if(this.input.switchPreview) return;
    // Партнёр взял мяч — управление к нему (как после паса в PES)
    if (!this.toucher || this.toucher.team !== team) {
      const player=this.controlled;
      const cur=player ? chaseCost(player,this.ball) : Infinity;
      const near=this.nearestFieldPlayer(team,player);
      if (!near) return;
      const nd=chaseCost(near,this.ball);
      // Не уводим управление из единоборства, пока можно доиграть его самому.
      if (Number.isFinite(cur) && distToBall(player,this.ball)<SW.duelRange &&
          (this.toucher || this.ball.vel.length()<SW.duelSpeed)) return;
      if (nd<cur*SW.advantage && cur-nd>SW.gain) this.setControlled(near);
    }
  }

  receiverLead(mate) {
    if (!mate) return null;
    const bp = this.ball.mesh.position;
    const mp = mate.group.position;
    const dx = mp.x - bp.x;
    const dz = mp.z - bp.z;
    const d = Math.hypot(dx, dz);
    const vx = this.ball.vel.x;
    const vz = this.ball.vel.z;
    const v = Math.hypot(vx, vz);
    if (v < 0.5 || d < 0.01) return 0;
    // Мяч должен ЛЕТЕТЬ НА адресата, а не мимо: иначе «время до встречи»
    // посчиталось бы и для мяча, уходящего в другую сторону
    if ((dx * vx + dz * vz) / (d * v) < 0.3) return null;
    const air = bp.y > 0.5 || this.ball.vel.y > 0.5;
    const t = air ? d / v : passTime(d, v);
    return Number.isFinite(t) ? t : null;
  }

  // Пас-ассист человека: адресат — партнёр в конусе взгляда; направление
  // доворачивается с упреждением на его бег, партнёр бросается встречать.
  // Уровень помощи (слайдер 10–30%, как у ударов): шире конус поиска и
  // подтяжка силы полоски к дистанции адресата. aimDir — направление
  // намерения (стик в момент паса), по умолчанию взгляд игрока.
  // Белый указатель пользуется тем же расчётом, что и передача при отпускании.
  // Он не назначает получателя и не меняет ни тактику, ни статистику.
  passTarget() {
    return this.passPreview()?.mate ?? null;
  }

  passPreview() {
    const p = this.controlled;
    if (this.state !== 'play' || !p || (p.isKeeper && !p.atFeet) || p.kickCooldown > 0) return null;
    const input = this.input;
    const cross=input.crossPreview;
    // После длинного толчка на рывке мяч на миг свободен. Указатель
    // не должен гаснуть, пока подающий ещё догоняет собственный мяч.
    if(p!==this.toucher && !(cross && !this.toucher && p.ownEpisodeT>0 && this.lastTouch===p))return null;
    if(cross) {
      const C=CONFIG.cross;
      const type=cross.taps===1 ? C.high : cross.taps===2 ? C.mid : C.low;
      return p.crossPlan(type,cross.charge,cross.aim,this.ball,cross).pass;
    }
    const type = input.pass.held ? 'pass' : 'through';
    const key = input[type];
    if (!key.held || key.defending || key.t < CONFIG.camera.glass.previewAfter) return null;
    const charge = Math.max(.15, key.charge01);
    const kind = type === 'through' && (key.mod || input.comboHeld) ? 'lob' : type;
    const { powerMin, powerMax } = CONFIG.player[type];
    const power = powerMin + (powerMax - powerMin)*charge;
    return this.resolvePass(p, kind, power, key.aim, {charge})?.pass ?? null;
  }

  resolvePass(player, type, power, aimDir = null, opts = {}) {
    const HP = CONFIG.ai.humanPass;
    const AS = HP.assist;
    const team = player.team;
    if (!team) return null;

    // ПАС В ЗОНУ (W и Q+W) идёт своим решателем: мяч летит не в игрока, а в
    // ТОЧКУ, куда игрок добежит. Разделение каноничное — в PES это ⨯ против △.
    if (!aimDir && this.state==='play')aimDir=supportAim(player,type);
    if (type === 'through' || type === 'lob') {
      const sp = solveSpacePass(player, {
        aim: aimDir ? { x: aimDir.x, z: aimDir.z } : null,
        charge: opts.charge != null ? opts.charge : 0.6,
        lob: type === 'lob',
        level: AS.level,
      });
      if (sp) {
        return {
          pass: { ...sp, kind:type, space:true },
          dir: new THREE.Vector3(sp.dir.x, 0, sp.dir.z),
          power: sp.power,
          lift: sp.lift,
          space: true,
          target: sp.target,
        };
      }
      // Под стик ничего разумного не нашлось — мяч летит СТРОГО как нарисован.
      // Это и есть обещанная свобода: помощь выбирает точку в секторе, который
      // человек указал, а не подменяет его решение
      if (type === 'lob') return null;
    }

    const pass = feetPass(team, player, this.ball, aimDir, power, opts.charge ?? .3);
    if (!pass) return null;
    return {pass, dir:new THREE.Vector3(pass.dir.x,0,pass.dir.z),power:pass.power};
  }

  // ===== Стандарты: ауты, угловые, удары от ворот (Фаза 2, 21.07.2026) =====

  // Мяч полностью пересёк линию (весь мяч за линией, как в правилах).
  // Голы сюда не попадают: goal.js ловит их раньше и ставит goalpause.
  checkOutOfPlay() {
    const F = CONFIG.field;
    const R = CONFIG.restart;
    const bp = this.ball.mesh.position;
    const rr = CONFIG.ball.radius;
    if (this.ball.goalScored) return;
    // Мяч в руках вратаря МЁРТВ для арбитража линий: кисти в падении заносят
    // его за лицевую (сейв у линии), и без этого гейта тут же свистели
    // угловой/«гол» из ничего (фидбек Олега 22.07: «вместо гола угловой»)
    for (const t of this.teams) {
      if (t.keeper.ai && t.keeper.ai.holding) return;
    }
    const halfL = F.length / 2;
    const halfW = F.width / 2;
    if (this.advantage && !this.ball.inGoalNet &&
        (Math.abs(bp.z)>halfW+rr || Math.abs(bp.x)>halfL+rr)) return this.recallFoul();
    const lastTeam = this.lastTouch ? this.lastTouch.team : this.possession;

    if (Math.abs(bp.z) > halfW + rr) {
      // Боковая линия — вбрасывание команды, которая мяча НЕ касалась
      const sz = Math.sign(bp.z);
      const x = Math.max(-halfL + 1, Math.min(halfL - 1, bp.x));
      this.beginRestart('throwin', this.otherTeam(lastTeam), x, sz * (halfW - R.lineInset));
    } else if (Math.abs(bp.x) > halfL + rr) {
      // Мяч фактически В СЕТКЕ (за линией, между штангами, ниже перекладины) —
      // это ГОЛ, даже если непрерывная проверка пересечения его проглядела
      // (рикошет от штанги/сутолока с вратарём на последней итерации кадра).
      // Страховка от «мяч в воротах, а свистят угловой» (фидбек Олега 22.07).
      //
      // НО ТОЛЬКО ЕСЛИ МЯЧ ВОШЁЛ ЧЕРЕЗ ПРОЁМ (правило с 28.07.2026). Раньше
      // проверялось лишь «мяч сейчас в коробке ворот», и этого мало: коробка
      // шире створа (боковая сетка на 3.90, чистый проём — до 3.50 по центру
      // мяча) и на полметра длиннее задней сетки. Замер: 0.6 % случайных ударов
      // засчитывались голом, пройдя СНАРУЖИ штанги, а мяч, положенный за заднюю
      // сетку, объявлялся голом на месте. Метку ставит goal.js в момент
      // пересечения плоскости линии — она и есть ответ «через створ или мимо».
      const G = CONFIG.goal;
      const sx = Math.sign(bp.x);
      // Предел по глубине — задняя сетка ПЛЮС её ход: мяч честно продавливает
      // полотно (замер: пушка 38 м/с уносит его на 0.59 м за плоскость сетки),
      // и жёсткая граница по backX отняла бы у такого мяча гол.
      if (this.ball.inGoalNet === sx &&
          Math.abs(bp.z) + rr <= G.width / 2 + 1e-6 &&
          bp.y + rr <= G.height + 1e-6 &&
          Math.abs(bp.x) <= halfL + G.depth + G.net.physicalMaxStretch) {
        this.ball.goalScored = true;
        this.onGoal();
        return;
      }
      // Лицевая линия: от обороняющихся — угловой, от атакующих — от ворот
      const sz = Math.sign(bp.z || 1);
      const defTeam = this.teams.find((t) => Math.sign(t.ownGoalX) === sx);
      if (lastTeam === defTeam) {
        this.beginRestart('corner', this.otherTeam(defTeam),
          sx * (halfL - R.lineInset), sz * (halfW - R.lineInset));
      } else {
        this.beginRestart('goalkick', defTeam,
          sx * (halfL - R.goalKick.x), sz * R.goalKick.z);
      }
    }
  }

  nearestToPoint(players, x, z) {
    let best = null;
    let bestD = Infinity;
    for (const p of players) {
      const pp = p.group.position;
      const d = Math.hypot(pp.x - x, pp.z - z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // Назначить стандарт: мяч мёртв, владение снято, исполнитель идёт к точке.
  // Свой аут/угловой человек исполняет сам (курсор на исполнителе), удар
  // от ворот всегда бьёт AI-кипер — как в старых футсимах.
  foul(player, victim, hit) {
    if (this.state !== 'play') return;
    const { x, z } = victim.group.position;
    const call = sanction(victim.team.side, x, z);
    player.team.bump('foul');
    if(player===this.controlled || victim===this.controlled) this.haptics.pulse('foul');
    const booking=hit && this.book.note(this,player,victim,hit);
    // Ответный фол до приёма возвращает первый штрафной.
    if (this.advantage && this.advantage.team!==victim.team) return this.recallFoul();
    const chance=call.type==='free' && (!booking || booking.kind==='yellow') && playOn(this,victim);
    if (chance) {
      this.advantage=chance==='pass' ? {team:victim.team,x:call.x,z:call.z,age:0,hold:0,victim,offender:player} : null;
      this.officials.signal('advantage',victim.team.side,x,z);
      return;
    }
    if (call.type === 'penalty') victim.team.bump('penalty');
    this.beginRestart(call.type,victim.team,call.x,call.z);
    this.restart.victim=victim;
    this.restart.offender=player;
    releaseAtWhistle(this.ball,victim);
  }

  // Заявка и нумерация поз повтора не меняются. Тренер, арбитраж
  // владения, стандарты и радар используют только оставшихся на поле.
  dismiss(p) {
    const t=p.team;
    p.group.visible=false;
    p.sentAt=this.replay.elapsed;
    t.players=t.roster.filter(q=>!q.sentOff);
    t.bench.prune();
    this._all=this.roster.filter(q=>!q.sentOff);
    rebuildTeam(t);
    for(const side of this.teams) {
      side._coachTimer=0;
      side.marks.clear();
      side.chaser=side.coverer=side.supporter=side.trap=null;
    }
    const badge=t===this.teams[0]?this.hud.home:this.hud.away;
    badge.dataset.out=String(t.roster.length-t.players.length);
    if(p===this.controlled) this.setControlled(this.nearestFieldPlayer(t),0);
    if(t.players.length<CONFIG.match.discipline.minimum) this.fixture.abandoned=true;
  }

  // Что задумал соперник. Титр тот же, что у аута и углового, поэтому
  // ждёт, пока место освободится и мяч снова в игре. Зрителю не нужен.
  announce(text) {
    if (this.humanTeam && !this.watching) this._note = text;
  }

  settleCards() {
    while(this.book.pending.length) {
      const {player}=this.book.issue(this);
      if(player.sentOff) this.dismiss(player);
    }
  }

  recallFoul() {
    const {team,x,z,victim,offender}=this.advantage;
    this.beginRestart('free',team,x,z);
    this.restart.victim=victim;
    this.restart.offender=offender;
    if(victim?.fall)releaseAtWhistle(this.ball,victim);
    else this._placeBall(x,z);
    return false;
  }

  updateAdvantage(dt) {
    const a=this.advantage, A=CONFIG.match.advantage, p=this.toucher;
    a.age+=dt;
    // Близость к катящемуся мячу сама по себе не доказывает владение.
    if (p && p.team!==a.team && (p.keptTouch || this.possession===p.team)) return this.recallFoul();
    a.hold=p && p.team===a.team && (p.keptTouch || p.controlling) ? a.hold+dt : 0;
    if (a.hold>=A.secured) this.advantage=null;
    else if (a.age>=A.wait) this.recallFoul();
  }

  beginRestart(type, team, x, z) {
    clearDuel(this);
    this.fixture.current = this.advantage = null;
    if (type==='goalkick') {
      const miss=missStrength(this);
      if (miss>0) crowdGasp(.46+.54*miss,'miss');
      if (miss>CONFIG.signals.missMin && this.shotBy && !this.shotBy.isKeeper) {
        this.shotBy.gesture={kind:'regret',start:this.replay.elapsed,
          side:this.ball.mesh.position.z>0 ? 1 : -1, strength:miss};
      }
    }
    this.officials.signal(type,team.side,x,z);
    setCrowdIntensity(restartHeat(type,x,team.side));
    this.offside=null;
    this.kickedBy=null;
    this.shotBy=null;
    this._possT=0;
    this._possClaim=null;
    this.state = 'restart';
    this.stateTimer = 0;
    this.stoppage += CONFIG.match.stoppage.restart; // пауза стандарта — в добавку
    const direct = type === 'free' || type === 'penalty';
    playWhistle(direct ? 'foul' : type==='offside' ? 'offside' : 'out');
    const taker = specialist(team,type,x,z) ?? (type === 'goalkick' ? team.keeper
      : type === 'penalty' ? team.kickPair[0] : this.nearestToPoint(team.fieldPlayers,x,z));
    this.input.turn?.reset();
    this.restart = { type, team, x, z, taker, phase: 'dead', t: 0, direct };
    this._releaseKeeperHolds();
    this._penaltyFlight = 0;

    this.toucher = null;
    for (const p of this._all) {
      p.isToucher=false;
      p.challenge=null;
      p.aerialStrike=null;
      p.pendingStrike=null;
      p.feint = null;
      p.slideFinish = null;
      p.guarding = false;
      if (p.ai) {
        p.ai.feint = null;
        p.ai.onBall = p.ai.jockey = false;
      }
      p.keptTouch=false;
      p.ownEpisodeT=0;
      p.cancelBallApproach();
    }
    this.possession = team; // тренеры строятся: одни в атаку, другие в оборону
    for (const t of this.teams) {
      t.angles.clear();
      t.shortRunner=null;
      t._passWait=null;
      t.receiver = null;
      t.receiveSpace = false;
      t.receiveTarget = null;
      t.runner = null;
      t.runnerTarget = null;
      t.overlapper = null;
      t.overlapTarget = null;
      t.thirdMan = null;
      t.thirdManTarget = null;
      t.request = t.link = t._thirdArm = t.lastDiagonal = null;
      t.decoy = null;
      t.decoyTarget = null;
      t.crossAir = 0;
      t.boxRuns.clear();
      t.airGuards.clear();
      t.airGuardT = 0;
      t._setPieceT = 0;
    }

    // РОЗЫГРЫШ УГЛОВОГО ПО СХЕМЕ (31.07.2026). Схема выбирается ЗДЕСЬ, а не в
    // момент удара: тела обязаны занять точки, пока мяч мёртв, — именно эта
    // пауза и делает угловой похожим на угловой, а не на «навес откуда-то».
    // Схему помним в самом стандарте: подающий возьмёт из неё адрес, чтобы
    // мяч летел туда, куда команда встала, а не в самую свободную точку
    if (type === 'corner') {
      const routine = pickCornerRoutine(team.style.tactics?.nearPost);
      this.restart.routine = routine;
      team.armCornerAttack(this.restart, routine);
      this.otherTeam(team).armCornerDefend(this.restart);
    }
    if (this.controlled) {
      this.controlled.pendingStrike = null;
      this.controlled.strikeContactLock = false;
      this.controlled.cancelBallApproach();
    }
    if (team === this.humanTeam && type !== 'goalkick') this.setControlled(taker, 1.0);

    const label = { throwin:'АУТ', corner:'УГЛОВОЙ', goalkick:'ОТ ВОРОТ',
      offside:'ВНЕ ИГРЫ', free:'ШТРАФНОЙ', penalty:'ПЕНАЛЬТИ' };
    this.hud.flash.textContent = label[type];
    this.hud.flash.classList.add('show');
    this.flashTimer = CONFIG.restart.flashTime;
  }

  // Точка, где стоит исполнитель: чуть снаружи от мяча
  _restartStand(r) {
    if (r.type === 'throwin') {
      const sz = Math.sign(r.z || 1);
      return { x: r.x, z: r.z + sz * 0.9 };
    }
    if (r.type === 'corner') {
      return { x: r.x + Math.sign(r.x || 1) * 0.8, z: r.z + Math.sign(r.z || 1) * 0.8 };
    }
    return { x: r.x - r.team.side, z: r.z }; // удар от ворот: за мячом
  }

  // Куда исполнитель смотрит, пока ждёт (человек может довернуть стиком)
  _restartFaceTarget(r) {
    const F = CONFIG.field;
    if (r.direct) return {x:r.team.side*F.length/2, z:0};
    if (r.type === 'corner') return { x: r.team.side * (F.length / 2 - 11), z: 0 };
    if (r.type === 'goalkick' || r.type==='offside') return { x: 0, z: 0 };
    return { x: r.x + r.team.side * 12, z: r.z * 0.2 };
  }

  // Направление розыгрыша: стик человека, иначе разумный дефолт вперёд-внутрь
  _restartAim(r, aim) {
    const im = aim || this.input.move;
    const l = Math.hypot(im.x, im.z);
    if (r.team === this.humanTeam && l > 0.3) return { x: im.x / l, z: im.z / l };
    if (r.type === 'throwin') {
      const sz = Math.sign(r.z || 1);
      const d = Math.hypot(r.team.side * 0.8, 0.6);
      return { x: (r.team.side * 0.8) / d, z: (-sz * 0.6) / d };
    }
    const t = this._restartFaceTarget(r);
    const dx = t.x - r.x;
    const dz = t.z - r.z;
    const d2 = Math.hypot(dx, dz) || 1;
    return { x: dx / d2, z: dz / d2 };
  }

  // Установить мёртвый мяч на точку (сбрасывает и хвосты прошлой жизни мяча)
  _placeBall(x, z) {
    const b = this.ball;
    b.mesh.position.set(x, CONFIG.ball.radius, z);
    b.vel.set(0, 0, 0);
    b.spin = 0;
    b.afterTouch = 0;
    b.resetTurn();
    b.goalScored = false;
    b.inGoalNet = 0;
    b.cutFrame = false;
    b.netContact = null;
    if (b.mark) b.mark.visible = false;
  }

  // Исполнитель: дойти до точки, встать, смотреть в поле (или по стику)
  updateTaker(p, dt) {
    const r = this.restart;
    // Замах и follow-through вбрасывания: стоим, корпус по направлению броска
    if ((r.phase === 'throw' || r.phase === 'follow') && r.pending) {
      p.aiUpdate(dt, { x: 0, z: 0 },
        { face: Math.atan2(r.pending.dir.x, r.pending.dir.z) });
      return;
    }
    const stand = this._restartStand(r);
    const pos = p.group.position;
    const dx = stand.x - pos.x;
    const dz = stand.z - pos.z;
    const d = Math.hypot(dx, dz);
    let move = { x: 0, z: 0 };
    if (d > 0.25) {
      const k = Math.min(1, d / 2.5); // у точки — шагом, не юзом
      move = { x: (dx / d) * k, z: (dz / d) * k };
    }
    let face = null;
    if (d < 1.5) {
      const ft = this._restartFaceTarget(r);
      face = Math.atan2(ft.x - pos.x, ft.z - pos.z);
      const im = this.input.move;
      if (r.team === this.humanTeam && r.type !== 'goalkick' &&
          Math.hypot(im.x, im.z) > 0.3) {
        face = Math.atan2(im.x, im.z);
      }
    }
    p.aiUpdate(dt, move, { face, sprint: d > 2.5 }); // к точке — бегом, не прогулкой
  }

  // Жизнь стандарта: свисток → установка мяча → подход → исполнение.
  // Человек бьёт своими кнопками (та же полоска), AI — после короткой паузы
  // После свистка оставляем несколько кадров на падение. При склейке все
  // занимают места одновременно. С этого момента до касания у них нет права
  // преследовать мяч или сокращать дистанцию.
  updateFreePlayer(p,dt) {
    const r=this.restart;
    const a=p.group.position;
    const axis=r.axis;
    if(r.phase==='dead') {
      if(p.tackleT>0)p.updateTackle(dt,this.ball);
      if(p===r.offender && r.recovery && !p.fall && p.downT<=0 && p.tackleT<=0) {
        const t=r.recovery.t, other=r.victim.group.position;
        const target=t<1.45?other:this.officials.referee.body.group.position;
        const dx=a.x-other.x,dz=a.z-other.z,d=Math.hypot(dx,dz);
        const back=Math.max(0,Math.min(.21,(2.1-d)*.37))/Math.max(.2,d);
        // От упавшего уже отступаем. Учитываем тех, кто остался за спиной.
        const space=separation(p,this._all,CONFIG.ai.separationRadius,CONFIG.ai.separationPush,r.victim);
        p.aiUpdate(dt,{x:back*dx+space.x,z:back*dz+space.z},{face:Math.atan2(target.x-a.x,target.z-a.z),
          faceLock:true,appeal:t});
      } else p.aiUpdate(dt,{x:0,z:0},{face:Math.atan2(r.x-a.x,r.z-a.z)});
      return;
    }
    if (r.phase==='approach' && p===r.taker) {
      const left=runUpDistance(r.t);
      p.aiUpdate(dt,{x:axis.x,z:axis.z},{face:Math.atan2(axis.x,axis.z)});
      a.x=r.x-axis.x*left;
      a.z=r.z-axis.z*left;
      p.shadow.position.x=a.x;
      p.shadow.position.z=a.z;
      return;
    }
    const face=Math.atan2(r.x-a.x,r.z-a.z);
    p.aiUpdate(dt,{x:0,z:0},{face,spot:r});
  }

  updateFreeKick(r) {
    const K=CONFIG.restart.free;
    const foe=this.otherTeam(r.team);
    const human=r.team===this.humanTeam;
    const penalty=r.type==='penalty';
    const humanKeeper=penalty && foe===this.humanTeam;
    const input=this.input;
    if (r.phase==='dead') {
      if (r.t<CONFIG.restart.outDelay) return;
      this._placeBall(r.x,r.z);
      this.replay.stop();
      // Между свистком и установкой мяча можно заменить голкипера.
      if(r.type==='free' && r.taker.isKeeper && !r.taker.ability.traits.keeperKick){
        r.taker=specialist(r.team,r.type,r.x,r.z) || this.nearestToPoint(r.team.fieldPlayers,r.x,r.z);
        if(human)this.setControlled(r.taker);
      }
      r.axis=kickAxis(r);
      for (const [p,a] of positionsForKick(r,foe)) {
        p.reset(a.x,a.z,Math.atan2(r.x-a.x,r.z-a.z));
      }
      r.t=0;
      r.phase='ready';
      // Кнопки эпизода до свистка не должны сами исполнить стандарт.
      for(const action of [input.shot,input.through,input.pass]) action.cancel();
      input.cancelCross();
      input.consumeSwipe();
      if (r.series) return;
      if (human && input.touch?.enabled) this._setTempHint(penalty
        ? 'ПЕНАЛЬТИ · СТИК ↑ ↓ · ДЕРЖИ УДАР'
        : 'ШТРАФНОЙ · СТИК ↑ ↓ · УДАР ИЛИ ПАС');
      else if (human) this._setTempHint(penalty ? 'ПЕНАЛЬТИ · ↑ ↓ угол · УДАР (D) сила'
        : 'ШТРАФНОЙ · ↑ ↓ угол · УДАР (D) или ПАС (S)');
      else if (humanKeeper) this._setTempHint('ПЕНАЛЬТИ · держи ↑ или ↓ для броска вратаря');
      return;
    }
    if (r.phase==='approach') {
      if (r.t<K.runTime) return;
      const a=r.axis, p=r.taker, k=r.kick;
      p.group.position.set(r.x-a.x*K.contact,0,r.z-a.z*K.contact);
      p.vel.multiplyScalar(.46);
      p.lastKick={foot:p.kickFoot(this.ball),contact:'instep'};
      p.faceStrike(Math.atan2(k.dir.x,k.dir.z));
      if(k.cross) {
        p.doCross(k.cross,input,this.ball);
        this._finishRestart();
        return;
      }
      if (k.pass) {
        this.executeRestartPass(r,k.pass,k.charge,k.dir);
        return;
      }
      p.sendBall(this.ball,k.dir,k.power,k.lift,0,'kick',0,k.top);
      p.kickCooldown=CONFIG.player.kickCooldown;
      p.playStrike('setpiece');
      if (r.series) this.shotBy=p;
      else p.recordShot();
      this.ball.afterTouch=0;
      if (penalty) {
        foe.memory.penalty(k.dir,r.team.side);
        this._penaltyFlight=1.35;
        // Решение вратаря фиксируется до того, как он узнает траекторию.
        const dz=humanKeeper ? (r.series ? this.shootout.view.aim() : input.move.z) : r.guess;
        if (Math.abs(dz)>CONFIG.match.penalties.aimFloor) {
          const G=foe.ai.keeper;
          foe.keeper.startKeeperDive(0,Math.sign(dz),{
            dur:G.diveTime, speed:G.diveSpeed, recover:G.recover, lift:.23,
            liftIn:.21,face:Math.atan2(foe.side,0),
          });
        }
      }
      this._finishRestart();
      return;
    }

    let aim, charge;
    if (!human) {
      const P=CONFIG.match.penalties;
      const delay=r.series ? (humanKeeper ? P.humanPause : P.aiPause) : CONFIG.restart.aiDelay;
      if(r.t<delay) return;
      if (!penalty && !r.taker.isKeeper && (r.axis.dist>K.shotRange || Math.abs(r.axis.x)<K.angle ||
          matchRandom.next()>K.shootChance)) {
        this.executeAIRestart(r);
        return;
      }
      const roll=([lo,hi])=>lo+(hi-lo)*matchRandom.next();
      aim=(matchRandom.next()<.5?-1:1)*roll(K.aiAim);
      charge=roll(K.aiCharge);
      if(r.series && matchRandom.next()<P.center) aim=0;
    } else {
      const pass=input.pass.consume();
      const through=input.through.consume();
      const shot=input.shot.consume();
      const cross=input.consumeCross();
      const swipe=input.consumeSwipe();
      const tap=r.series ? this.shootout.view.take() : null;
      if (pass===null && through===null && shot===null && !swipe && !cross && !tap) return;
      charge = tap?.power ?? shot ?? pass ?? through ?? cross?.charge ?? swipe?.power ?? .5;
      const released = input.releasedAim(pass, through, shot);
      aim=r.series ? tap?.aim ?? penaltyAim(swipe?.dir || released || input.move)
        : swipe?.dir.z ?? released?.z ?? input.move.z;
      if(!penalty && shot===null && swipe?.kind!=='shot') {
        const dir=swipe?.dir || this._restartAim(r, released);
        r.kick=cross?.directional ? {cross,dir:cross.aim}
          : {pass:through!==null || cross || swipe?'through':'pass',charge,dir};
      }
    }
    r.phase='approach';
    r.t=0;
    r.kick??=aimKick(r,aim,charge);
    if (penalty && !humanKeeper) r.guess=foe.memory.guess(r.team.side);
  }

  updateRestart(dt) {
    const R = CONFIG.restart;
    const r = this.restart;
    r.t += dt;
    if (r.direct) {
      this.updateFreeKick(r);
      return;
    }

    // Замах вбрасывания: клип идёт, мяч в руках — выпуск ровно в кадре броска
    // (руки и мяч синхронны; не по таймеру, чтобы не зависеть от длины клипа)
    if (r.phase === 'throw') {
      const os = r.taker.oneShot;
      if (!os || os.time >= R.throwIn.releaseClip) this._releaseThrow(r);
      return;
    }

    // Follow-through: мяч уже улетел, даём броску дойти, затем гасим клип
    // (иначе играет хвост с шагами — «кидает невидимый мяч») и продолжаем игру
    if (r.phase === 'follow') {
      if (r.t >= R.throwIn.followTime) {
        r.taker.cancelOneShot(); // хвост клипа с шагами — «кидает невидимый мяч»
        this._finishRestart();
      }
      return;
    }

    // «Свисток»: мяч ещё докатывается за линией, потом встаёт на точку
    if (r.phase === 'dead') {
      if (r.t >= R.outDelay) {
        r.phase = 'walk';
        r.t = 0;
        this._placeBall(r.x, r.z);
        // ТВ-склейка: дальний исполнитель не бежит через полполя — после
        // монтажной паузы он уже в кадре у точки (камера панорамирует туда)
        const st = this._restartStand(r);
        const tp = r.taker.group.position;
        if (Math.hypot(st.x - tp.x, st.z - tp.z) > R.snapDist) {
          const ft = this._restartFaceTarget(r);
          r.taker.reset(st.x, st.z, Math.atan2(ft.x - st.x, ft.z - st.z));
        }
      }
      return;
    }

    const stand = this._restartStand(r);
    const tp = r.taker.group.position;
    const d = Math.hypot(stand.x - tp.x, stand.z - tp.z);
    if (r.phase === 'walk') {
      if (d < 1.0 || r.t > R.walkTimeout) {
        r.phase = 'ready';
        r.t = 0;
      } else return;
    }

    const humanTakes = r.team === this.humanTeam && r.type !== 'goalkick';
    if (!humanTakes) {
      if (r.t >= R.aiDelay) this.executeAIRestart(r);
      return;
    }

    // Человек: снимаем ВСЕ события кнопок (несъеденное событие после
    // розыгрыша выстрелило бы «ударом из ниоткуда») и исполняем нужное
    const pass = this.input.pass.consume();
    const through = this.input.through.consume();
    const cross = this.input.consumeCross();
    const shot = this.input.shot.consume();
    const swipe = this.input.consumeSwipe();
    const aim = this._restartAim(r, cross?.directional ? cross.aim : this.input.releasedAim(pass, through, shot));

    if (r.type==='offside') {
      if(cross?.directional) {
        r.taker.doCross(cross,this.input,this.ball);
        this._finishRestart();
      } else if (pass!==null || shot!==null || through!==null || cross || swipe)
        this.executeRestartPass(r, through !== null ? 'through' : 'pass',
          pass ?? through ?? shot ?? cross?.charge ?? .4, aim);
    } else if (r.type === 'corner') {
      if (cross) this.executeCorner(r, cross);
      else if (swipe) this.executeCornerSwipe(r, swipe);
      else if (pass !== null) this.executeRestartPass(r, 'pass', pass, aim);
      else if (through !== null) this.executeRestartPass(r, 'through', through, aim);
      else if (shot !== null) this.executeCorner(r, { charge: shot, taps: 3 }); // УДАР = прострел
    } else {
      // Аут: любая кнопка — бросок; ПАС с ассистом на ближнего, НА ХОД /
      // НАВЕС — сильнее и на ход, свайп — по нарисованному направлению
      if (pass !== null) this.executeThrowIn(r, 'pass', pass, aim);
      else if (through !== null) this.executeThrowIn(r, 'through', through, aim);
      else if (cross) this.executeThrowIn(r, 'through', cross.charge, aim);
      else if (shot !== null) this.executeThrowIn(r, 'pass', shot, aim);
      else if (swipe) this.executeThrowSwipe(r, swipe);
    }
  }

  _finishRestart() {
    if (this.restart?.direct) this._restoreHint();
    const r=this.restart;
    if(r?.type==='free' && r.taker.isKeeper) {
      returnFromKick(r.taker);
      if(this.controlled===r.taker)this.setControlled(r.team.receiver || this.nearestFieldPlayer(r.team),.24);
    }
    this.restart = null;
    this.state = 'play';
  }

  // Замах вбрасывания: клип стартует СРАЗУ, мяч уходит из рук в кадре броска
  // (releaseClip) — updateRestart следит за временем клипа (фидбек Олега)
  _scheduleThrow(r, dir, power) {
    const R = CONFIG.restart.throwIn;
    // Даже при нажатии одной стрелки вдоль бровки мяч должен пересечь линию.
    // Используем одно направление для выпуска, кистей и поворота корпуса.
    const inward = -Math.sign(r.z);
    const dl = Math.hypot(dir.x, dir.z) || 1;
    const z = Math.max(R.intoField, inward * dir.z / dl);
    const x = Math.sign(dir.x) * Math.sqrt(Math.max(0, 1 - z * z));
    const heading = x === 0 ? { x: 0, z: inward } : { x, z: inward * z };
    r.pending = { dir: heading, power };
    r.phase = 'throw';
    r.t = 0;
    r.taker.rot = Math.atan2(heading.x, heading.z);
    // Клип стартует с фазы замаха — мяч уйдёт из рук ровно на броске (releaseClip)
    r.taker.playOneShot('throwin', R.clipRate, R.clipStart);
  }

  // Выпуск мяча из рук (в момент броска в анимации). Не завершаем стандарт
  // сразу — даём follow-through доиграть, потом гасим хвост клипа с шагами
  _releaseThrow(r) {
    const R = CONFIG.restart.throwIn;
    const taker = r.taker;
    const nd = r.pending.dir;
    // Выпуск из РЕАЛЬНОЙ точки кистей, а не из постоянной высоты: мяч всё
    // время замаха ехал с руками, и обрывать эту связь телепортом нельзя
    const h = taker.handsWorldPoint(_ballHands);
    if (h) {
      this.ball.mesh.position.set(
        h.x + nd.x * R.handAhead, h.y + R.handLift, h.z + nd.z * R.handAhead);
    } else {
      const tp = taker.group.position;
      this.ball.mesh.position.set(tp.x + nd.x * 0.35, R.releaseY, tp.z + nd.z * 0.35);
    }
    r.taker.sendBall(this.ball,nd,r.pending.power,R.lift,0,'throw');
    if (r.pending.pass) r.team.commitPass(r.pending.pass,taker);
    this.ball.spin = 0;
    this.ball.afterTouch = 0; // руками мяч в полёте не докручивают
    taker.kickCooldown = CONFIG.player.kickCooldown;
    taker.ownEpisodeT = 0; // бросок закрывает эпизод владения
    r.phase = 'follow';
    r.t = 0;
  }

  executeThrowIn(r, type, charge, aim) {
    const R = CONFIG.restart.throwIn;
    let power = R.powerMin + (R.powerMax - R.powerMin) * charge; // >1 — передержка
    let dir = aim;
    const assist = this.resolvePass(r.taker, type, power, new THREE.Vector3(aim.x, 0, aim.z), {charge});
    if (assist) {
      dir = { x: assist.dir.x, z: assist.dir.z };
      power = Math.min(assist.power, R.powerMax * 1.15); // руками сильнее не бросить
    }
    this._scheduleThrow(r, dir, power);
    r.pending.pass = assist?.pass;
  }

  // Планшет: бросок по нарисованному направлению, длина жеста = сила
  executeThrowSwipe(r, swipe) {
    const R = CONFIG.restart.throwIn;
    const power = R.powerMin + (R.powerMax - R.powerMin) * Math.min(swipe.power, 1.3);
    this._scheduleThrow(r, swipe.dir, power);
  }

  // Угловой человека — обычная PES-машина навеса: полоска = адрес
  // (ближняя → центр → дальняя), тапы = тип дуги, стрелки уточняют точку.
  // Корпус ставим поперёк поля. Сторону атаки берём у команды подающего.
  executeCorner(r, ev) {
    r.taker.rot = Math.atan2(0, -Math.sign(r.z || 1));
    r.taker.doCross(ev, this.input, this.ball);
    this._finishRestart();
  }

  executeCornerSwipe(r, swipe) {
    r.taker.rot = Math.atan2(0, -Math.sign(r.z || 1));
    r.taker.swipeShot(swipe, this.input, this.ball);
    this._finishRestart();
  }

  // Короткий розыгрыш углового пасом (с обычным пас-ассистом)
  executeRestartPass(r, type, charge, aim) {
    const P = CONFIG.player;
    const cfg = type === 'through' ? P.through : P.pass;
    let power = cfg.powerMin + (cfg.powerMax - cfg.powerMin) * charge;
    const aimVec = new THREE.Vector3(aim.x, 0, aim.z);
    const assist = this.resolvePass(r.taker, type, power, aimVec, {charge});
    const dir = assist ? assist.dir : aimVec;
    if (assist) power = assist.power;
    r.taker.sendBall(this.ball,dir, power, cfg.lift,0,'pass');
    if (assist) r.team.commitPass(assist.pass,r.taker);
    r.taker.rot = Math.atan2(dir.x, dir.z);
    r.taker.kickCooldown = P.kickCooldown;
    r.taker.playStrike('setpiece'); // стандарт: игрок стоит, время на замах есть
    this._finishRestart();
  }

  // AI-исполнение: вбрасывание ближнему, угловой на свободного в штрафной,
  // удар от ворот — короткий розыгрыш или вынос на фланг
  executeAIRestart(r) {
    const F = CONFIG.field;
    const AI = CONFIG.ai;
    const team = r.team;
    const taker = r.taker;

    if (r.type === 'throwin') {
      const R = CONFIG.restart.throwIn;
      const tp = taker.group.position;
      // Адресный бросок ближнему СВОБОДНОМУ своему. choosePass не годится:
      // он ценит продвижение вперёд и охотно бросал «в никуда» вдоль
      // бровки (фидбек Олега) — руками важна точность, а не метры
      let best = null;
      let bestScore = -Infinity;
      for (const mate of team.players) {
        if (mate === taker || mate.isKeeper) continue;
        const mp = mate.group.position;
        const dist = Math.hypot(mp.x - tp.x, mp.z - tp.z);
        if (dist < 3 || dist > R.aiMaxDist) continue;
        if (Math.abs(mp.x) > F.length / 2 - 1 || Math.abs(mp.z) > F.width / 2 - 1) continue;
        const score = freeSpace(mp.x, mp.z, team.opponents) * 3 +
          team.side * (mp.x - tp.x) * 0.06 - dist * 0.1;
        if (score > bestScore) {
          bestScore = score;
          best = { mate, dist };
        }
      }
      let dir;
      let power;
      if (best) {
        const mp = best.mate.group.position;
        const t = best.dist / 10;
        const txx = mp.x + best.mate.vel.x * t * 0.6;
        const tzz = mp.z + best.mate.vel.z * t * 0.6;
        const dl = Math.hypot(txx - tp.x, tzz - tp.z) || 1;
        dir = { x: (txx - tp.x) / dl, z: (tzz - tp.z) / dl };
        power = Math.max(R.powerMin, Math.min(R.aiPowerMax, best.dist * 0.85));
        team.receiver = best.mate; // адресат бросается встречать
        team.receiveSpace = false;
        team.receiveTarget = { x: txx, z: tzz };
        team.receiveTimer = CONFIG.ai.receiveGiveUp;
      } else {
        // совсем никого в радиусе броска — коротко вперёд-внутрь
        const sz = Math.sign(r.z || 1);
        const dl = Math.hypot(team.side * 0.8, 0.6);
        dir = { x: (team.side * 0.8) / dl, z: (-sz * 0.6) / dl };
        power = 10;
      }
      this._scheduleThrow(r, dir, power);
      return;
    }

    if (r.type === 'corner') {
      const RC = CONFIG.restart.corner;
      const pos = taker.group.position;
      const boxX = F.length / 2 - 16.5;
      // АДРЕС ПОДАЧИ БЕРЁТСЯ ИЗ СХЕМЫ (31.07.2026). Раньше подающий сам искал
      // «своего в штрафной с самой свободной зоной» — то есть команда вставала
      // как придётся, а мяч летел куда придётся, и совпадало это случайно.
      // Теперь схема выбрана в beginRestart, тела уже стоят по ней, и подача
      // идёт РОВНО ТУДА, где кто-то есть. Это и есть разница между розыгрышем
      // и навесом наугад
      let target = null;
      let lift = null;
      if (r.routine && r.routine.aim) {
        const w = spotToWorld(r.routine.aim, team.side, r.z, F.length / 2);
        target = { x: w.x, z: w.z };
        lift = r.routine.lift;
      }
      if (!target) {
        // Фолбэк прежним поведением: схем нет (битый JSON) — ищем свободного
        let bestSpace = -1;
        for (const m of team.players) {
          if (m === taker || m.isKeeper) continue;
          const mp = m.group.position;
          if (team.side * mp.x < boxX - 3 || Math.abs(mp.z) > 20.16) continue;
          const space = freeSpace(mp.x, mp.z, team.opponents);
          if (space > bestSpace) {
            bestSpace = space;
            target = { x: mp.x + m.vel.x * 0.5, z: mp.z + m.vel.z * 0.5 };
          }
        }
      }
      if (!target) {
        target = { x: team.side * (F.length / 2 - 8), z: -Math.sign(r.z || 1) * RC.farPostZ };
      }
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const dist = Math.hypot(dx, dz) || 1;
      // КОРОТКИЙ РОЗЫГРЫШ — это наземная передача, а не навес. Схема помечает
      // его нулевым подъёмом, и тогда угловой становится обычным фланговым
      // эпизодом: адресат принимает мяч и идёт под прострел, а прострел даёт
      // 6.4 гола на 100 против 2.5 у навеса
      if (lift === 0) {
        const power = Math.max(AI.passSpeedMin,
          Math.min(AI.passSpeedMax, passPower(dist, AI.passArriveNormal)));
        taker.aiKick(this.ball, { x: dx / dist, z: dz / dist }, power, 0.4, 0, 'setpiece');
        // Адресатом считаем того, кто стоит на точке схемы: он уже туда идёт
        const rec = this.nearestToPoint(
          team.fieldPlayers.filter((m) => m !== taker), target.x, target.z);
        if (rec) {
          team.receiver = rec;
          team.receiveTarget = { x: target.x, z: target.z };
          team.receiveTimer = CONFIG.ai.receiveGiveUp;
        }
        this._finishRestart();
        return;
      }
      const theta = (RC.angle * Math.PI) / 180;
      let power = Math.sqrt((-CONFIG.ball.gravity * dist) / (2 * Math.tan(theta))) * RC.powerFudge;
      power = Math.max(RC.powerMin, Math.min(RC.powerMax, power));
      taker.aiKick(this.ball, { x: dx / dist, z: dz / dist }, power, power * Math.tan(theta), 0, 'cross');
      team.onCrossStruck(this.ball); // замыкающий врывается на прилёт
      this._finishRestart();
      return;
    }

    // Удар от ворот: разыграть коротко, если есть чистый адресат, иначе вынос
    const K = CONFIG.ai.keeper;
    const pass = team.choosePass(taker, this.ball);
    if (pass) {
      if (taker.aiKick(this.ball, pass.dir, pass.power, pass.lift, 0, 'setpiece')) team.commitPass(pass, taker);
    } else {
      const zs = Math.sign(r.z || 1);
      const dl = Math.hypot(team.side, zs * 0.5);
      taker.aiKick(this.ball, { x: team.side / dl, z: (zs * 0.5) / dl },
        K.clearPower, K.clearLift, 0, 'setpiece');
    }
    this._finishRestart();
  }

  // ===== Приказ своему вратарю «НА ВЫХОД» (W / Y, 28.07.2026) =====
  // У кнопки два смысла — ровно как у остальных в этой раскладке (см. шапку
  // src/input.js): мяч у нас — это ПАС НА ХОД, мяч у соперника — приказ
  // вратарю выйти из ворот. Так же устроена кнопка вратаря в FIFA/FC: она
  // не «умный помощник», а прямое управление риском — вышел не вовремя,
  // и это ошибка человека, а не движка.
  //
  // Приказ ДЕРЖИТСЯ, а не нажимается: пока кнопка зажата, кипер идёт на мяч.
  // Копившийся замах гасим — иначе на отпускании из вратарской вылетел бы
  // невольный пас на ход (та же грабля, что у подката и навеса).
  updateKeeperOrder() {
    const team = this.humanTeam;
    if (!team || !team.keeper) return;
    const ours = this.toucher && this.toucher.team === team;
    const through=this.input.through;
    const held = through.held || through.ordering || through.consumePeek()!==null ||
      this.input.touch?.action === 'keeper';
    if (!held || ours || this.possession===team || team.receiver || through.meaning==='attack') return;
    team.keeper.gkOrder = true;
    const released=!through.held && !through.ordering;
    through.cancel();
    through.ordering=!released;
    if (!this._gkOrderHintShown) {
      this._setTempHint('ВРАТАРЬ ПОШЁЛ НА ВЫХОД',CONFIG.ai.keeper.orderHint);
      this._gkOrderHintShown = true;
    }
  }

  // ===== Вратарь с мячом в руках (Фаза 2, 22.07.2026) =====
  // ИИ выбирает первый пас до holdTime. Вратарь ЧЕЛОВЕКА получает
  // управление и сам решает: УДАР — выбить ногой (сильно, на фланг/по стику),
  // ПАС / НА ХОД — бросить рукой (настильно и точно, в ноги партнёру). Не
  // выбрал за holdMaxHuman — выносим сами. Вылет мяча синхронён с кадром клипа.
  updateKeeperHold(p, dt) {
    const K = CONFIG.ai.keeper;
    const human = p.team === this.humanTeam;
    const ai = p.ai;
    ai.holdAge = (ai.holdAge || 0) + dt;
    const release=human && this.input.consumeFeint?.();
    if(human && (ai.holdAge<.18 || p.diveT>0 || p.downT>0 || ai.act))this.input.markControl?.();
    // В прыжке и на траве удерживаем мяч. Команда броска дождётся подъёма.
    if (p.diveT > 0 || p.downT > 0 || p.jumpT > 0) {
      if (human && this.controlled !== p) this.setControlled(p, 0);
      // Боковая инерция после ловли не разворачивает спиной к подаче.
      const high=p.currentName==='gk_catch_hi';
      p.aiUpdate(dt, { x: 0, z: 0 }, high ? {face:p.rot,faceLock:true} : {});
      p.holdBallInHands(this.ball, K.holdY);
      return;
    }

    // Выбор сделан: клип идёт, мяч остаётся в кистях до кадра выпуска
    if (ai.act) {
      const os = p.oneShot;
      if (!os || os.time >= ai.act.release) {
        this._keeperRelease(p);
        return;
      }
      p.aiUpdate(dt, { x: 0, z: 0 }, { face: Math.atan2(ai.act.dir.x, ai.act.dir.z) });
      p.holdBallInHands(this.ball, K.holdY);
      return;
    }

    // Мяч живёт В РУКАХ: каждый кадр следует за кистями скелета по всей
    // анимации ловли/падения/подъёма (holdBallInHands после aiUpdate ниже)

    if (human) {
      // Пока мяч в руках — управление на вратаре: человек целится и выбирает
      if (this.controlled !== p) this.setControlled(p, 0);
      if (!this._keeperHintShown) {
        this._setTempHint('6 СЕК · ПАС РУКОЙ · УДАР НОГОЙ · ФИНТ ПОД НОГИ');
        this._keeperHintShown = true;
      }
      const pass = this.input.pass.consume();
      const through = this.input.through.consume();
      const shot = this.input.shot.consume();
      const cross = this.input.consumeCross();
      const swipe = this.input.consumeSwipe();
      const aim = this.input.releasedAim(pass, through, shot) || this._keeperAim(p);

      if (shot !== null || cross) {
        this._keeperPunt(p, cross?.directional ? cross.aim : aim, shot !== null ? shot : cross.charge); // выбить ногой
      } else if (pass !== null || through !== null) {
        const t = through !== null ? 'through' : 'pass';
        this._keeperThrow(p, t, through !== null ? through : pass, aim); // бросок рукой
      } else if (swipe) {
        if (swipe.kind === 'cross') this._keeperPunt(p, swipe.dir, swipe.power);
        else this._keeperThrow(p, 'pass', swipe.power, swipe.dir);
      } else if (release && !release.fake && ai.holdAge>=.18 && !this.input.strikeCommitted) {
        // Руки разжимаются в текущей точке. Падение и отскок считает мяч.
        ai.holding=false;
        ai.holdAge=0;
        this.ball.vel.set(.4*Math.sin(p.rot),-1.45,.4*Math.cos(p.rot));
        this.input.turn?.reset();
        p.endOneShot();
        p.keeperFeet(true);
        this._restoreHint();
        return;
      } else if (ai.holdAge >= K.holdMaxHuman) {
        this._keeperPunt(p, aim, 1); // время вышло — выносим автоматически
      }

      // Ждёт решения — стоит лицом в поле (или доворачивается по стику-прицелу)
      let face = Math.atan2(p.team.side, 0);
      const im = this.input.move;
      if (Math.hypot(im.x, im.z) > 0.3) face = Math.atan2(im.x, im.z);
      p.aiUpdate(dt, { x: 0, z: 0 }, { face });
      p.holdBallInHands(this.ball, K.holdY);
      return;
    }

    // После подъёма ищем открытого партнёра. До начала замаха
    // перепроверяем коридор, мяч остаётся в перчатках при развороте.
    const C=K.outlet, scan=C.scan/p.ability.vision*(p.ability.traits.launch ? .8 : 1);
    let face=ai.holdAge<K.pose.raise ? p.rot : Math.atan2(p.team.side,0);
    if(ai.holdAge>=scan) {
      if(ai.holdAge>=K.holdTime && !ai.clearDir)ai.clearDir=freeWing(p);
      const pass=ai.clearDir ? null : outlet(p);
      const dir=ai.clearDir || pass?.dir || freeWing(p);
      face=Math.atan2(dir.x,dir.z);
      const delta=Math.atan2(Math.sin(face-p.rot),Math.cos(face-p.rot));
      if(Math.abs(delta)>C.turn*dt) {
        face=p.rot+Math.sign(delta)*C.turn*dt;
      } else if(pass) {
        const clip=pass.lob ? K.puntClip : K.throwClip;
        ai.act={type:pass.lob?'punt':'throw',pass,dir,power:pass.power,lift:pass.lift,release:clip.release};
        p.playOneShot(pass.lob?'gk_dropkick':'gk_throw',clip.rate,clip.start);
      } else if(ai.clearDir)this._keeperPunt(p,dir);
      p.rot=face;
    }
    p.aiUpdate(dt, { x: 0, z: 0 }, {face,faceLock:true});
    p.holdBallInHands(this.ball, K.holdY);
  }

  // Прицел вратаря: стик человека, иначе прямо в поле от своих ворот
  _keeperAim(p) {
    const im = this.input.move;
    if (Math.hypot(im.x, im.z) > 0.3) return { x: im.x, z: im.z };
    return { x: p.team.side, z: 0 };
  }

  // Выбить ногой по выбранному курсу.
  _keeperPunt(p, dir, charge = 1) {
    const K = CONFIG.ai.keeper;
    const l = Math.hypot(dir.x, dir.z) || 1;
    const d = { x: dir.x / l, z: dir.z / l };
    const power = K.clearPower * (0.85 + 0.15 * Math.min(1, charge));
    p.ai.act = { type: 'punt', dir: d, power, lift: K.clearLift, release: K.puntClip.release };
    p.rot = Math.atan2(d.x, d.z);
    p.playOneShot('gk_dropkick', K.puntClip.rate, K.puntClip.start);
  }

  // Бросить рукой: настильно и точно, с пас-ассистом в ноги партнёру
  _keeperThrow(p, type, charge, aim) {
    const K = CONFIG.ai.keeper;
    const l = Math.hypot(aim.x, aim.z) || 1;
    let dir = { x: aim.x / l, z: aim.z / l };
    let power = K.throwPower * (0.6 + 0.6 * Math.min(1, charge));
    const assist = this.resolvePass(p, type, power, new THREE.Vector3(dir.x, 0, dir.z), {charge});
    if (assist) {
      dir = { x: assist.dir.x, z: assist.dir.z };
      power = Math.min(assist.power, K.throwPower * 1.6); // рукой сильнее не бросить
    }
    p.ai.act = { type: 'throw', pass:assist?.pass, dir, power, lift: K.throwLift, release: K.throwClip.release };
    p.rot = Math.atan2(dir.x, dir.z);
    p.playOneShot('gk_throw', K.throwClip.rate, K.throwClip.start);
  }

  // Соперник в упор по курсу выброса? (чтобы не бить в него — рикошет в
  // свои ворота). Проверяем узкий коридор длиной dist перед вратарём.
  _laneBlocked(p, dir, dist) {
    const pos = p.group.position;
    for (const o of this.otherTeam(p.team).players) {
      const ox = o.group.position.x - pos.x;
      const oz = o.group.position.z - pos.z;
      const along = ox * dir.x + oz * dir.z;
      if (along < 0.3 || along > dist) continue;
      const perp = Math.abs(ox * dir.z - oz * dir.x);
      if (perp < 1.3) return true;
    }
    return false;
  }

  // Мяч покидает руки / ногу в нужном кадре клипа — вратарь снова обычный игрок
  _keeperRelease(p) {
    const K = CONFIG.ai.keeper;
    const act = p.ai.act;
    const pos = p.group.position;
    // Соперник прилип и стоит на курсе — перебрасываем через него навесом,
    // а не бьём в упор (иначе рикошет в свои ворота, фидбек Олега 22.07)
    let lift = act.lift;
    if (this._laneBlocked(p, act.dir, 3.2)) {
      lift = Math.max(lift, act.type === 'throw' ? 6.5 : lift + 4);
    }
    const h = act.type === 'throw' ? K.holdY + 0.45 : CONFIG.ball.radius + 0.35;
    if(!p.steps?.keeper?.place(p,this.ball)) {
      this.ball.mesh.position.set(pos.x + act.dir.x * 0.45, h, pos.z + act.dir.z * 0.45);
    }
    p.sendBall(this.ball,act.dir,act.power,lift,0,act.type==='throw' ? 'throw' : 'kick');
    if (act.pass) p.team.commitPass(act.pass,p);
    this.ball.spin = 0;
    this.ball.afterTouch = 0;
    p.kickCooldown = CONFIG.player.kickCooldown * 2; // свой же вынос не ловим сразу
    p.ownEpisodeT = 0; // выброс закрывает эпизод владения
    // Соперники рядом не играют мяч короткое окно — иначе прилипший в упор
    // отбивал бы выброс в наши ворота (фидбек Олега 22.07). Мяч успевает уйти.
    for (const o of this.otherTeam(p.team).players) {
      const op = o.group.position;
      if (Math.hypot(op.x - pos.x, op.z - pos.z) < K.releaseGuard) {
        o.kickCooldown = Math.max(o.kickCooldown, K.releaseGuardTime);
      }
    }
    p.ai.act = null;
    p.ai.holding = false;
    p.ai.holdAge = 0;
    p.ai.dropkickStarted = false;
    this._restoreHint();
    // Управление человека — на адресата броска (или ближнего к мячу)
    if (this.controlled === p) {
      const next = p.team.receiver || this.nearestFieldPlayer(p.team);
      if (next) this.setControlled(next, 0.4);
    }
  }

  // Временная строка-подсказка (вратарь с мячом, интро) вместо постоянной
  _setTempHint(text,ttl=0) {
    this._hintTTL=ttl;
    if (this.hud.hint) {
      this.hud.hint.textContent = text;
      this.hud.hint.classList.remove('dim'); // временная подсказка всегда видна
    }
    this._tempHint = true;
    this.hintTimer = 0;
  }

  _restoreHint() {
    if (this._tempHint && this.hud.hint) this.hud.hint.innerHTML = this._hintHTML;
    this._tempHint = false;
    this._hintTTL=0;
    this._keeperHintShown = false;
    this.hintTimer = 0; // базовая шпаргалка повисит и погаснет заново
  }

  // Пауза = мяч мёртв: кипер не держит его в руках. Без этого его отложенный
  // вынос по таймеру бил бы подставной _centerBall без метода strike (старый
  // TypeError из аудита 18.07.2026)
  _releaseKeeperHolds() {
    for (const team of this.teams) {
      if (team.keeper.ai) {
        team.keeper.ai.holding = false;
        team.keeper.ai.holdAge = 0;
        team.keeper.ai.act = null;
        team.keeper.ai.dropkickStarted = false;
      }
    }
    this._restoreHint();
  }

  // Пиротехника фанатского сектора. Одно место на все поводы: заставка
  // (встречают обе команды) и гол (зажигает только забившая).
  // Цвет ореола берём из формы, поэтому подмена пака меняет и его.
  litFlares(kind, teamIdx = -1) {
    const flares = this.scene && this.scene.userData.flares;
    if (!flares) return;
    const F = CONFIG.atmosphere.flares;
    const C = CONFIG.atmosphere.confetti;
    const confetti = this.scene.userData.confetti;
    // Бумагу бросают ТОЛЬКО свои: цвета берём из формы команды, поэтому
    // подмена пака меняет и серпантин.
    const paper = (i, count, near = null) => {
      if (!confetti) return;
      confetti.burst({ side: i===0 ? -1 : 1, count, colors: [this._teamColors[i]], near });
    };
    let lit = 0;
    if (kind === 'intro') {
      // Места болельщиков закреплены на весь матч, включая смену ворот.
      for (let i = 0; i < this.teams.length; i++) {
        lit += flares.ignite({
          side: i===0 ? -1 : 1,
          count: F.introCount,
          color: this._teamColors[i],
        });
        paper(i, C.burstCount);
      }
    } else if (teamIdx >= 0) {
      lit = flares.ignite({
        side: teamIdx===0 ? -1 : 1,
        color: this._teamColors[teamIdx],
      });
      paper(teamIdx, C.goalCount);
      // Камера празднования смотрит с бровки через автора на дальнюю
      // трибуну. Свои сидят и там, и в кадре за ним горят файеры его команды.
      const goalX = this.teams[teamIdx].attackGoalX, run = this.celebration._runTarget;
      const near = { x: goalX*.62, z: -(Math.sign(run?.z || this.ball.mesh.position.z) || 1)*60 };
      lit += flares.ignite({ side: 0, count: F.cornerCount, color: this._teamColors[teamIdx], near });
      paper(teamIdx, C.cornerCount, near);
    }
    if (lit) flareHiss(lit, F.life);
  }

  keepMoment(kind,rank,name,team) {
    const at=this.replay.elapsed;
    const before=buildUp(this.touchLog,team,at,kind);
    this.replay.highlights.cue({kind,rank,name,at,before,
      minute:goalMinute(this.clock,this.fixture.period)});
  }

  // Гол: определяем сторону по позиции мяча, счёт, пауза, потом розыгрыш
  onGoal() {
    if(this.shootout) {
      if(!this.watching) this.haptics.pulse('goal',CONFIG.haptics.conceded);
      return this.shootout.resolve('goal');
    }
    if (this.state !== 'play' && this.state !== 'kickoff') return;
    if (this.drill?.goal()) return;
    const side = this.ball.mesh.position.x > 0 ? 1 : -1; // в чьи ворота влетело
    if (this.advantage && this.advantage.team.side!==side) return this.recallFoul();
    this.advantage=null;
    this.settleCards();
    const scorerIdx = this.teams.findIndex((t) => t.side === side);
    this.score[scorerIdx]++;
    stir(this.teams[scorerIdx],'goal');
    if(!this.watching) this.haptics.pulse('goal',this.teams[scorerIdx]===this.humanTeam ? 1 : CONFIG.haptics.conceded);
    this.kickoffTeam = 1 - scorerIdx; // разыгрывает пропустившая команда
    this.state = 'goalpause';
    this.controlledMarker.visible = false;
    this.stateTimer = 0;
    this.stoppage += CONFIG.match.stoppage.goal; // празднование — в добавку
    playWhistle('goal'); // судья фиксирует гол
    // Мяч в сетке — владение снимается, никто не «ведёт» его сквозь ворота
    this.toucher = null;
    for (const p of this._all) {
      p.isToucher=p.keptTouch=false;
      // До приземления доигрываем текущую позу, но мяч уже в сетке.
      p.pendingStrike=p.aerialStrike=p.slideFinish=null;
      if(p.ai)p.ai.jockey=false;
    }
    this._releaseKeeperHolds();
    this._scorerIdx = scorerIdx;      // кого отматывать в повторе
    // Автор гола: он побежит праздновать, его назовёт титр и его же покажет
    // крупный план в конце серии повторов
    this._scorerPlayer = this.findScorer(scorerIdx);
    this.celebration.start(this._scorerPlayer, this.teams[scorerIdx],
      this.teams[1-scorerIdx], CONFIG.goal.resetDelay);
    this.fixture.goal(this,scorerIdx,this._scorerPlayer);
    this.keepMoment('goal',4,this.fixture.goals[this.fixture.goals.length-1].name,this.teams[scorerIdx]);
    this.replay.markGoal(this._scorerPlayer ? this.replay.players.indexOf(this._scorerPlayer) : -1);
    // Стадион взрывается: рёв трибун, шквал фотовспышек, сектора светлеют
    crowdCheer(1);
    const flashes = this.scene && this.scene.userData.flashes;
    if (flashes) flashes.cheer(this.teams[scorerIdx].attackGoalX, this.scene.userData.cameraCrew?.people, this.replay.elapsed);
    this.scene.userData.supporters?.cheer(scorerIdx,this.replay.elapsed);
    // И фанатский сектор забившей зажигает файеры. Сектор СВОЙ, то есть за
    // своими воротами: t.side — это сторона ЧУЖИХ ворот (куда команда атакует).
    this.litFlares('goal', scorerIdx);
    this.hud.flash.textContent = 'ГОЛ!';
    this.hud.flash.classList.add('show');
    this.flashTimer = Math.min(2, CONFIG.goal.resetDelay);

    // Титр под криком: автор гола и минута — как плашка в эфире. Автор —
    // последний касавшийся из забившей команды (свой гол подписываем
    // командой: имя защитника в титре гола выглядело бы наградой)
    if (this.hud.card) {
      const scorer = this._scorerPlayer;
      paintFlag(this.hud.cardMark, this.teams[scorerIdx].data);
      this.hud.cardNumber.textContent = scorer?.number ?? '';
      this.hud.cardTeam.textContent = (scorer && scorer.name)
        ? scorer.name : this._teamNames[scorerIdx];
      this.hud.cardMin.textContent = goalMinute(this.clock,this.fixture.period);
      this.hud.card.classList.add('show');
      this.goalCardTimer = CONFIG.match.goalCardTime;
    }
    // Событие приходит после шага матча. Обновляем счёт вместе с титром.
    this.updateHUD();
  }

  // Любая кнопка действия: «дальше» в заставке, празднике и повторах
  _actionPressed() {
    if (this.input.touch?.skip) {
      this.input.touch.skip = false;
      return true;
    }
    return this.input.pass.consume() !== null ||
      this.input.through.consume() !== null ||
      this.input.shot.consume() !== null ||
      !!this.input.consumeCross() ||
      !!this.input.consumeSwipe();
  }

  // ===== Повтор гола (26.07.2026) =====
  // Показываем всю комбинацию: запись отматывается до момента, когда мяч
  // забрала забившая команда. Не набралось истории — молча пропускаем.
  startReplay() {
    if (this.drill || !this.replay || !this.replay.start(this._scorerIdx)) return false;
    this.state = 'replay';
    this.stateTimer = 0;
    this.controlledMarker.visible = false; // курсор игрока — не эфирная графика
    if (this.replayTag) this.replayTag.classList.add('show');
    document.body.classList.add('replaying'); // полосы видеомагнитофона
    return true;
  }

  endReplay() {
    this.replay.stop();
    if (this.replayTag) this.replayTag.classList.remove('show');
    document.body.classList.remove('replaying');
    this.controlledMarker.visible = !this.watching;
    if(this.goldenGoal)return this.fullTime();
    this.goals.reset();
    this.kickoff(this.kickoffTeam);
    playWhistle('kickoff'); // возобновление с центра
  }

  fullTime() {
    this.endPeriod(false);
  }

  endPeriod(half) {
    this.settleCards();
    if(this.fixture.abandoned) half=false;
    this.replay.highlights.flush(this.replay);
    this.advantage=null;
    this.state = half ? 'halftime' : 'fulltime';
    this.stateTimer = 0;
    this.restart = null;
    this.introCam = null;
    this.controlledMarker.visible = false;
    this.input.clear();
    this._releaseKeeperHolds();
    playWhistle(half ? 'half' : 'end');
    setCrowdIntensity(.35);
    crowdApplause(1,'end');
    this.hud.flash.classList.remove('show');
    this.hud.card?.classList.remove('show');
    this.flashTimer = this.goalCardTimer = 0;
    if(this.cup && !half && !this.needsSeries) {
      if(this.fixture.abandoned)this.score=this.teams[0].players.length<CONFIG.match.discipline.minimum?[0,3]:[3,0];
      this.cup.finish(this);
    }
    this.updateHUD();
    this.showStatsCard();
  }

  startShootout(practice=false,first=this.teams.indexOf(this.humanTeam)) {
    if(this.shootout)return;
    if(!practice){
      if(this.state!=='fulltime' || this.fixture.abandoned || this.fixture.series)return;
      if(this.cup ? !this.needsSeries : this.score[0]!==this.score[1])return;
    }
    if(practice) { this.clock=0;this.score=[0,0];this.kickoff(0); }
    this.shootout=new Shootout(this,practice,first<0 ? 0 : first);
    this.shootout.begin();
  }

  nextPeriod() {
    if (!this.interval) return;
    // Новая пара только для следующего матча, включая отдельную тренировку пенальти.
    if(this.cup && this.state==='fulltime') {
      if(this.needsSeries)this.startShootout();
      return;
    }
    if(this.state==='fulltime')this.onRematch?.();
    if(this.fixture.practice) return this.startShootout(true,1-this.fixture.series.first);
    this.input.clear();
    this.hud.statsCard.classList.remove('show');
    this.goals.reset();
    if (this.state === 'halftime') {
      if(this.fixture.period===1)for (const p of this._all) p.fitness.half();
      this.kickoff(this.fixture.changeEnds(this));
      if (!this.watching && this.teams[this.kickoffTeam] !== this.humanTeam)
        this._setTempHint(this.humanTeam.side === 1 ? 'АТАКУЕМ ВПРАВО →' : '← АТАКУЕМ ВЛЕВО',3);
      playWhistle('kickoff');
    } else {
      this.score = [0,0];
      this.clock = 0;
      this._gkOrderHintShown = false;
      this.drawDay();
      this.kickoff(1 - this.fixture.opener);
      this.startIntro();
    }
    this.updateHUD();
  }

  // Снимок статистики на начало матча: stats копятся сквозь рестарты (их
  // агрегирует автосимуляция), а плашка обязана показывать ЭТОТ матч
  _markStats() {
    const keys = ['shot','pass','passOk','firstOk','save','foul','offside','block','airWon','yellow','red','won'];
    this._statsMark = {};
    for (const k of keys) this._statsMark[k] = [...this.stats[k]];
  }

  // Плашка статистики на финальном свистке — та самая таблица, которую в
  // эфире 98-го давали после матча. Числа движок считает с Фазы 3, но до
  // 25.08.2026 не показывал НИ ОДНОГО
  showStatsCard() {
    const card = this.hud.statsCard;
    const body = this.hud.statsBody;
    if (!card || !body) return;
    const mark = this._statsMark || {}; // первого матча метка не нужна: нули
    const d = (k, i) => this.stats[k][i] - ((mark[k] && mark[k][i]) || 0);
    const live = this._possFrames[0] + this._possFrames[1];
    const poss = live > 0
      ? [Math.round((this._possFrames[0] / live) * 100)]
      : [50];
    poss.push(100 - poss[0]);
    const acc = (i) => {
      const p = d('pass', i);
      return p > 0 ? `${Math.round((d('passOk', i) / p) * 100)}%` : '—'; // паса ещё не было
    };
    const rows = [
      ['УДАРЫ', d('shot', 0), d('shot', 1)],
      ['В СТВОР', this.fixture.onTarget(0), this.fixture.onTarget(1)],
      ['ВЛАДЕНИЕ', `${poss[0]}%`, `${poss[1]}%`],
      ['ТОЧНОСТЬ ПАСА', acc(0), acc(1)],
      ['ТОЧНО В КАСАНИЕ', d('firstOk',0), d('firstOk',1)],
      ['СЕЙВЫ', d('save', 0), d('save', 1)],
      ['БЛОКИ', d('block',0), d('block',1)],
      ['ВЫИГРАНО ВЕРХОМ', d('airWon',0), d('airWon',1)],
      ['НАРУШЕНИЯ', d('foul',0), d('foul',1)],
      ['ВНЕ ИГРЫ', d('offside',0), d('offside',1)],
    ];
    body.innerHTML = rows.map(([label, a, b]) => {
      // У процентов постоянная шкала. У счётчиков максимум задаёт лидер строки.
      const left=parseInt(a,10)||0,right=parseInt(b,10)||0;
      const max=/%/.test(`${a}${b}`)?100:Math.max(1,left,right);
      return `<div class="st-row" style="--a:${left/max};--b:${right/max}"><span class="st-a">${a}</span>`+
        `<span class="st-label">${label}</span><span class="st-b">${b}</span></div>`;
    }).join('');
    const names = this._teamNames || ['', ''];
    document.getElementById('st-home').textContent = names[0];
    document.getElementById('st-away').textContent = names[1];
    document.getElementById('st-score').textContent = this.score.join(':');
    presentReport(this);
    card.classList.add('show');
  }

  // Плашка внизу кадра: чей сейчас мяч. Имя и номер приходят из состава
  // (data/teams/*.json → squad), метка — флаг команды. Никого с мячом —
  // подписываем управляемого игрока, чтобы курсор всегда был назван.
  // В заставке, повторе и празднике плашки нет: там своя графика.
  updatePlate() {
    const h = this.hud;
    if (!h.plate) return;
    const quiet = this.state === 'intro' || this.state === 'replay' || this.state === 'celebration'
      || this.interval || this.state === 'goalpause';
    const p = quiet ? null : (this.watching ? this.toucher : this.controlled || this.toucher);
    const energy=p && p===this.controlled && !p.isKeeper ? p.fitness : null;
    if (energy && h.plateEnergy) {
      const condition=Math.round(100*energy.condition), reserve=Math.round(100*energy.reserve);
      const code=condition*101+reserve;
      if (code!==this._energyCode) {
        this._energyCode=code;
        const bars=h.plateEnergy.children;
        bars[0].style.transform='scaleX('+(condition/100)+')';
        bars[1].style.transform='scaleX('+(reserve/100)+')';
        h.plateEnergy.classList.toggle('low',reserve<27);
      }
    }
    // Ключ-кэш: трогаем DOM только когда игрок реально сменился
    const key = p ? `${p.name}|${p.number}|${this.teams.indexOf(p.team)}|${!!energy}|${p.cautions}|${p.form}` : '';
    if (key === this._plateKey) return;
    this._plateKey = key;
    if (!p || !p.name) {
      h.plate.classList.remove('show');
      return;
    }
    if (h.plateEnergy) h.plateEnergy.hidden=!energy;
    paintFlag(h.plateMark, p.team.data);
    h.plateNum.textContent = p.number != null ? String(p.number) : '';
    h.plateName.textContent = p.name;
    h.plateName.classList.toggle('booked',!!p.cautions);
    if (h.plateForm) h.plateForm.dataset.form=p.form || 0;
    h.plate.classList.add('show');
  }

  updateHUD() {
    if (this._hudState !== this.state) {
      this._hudState = this.state;
      document.body.dataset.match = this.state;
    }
    this.updatePlate();
    const view=this.restart?.recovery || null;
    if(view!==this._fallView) {
      this._fallView=view;
      const tag=this.hud.foul;
      document.body.classList.toggle('recovering',!!view);
      tag.hidden=!view;
      tag.onclick=view ? ()=>{view.skip=true;} : null;
      if(view) {
        const p=this.restart.victim, [flag,name,kind]=tag.children;
        paintFlag(flag,p.team.data);
        name.textContent=(p.number||'')+'  '+(p.name||p.team.data.name);
        kind.textContent=this.restart.type==='penalty'?'ПЕНАЛЬТИ':'ШТРАФНОЙ';
        tag.setAttribute('aria-label',name.textContent+'. '+kind.textContent+'. Пропустить');
      }
    }
    const call=this.officials.referee.call;
    const playingOn=this.state==='play' && call?.type==='advantage' && call.t<CONFIG.match.advantage.caption;
    if (this.hud.advantage && this.hud.advantage.hidden===playingOn)
      this.hud.advantage.hidden=!playingOn;

    // Кнопки переключаются вместе с командным владением. Один отскок
    // не должен менять раскладку под пальцем.
    const B = CONFIG.player.button;
    const keep = this.state==='play' && this._phase==='attack' &&
      this._lost<=(this.input.touch?.hand ? B.lost : B.grace);
    const phase = keep || this.possession === this.humanTeam ? 'attack' : 'defend';
    this.input.touch?.sync(this.state, phase, !!this.shootout);
    if (phase !== this._phase) {
      this._phase = phase;
      document.body.dataset.phase = phase;
    }

    // Табло меняется раз за игровую секунду, при голе — сразу.
    const second = Math.floor(this.clock);
    const score = this.score[0] + ':' + this.score[1];
    const first=this.cup?.first;
    if (this._hudScore !== score || this._firstLeg !== first) {
      this._firstLeg=first;
      this.hud.total.hidden=!first;
      if(first)this.hud.total.textContent='Сумма '+aggregate(first,this.score).join(':');
      this.hud.score.textContent = score;
      this._hudScore = score;
    }
    const period = this.fixture.period;
    if (this._hudSecond !== second || this._hudPeriod !== period) {
      const time = clockText(this.clock,period);
      if (this._hudPeriod !== period) this.hud.period.textContent = ['','I','II','III','IV'][period];
      this._hudPeriod = period;
      if (this.hud.time.textContent !== time) this.hud.time.textContent = time;
      this._hudSecond = second;
    }
  }

  // Добавленное время: копилка событий, округлённая вверх до целой минуты
  // и зажатая коридором 1–4 минуты (CONFIG.match.stoppage)
  extraSec() {
    return this.fixture.added ?? stoppageTime(this.fixture.period,this.stoppage);
  }
}
