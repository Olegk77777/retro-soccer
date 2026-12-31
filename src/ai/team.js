// Слой «тренер» (стейт-машина команды по Бакленду): владеем — регионы едут
// вперёд, потеряли — назад; назначает, кто гонится за мячом, кто принимает
// пас, кто открывается в поддержку. Сам никого не двигает — только раздаёт
// назначения, «головы» игроков (fieldplayer.js) их исполняют.

import { tieLead } from '../europe.js';
import { matchRandom } from '../match-random.js';
import { arrival, attackBase, chaseCost, supportAngles, dropCost, routeValue, leadForRun, leadChannel, throughWindow } from './shape.js';
import { wallTarget, findThird, liveLink, continuation, corridor } from './combination.js';
import {checkSupport,releaseSupport,nearTarget,makeRoom} from './request.js';
import { intent, trapOutlet, observeEntry, wingShift, passRush, passError } from './tactics.js';
import { newRhythm, pressRhythm, waiting } from './rhythm.js';
import { newDirector, direct } from './director.js';
import { newIdea, planAttack, ideaFactor, ideaSpent, chaseSecond } from './idea.js';
import { loftForRunner, switchWing, longBall } from './loft.js';
import { attackingPoint, defendingPoint, cornerBias, buildUp } from './patterns.js';
import { guidance } from '../skills.js';
import { coverPoint } from './cover.js';
import {atByline,boxTargets,cutbackChance} from './finish.js';
import { legalDepth } from '../line.js';
import { CONFIG } from '../config.js';
import {
  distToBall, freeSpace, isPassSafe, predictLanding,
  xThreat, passPower, passTime, rollLambda,
} from './steering.js';
import { setPieces, spotToWorld } from '../setpieces.js';
import { rebuildTeam, NEUTRAL_MODS } from '../roles.js';
import { foeLayer } from '../difficulty.js';
import { CoachPlan } from './coach-plan.js';
import { Memory } from './memory.js';

// У лицевой остаётся время на одно подключение. Считаем по движению
// и запасу сил игрока, включая разгон при смене направления.
function canJoin(p,x,z) {
  const q=p.group.position;
  const top=CONFIG.player.speed*CONFIG.player.sprintFactor*CONFIG.ai.speedFactor;
  return arrival(p,x-q.x,z-q.z,top)<=CONFIG.ai.combo.overlap.durationSec;
}

// Уводить можно только реального опекуна в зоне завершения.
function drawsMarker(t,p) {
  const q=p.group.position;
  return Math.abs(t.attackGoalX-q.x)<=CONFIG.ai.attack.cross.finalThird &&
    t.opponents.some(o=>!o.isKeeper && !o.fall && !(o.downT>0 || o.tackleT>0) &&
      Math.hypot(q.x-o.group.position.x,q.z-o.group.position.z)<CONFIG.ai.combo.thirdMan.markerDist);
}

export class Team {
  // side: +1 — атакуем ворота на +X, −1 — на −X. players[0] — вратарь.
  constructor(match, side, data, players) {
    this.match = match;
    this.side = side;
    this.data = data;
    this.roster = this.players = players;
    // СТИЛЬ КОМАНДЫ и РОЛИ ИГРОКОВ (ресёрч 21 §8). Считаются ОДИН раз здесь:
    // в кадре это чтение готовых множителей из p.mods, без единой аллокации.
    // В глобальный CONFIG не пишет ничего — он один на игру, а роли поигроцкие

    players.forEach((p, i) => {
      p.team = this;
      p.homeIdx = i;
      p.role = CONFIG.formation.roles[i].id;
      p.isKeeper = i === 0;
    });
    rebuildTeam(this);

    this.angles = new Map();
    this.passAge = 0;
    this.recovery = 0;
    this.plan = 'auto';
    this.coach = new CoachPlan();   // план компьютера на матч
    this.memory = new Memory();     // приёмы живого соперника
    this.trap = null;
    this.rhythm = newRhythm();
    this.director = newDirector();
    this.idea = newIdea();
    this.dropped = null;       // форвард, уже сыгравший в стенку в этой атаке
    this.idle = 0;             // передач подряд без продвижения
    this.wingRead=0;
    this.wingSeen=false;
    this.lastDiagonal=null;
    this.line = 0;
    this.lineAge = Infinity;
    this.attacking = false;   // владеем ли мячом (по мнению тренера)
    this.chaser = null;       // кто бежит к свободному мячу / прессингует
    this.coverer = null;      // кто страхует за спиной прессингующего (cover)
    this.marks = new Map();   // персональный разбор в своей трети: защитник → соперник
    this.receiver = null;     // кто ждёт адресованный ему пас
    this.receiveSpace = false; // пас отдан В ЗОНУ: адресат бежит в ТОЧКУ, а не за мячом
    this.receiveTarget = null; // куда этот пас летит
    this.receiveTimer = 0;
    this.supporter = null;    // кто открывается впереди под пас
    this.defLineX = -side * (CONFIG.field.length / 2 - 25); // линия защиты (мир)
    this._coachTimer = 0;

    // Забегание за спину (ресёрч 10): один активный раннер на команду
    this.runner = null;
    this.runnerTarget = null;
    this.runnerTimer = 0;
    this._runCheckTimer = 0;
    this._armCd = 0;          // кулдаун ручного открывания под пас (armSpaceRun)

    // Подключение крайнего защитника по бровке (overlap, ресёрч 14):
    // отдельный слот — рывок снаружи, не конкурирует с runner
    this.overlapper = null;
    this.overlapTarget = null;
    this.overlapTimer = 0;

    // Приход в ноги (coming short): один игрок показывается накоротке
    this.shortRunner = null;
    this.shortTarget = null;
    this.shortTimer = 0;

    // Игра третьего (third man): связка взводится на пасе А→В и СТАРТУЕТ
    // по первому касанию В. До касания живёт только «заряд» (_thirdArm)
    this.thirdMan = null;
    this.thirdManTarget = null;
    this.thirdManTimer = 0;
    this._thirdArm = null;
    this.link = this.request = null;

    // Ложный рывок: уводит опекуна из зоны, куда бежит настоящий раннер
    this.decoy = null;
    this.decoyTarget = null;
    this.decoyTimer = 0;

    // Врывания в штрафную под навес: игрок → точка рывка (ближняя/дальняя/11 м)
    this.boxRuns = new Map();
    this.crossAir = 0; // сек: наша подача в полёте — рывки живут, врывание на прилёт

    // ВЫХОД НА ЧУЖУЮ ПОДАЧУ (правило с 31.07.2026): защитник → точка прилёта.
    // Зеркало boxRuns для обороняющейся стороны. Раньше на подачу в нашу
    // штрафную бежал ровно один chaser, а четвёрка держала опеку goal-side —
    // то есть ЗА спиной врывающегося (замер crossDuel: 0 выигранных мячей
    // из 10). Живёт ровно время полёта: назначение с истёкшим сроком хуже,
    // чем его отсутствие — защитник останется стоять в точке, где ничего нет
    this.airGuards = new Map();
    this.airGuardT = 0;

    // Support spots Бакленда: сетка точек на половине соперника
    const SP = CONFIG.ai.attack.spot;
    this._spots = [];
    for (let ix = 0; ix < SP.cols; ix++) {
      for (let iz = 0; iz < SP.rows; iz++) {
        this._spots.push({
          x: side * (4 + (42 * ix) / (SP.cols - 1)),
          z: -27 + (54 * iz) / (SP.rows - 1),
        });
      }
    }
    this.bestSpot = null;
    this._spotTimer = 0;

    // СЕРИЯ ВЛАДЕНИЯ (31.07.2026) — единица измерения осмысленной атаки.
    // Ведётся КАЖДЫЙ КАДР по match.possession, а не по this.attacking:
    // последнее обновляется лишь на такте тренера (до 250 мс запаздывания),
    // и серия начиналась бы уже после первой передачи
    this.seqLive = false;     // идёт ли серия прямо сейчас
    this.seqPasses = 0;       // передач в текущей серии
    this.seqT = 0;            // сек с начала серии
    this.seqStartX = 0;       // x мяча в начале серии (продвижение = |x − startX|)

    // ФАЗА ВЛАДЕНИЯ (31.07.2026) — скелет осмысленной атаки. Хранится СТРОКОЙ,
    // как ТВ-пресеты и уровни сложности: Number(null) === 0, и уровень с
    // индексом 0 неотличим от «ключа нет» — эта грабля в проекте стреляла дважды
    this.phase = 'PROGRESS';  // BUILD | PROGRESS | CREATE | COUNTER | DIRECT | CALM
    this.phaseT = 0;          // сек в текущей фазе
    this.phaseLock = 0;       // сек до разрешённой смены (обязательство)
    this.counterT = 0;        // окно контратаки
    this._justWon = false;    // мяч отобран в этом кадре (ставит updateSequence)
    this.urgency = 0;         // острота концовки −1…+1 (gameUrgency, такт тренера)
  }

  // ДРАМАТУРГИЯ МАТЧА (25.08.2026): счёт и часы наконец читаются тренером.
  // +1 — проигрываем и время кончается (лезем вперёд), −1 — ведём в концовке
  // (садимся и бережём мяч), 0 — обычный матч. Острота нарастает ПЛАВНО от
  // lateFrom к rampTo — гистерезис не нужен, счёт не дрожит покадрово.
  gameUrgency() {
    const G = this.ai.gameState;
    if (!G || !G.enabled || !this.match) return 0;
    const frac = this.match.clock / (CONFIG.match.gameMinutes * 60);
    const diff = frac < G.lateFrom ? 0 : this.lead;
    if (diff === 0) return 0;
    const ramp = Math.min(1, (frac - G.lateFrom) / (G.rampTo - G.lateFrom));
    return Math.max(-1, Math.min(1, -diff)) * ramp;
  }

  readPlan() {
    this.coach.think(this);
    this.memory.think(this);
    this.urgency = intent(this.plan, this.gameUrgency());
  }

  // Команду ведёт компьютер: сам меняет план и запоминает приёмы. За свою
  // решает человек, а в «Школе» соперник помогает разучить один приём, и
  // привыкать к нему нельзя.
  get coached() {
    const { humanTeam, drill } = this.match;
    return this !== humanTeam && (!drill || !!drill.spec.once);
  }

  // Счёт глазами этой команды. В ответной встрече считаем сумму двух игр.
  // Пустышка автосимуляции в матче не играет, счёта у неё нет.
  get lead() {
    const m = this.match, i = m.teams.indexOf(this);
    return i < 0 ? 0 : tieLead(m.cup?.first, m.score) * (i ? -1 : 1);
  }

  // Счётчик статистики матча: команда сама не знает своего индекса,
  // поэтому спрашивает его у матча (дёшево — вызывается на событиях)
  bump(key, n = 1) {
    const s = this.match && this.match.stats;
    if (!s || !s[key] || this.match.shootout) return;
    s[key][this.match.teams.indexOf(this)] += n;
  }

  get keeper() {
    return this.players[0];
  }

  get fieldPlayers() {
    return this.players.slice(1);
  }

  get opponents() {
    return this.match.otherTeam(this).players;
  }

  // Чужие ворота (куда забиваем) и свои
  get attackGoalX() {
    return this.side * (CONFIG.field.length / 2);
  }

  get ownGoalX() {
    return -this.side * (CONFIG.field.length / 2);
  }

  // ЧИСЛА ЭТОЙ КОМАНДЫ. Обычно это общий CONFIG.ai. Соперник живого человека
  // получает ту же форму с надбавкой уровня (шапка src/difficulty.js).
  // Решаем на лету: сторону можно сменить посреди матча, а автосимуляция
  // подменяет humanTeam пустышкой уже после конструктора.
  get foe() {
    const human = this.match.humanTeam;
    return human && human !== this && CONFIG.ai.foeLayer &&
      this.match.teams.includes(human) ? foeLayer() : null;
  }

  get ai() {
    return this.foe?.ai ?? CONFIG.ai;
  }

  // Окно верховой борьбы компьютера
  get air() {
    return this.foe?.air ?? CONFIG.player.aerial.ai;
  }

  // Поверх уровня — поправка на привычки соперника. Сменилась сторона или
  // уровень, и до следующего такта тренера действуют числа без неё.
  get defence() {
    const D = this.ai.defence, tuned = this.memory?.tuned;
    return tuned && Object.getPrototypeOf(tuned) === D ? tuned : D;
  }

  update(dt, ball) {
    const AI = this.ai;

    this.updateSequence(dt, ball);
    if(this.match.state==='play') this.autoDelay=Math.max(0,(this.autoDelay||0)-dt);
    if(this.match.possession && this.match.possession!==this) this.autoDone=false;
    this.passAge += dt;
    // Защитники могут шагнуть вперёд между последним взглядом форварда и пасом.
    // Судья в отличие от игроков фиксирует точную линию в миг удара.
    this.lineAge += dt;
    if (this.lineAge >= AI.shape.lineRead) {
      this.line = legalDepth(this.opponents, this.side, 0);
      this.lineAge = 0;
    }
    this.line = Math.max(this.line, this.side * ball.mesh.position.x);
    this.recovery = Math.max(0,this.recovery-dt);
    // При потере не ждём очередного такта тренера.
    if (this.attacking !== (this.match.possession === this)) {
      this.attacking = this.match.possession === this;
      this.recovery = this.attacking || !this.seqT || this.plan==='block' ? 0 :
        this.plan==='press' ? AI.plan.press : AI.shape.recovery;
      this._coachTimer = 0;
      this.angles.clear();
      this.lastPasser = null;
      this.shortRunner = null;
      this.dropped = null;
      this.idle = 0;
      this.bestSpot = null;
      this._spotTimer = 0;
      if (!this.attacking) {
        this.lastDiagonal=null;
        this.crossAir = this.airGuardT = 0;
        this.boxRuns.clear();
      }
    }

    // Приём паса: живёт, пока мяч летит адресату. Снимаем, когда адресат
    // принял, соперник перехватил или время вышло. Важно: НЕ снимаем от
    // касания пасующего — сразу после удара он ещё пару кадров «ближайший».
    if (this.receiver) {
      this.receiveTimer -= dt;
      // Наш верховой мяч ещё В ВОЗДУХЕ — назначение живёт, даже если формально
      // «ближайшим» на миг стал соперник под траекторией. Иначе адресат
      // бросал бег на середине полёта и мяч падал в пустоту (замер 24.07:
      // приёмщика снимало через 3 с, а мяч летел 4 с)
      const bpR = ball.mesh.position;
      const inFlight = bpR.y > CONFIG.player.kickMaxBallY;
      // На отскоке toucher даёт право сыграть ещё до шага.
      // Ведём получателя навеса до самого касания.
      const done = this.receiveTimer <= 0 ||
        (!inFlight && this.match.possession === this.match.otherTeam(this)) ||
        (this.match.toucher === this.receiver && !this.waitingForLob);
      if (done) {
        this._passLive = null;
        this.receiver = null;
        this.receiveTarget = null;
        this.receiveSpace = false;
      }
    }

    // Догоняющий пересчитывается каждый кадр — это дёшево (11 дистанций),
    // а реакция на отскок мгновенная, как у Бакленда в ChaseBall
    const chaser = this.pickChaser(ball);
    if (this.chaser !== chaser || !this.match.toucher || this.attacking) this.pressTime = 0;
    else if (chaser && distToBall(chaser, ball) < this.defence.closeRange)
      this.pressTime = (this.pressTime || 0) + dt;
    else this.pressTime = 0;
    this.chaser = chaser;

    // Линия защиты «дышит»: плавно едет к расчётной высоте (не телепорт) —
    // push up за мячом, drop off к своим воротам (ресёрч 09, lineSpeed)
    const lt = this.defLineTarget(ball);
    const step = this.defence.lineSpeed * dt;
    const dl = lt - this.defLineX;
    this.defLineX += Math.abs(dl) < step ? dl : Math.sign(dl) * step;

    // Подача в полёте: таймер тает; мяч опустился — фланговый эпизод окончен
    if (this.crossAir > 0) {
      this.crossAir -= dt;
      const bpA = ball.mesh.position;
      if (bpA.y < 0.5 && ball.vel.y <= 0) this.crossAir = 0;
    }

    // Выход на ЧУЖУЮ подачу живёт то же окно, что сама подача. Снимаем и по
    // приземлению мяча: дальше это обычный подбор, и держать защитника на
    // старой точке прилёта — значит уводить его от эпизода
    // Розыгрыш стандарта живёт своим таймером и НЕ подчиняется правилу «мяч
    // опустился — эпизод окончен»: на угловом мяч лежит на газоне, и это
    // правило стёрло бы расстановку в первом же кадре
    if (this._setPieceT > 0) this._setPieceT -= dt;
    const inSetPiece = this._setPieceT > 0;
    if (this.airGuardT > 0) {
      this.airGuardT -= dt;
      const bpG = ball.mesh.position;
      if (this.airGuardT <= 0 || (!inSetPiece && bpG.y < 0.5 && ball.vel.y <= 0)) {
        this.airGuardT = 0;
        this.airGuards.clear();
      }
    }

    // Раннер: рывок живёт durationSec или пока не потеряли мяч
    if (this.runner) {
      this.runnerTimer -= dt;
      if (this.runnerTimer <= 0 || !this.attacking) {
        this.runner = null;
        this.runnerTarget = null;
      }
    }

    // Подключение фулбека: живёт durationSec или пока не потеряли мяч
    if (this.overlapper) {
      this.overlapTimer -= dt;
      if (this.overlapTimer <= 0 || !this.attacking ||
          (atByline(ball.mesh.position,this.attackGoalX) && this.overlapTarget &&
           !canJoin(this.overlapper,this.overlapTarget.x,this.overlapTarget.z))) {
        this.overlapper = null;
        this.overlapTarget = null;
      }
    }
    // Приход в ноги живёт короткое окно: не показался вовремя — вернулся
    if (this.shortRunner) {
      this.shortTimer -= dt;
      if (this.shortTimer <= 0 || !this.attacking ||
          this.match.toucher === this.shortRunner) {
        this.shortRunner = null;
        this.shortTarget = null;
      }
    }
    // Игра третьего: заряд ждёт ПЕРВОГО КАСАНИЯ адресата первого паса —
    // именно этот миг и обманывает оборону, а не сам пас
    if(this.request)checkSupport(this);
    if (this.link && !liveLink(this)) {
      this.link = this._thirdArm = null;
    }
    if (this.thirdMan) {
      this.thirdManTimer -= dt;
      if (this.thirdManTimer <= 0 || !this.attacking ||
          this.match.toucher === this.thirdMan) {
        this.thirdMan = null;
        this.thirdManTarget = null;
      }
    }
    // Ложный рывок живёт своё окно и НИКОГДА не просит мяч (см. choosePass)
    if (this.decoy) {
      this.decoyTimer -= dt;
      if (this.decoyTimer <= 0 || !this.attacking ||
          (atByline(ball.mesh.position,this.attackGoalX) && !drawsMarker(this,this.decoy))) {
        this.decoy = null;
        this.decoyTarget = null;
      }
    }
    // Кулдаун рывка у каждого: рывки не должны идти сплошным потоком
    for (const p of this.players) {
      if (p.runCd > 0) p.runCd -= dt;
    }

    if (this._runCheckTimer > 0) this._runCheckTimer -= dt;
    if (this._armCd > 0) this._armCd -= dt;
    if (this._spotTimer > 0) this._spotTimer -= dt;

    if (!this.attacking && this.coverer && this.coverer===this.chaser) this._coachTimer=0;
    this._coachTimer -= dt;
    if (this._coachTimer > 0) return;
    this._coachTimer = AI.coachTick;

    // Владение — по последнему касанию (считает Match)
    this.attacking = this.match.possession === this;

    // Острота концовки: считается раз в такт тренера, читается множителями
    // в линии обороны, смелости паса и бюджете рывков
    this.readPlan();

    // Фаза решается ДО назначений: споты, рывки, оверлап и врывания обязаны
    // читать уже новую фазу в этом же такте, иначе они отстают на четверть
    // секунды и на переходе «продвижение → завершение» команда полтакта
    // занимает штрафную по правилам середины поля
    this.updatePhase(ball);

    if (this.attacking) {
      // Лучший спот открывания (Бакленд, пересчёт раз в updateSec)
      if (this._spotTimer <= 0) {
        this._spotTimer = this.ai.attack.spot.updateSec;
        this.updateBestSpot(ball);
      }
      // БЮДЖЕТ РЫВКОВ (ресёрч 15 §5.3, оживлён 31.07.2026). Поля maxInSpace,
      // maxToFeet и commit лежали в конфиге с 26.07 и НЕ ЧИТАЛИСЬ НИ РАЗУ —
      // grep по src/ давал ноль совпадений вне config.js. Единственным
      // ограничителем был личный кулдаун игрока, поэтому одновременных рывков
      // выходило 5–7 при заявленном потолке 3, и замер это подтвердил:
      // 74 рывка и 25 приходов в ноги за 6-минутный матч на «Профессионале» —
      // одно движение без мяча каждые 3.6 секунды. Это и есть «все бегут —
      // никто не открыт»: в кадре ТВ-плана 320×240 зритель не успевает прочесть
      // ни одного замысла, потому что их пять одновременно
      const OB = this.ai.attack.offBall;
      const budget = this.runBudget();
      // Потолок задаёт ФАЗА: при розыгрыше от своих ворот бежать вперёд некуда
      // и незачем (там нужны короткие адресаты, а не глубина), в завершении —
      // наоборот, чем больше тел врывается, тем лучше
      const cfg = this.phaseCfg();
      // Стиль команды бюджет рывков НЕ трогает, и это осознанно: потолки здесь
      // целые и крошечные (2 и 1), любой множитель из реального диапазона
      // inSpaceBias (0.61…0.86) округляется в то же самое целое — то есть
      // рычаг был бы мёртвым полем. Ось «в пространство против в ноги» живёт
      // там, где шкала непрерывна: в оценке кандидатов паса (choosePass)
      // Горящий в концовке получает лишний рывок в свободную зону — вторая
      // волна атаки, которую и ждёшь от команды, спасающей матч
      const maxInSpace = this.runLimit();
      // Пора ли кому-то рвануть за спину защите
      if (!this.runner && this._runCheckTimer <= 0 && budget.inSpace < maxInSpace) {
        this._runCheckTimer = this.ai.attack.runs.checkSec;
        this.tryStartRun(ball);
      }
      // Мяч у широкого игрока — крайний защитник подключается по бровке.
      // В розыгрыше и в успокоении фулбека вперёд не пускаем: именно его
      // подключение и стоит гола на контратаке
      if (this.plan!=='block' && !this.overlapper && cfg.overlapOk && this.runBudget().inSpace < maxInSpace) this.tryOverlap();
      // Владельца прессингуют, безопасного паса нет — партнёр показывается
      // накоротке (главный источник передач под давлением). У прихода в ноги
      // СВОЙ бюджет: реальный сплит рывков — 72 % в пространство, 28 % в ноги
      if (budget.toFeet < OB.maxToFeet) this.tryComingShort(ball);
      // Настоящий рывок уже назначен — кто-то обязан увести его опекуна.
      // Обманщик считается рывком в пространство и тратит тот же бюджет
      if (!this.decoy && this.runBudget().inSpace < maxInSpace) this.tryDecoy(ball);
    }

    // Поддержка атаки: ближний к «точке открывания» полузащитник/нападающий
    this.supporter = this.attacking ? this.pickSupporter(ball) : null;

    // Оборонительные назначения: страхующий за спиной прессингующего
    // (sweeper/cover из PES Defence System) и персональный разбор в своей трети
    this.coverer = this.attacking ? null : this.pickCoverer(ball);
    this.updateMarks(ball);
    this.memory.shadow(this);
    this.trackRunners();
    this.trap = trapOutlet(this);
    pressRhythm(this, ball);
    planAttack(this, ball);

    // Врывания под навес: мяч на нашем фланге в финальной трети —
    // форварды рывками занимают штанги и точку 11 м
    this.updateBoxRuns(ball);
    direct(this, ball);
    // На низовой передаче открываемся для следующего паса, пока мяч катится.
    const next = this.receiver && this.receiveTarget && ball.mesh.position.y < CONFIG.player.kickMaxBallY;
    const carrier = next ? this.receiver : this.match.toucher;
    if (this.attacking && this.match.state === 'play' && carrier?.team === this) {
      this.angles = supportAngles(this, carrier, ball, next ? this.receiveTarget : null);
    } else if (!this.attacking || this.match.state !== 'play') this.angles.clear();
  }

  // ===== ФАЗЫ ВЛАДЕНИЯ (31.07.2026) =====
  // Жалоба заказчика «даже на Профессионале ИИ играет сумбурно, без осмысленных
  // атак» была не про силу ИИ, а про ОТСУТСТВИЕ ЗАМЫСЛА. В коде существовало
  // ровно одно состояние атаки — булев `attacking`, — и девять независимых
  // механик (забег, оверлап, игра третьего, обманщик, приход в ноги, четыре
  // точки в штрафной), каждая со своим триггером и таймером. Они не знали друг
  // о друге НИЧЕГО, и команда не знала, что она сейчас делает: разыгрывает от
  // своих ворот, продвигает мяч или уже завершает. Отсюда и картинка: игра
  // одинаковая на всех участках поля и на любой секунде владения.
  //
  // Фаза — это НЕ новая ветка логики. Она МОДУЛИРУЕТ уже написанные формулы:
  // риск паса, порог отсева, температуру софтмакса, множители семейств, темп
  // и бюджет рывков. Поэтому PROGRESS — это тождество (все коэффициенты 1.0),
  // и с ним игра ведёт себя ровно так, как вела до правки. Проверка приёмки
  // прямая: `ai.phase.enabled = false` обязано давать прежние числа.
  //
  // Числа фаз — из реального футбола (см. 21-Тактика): 89 % серий владения
  // укладываются в 1–5 передач, средняя серия АПЛ живёт 9.6–10.4 с и
  // продвигает мяч на 12.1–12.6 м; контратака как фаза живёт 5–10 секунд,
  // дальше она либо становится позиционной атакой, либо кончается.
  updatePhase(ball) {
    const P = this.ai.phase;
    const won = this._justWon;
    this._justWon = false;
    if (!P.enabled) {
      this.phase = 'PROGRESS';
      return;
    }
    if (!this.attacking) {
      // Без мяча фазы нет. Держим PROGRESS (тождество), чтобы обороняющаяся
      // команда жила ровно по прежним числам
      this.setPhase('PROGRESS', 0);
      this.counterT = 0;
      return;
    }

    // МОМЕНТ ОТБОРА. Соперник впереди мяча ещё не построился — это контратака,
    // и она перебивает любые зоны: бежать надо сейчас, а не когда мяч дойдёт
    // до чужой трети
    // Острота контратаки — командный рычаг стиля: Италия-98 при своём самом
    // плотном блоке имела и самый быстрый переход (три фигуры, летящие вперёд
    // за две передачи), Германия-98 — наоборот
    if (won && this.oppBehindBall(ball) < P.counter.maxBehind * this.style.counterK) {
      this.setPhase('COUNTER', P.hold);
      this.counterT = P.counter.window * this.style.counterK;
      return;
    }
    // Контратака живёт своим окном и КОЛИЧЕСТВОМ ПЕРЕДАЧ: после четвёртой это
    // уже не контратака, а позиционная атака, как её ни называй
    if (this.phase === 'COUNTER') {
      if (this.counterT > 0 && this.seqPasses < P.counter.maxPasses) return;
      this.counterT = 0;
    }

    if (this.phaseLock > 0) return;   // обязательство: фазу не пересматриваем

    // Атака в финальной трети заглохла и передачи лучше порога нет — надо не
    // лезть напролом, а ОТКАТИТЬ и перестроиться. Без этой фазы владелец под
    // опекой обязан был либо терять мяч, либо бить с плохой позиции
    if (this.phase === 'CREATE' && this.phaseT > P.calm.stall &&
        (this._passBest || 0) < P.calm.passFloor) {
      this.setPhase('CALM', P.calm.ttl);
      return;
    }
    if (this.phase === 'CALM' && this.phaseT < P.calm.ttl) return;

    // Розыгрыш от своих ворот под прессингом, короткого паса нет — длинный
    // вперёд. Это осознанный выбор, а не отчаяние: прямая игра — такой же
    // способ развития атаки, как позиционная
    const zone = this.zonePhase(ball);
    if (zone === 'BUILD' && (this._passBest || 0) < P.direct.passFloor) {
      this.setPhase('DIRECT', P.direct.ttl);
      return;
    }
    if (this.phase === 'DIRECT' && this.phaseT < P.direct.ttl) return;

    this.setPhase(zone, P.hold);
  }

  // Зона мяча с ГИСТЕРЕЗИСОМ: граница трети, пройденная туда-сюда, не должна
  // перещёлкивать фазу. Тот же приём, что у флага «широкий» и у опеки
  zonePhase(ball) {
    const P = this.ai.phase;
    const F = CONFIG.field;
    // 0 = наша лицевая, 105 = чужая
    const depth = this.side * ball.mesh.position.x + F.length / 2;
    const h = P.zoneHyst;
    const buildTo = this.phase === 'BUILD' ? P.buildTo + h : P.buildTo - h;
    const createFrom = this.phase === 'CREATE' ? P.createFrom - h : P.createFrom + h;
    if (depth < buildTo) return 'BUILD';
    if (depth > createFrom) return 'CREATE';
    return 'PROGRESS';
  }

  setPhase(id, lock) {
    if (this.phase !== id) {
      this.phase = id;
      this.phaseT = 0;
    }
    this.phaseLock = Math.max(this.phaseLock, lock);
  }

  // Коэффициенты текущей фазы. Один вход для всех потребителей — и он же
  // выключатель ablation: `ai.phase.enabled = false` возвращает тождество
  phaseCfg() {
    const P = this.ai.phase;
    if (!P.enabled) return P.levels.PROGRESS;
    return P.levels[this.phase] || P.levels.PROGRESS;
  }

  // Сколько соперников успело вернуться за линию мяча. Это и есть мера
  // «построился ли блок»: контратака имеет смысл, только пока их мало
  oppBehindBall(ball) {
    const bx = ball.mesh.position.x;
    let n = 0;
    for (const o of this.opponents) {
      if (o.isKeeper) continue;
      if (this.side * (o.group.position.x - bx) > 0) n++;
    }
    return n;
  }

  // ===== РОЗЫГРЫШ УГЛОВОГО (31.07.2026) =====
  // Расстановка АТАКУЮЩЕЙ команды по выбранной схеме. Точки кладём в ту же
  // карту `boxRuns`, которой пользуется подача с игры, — исполнение в
  // fieldplayer.js уже написано (arrive + спринт), новой ветки движения не
  // нужно ни одной. Исполнитель углового в раздачу не входит: он у флажка.
  //
  // Раздаём ВЕНГЕРСКИ-ПРОСТО: точка достаётся тому, кто до неё ближе, и по
  // порядку важности ролей в схеме. Точной оптимизации тут не нужно — важно,
  // чтобы на ближней штанге стоял ОДИН, а не трое, и чтобы дальняя не осталась
  // пустой: именно это, а не миллиметры, отличает розыгрыш от толпы
  armCornerAttack(restart, routine) {
    const F = CONFIG.field;
    this.boxRuns.clear();
    if (!routine || !routine.spots || !routine.spots.length) return;
    const pool = this.fieldPlayers.filter((p) => p !== restart.taker);
    for (const spot of routine.spots) {
      if (!pool.length) break;
      const w = spotToWorld(spot, this.side, restart.z, F.length / 2);
      let bi = 0;
      let bd = Infinity;
      pool.forEach((p, i) => {
        const pp = p.group.position;
        let d = Math.hypot(pp.x - w.x, pp.z - w.z);
        // Нападающие идут в штрафную, защитники остаются сзади: без этого
        // на дальнюю штангу приезжал центральный защитник, а форвард шёл
        // сторожить свою половину — розыгрыш выглядел бы случайным
        d += (p.inDefence ? 22 : 0) - cornerBias(p,spot);
        if (this.style.tactics && p.inDefence && p.ability.traits.late && spot.role==='far') d-=20;
        if (routine.id==='near-flick' && spot.role==='flick' &&
            p.homeIdx===this.style.tactics?.setPieces?.near) d-=28;
        if (d < bd) { bd = d; bi = i; }
      });
      this.boxRuns.set(pool[bi], w);
      pool.splice(bi, 1);
    }
    this._setPieceT = this.ai.setPiece.ttl;
  }

  // Расстановка ОБОРОНЯЮЩЕЙСЯ команды. Точки — в `airGuards`, ту же карту
  // использует выход на подачу с игры, и ветка движения там тоже готова.
  // Точки нарочно НЕ покрывают всю штрафную: смешанная оборона — это двое
  // зонально плюс штанга, остальное доигрывает обычная персональная опека.
  // Накрой всё зонально — и подача перестанет иметь смысл в принципе
  armCornerDefend(restart) {
    const F = CONFIG.field;
    const D = setPieces().corner.defend;
    this.airGuards.clear();
    if (!D || !D.spots || !D.spots.length) return;
    // Обороняющаяся команда защищает СВОИ ворота, а координаты схемы заданы
    // от атакуемой лицевой. Сторона у нас −side, поэтому знак берём свой
    const pool = this.fieldPlayers.slice();
    for (const spot of D.spots) {
      if (!pool.length) break;
      const w = spotToWorld(spot, -this.side, restart.z, F.length / 2);
      let bi = 0;
      let bd = Infinity;
      pool.forEach((p, i) => {
        const pp = p.group.position;
        let d = Math.hypot(pp.x - w.x, pp.z - w.z);
        // Здесь наоборот: на штанги и в зону идут ЗАЩИТНИКИ
        d += (p.outlet ? 22 : 0);
        if (d < bd) { bd = d; bi = i; }
      });
      this.airGuards.set(pool[bi], w);
      pool.splice(bi, 1);
    }
    this.airGuardT = this.ai.setPiece.ttl;
    this._setPieceT = this.ai.setPiece.ttl;
  }

  runLimit() {
    const A=this.ai;
    return Math.min(A.attack.offBall.maxInSpace,this.phaseCfg().maxInSpace) +
      (this.urgency>.6 ? A.gameState.runBoost : 0);
  }

  // Сколько движений без мяча идёт ПРЯМО СЕЙЧАС. Считается по живым слотам,
  // а не по счётчику запусков: рывок, который уже кончился, бюджет не занимает.
  // Игра третьего считается в бюджете и ЗАРЯДОМ (_thirdArm) — иначе между
  // взводом связки и первым касанием адресата слот выглядит свободным, и
  // тренер успевает назначить поверх неё ещё один забег
  runBudget() {
    let inSpace = 0;
    if (this.runner) inSpace++;
    if (this.overlapper) inSpace++;
    if (this.thirdMan || this._thirdArm) inSpace++;
    if (this.decoy) inSpace++;
    return { inSpace, toFeet: this.shortRunner ? 1 : 0 };
  }

  // СЕРИЯ ВЛАДЕНИЯ. Открывается, как только мяч стал нашим, и закрывается на
  // потере — тогда же её итоги уходят в статистику. Это не украшение отчёта:
  // счёт голов «сумбур» не ловит (замер 31.07: 1.5 гола за матч и на сборке
  // до правок, и после), а вот «сколько передач живёт наша атака и на сколько
  // метров она продвигает мяч» — ловит сразу. Эталоны реального футбола:
  // 89 % серий укладываются в 1–5 передач, средняя серия АПЛ живёт 9.6–10.4 с
  // и продвигает мяч на 12.1–12.6 м вперёд (Opta Analyst 2024/25 и 2025/26).
  updateSequence(dt, ball) {
    // Таймеры фазы идут КАЖДЫЙ КАДР, а решение о смене принимается на такте
    // тренера: обязательство, которое тает раз в четверть секунды, — это не
    // обязательство
    this.phaseT += dt;
    if (this.phaseLock > 0) this.phaseLock -= dt;
    if (this.counterT > 0) this.counterT -= dt;

    // Пас закрывается в момент реального касания, включая игру в одно касание.
    if (this._passWait && (this._passWait.t -= dt) <= 0) this._passWait = null;

    const mine = this.match.possession === this;
    const bx = ball.mesh.position.x;
    if (mine && !this.seqLive) {
      this.seqLive = true;
      this._justWon = true;
      this.seqPasses = 0;
      this.seqT = 0;
      this.seqStartX = bx;
      this.bump('seq');
    } else if (mine) {
      this.seqT += dt;
    } else if (this.seqLive) {
      this.seqLive = false;
      // Десятые доли секунды — чтобы сумма осталась целым числом и не копила
      // ошибку сложения дробей за 8 матчей автосимуляции
      this.bump('seqTime', Math.round(this.seqT * 10));
      // Продвижение считается ПО ХОДУ АТАКИ (side), поэтому откат назад
      // честно уходит в минус: серия, вернувшая мяч своему вратарю, не
      // должна выглядеть такой же полезной, как доведшая его до штрафной
      this.bump('seqProg', Math.round(this.side * (bx - this.seqStartX)));
      if (this.seqPasses >= 4) this.bump('seqLong');
    }
  }

  // ЗАНЯТИЕ ШТРАФНОЙ (ресёрч 15, раздел 5.2). Атака дошла до финальной трети —
  // четверо занимают ЧЕТЫРЕ РАЗНЫЕ точки: ближняя штанга, «золотая зона»
  // между вратарской и точкой пенальти, дальняя штанга и ТРЕЙЛЕР у линии
  // штрафной под прострел. Раньше врывания включались только из флангового
  // коридора и только на три точки без трейлера — прострел было некому
  // замыкать, и главное оружие финальной трети не работало вовсе.
  updateBoxRuns(ball) {
    const B = this.ai.attack.offBall.box;
    const F = CONFIG.field;
    // Подача уже в полёте: рывки НЕ отменяем — штанги и подбор держатся до
    // прилёта (иначе врывания умирали в момент удара по мячу, грабля 18.07)
    if (this.crossAir > 0) return;
    // Расстановка по схеме розыгрыша (угловой) — тоже. Она живёт в этой же
    // карте, и общий пересчёт стёр бы её в первом же кадре: мяч на угловом
    // лежит далеко от штрафной, а значит ни один из триггеров ниже не пройдёт
    if (this._setPieceT > 0) return;
    const prev = new Map(this.boxRuns);
    this.boxRuns.clear();
    if (!this.attacking) return;
    const bp = ball.mesh.position;
    const goalX = this.attackGoalX;
    // Триггер — по ГЛУБИНЕ мяча, а не радиусом от центра ворот: радиус съедала
    // ширина, и с фланга финальной трети (классическая позиция для подачи)
    // штрафную не занимал НИКТО — подавать было некому
    // Под фланг и откат выбегаем раньше, в том числе когда мяч у самой бровки:
    // иначе у лицевой он ждёт партнёров.
    const early = this.idea.kind === 'wing' && Math.abs(bp.z) > this.ai.attack.cross.flankZExit ?
      this.ai.idea.early : 0;
    if (this.side * bp.x < F.length / 2 - B.fromGoal - early) return;
    if (!early && Math.abs(bp.z) > B.maxZ && this.side*bp.x<F.length/2-this.ai.attack.cross.pullback.deep) return;

    const wide=this.ai.attack.cross;
    const targets=boxTargets(bp,goalX,this.style.boxRunners,this.line);
    const deep=atByline(bp,goalX);
    // Кандидаты: атакующая шестёрка, кроме занятых ролями. Поддерживающего
    // НЕ забираем: если в штрафную уйдут все, владельцу некому отдать, он
    // упрётся в защитника и потеряет мяч — замер показал падение ударов
    // втрое, когда в коробку врывались четверо из шести.
    // Раннера и подключившегося фулбека тоже исключаем: их ветки в
    // fieldplayer.js стоят ВЫШЕ boxRuns, и назначенная точка просто пропадала.
    // А вот догоняющего (chaser) исключать нельзя: при мяче у партнёра его
    // ветка всё равно не работает, а игрока из штрафной он забирал
    const pool = this.attackers
      .filter((p) => p !== this.match.toucher && p !== this.match.controlled &&
        p !== this.receiver && p !== this.shortRunner && p !== this.supporter &&
        p !== this.runner && p !== this.overlapper && p!==this.thirdMan && p!==this.decoy &&
        !p.fall && !(p.downT>0 || p.tackleT>0));
    // Мяч у самой лицевой — подключаем и крайних защитников: в штрафной
    // должны быть тела, иначе подача уходит в никуда
    if (this.side * bp.x > F.length / 2 - 20) {
      for (const fb of this.fullbacks) {
        if (fb && fb.inDefence && fb !== this.match.toucher && fb !== this.overlapper &&
            fb!==this.receiver && fb!==this.runner && fb!==this.shortRunner && fb!==this.match.controlled &&
            !fb.fall && !(fb.downT>0 || fb.tackleT>0) && !pool.includes(fb)) pool.push(fb);
      }
    }
    for (const t of targets) {
      if (!pool.length) break;
      let bi = -1;
      let bd = Infinity;
      pool.forEach((p, i) => {
        if(deep && !canJoin(p,t.x,t.z))return;
        const pp = p.group.position;
        // Фора прежнему исполнителю ЭТОЙ ЖЕ точки: назначения пересчитываются
        // каждые coachTick, и без гистерезиса игроки меняются точками на бегу
        const was = prev.get(p);
        const same = was && Math.abs(was.x - t.x) < 0.6 && Math.abs(was.z - t.z) < 0.6;
        // Ролевая фора и гистерезис — обе в МЕТРАХ и складываются: рывок под
        // подачу даёт 7 голов на 100 обслуженных, вдвое больше рывка за спину,
        // поэтому столб и поачер обязаны выигрывать конкурс за точку у опорного
        const d = Math.hypot(pp.x - t.x, pp.z - t.z)
          - p.mods.bBox - (p.ability.traits.post && t.post ? wide.pullback.post : 0)
          - (t.late && p.ability.traits.late ? wide.pullback.late : 0) - (same ? B.stickBonus : 0);
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      if(bi<0)continue; // Никто не успеет к штанге, проверим следующую точку.
      this.boxRuns.set(pool[bi], t);
      pool.splice(bi, 1);
    }
  }

  // ПРИХОД В НОГИ (coming short, ресёрч 15, раздел 5.2 тип №4).
  // Владельца прессингуют и безопасного паса нет — партнёр обязан ПОКАЗАТЬСЯ
  // накоротке сам, а не ждать в своей зоне. Без этого владелец под прессингом
  // вынужден вести мяч до потери: именно поэтому «легче самому бежать».
  // Точка — на отрезке владелец→партнёр в short.dist метрах от владельца,
  // сдвинутая прочь от ближайшего соперника (открыть угол передачи).
  tryComingShort(ball) {
    const AI = this.ai;
    const C = AI.attack.offBall;
    const S = C.short;
    const owner = this.match.toucher;
    if (this.shortRunner) return;
    if (!owner || owner.team !== this || owner.isKeeper) return;
    const op = owner.group.position;

    // Прессингуют ли владельца
    let press = Infinity;
    for (const o of this.opponents) {
      if (o.isKeeper) continue;
      const p2 = o.group.position;
      const d = Math.hypot(p2.x - op.x, p2.z - op.z);
      press=Math.min(press,d);
    }
    if (press > S.pressDist) return;

    // Уже есть надёжная опция — открываться накоротке незачем. Смотрим ЛУЧШИЙ
    // счёт последней оценки (this._passBest), а не результат нового вызова:
    // choosePass возвращает вариант, вытянутый софтмаксом, и сравнение с
    // порогом превращалось в бросок монеты (плюс лишний полный проход по
    // одиннадцати партнёрам каждый такт тренера)
    if ((this._passBest || 0) >= S.safeOption) return;

    // Кандидат: ближний свободный партнёр, не занятый другой ролью
    let best=null,spot,cost=Infinity;
    for(const p of this.players) {
      if(p===owner || p.isKeeper || p===this.link?.runner || p===this.match.controlled ||
         p===this.runner || p===this.overlapper || p===this.receiver || p===this.thirdMan ||
         p===this.decoy || p.runCd>0 || p.downT>0 || p.tackleT>0 || p.fall || p.slideRecover ||
         (AI.drop.cost>0 && p===this.dropped) ||
         (p.centreBack && op.x*this.side>S.dist))continue;
      const q=p.group.position;
      const dx=q.x-op.x,dz=q.z-op.z,d=Math.hypot(dx,dz);
      if(d<S.minGap || d>S.maxGap)continue;
      const target=nearTarget(this,op,dx,dz,d,S.dist);
      if(!target)continue;
      const {lane,free}=corridor(this,op,target);
      // Первым на помощь идёт дирижёр, форвард остаётся у чужой линии.
      const value=d-p.mods.bShort-Math.min(free,lane)+dropCost(p,op.x*this.side)-
        (p===this.director.p ? AI.director.help : 0);
      if(value<cost){best=p;spot=target;cost=value;}
    }
    if(!best)return;
    this.shortRunner=best;
    if(best.outlet)this.dropped=best;
    this.shortTarget=spot;
    this.shortTimer = S.ttl;
    best.runCd = C.cooldown * best.mods.runCdK;
    this.bump('short');
  }

  // Занятый коридор можно использовать повторно. Новый рывок
  // резервирует место, но начинается только на касании адресата.
  armThirdMan(a,pass) {
    const limit=Math.min(this.ai.attack.offBall.maxInSpace,this.phaseCfg().maxInSpace);
    const room=!this.thirdMan && this.runBudget().inSpace<limit;
    const link=findThird(this,a,pass,room);
    if(!link)return;
    this.link=link;
    if(!link.existing)this._thirdArm=link;
  }

  // ЛОЖНЫЙ РЫВОК. Единственное движение в игре, которое оптимизирует
  // пространство ПАРТНЁРА: обманщик уводит своего опекуна вбок из канала, куда
  // бежит настоящий раннер. Мяч он не просит НИКОГДА (choosePass его
  // пропускает) — иначе обман превращается в обычное открывание.
  tryDecoy(ball) {
    const C = this.ai.combo.decoy;
    const F = CONFIG.field;
    const main = this.runner || this.thirdMan || this.overlapper;
    const target = this.runnerTarget || this.thirdManTarget || this.overlapTarget;
    if (!main || !target) return;
    const bp = ball.mesh.position;
    if (this.side * bp.x < F.length / 2 - 40) return; // только у чужих ворот
    const deep=atByline(bp,this.attackGoalX);

    let best = null;
    let bestD = Infinity;
    for (const p of this.attackers) {
      if (p===this.runner || p===this.thirdMan || p===this.overlapper || p===this.link?.runner ||
          p.runCd>0 || p===this.match.toucher || p.downT>0 || p.tackleT>0 || p.fall) continue;
      if (p === this.receiver || p === this.shortRunner ||
          p === this.match.controlled || this.boxRuns.has(p)) continue;
      if(deep && !drawsMarker(this,p))continue;
      const pp = p.group.position;
      const d = Math.hypot(pp.x - target.x, pp.z - target.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best) return;

    // Уводим ПРОЧЬ от канала настоящего рывка и вперёд — опекун идёт следом
    const pp = best.group.position;
    const away = Math.sign(pp.z - target.z) || (matchRandom.next() < 0.5 ? -1 : 1);
    this.decoy = best;
    this.decoyTarget = {
      x: Math.max(-F.length / 2 + 5,
        Math.min(F.length / 2 - 5, pp.x + this.side * C.dist * 0.6)),
      z: Math.max(-F.width / 2 + 3,
        Math.min(F.width / 2 - 3, pp.z + away * C.awayZ)),
    };
    this.decoyTimer = C.ttl;
    best.runCd = this.ai.attack.offBall.cooldown;
  }

  // Подача исполнена (ресёрч 11): считаем точку приземления честной
  // мини-симуляцией полёта и назначаем ЗАМЫКАЮЩЕГО — того, кто прибежит
  // к точке ближе всего к моменту прилёта (врывание на скорости, а не
  // ожидание под мячом). Он становится receiver и атакует прилёт.
  // Возвращает замыкающего (человеку туда передаётся курсор, как в PES).
  onCrossStruck(ball) {
    // Точка прилёта: сперва на высоте замыкания; низовой прострел (мяч не
    // поднимается до головы) считаем по колену — курсор нужен и там
    // (фидбек Олега 22.07: на прострелах замыкающий не назначался вовсе)
    let land = predictLanding(ball, CONFIG.player.aerial.contactY);
    if (!land || land.t < 0.18) {
      const low = predictLanding(ball, 0.4);
      land = low && low.t >= 0.18 ? low : null;
    }
    if (!land) return null; // мгновенный тычок — не фланговый эпизод
    this.crossAir = land.t + 0.4;

    // Соперник обязан узнать о подаче ТУТ ЖЕ, и раньше собственных наших
    // проверок: даже если замыкать некому, обороне на этот мяч выходить.
    // Вызовов onCrossStruck четыре (match.js, player.js, fieldplayer.js), и
    // вешать защитную половину на каждый — верный способ забыть один: новый
    // вид подачи молча остался бы без сопротивления. Поэтому зеркало здесь
    const foe = this.match.otherTeam(this);
    if (foe && foe.onCrossDefend) foe.onCrossDefend(ball, land);
    if (!this.match.restart) foe?.memory.note('cross');

    // Кандидаты: врывающиеся + вся группа полузащиты и нападения
    // Если угловой действительно идёт на ближнюю, адресат по схеме
    // первым решает, успевает ли он на мяч. При промахе подающего
    // или позднем рывке партнёры подберут мяч по месту.
    const r=this.match.restart;
    const near=r?.team===this && r.routine?.id==='near-flick'
      ? this.roster[this.style.tactics?.setPieces?.near] : null;
    const assigned=near && this.boxRuns.get(near);
    const toPost=assigned && Math.hypot(land.x-assigned.x,land.z-assigned.z)<4;
    const pool = [...this.boxRuns.keys(), ...this.attackers]
      .filter((p, i, arr) => arr.indexOf(p) === i &&
        p !== this.match.toucher && !p.isKeeper);
    if (!pool.length) return null;

    // Лучший — минимальный «зазор» между временем добегания и полётом:
    // прибежать К ПРИЛЁТУ (удар в движении) ценнее, чем стоять под мячом
    const spd = CONFIG.player.speed * CONFIG.player.sprintFactor;
    let best = null;
    let bestCost = Infinity;
    for (const p of pool) {
      const pp = p.group.position;
      const need = Math.hypot(land.x - pp.x, land.z - pp.z) / (spd * (p.fitness?.pace(1) ?? 1));
      const slack = land.t - need;
      if (toPost && p===near && slack>=.09 && p.downT<=0 && p.tackleT<=0 && p.kickCooldown<=0) {
        best=p;
        break;
      }
      // Опоздание штрафуем жёстко: лучше тот, кто успевает с небольшим запасом
      const cost = slack >= 0 ? slack - .18*p.ability.instinct -
        (this._setPieceT>0 && p.ability.traits.post ? .28 : 0) : 3 - slack * 6;
      if (cost < bestCost) {
        bestCost = cost;
        best = p;
      }
    }
    if (!best) return null;
    this.receiver = best;
    this.receiveSpace = ball.vel.y>2 && this.leadsRunner(best,ball,land);
    this.receiveTarget = { x: land.x, z: land.z };
    if(ball.vel.y>2 && this===this.match.humanTeam)this.receiveTarget.crosser=this.match.lastTouch;
    this.receiveTimer = Math.max(this.ai.receiveGiveUp, land.t + 0.8);
    return best;
  }

  // ВЫХОД ЗАЩИТНИКА НА ПОДАЧУ — зеркало onCrossStruck для обороняющихся.
  // Кто-то обязан играть В МЯЧ, а не в человека: персональная опека ставит
  // защитника goal-side, то есть ЗА спиной врывающегося, и на верховой мяч он
  // не претендует вовсе (замер tools/defence-rig.js → crossDuel до правки:
  // атака 60 %, оборона 0 %, вратарь 0 %).
  //
  // Выбираем по тому же критерию, что атака, — минимальному времени прихода
  // в точку прилёта. Вратарь сюда не входит: у него своя ветка выхода
  // (tryClaim), и две логики на один мяч уже ловились в проекте как «двое
  // бегут, никто не играет». Управляемый человеком тоже не входит — за него
  // решает Олег, и это заодно делает механику компьютерной по построению.
  onCrossDefend(ball, land) {
    const G = this.defence.aerialGuard;
    this.airGuards.clear();
    this.airGuardT = 0;
    if (!G || G.count <= 0 || !land) return;
    // Подача не в нашу зону — не наше дело
    const F = CONFIG.field;
    const depth = F.length / 2 + this.side * land.x;   // м от НАШИХ ворот
    if (depth > G.range) return;

    const spd = CONFIG.player.speed * CONFIG.player.sprintFactor * this.ai.speedFactor;
    const pool = this.players.filter((p) =>
      !p.isKeeper && p !== this.match.controlled && p.downT <= 0 && p.tackleT <= 0);
    const cand = [];
    for (const p of pool) {
      const pp = p.group.position;
      const need = Math.hypot(land.x - pp.x, land.z - pp.z) / (spd * (p.fitness?.pace(1) ?? 1));
      // ЕДИНСТВЕННОЕ УСЛОВИЕ — УСПЕТЬ К МЯЧУ, а не «успеть раньше соперника».
      // Первая редакция требовала выиграть гонку у ближайшего атакующего, и
      // замер показал, чего это стоит: выбрасывалось 0.1 защитника из двух
      // заказанных, то есть механика не работала вовсе. Иначе и быть не могло —
      // подача летит РОВНО туда, где уже стоит врывающийся, и «раньше него» не
      // успевает никто. Но борьба на втором этаже и есть встреча двоих в одной
      // точке: защитник не обязан выигрывать гонку, он обязан ПРИЙТИ.
      // Предохранитель остаётся, только он теперь про безнадёжность: опоздал
      // больше чем на `late` — не беги, оголишь зону, а мяч всё равно не тронешь
      if (need > land.t + G.late) continue;
      cand.push({ p, cost: need });
    }
    if (!cand.length) return;
    cand.sort((a, b) => a.cost - b.cost);
    for (const c of cand.slice(0, G.count)) {
      this.airGuards.set(c.p, { x: land.x, z: land.z });
    }
    if (this.airGuards.size) this.airGuardT = land.t + G.ttl;
  }

  // Оценка support spots (веса Params.ini Бакленда + свободная зона):
  // безопасный пас 2.0, ударная позиция 1.0, оптимальная дистанция до 2.0
  updateBestSpot(ball) {
    const SP = this.ai.attack.spot;
    const AI = this.ai;
    const bp = ball.mesh.position;
    const goalX = this.attackGoalX;
    const opp = this.opponents;
    let best = null;
    let bestScore = -1;
    for (const s of this._spots) {
      let score = 1;
      if (isPassSafe(bp.x, bp.z, s.x, s.z, 22, opp)) score += SP.passSafeScore;
      if (Math.hypot(goalX - s.x, s.z) < AI.shootRange + 4) score += SP.canScoreScore;
      const d = Math.hypot(s.x - bp.x, s.z - bp.z);
      const t = Math.abs(SP.optimalDist - d);
      if (t < SP.optimalDist) score += SP.distScore * (SP.optimalDist - t) / SP.optimalDist;
      score += SP.spaceScore * freeSpace(s.x, s.z, opp);
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    this.bestSpot = best;
  }

  // Запуск забегания за спину (триггер из GameplayFootball): раннер — ближний
  // к точке впереди владельца атакующий; рывок случается, если он не слишком
  // далеко для паса и рядом с ним мало защитников. Цель — за линию обороны.
  tryStartRun(ball) {
    const R = this.ai.attack.runs;
    const F = CONFIG.field;
    const owner = this.match.toucher;
    if (!owner || owner.team !== this) return;
    const op = owner.group.position;
    const fx = op.x + this.side * R.focusAhead;

    let runner = null;
    let bd = Infinity;
    for (const p of this.attackers) {
      if (p === owner || p === this.receiver || p === this.supporter || p===this.link?.runner ||
          p===this.shortRunner || p===this.thirdMan || p===this.decoy || p===this.overlapper ||
          p.runCd>0 || p.downT>0 || p.tackleT>0 || p.fall || p === this.match.controlled) continue;
      if (p.fitness?.reserve < CONFIG.player.fitness.freshRun) continue;
      // Ролевая фора: рывок за спину — самое сильное отличие ролей в футболе
      // вообще (нападающий 5.13 раза за 90 минут против 0.06 у центрального
      // защитника, разница в 85 раз). При весе 0.5 фора ровно 0 м
      const d = Math.hypot(p.group.position.x - fx, p.group.position.z - op.z)
        - p.mods.bBehind;
      if (d < bd) {
        bd = d;
        runner = p;
      }
    }
    if (!runner) return;

    const rp = runner.group.position;
    const dOwner = Math.hypot(rp.x - op.x, rp.z - op.z);
    const distanceRating = Math.sqrt(Math.max(0, 1 - dOwner / R.maxDist));

    // Цель — за фактическую линию защиты соперника, ближе к центру (канал)
    const oppTeam = this.match.otherTeam(this);
    let tx = oppTeam.defLineX + this.side * R.behindLine;
    const maxDepth = F.length / 2 - 8; // не в объятия вратаря
    if (this.side * tx > maxDepth) tx = this.side * maxDepth;
    const tz = Math.max(-18, Math.min(18, rp.z * 0.6));

    // Плотность считаем В ЦЕЛИ РЫВКА, а не за спиной раннера: прежний замер
    // стоял ровно там, ОТКУДА игрок уходит, — то есть в самой гуще блока, и
    // произведение выходило втрое ниже порога. Рывок за спину не запускался
    // в финальной трети никогда
    const nearest = this.opponents
      .map((o) => Math.hypot(o.group.position.x - tx, o.group.position.z - tz))
      .sort((a, b) => a - b)
      .slice(0, 4);
    let density = 1;
    for (const d of nearest) {
      density -= R.densityPenalty * Math.sqrt(Math.max(0, 1 - d / R.densityRadius));
    }
    // Множитель роли стоит на УЖЕ ВЫБРАННОМ раннере, а не на пороге: порог
    // R.trigger перекрыт уровнем сложности в обоих уровнях, и правка порога
    // подралась бы с ним. При весе 0.5 множитель ровно 1.0
    if (distanceRating * density * runner.mods.gBehind < R.trigger) return;

    this.runner = runner;
    this.runnerTarget = { x: tx, z: tz };
    this.runnerTimer = R.durationSec;
    // Кулдаун: без него один и тот же нападающий рвал за спину раз в полсекунды.
    // Работоспособность игрока (work) укорачивает или удлиняет паузу
    runner.runCd = this.ai.attack.offBall.cooldown * runner.mods.runCdK;
    this.bump('run');
  }

  // ОТКРЫВАНИЕ ПОД ПАС, ПОКА КНОПКА ЕЩЁ ЗАЖАТА (правило с 28.07.2026).
  // Просьба Олега про заброс: «чтобы игроки хорошо открывались под него».
  // В FC это отдельная кнопка (Trigger Run на L1/LB), но заводить её некуда и
  // незачем: ЗАМАХ И ЕСТЬ СИГНАЛ НАМЕРЕНИЯ. Человек держит W — тренер заранее
  // отправляет одного партнёра в сектор прицела, и к моменту отпускания кнопки
  // тот уже разогнан. Это ровно тайминг из футбольной методики: бегущий
  // стартует ВО ВРЕМЯ замаха, а не после паса, иначе приезжает на полсекунды
  // позже и упирается в линию.
  //
  // Триггер — БОНУС К ТОЧНОСТИ открывания, а не выключатель: обычные рывки
  // tryStartRun продолжают идти сами по своему таймеру. FC 26 официально шёл
  // ровно в эту сторону — «increased attacking runs to reduce reliance on
  // triggered runs»: если без кнопки никто не бежит, атака ощущается мёртвой.
  armSpaceRun(passer, aim, charge01) {
    const R = this.ai.attack.runs;
    if (!passer || passer.isKeeper) return;
    if (charge01 < R.armFrom) return;          // тап — это накат, рывок ни к чему
    if (this._armCd > 0 || this.runner || this.request) return;
    const F = CONFIG.field;
    const pp = passer.group.position;
    const ax = aim ? aim.x : this.side;
    const az = aim ? aim.z : 0;
    const al = Math.hypot(ax, az) || 1;
    let best = null;
    let bestScore = -Infinity;
    for (const p of this.players) {
      if (p === passer || p.isKeeper || p === this.match.controlled) continue;
      if (p.downT > 0 || p.tackleT > 0) continue;
      const mp = p.group.position;
      const d = Math.hypot(mp.x - pp.x, mp.z - pp.z);
      if (d < 6 || d > R.maxDist) continue;
      const cos = ((mp.x - pp.x) * ax / al + (mp.z - pp.z) * az / al) / d;
      if (cos < R.armCone) continue;
      // Ценим направление по прицелу и свободу зоны ЗА игроком — туда он и побежит
      const tx0 = mp.x + this.side * R.behindLine;
      const score = cos * 10 + freeSpace(tx0, mp.z, this.opponents) * 6 - d * 0.05;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    if (!best) return;
    const rp = best.group.position;
    const oppLine = this.match.otherTeam(this).defLineX;
    let tx = oppLine + this.side * R.behindLine;
    // Рывок обязан быть ВПЕРЁД относительно самого бегущего, иначе «открывание»
    // выродится в бег назад к своим воротам
    if (this.side * (tx - rp.x) < R.armMinGain) tx = rp.x + this.side * R.armMinGain;
    const maxDepth = F.length / 2 - 8; // не в объятия вратарю
    if (this.side * tx > maxDepth) tx = this.side * maxDepth;
    this.runner = best;
    this.runnerTarget = { x: tx, z: Math.max(-20, Math.min(20, rp.z * 0.75)) };
    this.runnerTimer = R.armTtl;
    this._armCd = R.armCd;
  }

  // Пас отдан — пасующий предлагает СТЕНОЧКУ (give-and-go, ресёрч 14):
  // после короткого паса под прессингом рвануть за спину опекуну и получить
  // мяч обратно на ход. Использует общий слот runner — choosePass уже умеет
  // кормить бегущего с приоритетом (passBonus) и упреждением (leadRun),
  // а человеку возврат кладёт пас на ход (W) с обычным ассистом.
  tryFollowRun(passer, passDist) {
    const C = this.ai.combo.oneTwo;
    if (this.runner || !passer || passer.isKeeper || this.receiver?.isKeeper ||
        passer.fitness?.reserve<CONFIG.player.fitness.freshRun) return;
    // БЮДЖЕТ И КУЛДАУН (31.07.2026). Замер вскрыл, что ВСЕ 79 «рывков» за матч
    // на «Профессионале» — это стеночка, а не забегание за спину: она бралась
    // с каждого короткого паса под прессингом (chance 0.95), занимала ОБЩИЙ
    // слот runner и тем самым глушила tryStartRun начисто. То есть главная
    // атакующая механика игры — рывок за спину линии — не запускалась почти
    // никогда, а вместо неё шёл нескончаемый «отдал и побежал», один каждые
    // 4.5 секунды. Ни то ни другое зритель прочесть не успевал
    if (passer.runCd > 0 || passer===this.thirdMan || passer===this.overlapper || passer===this.decoy) return;
    const cfg = this.phaseCfg();
    if (this.runBudget().inSpace >= Math.min(this.ai.attack.offBall.maxInSpace,
      cfg.maxInSpace)) return;
    if (passDist > C.maxPassDist) return;       // стеночка живёт на коротком пасе
    const pp = passer.group.position;
    if (this.side * pp.x < C.minX) return;      // не из своей глубины
    // Рывок оправдан, когда пасующего встречали: прессер рядом
    let oppD = Infinity;
    for (const o of this.opponents) {
      const op = o.group.position;
      const d = Math.hypot(op.x - pp.x, op.z - pp.z);
      if (d < oppD) oppD = d;
    }
    if (oppD > C.pressDist) return;
    if (matchRandom.next() > C.chance) return;       // не каждый пас — заготовка
    this.startWall(passer,false);
    passer.runCd = this.ai.attack.offBall.cooldown;
    // Считаем ОТДЕЛЬНО от забегания за спину: пока стеночка бумпила общий
    // счётчик `run`, отчёт показывал «79 рывков за матч» и выглядел здоровым,
    // хотя забеганий за спину среди них не было почти ни одного
    this.bump('oneTwo');
  }

  // Ручная СТЕНОЧКА (Q/LB + ПАС, фидбек Олега 22.07.2026): игрок сам заказал
  // «отдал — и рванул». Никаких проверок прессинга/дистанции — намерение уже
  // высказано кнопкой. Курсор сразу переходит на адресата (как L1+пас в PES):
  // он встречает мяч, а пасующий-AI рвёт вперёд слотом runner — возврат W.
  startWall(passer,manual) {
    const C=this.ai.combo.oneTwo;
    if(manual)makeRoom(this,passer);
    this.runner=passer;
    this.runnerTarget=wallTarget(this,passer,this.receiver,manual?C.manualDepth:C.runDepth);
    this.runnerTimer=manual?C.manualTtl:C.ttl;
    this._thirdArm=null;
    this.link={via:this.receiver,runner:passer,target:this.runnerTarget,kind:'wall',manual,
      origin:passer.group.position.x,until:this.match.opening+this.runnerTimer};
  }

  startManualOneTwo(passer) {
    this.startWall(passer,true);
    const m = this.match;
    if (m && this === m.humanTeam && this.receiver && this.receiver !== m.controlled) {
      m.setControlled(this.receiver, 0.3);
    }
  }

  // Подключение крайнего защитника (overlap, ресёрч 14): мяч у широкого
  // игрока на фланге в средней/чужой трети — фулбек того же фланга забегает
  // СНАРУЖИ по бровке за линию мяча, растягивая оборону и открывая перевод
  tryOverlap() {
    const C = this.ai.combo.overlap;
    const F = CONFIG.field;
    const owner = this.match.toucher;
    if (!owner || owner.team !== this || owner.isKeeper) return;
    const op = owner.group.position;
    if (Math.abs(op.z) < C.flankZ) return;      // мяч не на фланге
    if (this.side * op.x < C.minX) return;      // рано подключаться
    const relativeZ = this.style.tactics ? this.side*op.z : op.z;
    const fb = this.fullbacks[relativeZ < 0 ? 0 : 1];
    if (!fb || fb === owner || fb === this.match.controlled || fb===this.link?.runner ||
        fb === this.runner || fb === this.receiver || fb===this.shortRunner ||
        fb.downT>0 || fb.tackleT>0 || fb.fall) return;
    const fp = fb.group.position;
    // Ролевой вес забегания И командный fullbackPush — оба сидят в gOverlap.
    // У Бразилии-98 ширину атаки давали ИМЕННО фулбеки (вингеров в схеме нет),
    // у Италии-98 они почти не подключались. При нейтрали множитель ровно 1.0
    if ((this.style.tactics && fb.runCd>0) || fb.fitness?.reserve < CONFIG.player.fitness.freshRun) return;
    const okv = fb.mods.gOverlap;
    if (Math.hypot(fp.x - op.x, fp.z - op.z) > C.triggerDist * okv) return;
    if (this.side * (fp.x - op.x) > 2) return;  // фулбек уже глубже владельца
    // ГЛУБИНА забега ослаблена нарочно. Триггеру множитель идёт целиком (у
    // латераля 3.2 — то есть подключается почти всегда, и это правда про
    // Кафу), а вот глубина при том же множителе давала 48 м и упиралась в
    // кламп: забег переставал быть решением и становился телепортом к лицевой
    const tx = Math.max(-F.length / 2 + 6, Math.min(F.length / 2 - 6,
      op.x + this.side * C.ahead * (1 + (okv - 1) * C.aheadRoleK)));
    // ОВЕРЛАП ИЛИ АНДЕРЛАП — по занятости коридоров (ресёрч 14 §1.4): занята
    // бровка → забегаем ВНУТРЬ, в полупространство; занято полупространство →
    // идём снаружи. Внешнее подключение кончается подачей, внутреннее — УДАРОМ,
    // и именно оно работает против низкого блока
    const wideZ = Math.sign(op.z) * (F.width / 2 - C.wideZ);
    const innerZ = Math.sign(op.z) * C.underlapZ;
    const preference=fb.ability.traits.cutIn ? 2 : fb.ability.traits.cross ? -2 : 0;
    const tz = freeSpace(tx, innerZ, this.opponents) + C.underlapBias + preference >=
      freeSpace(tx, wideZ, this.opponents) ? innerZ : wideZ;
    if(atByline(op,this.attackGoalX) && !canJoin(fb,tx,tz))return;
    this.overlapper = fb;
    this.overlapTarget = { x: tx, z: tz };
    this.overlapTimer = C.durationSec;
    // Личный кулдаун ставился в приходе в ноги, ложном рывке и игре третьего,
    // а в подключении фулбека и забеге за спину — НЕТ. Один и тот же крайний
    // защитник мог подключаться подряд весь матч
    fb.runCd = this.ai.attack.offBall.cooldown * fb.mods.runCdK;
    this.bump('overlap');
  }

  // Высота линии защиты — считается ОТ МЯЧА (ресёрч 09: формула UvA/RoboCup):
  // мяч у чужих ворот — линия у центра, мяч катится к нам — линия отступает,
  // но никогда не прижимается к ленточке (lineMinDepth). Лечит фидбек Олега
  // «защитники жмутся к линии ворот».
  defLineTarget(ball) {
    const D = this.defence;
    const F = CONFIG.field;
    const bp = ball.mesh.position;
    // Продвижение мяча: 0 = у наших ворот, 1 = у чужих
    const ballDepth = this.side * bp.x + F.length / 2;
    const adv = Math.max(0, Math.min(1, ballDepth / F.length));
    // Высота линии — главный командный рычаг стиля. В data/styles.json она
    // задана В МЕТРАХ (26 катеначчо … 40 Голландия-98), чтобы таблицу можно
    // было сверять с ресёрчем напрямую; сюда приходит множителем к mentality.
    // Уровень сложности при этом остаётся единственным писателем самого поля
    // Привычка соперника к пасам за спину опускает линию (src/ai/memory.js).
    let depth = D.lineMinDepth + D.lineRange * adv * D.mentality * this.style.lineK -
      this.memory.drop;
    // Концовка при неравном счёте: горящий поднимает линию, ведущий садится.
    // urgency = 0 в обычном матче — тождество, ничего не меняется
    const G = this.ai.gameState;
    if (this.urgency) {
      depth += this.urgency > 0 ? this.urgency * G.lineUp : this.urgency * G.lineDown;
    }
    // Пока ждём, пасующий спокойно поднимает голову: линия отступает и бережёт
    // место за спиной. На броске она поджимает, мячу некуда выйти.
    if (this.rhythm.mode) depth += waiting(this) ? -D.rhythm.drop : D.rhythm.step;
    // Линия держится глубже мяча (goal-side) минимум на зазор
    depth = Math.min(depth, ballDepth - D.lineBallGap);
    depth = Math.max(D.lineMinDepth, Math.min(F.length / 2 + 8, depth));
    return this.ownGoalX + this.side * depth;
  }

  // Страхующий (cover): второй по близости к мячу полевой — встаёт за спиной
  // прессингующего под углом к центру, ловит обыгрыш и прострел
  pickCoverer(ball) {
    const D = this.defence;
    const spot = coverPoint(this, ball);
    let best = null;
    let bestD = Infinity;
    for (const p of this.fieldPlayers) {
      if (p === this.match.controlled || p === this.chaser || p.downT > 0 ||
        p.tackleT > 0 || p.ai?.feint || p.slideRecover) continue;
      // Роль входит в стоимость: раньше страхующим становился просто второй по
      // близости к мячу, то есть регулярно НАПАДАЮЩИЙ — он уезжал за спину
      // прессингующему, и при отборе впереди не оставалось никого, кому отдать
      // Подстрахует тот, кто первым закроет нужную зону. После обыгрыша
      // не ждём, пока догоняющий пробежит сквозь владеющего мячом.
      const q=p.group.position;
      const late=(q.x-ball.mesh.position.x)*this.side>0;
      const d=Math.hypot(spot.x-q.x,spot.z-q.z) + (late?D.cover.late:0) -
        (p===this.coverer?D.cover.stability:0) + (this.style.tactics?.shape?.[p.duty??p.homeIdx]?.[2] ?? CONFIG.formation.roles[p.duty??p.homeIdx].defOff) * D.coverRoleK -
        2*p.ability.position - (p.ability.traits.cover || p.ability.traits.screen ? 1.5 : 0);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // Персональный разбор в своей трети (гибрид MarliK/PES Mark Man):
  // свободные защитники разбирают ближних к нашим воротам соперников.
  // Дальше своей трети — чистая зона (линия), как Mark Zone в PES.
  updateMarks(ball) {
    const D = this.defence;
    const F = CONFIG.field;
    // Прежний разбор снимаем ДО очистки: при досрочном выходе (мы в атаке, мяч
    // ещё далеко) карта обязана обнулиться вместе с самой опекой, иначе через
    // минуту защитник получит фору за подопечного из прошлого эпизода
    this._markPrev = new Map(this.marks);
    this.marks.clear();
    if (this.attacking) { this._markPrev.clear(); return; }
    const bp = ball.mesh.position;
    const ballDepth = this.side * bp.x + F.length / 2;
    // Командный press: где вообще начинается персональный разбор. Уровень
    // сложности перекрывает само поле (35/42/50 м), стиль множит поверх
    if (ballDepth > D.markThird * this.style.pressK) return;

    const gx = this.ownGoalX;
    const threats = this.opponents
      .filter((o) => !o.isKeeper && o!==this.match.toucher && o.downT<=0 && this.side*o.group.position.x<2)
      .sort((a, b) =>
        Math.hypot(a.group.position.x - gx, a.group.position.z) -
        Math.hypot(b.group.position.x - gx, b.group.position.z));
    // Защитники первой линии, не занятые прессингом/страховкой/человеком
    const free = this.backs.filter((p) =>
      p !== this.chaser && p !== this.coverer && p !== this.match.controlled &&
      p.downT <= 0 && p.tackleT <= 0 && !p.ai?.feint);
    // ГИСТЕРЕЗИС ОПЕКИ (31.07.2026). Карта разбора пересобиралась С НУЛЯ на
    // каждом такте тренера (4–6 раз в секунду), и два защитника с почти равной
    // дистанцией до соперника менялись подопечными столько же раз в секунду.
    // На экране это читается как «оборона суетится»: фигуры дёргаются между
    // двумя целями, ни одна из них по-настоящему не закрыта. Приём тот же, что
    // уже написан ниже в trackRunners: прежнему опекуну даётся фора в метрах.
    // Заводить таймер не нужно — фора в дистанции сама по себе делает смену
    // подопечного событием, а не дрожанием
    const prev = this._markPrev;
    for (const t of threats) {
      if (!free.length) break;
      const tp = t.group.position;
      let bi = 0;
      let bd = Infinity;
      free.forEach((d, i) => {
        const dp = d.group.position;
        let dd = Math.hypot(dp.x - tp.x, dp.z - tp.z) *
          d.ability.gap / (1+guidance(d));
        if (prev.get(d) === t) dd -= D.markHold;
        if (dd < bd) {
          bd = dd;
          bi = i;
        }
      });
      // Дальний крайний остаётся в своей зоне, когда опекун за форвардом
      // ближе. Полузащитники подхватят оставшиеся рывки в trackRunners.
      if (bd>D.cover.reach || Math.abs(free[bi].group.position.z-tp.z)>D.cover.maxShift) continue;
      this.marks.set(free[bi], t);
      free.splice(bi, 1);
    }
  }

  // ТРЕКИНГ ЗАБЕГАЮЩИХ (ресёрч 09). Персональный разбор (updateMarks) включался
  // только когда мяч уже ближе markThird к нашим воротам и разбирал БЛИЖНИХ К
  // ВОРОТАМ соперников. Игрока, который в этот момент спринтует из середины
  // поля за спину линии, не брал никто: он далеко от ворот — значит в сортировке
  // последний, а мяч ещё дальше порога, значит функция вообще не работала.
  // Ровно поэтому поднятая линия обороны без этого прохода = тир.
  // Пишем в ту же карту marks — исполнение в fieldplayer.js не меняется.
  trackRunners() {
    const T = this.defence.track;
    if (this.attacking) return;
    const gx = this.ownGoalX;
    const opp = this.match.otherTeam(this);

    // Угроза — соперник, РЕАЛЬНО сближающийся с нашими воротами, плюс явно
    // назначенные тренером соперника раннер и подключившийся фулбек
    const threats = [];
    for (const o of opp.players) {
      if (o.isKeeper || o.downT > 0 || o===this.match.toucher) continue;
      if (this.marks.size && [...this.marks.values()].includes(o)) continue;
      const op = o.group.position;
      const dx = gx - op.x;
      const dz = -op.z;
      const l = Math.hypot(dx, dz) || 1;
      if (l > T.range * this.style.pressK) continue;
      const closing = (o.vel.x * dx + o.vel.z * dz) / l;
      // Защитник видит ускорение и направление бега, без доступа
      // к ещё не исполненному назначению тренера другой команды.
      if (closing < T.speed) continue;
      threats.push({ o, l });
    }
    if (!threats.length) return;
    threats.sort((a, b) => a.l - b.l);

    // Свободные игроки оборонительных линий (форварды назад не возвращаются —
    // они и есть выход из обороны)
    const free = this.players.slice(1).filter((p) =>
      !this.marks.has(p) && p !== this.chaser && p !== this.coverer &&
      p !== this.match.controlled && p.downT <= 0 &&
      (this.style.tactics?.shape?.[p.duty??p.homeIdx]?.[2] ?? CONFIG.formation.roles[p.duty??p.homeIdx].defOff) <= 12);

    const prev = this._trackPrev || new Map();
    const next = new Map();
    for (const t of threats) {
      if (!free.length) break;
      const tp = t.o.group.position;
      let bi = 0;
      let bd = Infinity;
      free.forEach((d, i) => {
        const dp = d.group.position;
        // Фора прежнему опекуну: без гистерезиса защитники меняются
        // подопечными каждые coachTick прямо на бегу
        const cost = Math.hypot(dp.x - tp.x, dp.z - tp.z)*d.ability.gap -
          (prev.get(d) === t.o ? T.hold : 0);
        if (cost < bd) {
          bd = cost;
          bi = i;
        }
      });
      this.marks.set(free[bi], t.o);
      next.set(free[bi], t.o);
      free.splice(bi, 1);
    }
    this._trackPrev = next;
  }

  // Кто бежит к мячу: ближний полевой игрок. Управляемого человеком не
  // назначаем — за него решает Олег (авто-переключение и так отдаст ему
  // ближнего). Вратарь гонится только по своей логике (goalkeeper.js).
  pickChaser(ball) {
    if (this.match.state === 'restart') return null; // мёртвый мяч не догоняют
    const D = this.defence;
    const bp = ball.mesh.position;
    const gx = this.ownGoalX;
    let best = null;
    let bestCost = Infinity;
    for (const p of this.fieldPlayers) {
      if (p === this.match.controlled) continue;
      const pp = p.group.position;
      let cost = chaseCost(p,ball) - p.mods.bPress;
      // Если ведёт человек, его напарник держит угол для паса.
      if (!this.attacking) {
        const goalSide = (gx-bp.x)*(pp.x-bp.x)-bp.z*(pp.z-bp.z)>0;
        if (!goalSide) cost += D.chaseBehindPen;
        // Сначала прессингует полузащитник. Центральный выходит из
        // линии только когда действительно может накрыть.
        if (p.centreBack && cost>5 && Math.abs(gx-bp.x)>19) cost+=4;
        if (p === this.chaser) cost -= D.chaseHold;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = p;
      }
    }
    const human=this.match.controlled;
    if (!this.attacking && human?.team===this && this.match.toucher &&
        chaseCost(human,ball)<Math.min(5,bestCost+1.6)) return human;
    return best;
  }

  // Точка открывания: лучший спот сетки Бакленда; пока не посчитан —
  // фолбэк «впереди мяча ближе к центру»
  supportSpot(ball) {
    if (this.bestSpot) return this.bestSpot;
    const F = CONFIG.field;
    const AI = this.ai;
    const bp = ball.mesh.position;
    const x = Math.max(
      -F.length / 2 + 4,
      Math.min(F.length / 2 - 4, bp.x + this.side * AI.supportDist),
    );
    // Сторона держится, пока мяч не ушёл ЗАМЕТНО за ось: прежняя запись
    // переключала цель с −8 на +12 (двадцать метров) каждый раз, как мяч
    // пересекал |z| = 8, а мяч там и живёт большую часть эпизода
    if (Math.abs(bp.z) > 8) this._supportSide = -Math.sign(bp.z);
    else if (Math.abs(bp.z) < 4) this._supportSide = Math.sign(bp.z || 1) * -1;
    const side = this._supportSide || 1;
    const z = side * (Math.abs(bp.z) > 8 ? 8 : 12);
    return { x, z };
  }

  pickSupporter(ball) {
    const spot = this.supportSpot(ball);
    let best = null;
    let bestD = Infinity;
    // Открываются атакующие роли (полузащита и нападение)
    for (const p of this.attackers) {
      if (p === this.match.controlled || p === this.chaser ||
          p === this.receiver || p === this.runner) continue;
      // Ролевая фора «поддержка сзади и рывок вперёд»: у челнока она есть,
      // у столба почти нет — тот ждёт подачу в штрафной, а не открывается
      const d = Math.hypot(spot.x - p.group.position.x, spot.z - p.group.position.z)
        - p.mods.bAhead + dropCost(p, this.side * ball.mesh.position.x);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    // Гистерезис (слабость Бакленда — суппорт «мигает»): текущий держится,
    // пока новый кандидат не ближе к споту на switchHysteresis метров
    if (this.supporter && best && best !== this.supporter &&
        this.supporter !== this.match.controlled && this.supporter !== this.chaser &&
        this.supporter !== this.receiver && this.supporter !== this.runner) {
      const sp = this.supporter.group.position;
      // Сравнивать надо в ОДНОЙ шкале: у кандидата дистанция уже взвешена
      // ролевой форой, значит и у действующего суппорта её надо учесть —
      // иначе гистерезис сравнивал бы метры с метрами минус фора
      const curD = Math.hypot(spot.x - sp.x, spot.z - sp.z) - this.supporter.mods.bAhead +
        dropCost(this.supporter, this.side * ball.mesh.position.x);
      if (curD < bestD + this.ai.attack.spot.switchHysteresis) return this.supporter;
    }
    return best;
  }

  // Домашняя точка игрока. В атаке — регион формации, сдвинутый вперёд и
  // притянутый к мячу. В обороне — строимся ОТ ЛИНИИ ЗАЩИТЫ (ресёрч 09):
  // защитники стоят на линии (плоская четвёрка), опорные — второй линией
  // (defOff), форварды остаются выше под контратаку; все сжимаются к мячу
  // по ширине (компактность).
  homeTarget(p, ball) {
    const F = CONFIG.field;
    const AI = this.ai;
    const D = this.defence;
    const base = CONFIG.formation.roles[p.duty??p.homeIdx];
    const bp = ball.mesh.position;

    if (p.isKeeper) {
      // Вратарь регионами не живёт — его точку даёт goalkeeper.js;
      // сюда попадает только при расстановке на кикофф
      return { x: this.side * base.x * (F.length / 2), z: 0 };
    }

    // РОЛЬ И СТИЛЬ (ресёрч 21 §8). Это самое заметное с телекамеры ролевое
    // отличие вообще: сдвиг домашней точки на 6–14 м — это 120–280 пикселей,
    // два роста фигуры. При нейтральной роли сдвиги ровно нулевые, а
    // множитель ширины ровно 1.0, то есть выражение остаётся прежним
    const M = p.mods;
    const S = this.style;

    let x;
    let z;
    if (this.attacking) {
      ({ x, z } = attackingPoint(this,p,bp) ?? attackBase(this,p,bp,base));
      if (this.match.state==='play') x=this.side*Math.min(this.line-AI.shape.holdLine,x*this.side);
    } else if (this.style.tactics?.shape?.[p.duty??p.homeIdx]) {
      ({x,z}=defendingPoint(this,p,bp));
    } else {
      x = this.defLineX + this.side * (base.defOff + M.defOff) * (this.plan==='block' ? AI.plan.depth : 1);
      // Узость блока — командный рычаг: Франция-98 держала центральный коридор
      // втроём и осознанно оставляла бровки, Голландия-98 перекрывала всю
      // ширину. При compact 1.0 выражение прежнее
      z = base.z * (F.width / 2) * D.zCompact * S.compactK * (this.plan==='block' ? AI.plan.width : 1);
      // Четвёрка защитников не разъезжается шире компактного блока
      if (base.defOff === 0) {
        const half = D.defWidth * S.compactK / 2;
        z = Math.max(-half, Math.min(half, z));
      }
      // Блок СПОЛЗАЕТ к мячу заметнее, чем строится атака (своя константа):
      // при мяче у бровки сдвиг 9.5 м вместо 5.5 — так и открывается перевод
      z += bp.z * D.ballShiftZ;
    }
    if(!this.attacking) {
      z+=wingShift(this,p,bp);
      x=this.memory.sink(this,p,x);
    }

    x = Math.max(-F.length / 2 + 2, Math.min(F.length / 2 - 2, x));
    z = Math.max(-F.width / 2 + 1.5, Math.min(F.width / 2 - 1.5, z));
    return { x, z };
  }

  // ===== Выбор паса (ресёрч 15, раздел 3) =====
  // S = P_complete^safety · Q · V · F, где
  //   P_complete — вероятность, что пас дойдёт (модель перехвата ПО ВРЕМЕНИ),
  //   Q — качество приёма (скорость мяча, разворот корпуса, прессинг, высота),
  //   V — прирост ценности позиции (xT: пас вперёд в центр дороже отката),
  //   F — множитель семейства (разрез 2.2, ПРОСТРЕЛ 1.6, навес 0.6).
  // Выбор — softmax по S, а не строгий максимум: предсказуемый пас читается
  // соперником и выглядит роботом. Возвращает {mate, dir, power, lift, target}.
  choosePass(from, ball) {
    const AI = this.ai;
    const PM = AI.passModel;
    const F = CONFIG.field;
    const fp = ball.mesh.position;
    const opponents = this.opponents;

    // Прессинг на пасующем — он же меняет и порог, и прощение перехвата
    let nearestOpp = Infinity;
    for (const o of opponents) {
      const op = o.group.position;
      nearestOpp = Math.min(nearestOpp, Math.hypot(op.x - fp.x, op.z - fp.z));
    }
    const underPressure = nearestOpp < AI.passPressure;
    const rush = passRush(from);   // та же погрешность, что при касании
    const cfg = this.phaseCfg();   // коэффициенты фазы владения
    // Концовка: горящий пасует смелее (степень safety ниже), ведущий бережёт
    // мяч (выше). При urgency 0 множитель ровно 1 — тождество
    const GS = AI.gameState;
    const urgK = this.urgency > 0
      ? 1 + (GS.riskK - 1) * this.urgency
      : 1 + (GS.holdK - 1) * -this.urgency;
    // ЛИЧНОСТЬ ПАСУЮЩЕГО и СТИЛЬ КОМАНДЫ — третий и четвёртый слои поверх
    // уровня сложности (он пишет CONFIG) и фазы владения (она множит). При
    // нейтральной роли и нейтральном стиле все четыре величины равны 1.0,
    // то есть формула остаётся прежней бит в бит
    const mods = from.mods || NEUTRAL_MODS;
    const vision = mods.visionK;
    const style = this.style;
    const xtFrom = xThreat(fp.x, fp.z, this.side);
    // Владелец уже в финальной трети — порог риска мягче (см. finalThirdK)
    const inFinalThird = this.side * fp.x > F.length / 2 - 32;
    const stale = AI.idle.limit > 0 && this.idle >= AI.idle.limit && this.plan !== 'block' &&
      this.lead <= 0;

    const options = [];
    const reply=continuation(this,from);
    if(reply)options.push(reply);
    const age = Number.isFinite(this.lineAge) ? this.lineAge : 0;
    const legal = (age ? Math.max(this.line, this.side * ball.mesh.position.x) :
      legalDepth(opponents, this.side, ball.mesh.position.x)) + CONFIG.match.lineTolerance;
    for (const mate of this.players) {
      if (mate === from) continue;
      if ((this.match.state==='play'||this.match.restart?.type==='offside') &&
          (mate.group.position.x - mate.vel.x * age) * this.side > legal) continue;
      if (mate.downT > 0 || mate.tackleT > 0) continue;
      // Обманщик мяч НЕ просит: получи он пас — и весь смысл ложного рывка
      // (увести опекуна из чужой зоны) исчезает
      if (mate === this.decoy) continue;
      const mp = mate.group.position;
      const straight = Math.hypot(mp.x - fp.x, mp.z - fp.z);
      // ВИДЕНИЕ ПОЛЯ — самая заметная из личных правок. До неё список
      // кандидатов был один на всех, и ДЛИННОГО ПАСА НЕ СУЩЕСТВОВАЛО КАК
      // ЯВЛЕНИЯ: не потому, что он плохо оценивался, а потому что партнёр
      // дальше 36 м не попадал в список вовсе. Диагональ через полполя
      // читается с телекамеры мгновенно
      // ВИДЕНИЕ ПОЛЯ упирается в ФИЗИКУ, и потолок берётся из неё, а не из
      // головы: мяч, пущенный с максимальной силой, прокатится ровно
      // `passSpeedMax / λ` метров, и всё, что дальше, отсеет проверка
      // достижимости ниже. Без этого потолка комментарий «до 54 м» врал бы:
      // разница между зрением 0.65 и 0.95 равнялась бы нулю, а рычаг умел бы
      // только УХУДШАТЬ. Ровно та же грабля, что backMaxLift и missRadius —
      // порог, в который реальное распределение величины не попадает
      if(!from.isKeeper && this.match.toucher===from && fp.z*mp.z<0 &&
          Math.abs(mp.z-fp.z)>=PM.switchMinZ) {
        const diagonal=switchWing(this,from,mate,fp,legal);
        if(diagonal) {
          diagonal.score*=Math.sqrt(cfg.fSwitchK)*ideaFactor(this,fp,diagonal.target,diagonal);
          options.push(diagonal);
        }
      }
      if(this.idea.kind==='long' && this.idea.left>0 && this.match.toucher===from) {
        const high=longBall(this,from,mate,fp,legal);
        if(high) {
          high.score*=ideaFactor(this,fp,high.target,high);
          options.push(high);
        }
      }
      if (straight < AI.passMin ||
          straight > Math.min(AI.passMax * vision, AI.passSpeedMax / rollLambda())) continue;

      // Два кандидата на каждого партнёра: «в ноги с упреждением» и «на ход».
      // Пас на ход кладётся ПЕРЕД бегущим (+2 м фикс), иначе мяч приходит
      // в пятки и адресат вынужден тормозить — ровно то, что убивает темп
      if(!from.isKeeper && this.match.toucher===from) {
        const loft=loftForRunner(this,from,mate,fp,legal);
        if(loft) {
          loft.score*=ideaFactor(this,fp,loft.target,loft);
          options.push(loft);
        }
      }
      const cands = [{ kind: 'feet', lead: AI.shape.feetLead, ahead: 0 }];
      const runSpeed = Math.hypot(mate.vel.x, mate.vel.z);
      if (runSpeed > 1.5 || mate === this.runner || mate === this.overlapper) {
        cands.push({ kind: 'through', lead: PM.throughLead, ahead: PM.throughAhead, space: true });
      }
      // ПАС НА ПЕРСПЕКТИВУ. Отличается от `through` не числом, а ПРИРОДОЙ
      // ТОЧКИ: у `through` она выводится из СКОРОСТИ адресата, и у стоящего
      // партнёра вариант вырождается в пас в ноги (ровно это EA и признаёт про
      // свой through ball: «if they remain stationary, these techniques will
      // not work»). Здесь точка берётся из направления АТАКИ и свободного
      // места — то есть мяч можно положить в зону ПЕРВЫМ, а партнёр побежит
      // туда уже под отданный пас. Просьба Олега 28.07.2026: «пасы в прострел
      // и закиды должны работать как пас на перспективу, когда ты
      // догадываешься, что футболист туда забежит, а не когда он уже там».
      // Замер до правки: AI выбирал `through` в 55 % случаев, и средняя
      // дистанция доставки у него была 20.1 м против 19.9 м у паса в ноги —
      // то есть это был один и тот же пас с разными подписями.
      if (this.side * (mate.group.position.x - fp.x) > -4) {
        cands.push({ kind: 'space', lead: 0, ahead: PM.spaceAhead, space: true });
      }

      for (const c of cands) {
        const wing=AI.attack.cross.pullback;
        const pullback=Math.abs(fp.z)>wing.wide && this.side*fp.x>F.length/2-wing.deep &&
          Math.abs(mp.z)<AI.finish.channel && (fp.x-mp.x)*this.side>wing.back;
        const arrive = c.kind === 'feet' && !underPressure && !pullback
          ? AI.passArriveNormal : AI.passArriveDriven;
        // Направление выноса. У паса на ход — по бегу адресата; у паса В ЗОНУ —
        // по атаке (бегущему всё равно доверяем его вектор: он уже показал,
        // куда собрался). Иначе точка легла бы за спину бегущему партнёру
        let ux = runSpeed > 0.3 ? mate.vel.x / runSpeed : 0;
        let uz = runSpeed > 0.3 ? mate.vel.z / runSpeed : 0;
        if (c.kind === 'space') {
          // Для свободной зоны выбираем направление по движению опекуна.
          // Обычный пас на ход уже обслуживает забег по прямой.
          const gap=leadChannel(this,mate);
          ux=gap.x;
          uz=gap.z;
        }
        // Две итерации неподвижной точки: цель зависит от времени полёта,
        // время полёта — от дистанции до цели
        let tx = mp.x;
        let tz = mp.z;
        let dist = straight;
        let power = 0;
        let flight = 0;
        for (let it = 0; it < 2; it++) {
          power = Math.max(AI.passSpeedMin,
            Math.min(AI.passSpeedMax, passPower(dist, arrive)));
          flight = passTime(dist, power);
          if (!isFinite(flight)) break;
          const limit=c.space ? leadForRun(mate,ux,uz,flight) : AI.shape.maxFeetLead;
          const offset=Math.min(limit,runSpeed*flight*c.lead+c.ahead);
          tx=mp.x+ux*offset;
          tz=mp.z+uz*offset;
          dist = Math.hypot(tx - fp.x, tz - fp.z) || 1;
        }
        if (!isFinite(flight)) continue;
        if (c.space) {
          if (Math.hypot(tx-mp.x,tz-mp.z) < PM.minLead) continue;
          // После второго смещения цели уточняем именно время до новой точки.
          power=Math.max(AI.passSpeedMin,Math.min(AI.passSpeedMax,passPower(dist,arrive)));
          flight=passTime(dist,power);
          if (!isFinite(flight)) continue;
        }
        if (Math.abs(tx) > F.length / 2 - 1.5 || Math.abs(tz) > F.width / 2 - 1.5) continue;
        // ДОСТИЖИМОСТЬ ЦЕЛИ ПРОВЕРЯЕТСЯ ЧЕСТНО. Итерация неподвижной точки
        // считает power и flight по дистанции ПРЕДЫДУЩЕГО шага, а `dist`
        // обновляет в самом конце — то есть последняя цель не проверена ничем.
        // Замер на двух матчах: 1.7 % выбранных пасов летели дальше предела
        // v0/λ (медиана недолёта 7.2 м, максимум 23.2), и качество приёма у них
        // выходило МАКСИМАЛЬНЫМ — приходящая скорость считалась нулевой, то
        // есть модель награждала пас, умирающий на полпути
        if (dist > (power / rollLambda()) * 0.98) continue;
        const route = routeValue(this,from,mate,{x:tx,z:tz},flight,c.kind,underPressure);
        if (route < .08 && !underPressure) continue;
        // Успеет ли адресат в точку? Для паса в зону это не украшение, а
        // условие: мяч кладётся туда, где партнёра ЕЩЁ НЕТ
        if (c.kind === 'space') {
          const dm2 = Math.hypot(tx - mp.x, tz - mp.z);
          const vMate = CONFIG.player.speed * CONFIG.player.sprintFactor * AI.speedFactor * (mate.fitness?.pace(1) ?? 1);
          const tMate = PM.spaceReact + dm2 / vMate;
          if (tMate > flight + PM.spaceWait) continue;
        }

        // --- P_complete: перехват по времени ---
        const p = this.passComplete(fp.x, fp.z, tx, tz, power, opponents,
          underPressure ? PM.pressBonus : 0) -
          passError(from,tx-fp.x,tz-fp.z,rush)*dist*AI.passError.miss;
        if (p <= 0.01) continue;

        // --- Q: качество приёма ---
        const vArrive = Math.max(0, power - rollLambda() * dist);
        let q = Math.max(PM.qSpeedMin,
          Math.min(1, 1 - (vArrive - PM.qSpeedRef) / PM.qSpeedSpan));
        // Разворот корпуса: мяч, приходящий в спину, принимать труднее
        const nx = (tx - fp.x) / dist;
        const nz = (tz - fp.z) / dist;
        const face = mate.facing;
        const cosB = -(nx * face.x + nz * face.z); // 1 = адресат лицом к мячу
        q *= PM.qBodyBase + (1 - PM.qBodyBase) * (1 + cosB) / 2;
        // Опекун рядом с точкой приёма
        let dOpp = Infinity;
        for (const o of opponents) {
          if (o.isKeeper) continue;
          const op = o.group.position;
          dOpp = Math.min(dOpp, Math.hypot(op.x - tx, op.z - tz));
        }
        q *= 1 - PM.qPressDrop * Math.max(0, Math.min(1, 1 - dOpp / PM.qPressRange));
        q *= PM.qHeightLow;
        // Мяч, положенный ПЕРЕД бегущим, он принимает не теряя скорости — это
        // бонус. А мяч, выкаченный в ПУСТОЕ МЕСТО, адресат догоняет на ходу,
        // часто спиной к воротам и с подтягивающимся защитником — это худший
        // приём, а не лучший (ablation: с бонусом механика стоила +0.75 гола)
        q *= c.kind === 'feet'
          ? (runSpeed > 3 ? PM.qFeetToRunner : 1)
          : (c.kind === 'space' ? PM.qSpace : PM.qRunBonus);

        // ПЕРЕВОД ФЛАНГА — геометрия считается ЗДЕСЬ, потому что она нужна и
        // ценности V (свой пол), и семейству F. Дешёвая проверка стоит первой,
        // дорогая (freeSpace по одиннадцати соперникам) — за ней
        const isSwitchZ = Math.abs(tz - fp.z) > PM.switchMinZ && tz * fp.z < 0 &&
          this.side * (tx - fp.x) > -6;
        const isSwitch = isSwitchZ && freeSpace(tx, tz, opponents) > PM.switchFree;

        // --- V: прирост ценности позиции ---
        const dxt = xThreat(tx, tz, this.side) - xtFrom;
        // Перевод фланга — единственная передача, которой пол ценности МЕШАЕТ:
        // по xT он всегда около нуля (мяч не приблизился к воротам), то есть
        // упирается в valueMin и обнуляет собственный бонус семейства. Смысл
        // перевода не в текущем приросте, а в том, что после него блок не
        // успевает перестроиться — это плата за следующий пас, а не за этот
        const vMin = isSwitchZ ? PM.valueMinSwitch : PM.valueMin;
        // Прямолинейность команды: во сколько дороже продвижение мяча вперёд.
        // Клампы не трогаем — они и есть предохранители
        const v = Math.max(vMin,
          Math.min(PM.valueMax, 1 + PM.valueK * style.directness * dxt));

        // --- F: семейство передачи ---
        let f = PM.fNormal;
        const oppLine = this.match.otherTeam(this).defLineX;
        const behindLine = this.side * (tx - oppLine) > 0;
        // ЗОНА ЗАВЕРШЕНИЯ шире штрафной: трейлер у её линии (16–18 м) — тот,
        // кто замыкает прострел, — иначе выпадал из семейства и получал
        // скромный fProgress вместо fIntoBox/fCutback
        const inFinish = this.side * tx > F.length / 2 - PM.finishZone &&
          Math.abs(tz) < 20.16;
        // ПРОСТРЕЛ: мяч из глубины фланга НАЗАД в зону перед воротами.
        // Второе по опасности действие в футболе после разреза — и главный
        // недостающий инструмент нашей игры (ресёрч 15, раздел 9). Геометрия
        // ослаблена до полуфланга: прежние «угол штрафной» (13 м от лицевой,
        // 13 м от оси) не выполнялись ни разу за матч
        const fromDeepWide = this.side * fp.x > F.length / 2 - 20 && Math.abs(fp.z) > 10;
        const isCutback = fromDeepWide && inFinish &&
          this.side * (fp.x - tx) > 0 && Math.abs(tz) < Math.abs(fp.z) - 4;
        // Перевод стоит В КОНЦЕ лестницы семейств нарочно: он не конкурирует
        // ни с прострелом, ни с разрезом, ни с доставкой в штрафную — если
        // есть хоть одно из них, переводить незачем
        if (isCutback) f = PM.fCutback;
        else if (behindLine && c.kind !== 'feet') f = PM.fThrough;
        else if (inFinish && this.side * (tx - fp.x) > 0) f = PM.fIntoBox;
        else if (isSwitch) f = PM.fSwitch;
        else if (this.side * (tx - fp.x) > 6) f = PM.fProgress;
        if (mate.isKeeper) f *= PM.fKeeper;
        if (mate === this.runner || mate === this.thirdMan) f *= PM.fRunner;
        if (mate === this.overlapper) f *= PM.fOverlap;
        if (underPressure && mate===this.shortRunner && c.kind==='feet') f*=AI.combo.link.support;

        // ФАЗА — МНОЖИТЕЛЬ ПОВЕРХ семейства, а не подмена. Уровень сложности
        // уже задаёт базу (`difficulty.json` перекрывает fThrough/fIntoBox/
        // fCutback), и если бы фаза их ПОДМЕНЯЛА, получилось бы два писателя
        // одного числа — грабля, на которой проект уже обжигался с ползунком
        // помощи и с ручками грейдинга. Так уровень задаёт СИЛУ, фаза — ФОРМУ,
        // и они не дерутся. У PROGRESS все множители 1.0, то есть это точное
        // тождество сегодняшнему поведению
        if (isCutback) f *= cfg.fCutbackK;
        else if (behindLine && c.kind !== 'feet') f *= cfg.fThroughK;
        else if (inFinish) f *= cfg.fIntoBoxK;
        else if (isSwitch) f *= cfg.fSwitchK;
        // Пас НАЗАД — отдельный рычаг фазы. В розыгрыше откат назад это
        // нормальный инструмент (перевести игру, вытянуть блок), а на
        // контратаке он её убивает
        if (this.side * (tx - fp.x) < -3) f *= cfg.fBackK;
        // Катать мяч поперёк при ничьей скучно и опасно: после трёх таких
        // передач подряд ищем продолжение вперёд.
        if (stale && this.side * (tx - fp.x) < AI.idle.gain) f *= AI.idle.stale;
        // Личная склонность подающего: вингер любит прострел, разыгрывающий —
        // перевод. Множитель ставится ПОСЛЕ фазы тем же приёмом
        if (isCutback || isSwitch) f *= mods.crossBias;
        // ОСЬ «В ПРОСТРАНСТВО ПРОТИВ В НОГИ» — командный inSpaceBias (CIES,
        // 3 261 матч: 0.61 у Бёрнли … 0.86 у Серкль Брюгге). Одного скаляра
        // хватает, чтобы воспроизвести всю палитру от позиционной игры до
        // непрерывных забросов за спину. При 0.72 оба множителя ровно 1.0
        f *= c.kind === 'feet' ? style.shortK : style.spaceK;

        // Степень при P — это и есть «насколько команда сейчас осторожна».
        // Фаза множит её, стиль команды и смелость самого игрока — тоже:
        // при розыгрыше от своих ворот потеря стоит гола, на контратаке —
        // наоборот, риск и есть смысл момента. Уровень сложности при этом
        // остаётся единственным писателем самого PM.safety
        const target={x:tx,z:tz};
        let score = Math.pow(p, PM.safety * cfg.safetyK * style.patience * mods.riskK * urgK)
          * q * Math.sqrt(v * f) * route * buildUp(this,from,mate,target,c.kind,dist);
        if(inFinalThird && !mate.isKeeper) score*=throughWindow(this,fp,tx,tz,flight,route,dOpp);
        const cutback=isCutback && !mate.isKeeper && this.match.state==='play' &&
          cutbackChance(this,fp,target,flight,route,p);
        if(cutback)score*=AI.attack.cross.pullback.bonus;
        const behind=behindLine && c.kind!=='feet';
        score*=ideaFactor(this,fp,target,{mate,kind:c.kind,cutback,behind,wide:isSwitch});
        // Свободного дирижёра ищут первым.
        if(mate===this.director.p && dOpp>AI.director.clear)score*=AI.director.trust;
        else if(AI.drop.cost>0 && mate.outlet && !behindLine && dOpp<AI.drop.guard &&
          this.side*fp.x<AI.drop.to)score*=AI.drop.marked;
        // ИНЕРЦИЯ АДРЕСАТА (31.07.2026). Softmax честно отдаёт лучшему варианту
        // около двух третей случаев — но два-три близких по счёту адресата на
        // пяти тактах подряд дают почти гарантированную чехарду: «смотрю на
        // левого — на правого — снова на левого». Прежде выбранному партнёру
        // даётся фора в счёте, и решение живёт, пока не появится ЗАМЕТНО
        // лучшее. Тот же приём уже применён к догоняющему (chaseHold), к
        // поддерживающему (switchHysteresis), к точкам в штрафной (stickBonus)
        // и к трекингу забегающих (track.hold) — у владельца мяча его не было
        const it = from.ai && from.ai.intent;
        if (it && it.t > 0 && it.mate === mate && it.kind === c.kind) {
          score *= 1 + AI.intentInertia;
        }
        options.push({
          score, route, cutback, gain:this.side*(tx-fp.x),
          mate,
          target,
          dir: { x: nx, z: nz },
          power,
          lift: 0.18,
          kind: c.kind, behind, wide: isSwitch,
          flight,           // нужно поиску цепочек: на столько экстраполируем поле
          space: !!c.space, // адресат побежит в ТОЧКУ, а не за мячом
        });
      }
    }

    // Лучший счёт запоминаем ДО отсева и софтмакса: им пользуются
    // tryComingShort («есть ли надёжная опция») и aiCross («стоит ли навес
    // дороже передачи»). Раньше они спрашивали choosePass повторно и
    // сравнивали с порогом СЛУЧАЙНО вытянутый софтмаксом вариант
    this._passBest = 0;
    for (const o of options) this._passBest = Math.max(this._passBest, o.score);

    // ПОИСК ЦЕПОЧЕК ДЕЙСТВИЙ (Action Chain, ресёрч 21 §6.1 и §6.7). Главная
    // находка разбора чужих движков: у agent2d/HELIOS сила не в оценке одного
    // действия, а в ГОРИЗОНТЕ — он считает, что будет ПОСЛЕ передачи. У нас
    // формула S правильная и отлаженная, ей не хватало ровно этого.
    // Глубина 2 и никакой рекурсии: для лучших кандидатов смотрим, насколько
    // опасным окажется СЛЕДУЮЩЕЕ действие адресата. Побочный эффект — ровно
    // тот, что нужен: игрок начинает отдавать «пас под пас», а это и есть
    // комбинация. Считается ПОСЛЕ _passBest нарочно: пороги навеса, финта и
    // прихода в ноги калиброваны по старой шкале, и сдвигать её нельзя
    if (PM.chainWeight > 0 && options.length > 1) {
      options.sort((a, b) => b.score - a.score);
      const wasTop = options[0];
      const top = Math.min(options.length, PM.chainTop);
      for (let i = 0; i < top; i++) {
        const o = options[i];
        o.score *= 1 + PM.chainWeight * this.nextValue(o, from);
      }
      // Механику надо мерить ПРЯМО: сколько раз горизонт РЕАЛЬНО поменял
      // лучшего кандидата. Без этого счётчика «пас под пас» остаётся словами —
      // косвенные метрики (точность, длина серии) его не различают
      let nowTop = options[0];
      for (let i = 1; i < top; i++) if (options[i].score > nowTop.score) nowTop = options[i];
      if (nowTop !== wasTop) this.bump('chain');
    }

    if (!options.length) return null;
    const minScore = PM.minScore * (underPressure ? PM.pressScoreK : 1) *
      (inFinalThird ? PM.finalThirdK : 1) * cfg.minScoreK * style.patience * mods.riskK;
    // Один партнёр занимает одно место в выборе: три варианта одному
    // бегущему прежде давали ему три билета в лотерее.
    const perMate = new Map();
    for (const o of options) {
      if (o.score >= minScore && o.score > (perMate.get(o.mate)?.score || 0)) perMate.set(o.mate,o);
    }
    const live = [...perMate.values()];
    if (!live.length) return null;

    // Softmax по S: лучший вариант выигрывает примерно в 2/3 случаев,
    // остальное достаётся близким по ценности — игра перестаёт быть роботом
    let top = -Infinity;
    for (const o of live) top = Math.max(top, o.score);
    let sum = 0;
    // Температура тоже от фазы: при розыгрыше выбор почти детерминирован
    // (безопасный пас один и тот же), в завершении наоборот шире — там
    // предсказуемость наказывается сразу
    const temp = Math.max(.025,PM.temperature * cfg.tempK * .32);
    for (const o of live) {
      o._w = Math.exp((o.score - top) / temp);
      sum += o._w;
    }
    let r = matchRandom.next() * sum;
    let picked = live[live.length - 1];
    for (const o of live) {
      r -= o._w;
      if (r <= 0) { picked = o; break; }
    }
    // Запоминаем намерение: следующий такт даст этому адресату фору. Пишем
    // ТОЛЬКО для AI-веток — у человека адресата выбирает он сам
    if (from.ai) from.ai.intent = { mate: picked.mate, kind: picked.kind, t: AI.intentCommit };
    return picked;
  }

  // ЦЕННОСТЬ СЛЕДУЮЩЕГО ДЕЙСТВИЯ (второй уровень цепочки). Возвращает 0…1:
  // насколько опасным окажется положение, когда мяч дойдёт до адресата.
  // Считается ДЁШЕВО и без рекурсии — только два вида продолжения:
  //   1) удар с точки приёма (его ценность и есть xT этой точки),
  //   2) лучшая следующая передача — партнёр, экстраполированный на время
  //      полёта, взвешенный свободой его зоны.
  // Поле экстраполируется линейно: за 0.4–1.2 с полёта мяча этого достаточно,
  // а честная мини-симуляция стоила бы вдвое дороже всей функции выбора паса.
  nextValue(o, from) {
    const AI = this.ai;
    const tx = o.target.x;
    const tz = o.target.z;
    const t = o.flight || 0;
    const opponents = this.opponents;
    // Удар с точки приёма: ценность позиции, если оттуда вообще бьют
    const dGoal = Math.hypot(this.attackGoalX - tx, tz);
    let best = dGoal < AI.shootRange ? xThreat(tx, tz, this.side) : 0;
    // Лучшее продолжение передачей.
    // ПАСУЮЩИЙ ИЗ КАНДИДАТОВ ИСКЛЮЧЁН (31.07.2026). Возврат мяча САМОМУ СЕБЕ —
    // это откат, а не прогресс атаки, и засчитывать его горизонту нельзя.
    // Разбор жалобы «вышел один на один и отдал назад» поймал это в самом
    // остром виде: у передачи назад лучшим продолжением оказывался ровно тот
    // игрок, который на выходе и был (его xT самый высокий на поле), горизонт
    // добавлял ей +8.6 %, и на «Новичке» этого хватало, чтобы перевести пас
    // назад через порог отсева — 0.382 против порога 0.385 без горизонта и
    // 0.415 с ним. То есть механика «пас под пас» работала как «отдай назад,
    // потом тебе вернут»
    const line=legalDepth(opponents,this.side,tx)+CONFIG.match.lineTolerance;
    const C=AI.combo.link;
    for (const m of this.players) {
      if (m===o.mate || m===from || m.isKeeper || m===this.decoy ||
          m.downT>0 || m.tackleT>0 || m.fall) continue;
      const mp = m.group.position;
      const px = mp.x + m.vel.x * t;
      const pz = mp.z + m.vel.z * t;
      const d = Math.hypot(px - tx, pz - tz);
      if (d<AI.passMin || d>AI.passMax || px*this.side>line) continue;
      // Пустая точка за спиной защитника бесполезна, если до неё
      // нет передачи. Учитываем идущего на скорости партнёра.
      const run=m===this.runner || m===this.overlapper || m===this.thirdMan;
      const val=xThreat(px,pz,this.side)*freeSpace(px,pz,opponents)*(run?C.support:1);
      if(val<=best)continue;
      const {lane,free}=corridor(this,o.target,{x:px,z:pz});
      if(lane>=C.lane && free>=C.free)best=val;
    }
    return Math.max(0, Math.min(1, best));
  }

  // Вероятность, что наземный пас дойдёт: произведение (1 − p_перехвата) по
  // ближайшим к линии соперникам. Перехват считается ПО ВРЕМЕНИ с честной
  // кинематикой разгона (√(2s/a)), а не «плоским коридором в метрах»:
  // защитник в двух метрах от линии тратит на них 0.94 с, а не полсекунды.
  passComplete(fx, fz, tx, tz, power, opponents, forgive = 0) {
    const PM = this.ai.passModel;
    const dx = tx - fx;
    const dz = tz - fz;
    const D = Math.hypot(dx, dz) || 1;
    const nx = dx / D;
    const nz = dz / D;
    const top = CONFIG.player.speed * this.ai.speedFactor * CONFIG.player.sprintFactor;

    const near = [];
    for (const o of opponents) {
      if (o.downT > 0 || o.tackleT > 0) continue; // лежащий не перехватит
      const op = o.group.position;
      const a = (op.x - fx) * nx + (op.z - fz) * nz;
      if (a < 0.5) continue;                       // за спиной пасующего
      const b = Math.abs(-(op.x - fx) * nz + (op.z - fz) * nx);
      // ПОСЛЕДНИЙ МЕТР ПРИНАДЛЕЖИТ АДРЕСАТУ. Персональный опекун стоит
      // goal-side, то есть ЗА адресатом; раньше он попадал в окно проверки,
      // получал зажатую координату a = D и «время добегания ноль» — модель
      // выдавала 69% перехвата на мяч, который придёт к адресату РАНЬШЕ.
      // Это и был главный кран воронки: пас в штрафную отвергался всегда
      if (a > D - PM.receiverOwn) continue;
      if (b < PM.onLine) return 0;                 // физически стоит на линии
      near.push({ a, b, sprint: top * (o.fitness?.pace(1) ?? 1), o });
    }
    near.sort((p1, p2) => p1.b - p2.b);

    let pass = 1;
    for (let i = 0; i < Math.min(PM.maxCheck, near.length); i++) {
      const { a, b, sprint, o } = near[i];
      const tBall = passTime(a, power);
      if (!isFinite(tBall)) continue;
      const s = Math.max(0, b - PM.bodyWidth);
      // Разгон из покоя, потом крейсерская скорость
      const accel=PM.oppAccel*(o.fitness?.acceleration ?? 1);
      const tAccel = Math.sqrt((2 * s) / accel);
      const vEnd = accel * tAccel;
      const tMove = vEnd <= sprint
        ? tAccel
        : sprint / accel + (s - (sprint * sprint) / (2 * accel)) / sprint;
      const margin = PM.oppReact/(o.ability?.read ?? 1) + tMove - tBall + forgive;
      pass *= 1 - 1 / (1 + Math.exp(PM.interceptK * margin));
    }
    return pass;
  }

  // Длинная подача тоже бывает на ход. Если до прилёта нужно
  // продолжать рывок вдоль мяча, встречаем его вполоборота.
  leadsRunner(p,ball,land) {
    if(this!==this.match.humanTeam || ball.vel.x*this.side<=0)return false;
    const v=p.vel,q=p.group.position,k=CONFIG.player.trap.knock;
    const speed=Math.hypot(v.x,v.z);
    if(speed<k.fromSpeed)return false;
    const dx=v.x/speed,dz=v.z/speed;
    const along=dx*ball.vel.x+dz*ball.vel.z;
    const lead=(land.x-q.x)*dx+(land.z-q.z)*dz;
    return along>=k.alignCos*Math.hypot(ball.vel.x,ball.vel.z) && lead>k.fromSpeed*land.t;
  }

  get waitingForLob() {
    if(this!==this.match.humanTeam)return false;
    const crosser=this.receiveTarget?.crosser;
    if(crosser)return this.match.lastTouch===crosser;
    return this._passWait?.lob && this._passWait.mate===this.receiver;
  }

  // Зафиксировать пас: адресат бросается на мяч, тренер помнит назначение.
  // from — пасующий: короткий пас под прессингом предлагает ему стеночку
  finishPass(p) {
    observeEntry(this,p);
    const w = this._passWait;
    if (this.link && p!==this.link.via) this.link=this._thirdArm=null;
    if (!w) return;
    if (this.receiver === w.mate) {
      this.receiver = null;
      this.receiveTarget = null;
      this.receiveSpace = false;
      this._passLive = null;
    }
    if (p.team === this && w.from !== p) {
      if (p === w.mate) {
        this.bump('passOk');
        if(w.combination)this.bump(w.combination==='wall'?'wallOk':'thirdOk');
        if(this.link && p===this.link.via && this.match.state==='play') {
          this.link.received=true;
          this.link.until=this.match.opening+this.ai.combo.link.window;
          if(this._thirdArm) {
            this.thirdMan=this.link.runner;
            this.thirdManTarget=this.link.target;
            this.thirdManTimer=this.ai.combo.thirdMan.ttl;
            this.thirdMan.runCd=this.ai.attack.offBall.cooldown*this.thirdMan.mods.runCdK;
            this.bump('third');
            this._thirdArm=null;
          }
        }
        if(w.firstTouch)this.bump('firstOk');
        if(w.diagonal)this.bump('diagonalOk');
        if(w.cutback)this.bump('cutbackOk');
        if(w.lob) this.bump('lobOk');
      }
      this.bump('passKept');
    }
    this._passWait = null;
  }

  commitPass(pass, from = null, firstTouch = false) {
    if(this.request)releaseSupport(this);
    const link=this.link;
    const combination=link?.received && link.via===from && link.runner===pass.mate &&
      this.match.opening<=link.until && this.match.state==='play' ? link.kind : null;
    this.link=this._thirdArm=null;
    this.receiver = pass.mate;
    this.receiveSpace = !!pass.space;
    this.receiveTarget = pass.target;
    this.receiveTimer = Math.max(this.ai.receiveGiveUp,(pass.flight||0)+(pass.wait||0)+.8);
    this.lastPasser=from;
    this.passAge=0;
    this.bump('pass');
    const foe=this.match.otherTeam(this);
    foe.memory?.pass(foe,pass,from);
    // Ждём, кто первым тронет мяч: он и решит судьбу передачи
    if(pass.lob) this.bump('lob');
    if(pass.kind==='switch') {
      this.lastDiagonal={at:this.match.opening,z:pass.target.z,pressure:pass.pressure};
      this.bump('diagonal');
    }
    if(pass.cutback)this.bump('cutback');
    if(firstTouch)this.bump('firstPass');
    if (from) this._passWait = { mate: pass.mate, from, t: this.receiveTimer, lob:pass.lob,
      combination, firstTouch, diagonal:pass.kind==='switch', cutback:pass.cutback };
    // Передача в серии + перевод фланга. Перевод считаем ПО ЗАМЫСЛУ, а не по
    // факту приёма: важно, сколько раз команда решила сменить фланг
    this.seqPasses++;
    this.idle = pass.gain > CONFIG.ai.idle.gain ? 0 : this.idle + 1;
    if (from) ideaSpent(this, from.group.position, pass);
    this.bump('seqPass');
    if (from) {
      const fz = from.group.position.z;
      const dz = Math.abs(pass.target.z - fz);
      if (dz > this.ai.passModel.switchMinZ && pass.target.z * fz < 0) {
        this.bump('switchPass');
      }
    }
    this._passLive = pass.mate; // ждём, дойдёт ли (для статистики точности)
    // Верховой пас летит по баллистике и садится ЗАМЕТНО ДАЛЬШЕ наземной цели,
    // под которую считалась сила. Адресат обязан бежать в реальную точку
    // прилёта, иначе он ждёт там, где мяча не будет: замер 24.07 дал 9 верховых
    // пасов и НОЛЬ приёмов — мяч каждый раз садился мимо ожидающего
    const ball = this.match && this.match.ball;
    if (ball && (pass.lift || 0) > 2) {
      const land = predictLanding(ball, pass.height ?? CONFIG.player.aerial.contactY);
      if (land) {
        this.receiveTarget = { x: land.x, z: land.z };
        if(pass.height)this.receiveTarget.height=pass.height;
        if(pass.lob && !this.receiveSpace)this.receiveSpace=this.leadsRunner(pass.mate,ball,land);
        this.receiveTimer = Math.max(this.receiveTimer, land.t + 0.8);
        if(pass.kind==='long') chaseSecond(this,from,pass,land);
      }
    }
    // Ближняя точка относится к владевшему мячом. Для нового
    // адресата треугольник строится уже от места его приёма.
    this.shortRunner=this.shortTarget=null;
    if (this.runner === pass.mate) {
      // Пас на рывок отдан — дальше раннер живёт как обычный приёмщик
      this.runner = null;
      this.runnerTarget = null;
    }
    if (this.thirdMan === pass.mate) {
      this.thirdMan = this.thirdManTarget = null;
    }
    if (this.overlapper === pass.mate) {
      this.overlapper = null;
      this.overlapTarget = null;
    }
    if (from && this.match.state==='play' && (pass.kind==='feet' || pass.kind==='through') &&
        !pass.lob && !pass.mate.isKeeper && !from.isKeeper) {
      const fp = ball.mesh.position;
      const dist = Math.hypot(pass.target.x - fp.x, pass.target.z - fp.z);
      this.tryFollowRun(from, dist);
      // Пас в ноги под опекой — заготовка «игры третьего»: мяч пойдёт дальше,
      // а не назад пасующему (стеночку взводит tryFollowRun выше)
      if (!this.link && !combination) this.armThirdMan(from,pass);
    }
    if (from) {
      if (pass.space && this.match.humanTeam===this && this.match.state==='play' &&
          !pass.mate.isKeeper) this.match.setControlled(pass.mate,.4);
    }
  }
}
