// Везде читаем одну и ту же запись тренера. На доске атака идёт вправо,
// верхний край — левый фланг. У старого пака без схемы остаются две четвёрки.
const classic = [[1,2,3,4],[5,6,7,8],[9,10]];

export function formation(tactics) {
  return (tactics?.lines ?? classic).map(line => line.length).join('–');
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
  const t=team.style.tactics, squad=team.players;
  const lines=t?.lines ?? classic;
  const forwards=lines.at(-1);
  const pair=t?.kickoff ?? [9,10];
  team.kickPair=pair.map(i=>squad[i]);
  team.backs=[];
  team.attackers=[];
  team.fullbacks=[null,null];
  for (const [i,p] of squad.entries()) {
    const pos=t && p.look?.profile?.position;
    p.inDefence=lines[0].includes(i);
    p.centreBack=pos ? pos==='CB' : i===2 || i===3;
    p.fullBack=pos ? pos==='FB' : i===1 || i===4;
    p.outlet=forwards.includes(i) || pair.includes(i);
    if (i===0) continue;
    (p.inDefence ? team.backs : team.attackers).push(p);
    if (p.fullBack) {
      const left=t ? t.shape[i][1]<0 : i===1;
      team.fullbacks[left?0:1]=p;
    }
  }
}
