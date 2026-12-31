// Навыки описывают качество исполнения, черты — выбор действия.
// Для старых паков без карточки все множители равны 1, смещения равны 0.
import { CONFIG } from './config.js';
import { sequence } from './match-random.js';
import { moodOf } from './momentum.js';

export const SKILLS = Object.freeze({
  speed:'Скорость', acceleration:'Стартовый рывок', agility:'Манёвренность', strength:'Игра корпусом', stamina:'Выносливость',
  control:'Первое касание', dribble:'Обводка', shortPass:'Короткий пас', longPass:'Длинный пас', crossing:'Навесы',
  finishing:'Реализация', longShot:'Дальний удар', power:'Сила удара', heading:'Игра головой', setPiece:'Стандарты',
  tackle:'Отбор', marking:'Опека', interception:'Перехват', positioning:'Выбор позиции', aerial:'Прыжок',
  vision:'Видение поля', movement:'Открывания', instinct:'Голевое чутьё', composure:'Хладнокровие', leadership:'Лидерство',
  reflexes:'Реакция', handling:'Ловля мяча', rushing:'Игра на выходе',
});

export const TRAITS = Object.freeze({
  overlap:'Забегание по краю', cutIn:'Смещение под удар', cross:'Подача с хода',
  link:'Игра в стенку', switch:'Перевод на фланг', creator:'Последний пас',
  burst:'Рывок с мячом', drop:'Отход за мячом', poach:'Игра на грани офсайда',
  post:'Ближняя штанга', late:'Второй темп', target:'Скидка спиной к воротам',
  screen:'Заслон перед штрафной', stop:'Выход на соперника', cover:'Страховка',
  keeperKick:'Штрафные вратаря', launch:'Первый пас вратаря', sweep:'Выход за мячом', line:'Игра на линии',
});

// Веса нужны только для оценки на карточке. В матче общего бонуса нет.
export const WEIGHTS = {
  GK:{reflexes:5,handling:4,positioning:4,rushing:3,composure:2,longPass:1,leadership:1},
  CB:{marking:4,positioning:4,tackle:4,interception:3,strength:3,heading:2,aerial:2,speed:1,shortPass:1},
  FB:{tackle:3,marking:2,interception:2,stamina:3,speed:3,acceleration:2,crossing:3,shortPass:2,movement:2,positioning:2},
  DM:{interception:4,positioning:4,tackle:3,marking:2,shortPass:3,vision:2,longPass:2,leadership:2,stamina:2},
  CM:{shortPass:4,longPass:3,vision:3,control:2,movement:3,stamina:3,interception:2,tackle:2,composure:2},
  AM:{control:4,dribble:3,vision:4,shortPass:3,longPass:2,movement:3,finishing:2,longShot:1,composure:2},
  ST:{finishing:5,instinct:5,movement:4,control:3,acceleration:2,dribble:2,heading:2,composure:2},
};

export function rate(scores,position) {
  let total=0, sum=0;
  for (const [key,w] of Object.entries(WEIGHTS[position] || WEIGHTS.CM)) {
    total+=w;
    sum+=w*scores[key];
  }
  return Math.round(sum/total);
}

const clamp = (x,lo,hi)=>Math.max(lo,Math.min(hi,x));

// Производные оценки из карточки. Подъём требует подвижной стопы,
// грудь — устойчивого корпуса. Для запасных действует та же шкала.
export function receiveRatings(scores) {
  const {reference}=CONFIG.player.skills;
  const value=k=>Number.isFinite(scores[k]) ? clamp(scores[k],1,100) : reference;
  const touch=value('control'),calm=value('composure');
  const foot=Math.round(.7*touch+.15*value('agility')+.1*value('dribble')+.05*calm);
  const chest=Math.round(.65*touch+.17*value('strength')+.1*calm+.08*value('heading'));
  return {foot,chest,thigh:Math.round(.55*foot+.45*chest),head:Math.round(.6*value('heading')+.4*chest)};
}

// На подаче важны и выбор места защитником, и рывок форварда из-за спины.
// Удары без сопротивления по-прежнему зависят от своей техники.
function aerialSkills(scores) {
  const v=k=>Number.isFinite(scores[k]) ? clamp(scores[k],1,100) : CONFIG.player.skills.reference;
  const read=.5*Math.max(v('positioning'),v('movement'))+.3*v('heading')+.2*v('composure');
  return {read, leap:v('aerial'), hold:v('strength'), nod:v('heading')};
}

// Сводка для альбома. В игре рост и каждое качество действуют по отдельности.
export function duelRating(look) {
  const scores=look.skills || {};
  const {read,leap,hold,nod}=aerialSkills(scores);
  const cm=(look.height || CONFIG.player.baseHeightCm)-CONFIG.player.baseHeightCm;
  // Вратарь идёт на подачу руками. Вместо техники удара у него
  // выход, выбор места и надёжность ловли.
  if(look.profile?.position==='GK') {
    const ref=CONFIG.player.skills.reference;
    const claim=.24*(scores.rushing??ref)+.18*(scores.positioning??ref)+.25*(scores.handling??ref);
    return clamp(Math.round(claim+.22*leap+.11*hold+.32*cm),1,100);
  }
  return clamp(Math.round(.2*read+.3*leap+.24*hold+.26*nod+.46*cm),1,100);
}

function compile(scores,traits) {
  const c=CONFIG.player.skills;
  // Изменение плавное на всей шкале 1…100, с ограниченной прибавкой у лидеров.
  const delta=key=>{
    const v=scores[key];
    if(!Number.isFinite(v)) return 0;
    return Math.tanh((clamp(v,1,100)-c.reference)/c.span);
  };
  const gain=(key,k)=>1+delta(key)*k;
  const duel=aerialSkills(scores);
  for(const k of Object.keys(duel))duel[k]=Math.tanh((duel[k]-c.reference)/c.span);
  const receive=receiveRatings(scores);
  for(const part of Object.keys(receive))
    receive[part]=Math.tanh((receive[part]-c.reference)/c.span);
  return Object.freeze({
    traits:Object.freeze(Object.fromEntries(traits.filter(t=>Object.prototype.hasOwnProperty.call(TRAITS,t)).map(t=>[t,true]))),
    feint:.5+.5*delta('dribble'), trap:.5+.5*delta('control'), anticipate:.5+.5*delta('interception'),
    speed:gain('speed',c.pace), accel:gain('acceleration',c.acceleration),
    turn:gain('agility',c.agility), endurance:gain('stamina',c.stamina), mass:gain('strength',c.body),
    duel:Object.freeze(duel), receive:Object.freeze(receive), spill:1-receive.foot*c.control, close:gain('dribble',-c.dribble),
    shortPass:gain('shortPass',c.pass), longPass:gain('longPass',c.pass), cross:gain('crossing',c.pass),
    finish:gain('finishing',-c.shot), distance:gain('longShot',-c.shot), power:gain('power',c.power),
    header:gain('heading',-c.shot), jump:gain('aerial',c.aerial), deadBall:gain('setPiece',-c.setPiece),
    tackle:gain('tackle',c.tackle), gap:gain('marking',-c.marking), read:gain('interception',c.anticipation),
    position:delta('positioning'), vision:gain('vision',c.vision), move:delta('movement')*c.opening,
    instinct:delta('instinct'), pressure:gain('composure',-c.composure),
    command:Math.max(0,delta('leadership'))*c.leader,
    reflexes:delta('reflexes')*c.keeper, handling:delta('handling')*c.keeper, rush:gain('rushing',c.rush),
  });
}

// Форма дня от −2 до 2. Зависит только от числа матча команды и номера, поэтому
// на поле, на скамейке и в альбоме у футболиста одна и та же стрелка.
export function dayForm(day,look) {
  const {enabled,odds}=CONFIG.player.form;
  if(!enabled || !Number.isFinite(day) || !look?.skills) return 0;
  const roll=sequence(day^Math.imul((look.number || 0)+1,0x9e3779b1));
  roll();
  let r=roll(),step=0;
  while(step<odds.length-1 && r>=odds[step]) r-=odds[step++];
  return step-2;
}

export const NEUTRAL=compile({},[]);
export function skillsFor(look,form=0) {
  if(!look?.skills) return NEUTRAL;
  const k=1+form/2*CONFIG.player.form.gain;
  const scores=form ? Object.fromEntries(Object.entries(look.skills).map(([key,v])=>[key,v*k])) : look.skills;
  return compile(scores,look.profile?.traits || []);
}
export function attachSkills(p,enabled) {
  const on=enabled && CONFIG.player.skills.enabled;
  p.form=on ? dayForm(p.team?.day,p.look) : 0;
  p.ability=on ? skillsFor(p.look,p.form) : NEUTRAL;
  p.fitness?.setAbility(p.ability);
  return p.ability;
}

// Множитель ошибки исполнения: тяжёлые ноги её растят, подъём команды убавляет.
export function execution(p) {
  return (p.fitness?.touch ?? 1)*(1-moodOf(p)*CONFIG.match.momentum.calm);
}

export function shotError(p,dist,header=false) {
  const a=p.ability || NEUTRAL;
  return execution(p)*(header ? a.header : a.finish+(a.distance-a.finish)*clamp((dist-14)/10,0,1));
}

// Во что обходится удар с земли: разброс на линии ворот в метрах и доля,
// с которой помощь прощает промах. Точнее всего с места по лежащему мячу.
// Нарисованный пальцем удар уже содержит ошибку руки, дистанция его не портит.
export function shotPrice({dist,angle=0,charge=0,sprint=0,ball=0,pressure=0,drawn=false}) {
  const S=CONFIG.shot, C=S.price, far=dist/C.range;
  const over=Math.max(0,charge-C.over)/(CONFIG.player.chargeOverCap-C.over);
  return {
    error:(drawn ? 0 : C.settled*far**C.far)+far*(sprint*C.sprint+ball*C.ball+
      angle/S.assistAngle*C.angle+pressure*C.pressure+over*over*C.force),
    help:(1-sprint*C.sprintHelp)*(1-Math.min(1,pressure)*C.pressHelp)*
      (1-C.farHelp*clamp((far-1)*2,0,1)),
  };
}

// С точки важны техника стандарта, реализация и выдержка. По тому же
// разбросу тренер выбирает очерёдность после штатного пенальтиста.
export function penaltyError(p) {
  const a=p?.ability || NEUTRAL;
  return .4*(a.deadBall ?? 1)+.3*(a.finish ?? 1)+.3*(a.pressure ?? 1);
}

export function passSkill(p,dist) {
  const a=p.ability || NEUTRAL;
  return a.shortPass+(a.longPass-a.shortPass)*clamp((dist-12)/15,0,1);
}

// Цена передачи в выборе решения. На подъёме команда играет вперёд смелее.
export function passFactor(p,dist) {
  return passSkill(p,dist)*(1+moodOf(p)*CONFIG.match.momentum.pass);
}

// Капитан помогает ближним партнёрам перестроиться при потере. Далеко
// от мяча и при падении его подсказка не влияет на реакцию защитника.
export function guidance(p) {
  const leader=p.team?.leader;
  if (!leader || leader===p || leader.downT>0 || leader.tackleT>0) return 0;
  const a=p.group.position,b=leader.group.position;
  return leader.ability.command*Math.max(0,1-Math.hypot(a.x-b.x,a.z-b.z)/CONFIG.player.skills.command);
}
