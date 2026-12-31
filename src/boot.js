// Кожаная бутса: краски на холсте формы, швы и складки кожи в шейдере.
// Развёртка в метрах по выкройке: X от носка к пятке, V от середины
// подошвы вверх по борту до середины подъёма (tools/build-player-mesh.py).
const LONG = .3035, HIGH = .11;

// Своя пара у каждого номера. Марок и знаков производителей здесь нет.
const PAIRS = {
  black:   {skin:'#1b1a1f', panel:'#242329', mark:'#e4dfd3', edge:'#ded8ca', sole:'#33323a', lining:'#2b2a31', lace:'#dcd8cd'},
  silver:  {skin:'#19191d', panel:'#212127', mark:'#8f949c', edge:'#26262b', sole:'#17171b', lining:'#33333a', lace:'#cfccc4'},
  scarlet: {skin:'#1c1a1e', panel:'#252328', mark:'#a3262c', edge:'#d9d3c6', sole:'#5a1c21', lining:'#2a272d', lace:'#242228'},
  wine:    {skin:'#4c1626', panel:'#591d2e', mark:'#d8bd92', edge:'#d6c8ae', sole:'#2b1119', lining:'#331019', lace:'#dccdb6'},
  referee: {skin:'#1a191d', panel:'#222126', mark:'#222126', edge:'#2b2a2f', sole:'#1c1b1f', lining:'#26252a', lace:'#1a191d'},
};
const choose = number => !number ? 'referee' : number===9 || number===17 ? 'wine' : ['black','silver','scarlet'][number%3];

function draw(g, look) {
  const area=(color,path)=>{ g.beginPath(); path(); g.fillStyle=color; g.fill(); };
  const box=(color,x,v,w,h)=>{ g.fillStyle=color; g.fillRect(x,v,w,h); };
  // Деталь кроя с закруглённым краем, те же числа стоят в leather.
  const loop=(cx,cv,rx,rv,p)=>{
    for(let i=0;i<=48;i++) {
      const a=Math.PI*2*i/48, c=Math.cos(a), s=Math.sin(a);
      g.lineTo(cx+rx*Math.sign(c)*Math.abs(c)**(2/p),cv+rv*Math.sign(s)*Math.abs(s)**(2/p));
    }
  };
  box(look.skin,0,0,LONG,HIGH);
  area(look.panel,()=>loop(.3035,.0165,.066,.046,3));
  area(look.panel,()=>loop(.195,.110,.087,.0385,4));
  // Косая вставка на борту и тонкая нить рядом с ней.
  for(const [x,w] of [[.149,.0125],[.1665,.0028]])
    area(look.mark,()=>{ g.moveTo(x,.0185); g.lineTo(x+w,.0185); g.lineTo(x+w+.021,.066); g.lineTo(x+.021,.066); });
  // Мягкий край проёма, подкладка и язык в щели под шнуровкой.
  box(look.lining,.190,.0520,.0965,.058);
  box(look.lining,.1185,.0905,.068,.02);
  for(let i=0;i<6;i++) area('#09090b',()=>g.ellipse(.123+.010*i,.0806,.0017,.0017,0,0,7));
  // Здесь берут цвет отдельные детали: шнурки, язык и шипы.
  box(look.lace,.1950,.0986,.0230,.0114);
  box(look.lining,.2205,.0986,.0225,.0114);
  box(look.sole,.2455,.0986,.0310,.0114);
  // Пластина: низ, кромка ранта, тень под верхом.
  box(look.sole,0,0,LONG,.0060);
  box(look.edge,0,.0060,LONG,.0080);
  box('#0c0b0d',0,.0140,LONG,.0026);
  // Потёртый носок и редкие царапины на ходу стопы.
  let seed=look.skin.charCodeAt(2)*7+look.mark.charCodeAt(1);
  const next=()=>(seed=(seed*16807+11)%2147483647)/2147483647;
  g.lineWidth=.0006;
  for(let i=0;i<34;i++) {
    const x=.004+.13*next()**1.7, v=.019+.055*next()**1.4, l=.003+.010*next();
    g.strokeStyle=`rgba(214,205,190,${(.05+.11*next()).toFixed(3)})`;
    g.beginPath(); g.moveTo(x,v); g.lineTo(x+l,v+.006*(next()-.5)); g.stroke();
  }
}

/** Рисует пару номера в зоне бутсы (16,0)-(32,16) атласа формы. */
export function paintBoot(g, number) {
  const s=g.canvas.width/4;
  g.save();
  g.translate(s,4*s);
  g.scale(s/LONG,-s/HIGH);
  g.beginPath();
  g.rect(0,0,LONG,HIGH);
  g.clip();
  draw(g,PAIRS[choose(number)]);
  g.restore();
}

// Швы, строчка и заломы считаются от выкройки, поэтому остаются тонкими на
// любом плане. Высота в метрах, цвет и глянец правятся здесь же.
export const leather = /* glsl */`
  float bootLoop(vec2 m,vec2 c,vec2 r,float p) {
    vec2 q=abs(m-c)/r, g=pow(q,vec2(p-1.));
    return (dot(q,g)-1.)/(p*length(g/r)+1.e-3);
  }
  // Край детали и строчка в двух миллиметрах от него.
  vec3 bootSeam(float d,float along,float on) {
    float groove=exp2(-d*d*1.9e6), row=(d+.0021)*(d+.0021);
    float yarn=smoothstep(-.45,.35,cos(along*2094.));
    row=exp2(-row*5.5e6);
    return on*vec3(-.00042*groove+.00026*row*(yarn-.42),groove,row*yarn);
  }
  // Высота, тень в швах, нить, матовость.
  vec4 bootDetail(vec2 m,float cut) {
    float fine=1.-smoothstep(.0007,.0024,cut), broad=1.-smoothstep(.0016,.0060,cut);
    float open=step(.190,m.x)*step(m.x,.2865);
    float upper=smoothstep(.0160,.0175,m.y);
    vec3 s=bootSeam(bootLoop(m,vec2(.3035,.0165),vec2(.066,.046),3.),m.x+m.y,upper);
    s+=bootSeam(bootLoop(m,vec2(.195,.110),vec2(.087,.0385),4.),m.x-m.y,step(m.x,.190));
    // Союзка сшита с бортом, на носке три ряда прострочки.
    float vamp=.120+9.*(m.y-.074)*(m.y-.074);
    s+=bootSeam(vamp-m.x,m.y,upper*step(m.y,.0715));
    float toe=m.y-.0510-1.1*(m.x-.05)*(m.x-.05);
    float row=clamp(floor(toe/.0175+.5),0.,2.);
    s+=.8*bootSeam(toe-row*.0175-.0021,m.x,smoothstep(.010,.014,m.x)*(1.-smoothstep(.098,.102,m.x)));
    s+=bootSeam(.0535-m.y,m.x,open);
    // Кожа ломается поперёк подушечки, под сгибом пальцев.
    float bend=m.x-.092+.0035*sin(m.y*96.)+.0016*sin(m.y*233.+1.7);
    float fold=sin(bend*690.+1.3*sin(m.y*71.));
    float flex=exp2(-bend*bend*5200.)*smoothstep(.030,.048,m.y)*(1.-smoothstep(.088,.102,m.y));
    float crease=flex*smoothstep(.25,1.,fold);
    float grain=cos(m.x*2650.+3.*sin(m.y*640.))*cos(m.y*2380.+3.*sin(m.x*710.));
    float height=fine*(s.x+.000020*grain*upper*(1.-open))-broad*.00050*crease;
    float soft=max(open*smoothstep(.050,.055,m.y),smoothstep(.0885,.0915,m.y)*step(.1175,m.x)*step(m.x,.2865));
    float matte=max(.86*soft,.42*(1.-upper));
    return vec4(height,max(fine*s.y,.55*broad*crease),fine*s.z,max(matte,.35*crease));
  }
`;
