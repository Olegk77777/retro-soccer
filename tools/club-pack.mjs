// Ссылки в заявках — код сборной и номер в ней. Номер клуба, игровое
// задание и капитан могут меняться, написание фамилии и голос общие.
import {readFileSync} from 'node:fs';
import {rate} from '../src/skills.js';
import {formation} from '../src/lineup.js';
import {cupPortrait} from '../src/strips.js';

const read=file=>JSON.parse(readFileSync(new URL('../data/'+file,import.meta.url)));
const kit=id=>'./textures/kits/legends-'+id+'.png';
const mean=numbers=>Math.round(numbers.reduce((a,b)=>a+b,0)/numbers.length);

export function clubPack(cup,teams,reserves){
  const styles=read('styles.json').styles, squads={}, pool=new Map();
  const source=id=>teams[cup.teams.find(t=>t.id===id).file];
  for(const t of cup.teams){
    const team=source(t.id);
    for(const p of team.squad.concat(team.bench || reserves[t.file]))pool.set(t.id+p.number,p);
  }
  const used=new Set();
  const catalog=read('clubs98.json').map(c=>{
    const {id,country,short,nation,title,inPossession,transition}=c;
    const template=source(c.base);
    const style=styles.find(s=>s.id===template.style);
    const refs=c.players.split(' '), numbers=c.numbers.split(' ').map(Number);
    const players=refs.map((ref,i)=>{
      const p=pool.get(ref);
      if(!p || used.has(ref))throw Error(country+' · проверь игрока '+ref);
      used.add(ref);
      const slot=template.squad[i];
      const player={...p,number:numbers[i]};
      if(slot && slot.profile.position!==p.profile.position){
        player.profile={...p.profile,position:slot.profile.position};
        player.role=slot.role;
      }
      return player;
    });
    const squad=players.slice(0,11), bench=players.slice(11), star=squad[refs.indexOf(c.star)];
    if(!star || refs.length!==18 || numbers.length!==18 || new Set(numbers).size!==18)
      throw Error('Проверь заявку '+country);
    const best=score=>squad.slice(1).reduce((pick,p,i)=>score(p.skills)>score(squad[pick].skills)?i+1:pick,1);
    const wide=best(s=>s.crossing+s.setPiece), free=best(s=>s.setPiece*2+s.longShot);
    const setPieces={right:wide,left:wide,near:free,free,distant:best(s=>s.longShot+s.power+s.setPiece),
      penalty:best(s=>s.composure+s.finishing+s.setPiece)};
    const colors={primary:c.shirt.split(' ')[0],gk:cup.keepers[0].color};
    const flag='./textures/tv/club-'+id+'.svg', name=country.toUpperCase();
    const team=squads[id]={name,short,flag,club:true,cover:star.number,colors,
      kits:{home:kit(id),goalkeeper:cup.keepers[0].path},
      style:{base:style.id,id,name,set:c.set,tactics:{title,inPossession,transition,setPieces}},squad,bench};
    const line=positions=>mean(squad.filter(p=>positions.includes(p.profile.position)).map(p=>rate(p.skills,p.profile.position)));
    return {id,country,short,nation,name,flag,club:true,colors,file:'clubs/'+id,
      change:{path:kit(id+'-away'),color:c.change.split(' ')[0]},
      scheme:formation(style.tactics),title,description:inPossession,star:star.name,number:star.number,
      attack:line(['ST','AM']),middle:line(['CM','DM','AM']),defence:line(['CB','FB','GK']),
      keeper:line(['GK']),spot:mean(squad.slice(1).map(p=>mean([p.skills.composure,p.skills.setPiece,p.skills.finishing])).sort((a,b)=>b-a).slice(0,5)),
      portrait:cupPortrait(id,team,0)};
  });
  return {catalog,squads};
}
