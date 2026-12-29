// Состояние лица на одном кадре. Движение вычисляется по времени записи,
// чтобы после смены камеры или паузы мигание заканчивалось на том же шаге.
// Единицы взгляда — доля половины ширины глаза, челюсти — метры.
const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
function ease(t,a,b){
  const x=clamp((t-a)/(b-a),0,1);
  return x*x*(3-2*x);
}
function pulse(t,in0,in1,out0,out1){
  return ease(t,in0,in1)*(1-ease(t,out0,out1));
}

// Губы поджимаются ещё на замахе. К концу проводки лицо расслаблено.
// Пишем одно число вместе с позой — у показа с другой камеры нет kick.
export function shotFocus(steps,fall=null,duel=null) {
  // На контакте игрок щурится и сжимает челюсть. Пока поднимается,
  // напряжение уходит. В повтор попадает тот же скаляр, что при ударе.
  if(fall) {
    const t=fall.age;
    return (.55+.45*fall.power)*pulse(t,.32,.61,.82,1.37)+
      .35*pulse(t,1.04,1.57,fall.roll+fall.pause,fall.duration-.21);
  }
  if(duel) {
    const w=pulse(duel.t,-.34,-.027,.024,duel.result==='lost' ? .29 : .20);
    return w*(.78+.22*duel.press);
  }
  const kick=steps?.kick;
  const press=kick ? (kick.shot ? .8 : .42)+.2*(kick.pace || 0) : 0;
  const strike=press ? press*(1-ease(kick.t,.025,Math.max(.06,kick.life*.91))):0;
  return clamp(Math.max(steps?.wind || 0,strike),0,1);
}

// Улыбка и досада не зависят от открытия рта. Автор набирает воздух
// перед прыжком, затем продолжает улыбаться, уже опустив руки.
export function shoutPause(t) {
  return 1-.68*pulse(t,.71,.95,1.035,1.33);
}
export function afterGoal(party,p,end) {
  const t=party.t;
  if(t<=0 || t>=end) return 0;
  if(p===party.scorer) return .91*pulse(t,.16,.64,end-.96,end);
  const delay=((p.homeIdx||0)*7%11)*.041;
  if(p.team!==party.team) {
    const start=p.isKeeper ? .07 : .26+delay;
    const amount=p.isKeeper ? .97 : .59+delay*.70;
    return -amount*pulse(t,start,start+.55,2.43+delay,end-.18);
  }
  const order=party.joiners.indexOf(p);
  const start=order<0 ? .62+delay : .23+.16*order+delay*.41;
  return (order<0 ? .54 : .86)*pulse(t,start,start+.58,end-1.24+delay,end);
}

export function sampleExpression(gaze,expression,act,t,seed,effort,cheer,x,y,z,distance,focus=0,muscles=null,reaction=0) {
  const period=3.15+seed*1.93;
  const clock=t+.34+seed*3.7;
  const cycle=Math.round(clock/period);
  const phase=clock-period*cycle;
  const joy=clamp(reaction,0,1), regret=clamp(-reaction,0,1);
  const clench=clamp(focus+.29*regret,0,1)*(1-cheer);
  // Различные интервалы, небольшие двойные моргания. Первый цикл
  // начинается на опорной отметке, на паузе ничего не накапливается.
  const shift=.41*Math.sin((cycle-1)*(2.59+seed*2.74));
  const progress=phase-shift;
  const second=cycle%4===2 ? .88*pulse(progress,.316,.373,.387,.477) : 0;
  const blink=Math.max(pulse(progress,0,.064,.082,.191),second)*(1-ease(clench,.54,.88));
  const check=pulse(phase,.81,.88,1.23,1.32);
  const glance=seed*21+t*1.35;
  const track=ease(z,.04,.57)*(1-cheer)*(1-.87*regret-.57*joy);
  const drift=.007*Math.sin(t*2.63+seed*17)+.0032*Math.sin(t*8.1+seed*18);
  // На линии взгляда остаются небольшие саккады. Оба глаза сводятся
  // к мячу на близкой дистанции. Левый и правый поворот даёт шейдер.
  const dart=(seed>.45 ? 1:-1)*check*(1-clench)*(.21-.145*track)*(.53+.47*Math.sin(glance));
  const convergence=track*clamp(.032/Math.max(.34,distance),0,.09);
  gaze.set(clamp(track*x*.91+drift+dart,-.39,.39),
           clamp(-track*y*.75+check*.038-.07*cheer+drift*.41+.25*regret-.035*joy,-.252,.291),blink);
  const breath=.5+.5*Math.sin(3.06*t+seed*6.28+.23*Math.sin(t*1.76+seed));
  const tension=clamp(effort,0,1);
  const mouth=.00039+(.0011+.0034*tension)*breath+.0021*tension;
  const side=.23*Math.sin(t*.92+seed*13)+.47*check+drift*5;
  // При возгласе скулы и уголки рта начинают работать раньше челюсти.
  const call=cheer*(.82+.12*Math.sin(9.5*t+seed*16)+.06*Math.sin(t*17));
  const squint=.022+.113*tension+Math.max(.154*cheer,.127*joy)+.116*clench+.079*regret;
  expression.set((mouth+.0012*joy)*(1-.72*cheer)*(1-.915*clench),squint,cheer);
  act.set(convergence,side,call,tension);
  const smile=Math.max(cheer,joy)*(.83+.14*Math.sin(5.13*t+seed*13)+.03*Math.sin(14.67*t))-.53*regret;
  const alert=check*(1-clench)*(1-cheer)*.56+.17*breath;
  // Одна сторона лица включается чуть сильнее. В покое губы расслаблены.
  muscles?.set(clench,smile,alert,(.53*Math.sin(seed*54)+side*.64)*(smile+.19*tension));
}
