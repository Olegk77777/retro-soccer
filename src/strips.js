// Для одной и той же пары выбор определён заранее. Обложка, поле,
// запасные и 3D-студия получают один и тот же комплект.
export function difference(a,b) {
  const [r,g,h]=[1,3,5].map(i=>parseInt(a.slice(i,i+2),16)-parseInt(b.slice(i,i+2),16));
  return Math.hypot(r*.65,g*.88,h*.55)+Math.abs(.3*r+.58*g+.12*h)*.55;
}

// Кто из двоих выйдет в запасной форме: 0 хозяева, 1 гости, −1 никто.
export function changing(pair,colors=pair.map(t=>t.colors.primary)) {
  if(difference(...colors)>=153)return -1;
  // Обычно переодеваются гости. Для двух похожих запасных форм
  // допускается смена у хозяев, если так заметно лучше.
  const scores=pair.map((t,i)=>difference(t.change.color,colors[1-i]));
  return scores[0]>scores[1]+55?0:1;
}

export function dressTeams(teams,pair,keepers) {
  const colors=teams.map(t=>t.colors.primary);
  const i=changing(pair,colors);
  if(i>=0) {
    teams[i].kits.home=pair[i].change.path;
    teams[i].colors.primary=colors[i]=pair[i].change.color;
  }
  // Выбираем сразу два комплекта. Лучший цвет для первого вратаря
  // иногда оставляет второму только почти такой же, как у нападающих.
  let best=-1, choice;
  const scores=keepers.map(k=>Math.min(...colors.map(c=>difference(k.color,c))));
  for(let i=0;i<keepers.length;i++)for(let j=i+1;j<keepers.length;j++){
    const distance=difference(keepers[i].color,keepers[j].color);
    const score=Math.min(scores[i],scores[j],distance);
    if(score>best){
      best=score;
      choice=scores[i]>=scores[j]?[keepers[i],keepers[j]]:[keepers[j],keepers[i]];
    }
  }
  for(const [i,k] of choice.entries()){
    teams[i].colors.gk=k.color;
    teams[i].kits.goalkeeper=k.path;
  }
}

// Снимок вратаря на афише зависит от цвета его свитера, полевого — от смены формы.
export function cupPortrait(id,team,side) {
  const keeper=team.squad[0].number===team.cover;
  const suffix=keeper?'-'+team.kits.goalkeeper.match(/legends-(gk-[a-z]+)\.png$/)[1]:
    team.kits.home.endsWith('-away.png')?'-alt':'';
  return './textures/tv/cup-'+id+suffix+'-'+side+'.webp';
}
