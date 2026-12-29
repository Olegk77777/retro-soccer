// Везде читаем одну и ту же запись тренера. На доске атака идёт вправо,
// верхний край — левый фланг. У старого пака без схемы остаются две четвёрки.
const classic = [[1,2,3,4],[5,6,7,8],[9,10]];

export function formation(tactics,active=null) {
  return (tactics?.lines ?? classic).map(line=>!active?line.length:
    line.filter(i=>active.some(p=>p.duty===i)).length).filter(Boolean).join('–');
}

export function boardSlots(tactics, cols = [8,27,57,87], wide = 36) {
  const lines = tactics?.lines ?? classic;
  const slots = [{x:cols[0],y:50}];
  lines.forEach((line,i) => {
    const fraction = i / Math.max(1,lines.length-1);
    const x = i===0 ? cols[1] : lines.length===3 && i===1 ? cols[2]
      : cols[1]+(cols[3]-cols[1])*fraction;
    const span = line.length===2 ? wide*.52 : line.length===3 ? wide*.82 : wide;
    line.forEach((index,j) => {
      const dy = line.length===1 ? 0 : span*(2*j/(line.length-1)-1);
      const sits = i>0 && i<lines.length-1 && line.length>=3 && Math.abs(dy)<wide*.53;
      slots[index] = {x:x-(sits?4:0), y:50+dy};
    });
  });
  return slots;
}

// Разобрать линии один раз. Индекс в заявке связывает футболиста с номером,
// формой и голосом. За его работу на поле отвечает схема, а не этот индекс.
export function assignLines(team) {
  const t=team.style.tactics, squad=team.roster||team.players;
  const lines=t?.lines ?? classic;
  const forwards=lines[lines.length-1];
  const pair=t?.kickoff ?? [9,10];
  // homeIdx всегда означает место в заявке. При меньшинстве
  // незанятую роль в задней линии получает один из полузащитников.
  const active=team.players;
  for(const [i,p] of squad.entries()) p.duty=i;
  for(const i of lines[0]) {
    if(!squad[i]?.sentOff) continue;
    let best=null,score=-Infinity;
    for(const p of active) {
      if(!p.duty || lines[0].includes(p.duty) || p.sentOff) continue;
      const row=lines.findIndex(line=>line.includes(p.duty));
      const skill=p.look?.skills?.marking || 50;
      const side=Math.abs((t?.shape?.[p.duty]?.[1]||0)-(t?.shape?.[i]?.[1]||0));
      const fit=skill-24*row-.61*side;
      if(fit>score) {score=fit;best=p;}
    }
    if(best) best.duty=i;
  }
  const priority=[...pair,...lines.slice(1).reverse().flat(),...lines[0]];
  team.kickPair=[...new Set(priority)].map(i=>squad[i])
    .filter(p=>p && !p.sentOff && !lines[0].includes(p.duty)).slice(0,2);
  team.backs=[];
  team.attackers=[];
  team.fullbacks=[null,null];
  for (const p of active) {
    if(p.sentOff) continue;
    const i=p.duty;
    const pos=t && (team.data?.squad?.[i] || squad[i]?.look)?.profile?.position;
    p.inDefence=lines[0].includes(i);
    p.centreBack=pos ? pos==='CB' : i===2 || i===3;
    p.fullBack=pos ? pos==='FB' : i===1 || i===4;
    p.outlet=forwards.includes(i) || pair.includes(i);
    if (i===0) continue;
    (p.inDefence ? team.backs : team.attackers).push(p);
    if (p.fullBack) {
      const left=t?.shape?.[i] ? t.shape[i][1]<0 : i===1;
      team.fullbacks[left?0:1]=p;
    }
  }
}
