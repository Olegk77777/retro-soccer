// На свежей обложке после загрузки фигур. Здесь нужны настоящие кости,
// в том числе у обоих помощников. Матч ещё не должен быть запущен.
import { invitePass } from '../src/pass-call.js';

export function checkSignals({match:m,ball,CONFIG:C}=window.DBG) {
  const checks=[], dt=1/60, r=m.replay, o=m.officials;
  const check=(v,label)=>{if(!v) throw new Error(label);checks.push(label);};
  const hand=(p,i)=>p.steps.limbs[i].hand.getWorldPosition(p.group.position.clone());
  const tick=(n,p=null)=>{
    for(let i=0;i<n;i++) {
      r.elapsed+=dt;
      p?.aiUpdate(dt,{x:.7,z:0},{sprint:false,face:Math.PI/2});
      o.update(dt,ball,m.teams);
      r.record(dt,0);
    }
    o.flags.update(r.elapsed);
  };
  check(r.players.length===25 && r.players.every(p=>p.steps),'У 25 фигур загружен скелет');
  const human=m.teams.indexOf(m.humanTeam);
  m.kickoff(0);m.chooseTeam(-1);m.state='play';
  const t=m.teams[0],carrier=t.players[6],run=t.players[10];
  const a=o.lines[0],b=o.lines[1];
  const poses=[];
  try {
    run.group.position.set(15,0,11);
    run.rot=run.group.rotation.y=Math.PI/2;
    carrier.group.position.set(5,0,16);
    m.possession=t; m.toucher=carrier; t.attacking=true;
    t.line=35; t.receiver=null; t.runner=run;
    ball.mesh.position.set(5,.11,16);
    t.opponents.forEach((q,k)=>q.group.position.set(25+k,0,-2));
    invitePass(m);
    check(run.gesture?.kind==='run','Забегание видно в свободном коридоре');
    const arm=Number(run.gesture.side<0);
    tick(20,run);
    check(hand(run,arm).y>1.85 && hand(run,1-arm).y<1.52,'Взмах со стороны мяча');
    poses.push([r.count-1,run,arm,hand(run,arm)]);
    t.receiver=run;
    tick(19,run);
    check(!run.gesture && hand(run,arm).y<1.7,'Указание закончилось при передаче');
    t.receiver=null; t.shortRunner=run; run.callAfter=t.checkCall=0;
    invitePass(m);tick(19,run);
    check(run.gesture?.kind==='short' && hand(run,arm).y<1.5,'Показал ближнюю передачу под ноги');
    run.gesture=null; m.shotBy=run;
    ball.mesh.position.set(C.field.length/2+1,.62,C.goal.width/2+.09);
    m.beginRestart('goalkick',m.teams[1],46,9.1);
    tick(33,run);
    check(run.goalReaction<-.7 && run.gesture?.kind==='regret','Реакция на промах у штанги');
    tick(65,run);
    check(!run.gesture && !run.goalReaction,'Эмоция не осталась на следующую атаку');
    ball.mesh.position.set(24,.11,9);
    m.beginRestart('offside',m.teams[1],24,9);
    tick(28);
    check(a.call?.type==='offside' && !b.call,'Правильный помощник остановил игру');
    check(hand(a.body,1).y>2.11 && hand(b.body,1).y<1.5,'Флаг поднят только на нужной стороне');
    check(hand(o.referee.body,0).y>1.96,'Главный показывает свободный удар');
    poses.push([r.count-1,a.body,1,hand(a.body,1),o.flags.pos.array.slice()]);
    tick(41);
    check(hand(a.body,1).y<1.8,'После сигнала показал место нарушения');
    m.beginRestart('throwin',m.teams[0],-8,-33.8);
    tick(25);
    check(!a.call && b.call?.type==='throwin' && hand(b.body,1).y>1.95,'Аут у дальней бровки');
    tick(88);
    check(!o.referee.call && !b.call,'Арбитры опустили руки');
    check(o.flags.mesh.visible && o.flags.pos.array.every(Number.isFinite) &&
      Math.min(...o.flags.pos.array.filter((_,i)=>i%3===1))>.055,'Флаги выше газона');
    for(const [pos,p,i,saved,verts] of poses) {
      r._showFrame(0,{pos,to:r.count-1});
      o.flags.update(r.playTime);
      check(saved.distanceTo(hand(p,i))<.001,'Положение руки в записи '+pos);
      if(verts) check(verts.every((v,k)=>Math.abs(o.flags.pos.array[k]-v)<.001),
        'Оба полотнища при перемотке совпадают с прямым эфиром до миллиметра');
    }
    return checks;
  } finally {
    m.kickoff(0);
    m.chooseTeam(human);
  }
}
