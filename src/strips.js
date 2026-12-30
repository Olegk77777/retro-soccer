// Для одной и той же пары выбор определён заранее. Обложка, поле,
// запасные и 3D-студия получают один и тот же комплект.
function difference(a,b) {
  const [r,g,h]=[1,3,5].map(i=>parseInt(a.slice(i,i+2),16)-parseInt(b.slice(i,i+2),16));
  return Math.hypot(r*.65,g*.88,h*.55)+Math.abs(.3*r+.58*g+.12*h)*.55;
}

export function dressTeams(teams,pair,keepers) {
  const colors=teams.map(t=>t.colors.primary);
  if(difference(...colors)<153) {
    // Обычно переодеваются гости. Для двух похожих запасных форм
    // допускается смена у хозяев, если так заметно лучше.
    const scores=pair.map((t,i)=>difference(t.change.color,colors[1-i]));
    const i=scores[0]>scores[1]+55?0:1;
    teams[i].kits.home=pair[i].change.path;
    teams[i].colors.primary=colors[i]=pair[i].change.color;
  }
  for(const t of teams) {
    const rating=k=>Math.min(...colors.map(c=>difference(c,k.color)));
    const k=keepers.slice().sort((a,b)=>rating(b)-rating(a))[0];
    t.colors.gk=k.color;
    t.kits.goalkeeper=k.path;
    colors.push(k.color);
  }
}
