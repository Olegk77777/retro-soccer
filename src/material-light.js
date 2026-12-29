// Мягкое отражение окружения на выпуклой поверхности. Луч идёт от
// конкретной точки к высоте навеса. Красный канал карты кровли отличает
// проёмы от секций. Шероховатость размывает границу неба и трибун.
// Низкая камера над водой заменяет этот расчёт настоящим видом снизу.
export const environmentGLSL=/* glsl */`
  uniform vec3 uBowlSize; // половина прямой, радиус виража, высота крыши
  vec3 stadiumRadiance(vec3 point,vec3 ray,float rough) {
    float blur=.023+.31*rough;
    float y=ray.y;
    vec2 hit=point.xz+ray.xz*((uBowlSize.z-point.y)/max(.045,y));
    float outside=length(vec2(max(0.,abs(hit.x)-uBowlSize.x),hit.y))-uBowlSize.y;
    float spread=1.4+32.*rough;
    float sky=smoothstep(-blur,blur,y)*(1.-smoothstep(-spread,spread,outside));
    float gap=textureLod(uCanopy,.5+hit*uCanopyScale,1.05+rough*5.4).r;
    float deck=sky*(1.-gap);
    sky*=gap;
    vec3 color=mix(uSky[3],uSky[2],smoothstep(-.07,.24,y));
    color=mix(color,uSky[1],smoothstep(.11,.56,y));
    color=mix(color,uSky[0],smoothstep(.41,.97,y));
    vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
    float toward=max(0.,dot(sun,ray));
    color+=mix(vec3(.31,.29,.24),vec3(.62,.29,.09),uAir.y)
          *(uFront.w*pow(toward,9.)+.78*uAir.w*toward);
    vec3 crowd=mix(vec3(.092,.097,.111),vec3(.028,.037,.067),uFlood);
    vec3 turf=mix(vec3(.038,.057,.032),vec3(.023,.038,.033),uFlood);
    vec3 ground=mix(turf,crowd,smoothstep(-blur-.19,blur*.57+.04,y));
    vec3 eaves=mix(vec3(.067,.088,.107),vec3(.021,.029,.047),uFlood);
    return mix(mix(ground,eaves,deck),color,sky);
  }
  vec3 lampTint(int i) {
    return mix(vec3(.68,.83,1.),vec3(1.,.85,.59),uMastPools[i].w);
  }
  // Отдельные капли только на крупном плане. Центр и радиус закреплены
  // на самой вещи. Ширина в пикселях гасит искры при отдалении камеры.
  vec3 beads(vec2 q,float footprint) {
    vec2 cell=floor(q);
    vec3 h=fract(vec3(cell.xyx)*vec3(.1031,.11369,.13787));
    h+=dot(h,h.yzx+33.33);
    h=fract((h.xxy+h.yzz)*h.zyx);
    vec2 d=fract(q)-.5-(h.xy-.5)*.64;
    float r=.041+.141*h.z*h.z;
    float a=1.-smoothstep(.045,.29,footprint);
    float cap=(1.-smoothstep(r*.37,r+.4*footprint,length(d)))*a;
    return vec3(d/r,1.)*cap*smoothstep(.18,.46,h.y+h.z*.37-h.x*.75);
  }
`;

export const ballGLSL=/* glsl */`
  if(uDay>.5) outgoingLight+=(.04+.072*(1.-solarKey))*(1.-uFlood)*diffuseColor.rgb;
  outgoingLight*=mix(1.,skyLight(vStadium),.33*(1.-solarKey));
  float closeUp=1.-smoothstep(3.2,12.,distance(vStadium,cameraPosition));
  if (closeUp>.0) {
    vec3 V=normalize(cameraPosition-vStadium);
    vec3 N=normalize(normal*mat3(viewMatrix));
    float ridge=1.;
    #ifdef USE_BUMPMAP
      // Шов и утопленный стежок не ловят блик лакированной панели.
      ridge=smoothstep(.28,.85,texture2D(bumpMap,vBumpMapUv).r);
    #endif
    float pale=smoothstep(.02,.53,diffuseColor.r);
    vec2 coord=vMapUv*vec2(83.,42.);
    float pixel=length(fwidth(coord));
    vec3 drop=(beads(coord,pixel)+.68*beads(mat2(.73,-1.36,1.36,.73)*coord+2.,pixel*1.46))*uWet*ridge;
    // Оси рельефа поворачиваются вместе с панелями мяча.
    vec3 dx=dFdx(vStadium), dz=dFdy(vStadium);
    vec2 uvX=dFdx(coord), uvY=dFdy(coord);
    vec3 east=dx*uvY.y-dz*uvX.y;
    east*=sign(uvX.x*uvY.y-uvX.y*uvY.x)*inversesqrt(dot(east,east)+1.e-14);
    vec3 raised=east*drop.x+cross(east,N)*drop.y;
    N=normalize(N+.45*raised);
    vec3 R=reflect(-V,N);
    float edge=1.-clamp(dot(V,N),0.,1.);
    float grazing=edge*edge*edge*edge;
    float rough=mix(.34,.115,uWet)+.08*pale+(1.-ridge)*.36;
    float varnish=(.42+.58*ridge)*(1.-.30*pale);
    vec3 sky=stadiumRadiance(vStadium,R,rough);
    vec3 gloss=sky*varnish*(.060+.13*uWet+grazing*.64);
    float sharp=mix(27.,118.,uWet)*(.50+.50*ridge);
    if (uDay>.5) {
      vec3 L=normalize(vec3(uRoof.x,1.,uRoof.y));
      float peak=pow(max(0.,dot(R,L)),sharp*.72);
      vec3 tint=mix(vec3(1.,.97,.88),vec3(1.,.66,.37),uAir.y);
      gloss+=tint*solarKey*peak*(.53+1.63*peak*peak)*varnish;
    }
    if(uFlood>0.) {
      for (int i=0;i<4;i++){
        vec3 L=normalize(uFloods[i]-vStadium);
        float peak=pow(max(0.,dot(R,L)),sharp);
        gloss+=lampTint(i)*uFlood*uMastPools[i].z*varnish*peak*(.32+1.12*peak*peak);
      }
    }
    float cover=uWet*closeUp;
    outgoingLight*=1.-cover*(.11+.13*drop.z+.082*(1.-ridge));
    float beadLight=max(0.,drop.y-.31*drop.x);
    outgoingLight+=closeUp*((.69+.72*uWet)*gloss+beadLight*(.24+.62*sky));
  }
  if(uWinter.x>.0) {
    // Снежная крошка остаётся на вращающихся панелях и собирается снизу.
    float low=1.-smoothstep(.021,.106,vStadium.y);
    float flecks=texture2D(uCloudMap,vMapUv*vec2(17.,9.)).r;
    float crust=texture2D(uCloudMap,vMapUv*vec2(41.,22.)).r;
    float grit=smoothstep(.66,.85,low*.265+flecks*.44+crust*.376)*closeUp;
    vec3 ice=mix(vec3(.21,.26,.31),vec3(.61,.67,.72),crust);
    outgoingLight=mix(outgoingLight,ice,grit*.87);
    float farBall=smoothstep(8.,32.,distance(cameraPosition,vStadium));
    outgoingLight+=vec3(.17,.011,.002)*farBall;
  }
  // У земли сам мяч заслоняет отражённый от травы свет.
  outgoingLight*=mix(vec3(.17,.23,.14),vec3(1.),smoothstep(-.016,.084,vStadium.y));`;
