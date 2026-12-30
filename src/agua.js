/* agua.js: el agua del sitio. WebGL 2, sin dependencias. Toda la fisica corre en la GPU.
 *
 *   SUPERFICIE  #agua, lienzo fijo detras de la pagina. Ecuacion de onda en una rejilla:
 *               los anillos se cruzan y rebotan en los bordes de la ventana.
 *   LUZ         las causticas se hornean UNA vez al cargar: una malla de rayos se refracta
 *               en las olas y donde se junta hay mas luz (es lo que pasa en una piscina).
 *               Luego cada cuadro solo lee esa textura, y por eso puede ir a resolucion
 *               completa. Calcularla en cada pixel obligaba a pintar a media resolucion.
 *   FOTOS       cada [data-agua]. Fluido incompresible (adveccion, presion, proyeccion)
 *               que arrastra un mapa de desplazamiento, no el color. Por eso la foto se
 *               deshace como tinta y al calmarse vuelve NITIDA: nunca se remuestrea.
 *
 * Las fotos comparten UN contexto oculto y se copian a un <canvas> 2D dentro de su figura.
 * Asi se mueven con el scroll nativo y no se choca con el limite de contextos.
 *
 * Sin WebGL 2, o si algo falla, quedan el degradado de CSS y los <img> normales.
 * Con prefers-reduced-motion no se simula nada: un cuadro quieto y las fotos enteras.
 *
 * En el HTML:  <figure data-agua data-foco="x,y,radio"><img ...></figure>
 *   data-foco   zona que no se deshace (la cara), de 0 a 1 sobre la foto
 *   data-linea  altura de la linea del agua, de 0 a 1. Por encima no se deforma nada
 *   data-fija   aparicion del fondo: no se mueve con la pagina y va cambiando de foto
 * Agua.vacia() y Agua.llena(): el tapon. El agua se va por un remolino y queda el modo sobrio (html.seco),
 * con gotas que se secan solas; cuando no queda ninguna, el bucle se duerme y no gasta nada.
 *
 * Si existe #container la pagina corre en horizontal y el agua se mece de lado.
 */
(function () {
  'use strict';

  var quieto = matchMedia('(prefers-reduced-motion: reduce)');
  var cont = document.getElementById('container');
  function sc() { return cont ? cont.scrollLeft : scrollY; }

  // ------------------------------------------------------------------ GLSL
  var CAB = '#version 300 es\nprecision highp float; precision highp sampler2D;\nin vec2 v; out vec4 o; uniform float uT;\n';

  // ---- horno: tres texturas que se repiten sin costura. Todas las ondas tienen periodos enteros.
  var OLAS = [
    'const int NO=15; const vec4 W[15]=vec4[15](vec4(2,1,.40,.3),vec4(-1,2,.42,1.9),vec4(3,-1,.27,4.1),vec4(1,3,.28,2.6),vec4(-3,2,.22,5.2),vec4(4,1,.17,.9),vec4(-2,4,.17,3.4),vec4(3,4,.13,1.2),vec4(-4,3,.13,5.9),vec4(5,-2,.11,2.2),vec4(1,-5,.12,4.6),vec4(6,2,.075,3.1),vec4(-5,4,.075,.5),vec4(2,6,.075,1.6),vec4(-3,-6,.07,5.5));',
    'void olas(vec2 p,out float h,out vec2 g,out vec3 H){ h=0.; g=vec2(0); H=vec3(0); for(int i=0;i<NO;i++){ vec2 k=W[i].xy*6.2831853; float f=dot(k,p)+W[i].w,a=W[i].z*.02,s=sin(f),c=cos(f); h+=a*s; g+=a*k*c; H-=a*s*vec3(k.x*k.x,k.y*k.y,k.x*k.y); } }'
  ].join('\n');
  var RAYOS_V = '#version 300 es\nprecision highp float; out float d; uniform float uN,uF;\n' + OLAS + '\n' + [
    'void main(){ int q=gl_VertexID/6,c=gl_VertexID%6; float n=uN; vec2 e=vec2(c==1||c==2||c==4?1.:0.,c==2||c==4||c==5?1.:0.);',
    '  vec2 p=(vec2(float(q%int(n)),float(q/int(n)))+e)/n*1.4-.2; float h; vec2 g; vec3 H; olas(p,h,g,H);',
    '  vec2 r=p+uF*g; d=(1.+uF*H.x)*(1.+uF*H.y)-uF*uF*H.z*H.z; gl_Position=vec4(r*2.-1.,0,1); }'
  ].join('\n');
  var RAYOS_F = '#version 300 es\nprecision highp float; in float d; out vec4 o; void main(){ o=vec4(1./max(abs(d),.05)); }';
  var TONO = CAB + 'uniform sampler2D uX; uniform vec2 uPx; void main(){ float s=0.; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++) s+=texture(uX,v+vec2(x,y)*uPx*.8).r*(x==0?2.:1.)*(y==0?2.:1.); s/=16.; o=vec4(1.-exp(-pow(max(s*.40,0.),1.6))); }';
  var NORMA = CAB + OLAS + '\nvoid main(){ float h; vec2 g; vec3 H; olas(v,h,g,H); o=vec4(g,h,1); }';
  var RUIDO = CAB + [
    'float h1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }',
    'float vn(vec2 p,float n){ vec2 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.); vec2 a=mod(i,n),b=mod(i+1.,n); return mix(mix(h1(a),h1(vec2(b.x,a.y)),f.x),mix(h1(vec2(a.x,b.y)),h1(b),f.x),f.y); }',
    'void main(){ float s=0.,a=.5,n=8.; for(int i=0;i<4;i++){ s+=a*vn(v*n+float(i)*0.,n); n*=2.; a*=.5; } o=vec4(s,vn(v*8.,8.),vn(v*16.,16.),1); }'
  ].join('\n');

  var MOSAICO = CAB + [
    'vec2 h2(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }',
    'void main(){ const float N=30.; vec2 q=v*N,c=floor(q),f=fract(q),id=c; float a=8.,b=8.;',
    '  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y),k=mod(c+g,N); vec2 d=g+.5+.42*(h2(k)-.5)-f; float m=pow(pow(abs(d.x),2.6)+pow(abs(d.y),2.6),1./2.6); if(m<a){ b=a; a=m; id=k; } else if(m<b) b=m; }',
    '  vec2 z=h2(id+7.3),w=h2(id+21.7); vec3 k=mix(vec3(.020,.250,.600),vec3(.045,.420,.800),smoothstep(0.,.45,z.x));',
    '  k=mix(k,vec3(.130,.560,.880),smoothstep(.45,.75,z.x)); k=mix(k,vec3(.36,.72,.90),smoothstep(.80,.92,z.x)*.85); k=mix(k,vec3(.20,.46,.60),step(.90,z.y)*.7);',
    '  k*=.86+.28*w.x; k*=1.+.10*(1.-smoothstep(0.,.5,a)); k=mix(vec3(.26,.60,.82),k,smoothstep(.02,.20,b-a)); o=vec4(k,1); }'
  ].join('\n');

  // ---- lo que comparten fondo y fotos: dos capas de la misma luz que se cruzan
  var LUZ = [
    'uniform sampler2D uCau,uNor,uRui;',
    'float capa(vec2 p,float l){ return min(textureLod(uCau,p+vec2(uT*.017,uT*.011),l).r,textureLod(uCau,mat2(.82,-.57,.57,.82)*p*.87+vec2(-uT*.013,uT*.019)+.37,l).r); }',
    // la luz blanca se abre un poco en colores al refractarse
    'vec3 luz(vec2 p,float l){ return vec3(capa(p+vec2(.0022,.0012),l),capa(p,l),capa(p-vec2(.0022,.0012),l)); }',
    'vec2 mar(vec2 p){ return 3.1*texture(uNor,p+vec2(uT*.021,-uT*.016)).rg+2.2*texture(uNor,mat2(.6,.8,-.8,.6)*p*1.31+vec2(-uT*.018,uT*.024)).rg; }'
  ].join('\n');

  // -- superficie: R altura, G altura anterior
  var ONDA = CAB + [
    'uniform sampler2D uH; uniform vec2 uPx; uniform vec4 uGota[4]; uniform float uAsp; uniform vec3 uOla;',
    'void main(){ vec2 c=texture(uH,v).rg;',
    '  float l=texture(uH,v+vec2(uPx.x,0)).r+texture(uH,v-vec2(uPx.x,0)).r+texture(uH,v+vec2(0,uPx.y)).r+texture(uH,v-vec2(0,uPx.y)).r-4.*c.r;',
    '  float n=(2.*c.r-c.g+l*.24); n=mix(n,c.r,.008)*.9962;',
    '  for(int i=0;i<4;i++){ vec4 g=uGota[i]; vec2 d=(v-g.xy)*vec2(uAsp,1.); n+=g.w*exp(-dot(d,d)/(g.z*g.z)); }',
    // la ola que entra por un borde al navegar. q*q y no pow(): la base puede ser negativa y en Metal eso da NaN
    '  float e=uOla.z>.5?v.x:v.y,f=uOla.z>.5?v.y:v.x,q=(e-uOla.x+.03*sin(f*8.+uT*1.3))/.055; n+=uOla.y*exp(-q*q)*(.62+.38*sin(f*5.+uT*2.));',
    '  o=vec4(clamp(n,-2.,2.),c.r,0,1); }'
  ].join('\n');

  var FONDO = CAB + LUZ + '\n' + [
    'uniform sampler2D uH,uLet,uMos; uniform vec2 uPx,uVista,uCorre,uBal; uniform vec4 uBurb[7],uCajaL; uniform float uProf,uAgit,uDpr,uBorde,uNivel,uGir,uMoj,uSorb,uOrilla,uSube,uMuro; uniform vec2 uDren; uniform vec4 uGo[36];',
    'float rn(vec2 p){ return texture(uRui,p).r; }',
    'vec3 liso(vec2 px){ vec2 u=px/uVista; return mix(vec3(.085,.275,.590),vec3(.020,.085,.240),smoothstep(0.,1.1,length((u-vec2(.74,.12))*vec2(1.05,1.)))); }',
    // sin agua: azul sobrio, la humedad que se va y las gotas que se secan
    'vec3 seco(vec2 px){ vec3 k=liso(px); if(uMoj>0.) k+=vec3(.010,.030,.052)*uMoj*smoothstep(.25,.80,texture(uRui,px/4200.+.2).g);',
    '  for(int i=0;i<36;i++){ vec4 g=uGo[i]; if(g.z<=.35) continue; vec2 e=(px-g.xy)/g.z; if(abs(e.x)>1.7||abs(e.y)>1.9) continue;',
    '    e.y*=e.y<0.?1.+.24*g.w:.93; e+=.065*vec2(sin(e.y*2.2+g.w*40.),sin(e.x*1.9+g.w*17.)); float l=length(e),w=1.1/(g.z*uDpr),en=1.-smoothstep(1.-w,1.+w,l);',
    '    k*=1.-.36*(1.-smoothstep(.70,1.35,length(e-vec2(.10,.30))))*(1.-en); if(en<=0.) continue;',
    '    vec3 n=normalize(vec3(e,sqrt(max(0.,1.-l*l))+.25)),c=liso(px-e*g.z*6.)*1.12; c+=vec3(.26,.58,.92)*smoothstep(.05,1.,e.y)*(.25+.35*l); c*=1.-.42*smoothstep(.15,1.,-e.y)*l;',
    '    c+=vec3(.80,.95,1.)*smoothstep(.74,1.,l)*.22; c=mix(c,vec3(1.),smoothstep(.90,.97,dot(n,normalize(vec3(-.45,-.55,.70))))*.95); k=mix(k,c,en); }',
    '  return k; }',
    // mapa de altura del rotulo: distancia al borde, positiva dentro, en unidades del dibujo
    'float letra(vec2 p){ vec2 q=(p-uCajaL.xy)/uCajaL.zw; if(q.x<0.||q.x>1.||q.y<0.||q.y>1.) return -22.; return (textureLod(uLet,q,0.).r-.5)*44.; }',
    'vec2 pend(vec2 px){ vec2 u=vec2(px.x/uVista.x,1.-px.y/uVista.y),e=uPx*2.4;',
    '  return mar((px+uCorre)/900.)*(.62+uAgit*.5)+vec2(textureLod(uH,u+vec2(e.x,0),0.).r-textureLod(uH,u-vec2(e.x,0),0.).r,textureLod(uH,u-vec2(0,e.y),0.).r-textureLod(uH,u+vec2(0,e.y),0.).r)*6.4; }',
    // se mira la piscina en angulo: lejos arriba, cerca abajo
    'vec2 plano(vec2 px){ float t=.60+.40*px.y/uVista.y; return vec2((px.x-uVista.x*.5)/t,3.0*uVista.y*(1.-1./t))+uCorre/t+uBal*(1.+.3*sin(px.y*.004+uT*.8)); }',
    'vec3 agua(vec2 px,vec2 g){ vec2 P=plano(px); float y=clamp(px.y/uVista.y,0.,1.);',
    // tres tamanos de ola: el oleaje, el rizo y el temblor fino que rompe el dibujo del fondo
    '  g+=mar(P/330.+.21)*.34+mar(P.yx/128.+.63)*.15*(.35+.65*y);',
    '  vec3 f=texture(uMos,(P+g*30.)/560.,.35).rgb;',
    // la luz ilumina el fondo (multiplica): no es pintura blanca encima
    '  vec3 c=luz((P+g*46.)/540.,.0),c2=luz((P+g*26.)/1240.+.5,1.); vec3 k=f*(.80+c*2.15+c2*.85)*vec3(.92,1.07,1.10)+c*c*vec3(.28,.44,.46);',
    // el agua se come el rojo: mas lejos, mas azul
    '  k=mix(k,vec3(.035,.40,.80),.13+.26*(1.-y));',
    // el cielo en la superficie, segun hacia donde mira cada ola
    '  vec2 n=g*.17; float nu=texture(uRui,P/5200.+n*1.5+uT*.0011).r; vec3 cielo=mix(vec3(.28,.62,.95),vec3(.95,.985,1.),smoothstep(.40,.66,nu));',
    '  float fr=mix(.40,.09,y)*(.45+1.1*smoothstep(-.6,1.1,-n.y*5.)); k=mix(k,cielo,clamp(fr,0.,.55));',
    // destellos del sol: solo las caritas de agua que lo miran de frente
    '  float so=dot(normalize(vec3(-g*.62,1.)),normalize(vec3(-.52,-.60,.92))); k+=vec3(1.,.99,.95)*(smoothstep(.972,.998,so)*.42+smoothstep(.9965,.9996,so)*.9);',
    '  return k; }',
    'void main(){ vec2 px=vec2(v.x,1.-v.y)*uVista,s=px; float bor=0.,esp=0.,den=0.,ori=9e3,R=0.; float gr=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5)-.5)/255.;',
    '  if(uNivel<=0.){ o=vec4(seco(px)+gr,1.); return; }',
    // el desague: un sumidero que ademas gira. Lo que ahora esta a distancia R venia de sqrt(R*R+c): por eso todo se
    // estira hacia el tapon y se enrosca. script.js mueve la pagina con la MISMA formula
    '  if(uSorb>0.){ vec2 D=px-uDren; R=length(D); float q=sqrt(R*R+uSorb),a=.50*log((R*R+uSorb)/(R*R+400.)),c=cos(a),n=sin(a);',
    '    s=uDren+mat2(c,n,-n,c)*D/max(R,1.)*q; ori=uOrilla-R+(rn(px/1500.+uT*.004)-.47)*uOrilla*.26*smoothstep(0.,.1,uSorb/(uOrilla*uOrilla+uSorb)); if(ori<-2.){ o=vec4(seco(px)+gr,1.); return; } }',
    // la pluma: el agua sube con olas
    '  if(uSube>-9e3){ ori=px.y-(uSube+5.*sin(px.x*.011+uT*2.6)+3.*sin(px.x*.023-uT*3.7)); if(ori<-2.){ o=vec4(seco(px)+gr,1.); return; } }',
    '  for(int i=0;i<7;i++){ vec4 u=uBurb[i]; vec2 d=(px-u.xy)/u.z; float r=length(d); if(r<1.&&uSorb<=0.){ s-=d*u.z*(.70*r*r*r+.16); den=1.;',
    '    bor=max(bor,smoothstep(.76,.965,r)*(1.-smoothstep(1.-2./(u.z*uDpr),1.,r)));',
    '    esp=max(esp,max(1.-smoothstep(.04,.20,length((d-vec2(-.40,-.46))*vec2(1.,1.5))),.5*(1.-smoothstep(.02,.10,length(d-vec2(.40,.50)))))); } }',
    '  vec2 g=pend(s),gl=vec2(0); float dl=-22.,som=0.,al=0.,un=uCajaL.z/(uCajaL.z>uCajaL.w*2.?952.:631.);',
    '  if(uCajaL.z>0.&&(uNivel<1.||(px.y>uCajaL.y-60.&&px.y<uCajaL.y+uCajaL.w+60.))){',
    // las ondas y el oleaje empujan las letras: son parte del agua
    '    vec2 q=s-g*vec2(7.,9.)*un*clamp(un*1.1,.45,1.)+vec2(sin(px.y*.02/un+uT*1.15)*3.4,cos(px.x*.011/un+uT*.95)*6.)*un; dl=letra(q);',
    '    som=smoothstep(-15.,12.,letra(q-vec2(9.,20.)*un)); float aa=.8/(un*uDpr); al=smoothstep(-aa,aa,dl);',
    '    if(dl>-2.){ float e=2.4*un; gl=vec2(letra(q+vec2(e,0))-letra(q-vec2(e,0)),letra(q+vec2(0,e))-letra(q-vec2(0,e)))/4.8; } }',
    '  float tl=clamp(dl/20.,0.,1.),cup=sqrt(max(0.,1.-(1.-tl)*(1.-tl))),cae=(1.-tl)/max(cup,.16);',
    '  s+=gl*min(cae,4.)*15.*un*al; vec3 k=agua(s,g); k*=1.-som*(1.-al)*.50;',
    '  if(al>0.){ vec3 nl=normalize(vec3(-gl*min(cae,5.),1.)); float fr=pow(1.-tl,2.6);',
    '    vec3 ge=mix(k*1.08,vec3(.74,.95,1.),.30+.16*cup)+vec3(.62,.90,1.)*fr*.55; ge*=1.-.46*smoothstep(.2,.95,dot(nl.xy,vec2(.40,.84)))*(1.-tl)*smoothstep(0.,.10,tl);',
    '    float cl=max(0.,dot(nl,normalize(vec3(.35,.62,.62)))); ge+=vec3(.45,.9,1.)*pow(cl,9.)*.6;',
    '    ge=mix(ge,vec3(.97,1.,1.),smoothstep(.925,.98,dot(nl,normalize(vec3(-.42,-.66,.62))))*.9); ge=mix(ge,vec3(.93,.99,1.),(1.-smoothstep(.02,.16,tl))*.55); k=mix(k,ge,al); }',
    // hondo: azul profundo con la luz mas tenue
    '  k=mix(k,vec3(.006,.10,.36)+k*.34,uProf);',
    // el muro de la piscina bajo la barra: sombra y la raya brillante donde el agua lo toca
    '  if(uBorde>0.&&uMuro>0.){ float y=px.y-uBorde-g.x*3.5-g.y*2.; k*=1.-.50*uMuro*exp(-max(y,0.)/22.); k=mix(k,vec3(.92,.99,1.),uMuro*(1.-smoothstep(.6,2.4,abs(y-5.)))*.75); }',
    '  k+=den*.03+vec3(.78,.94,1.)*bor*.62+esp*.9;',
    '  if(uNivel<1.){ vec2 D=px-uDren; float ho=uGir*(1.-smoothstep(0.,1.,R/(26.+44.*uGir)));',
    '    k+=vec3(.55,.80,.90)*uGir*smoothstep(.35,1.,sin(atan(D.y,D.x)*3.+log(R+9.)*7.5+uT*10.))*exp(-R/170.)*.50; k=mix(k,vec3(.008,.045,.15),ho*.94);',
    // cerca de la orilla hay poca agua: se ve lo de abajo. Y la orilla lleva espuma
    '    vec3 q=ori<80.?seco(px):k; k=mix(mix(q,k,.5),k,smoothstep(0.,80.,ori)); if(uSube>-9e3) k=mix(k,vec3(.86,.97,1.),smoothstep(.50,.68,rn(px/210.+vec2(0.,uT*.11)))*exp(-ori/95.)*.75); k=mix(k,vec3(.93,.985,1.),clamp((1.-smoothstep(0.,15.,abs(ori-6.)))*(.35+.95*rn(px/280.+uT*.03)),0.,1.)*.8); k=mix(q,k,smoothstep(-1.5,1.5,ori)); }',
    '  o=vec4(k+gr,1.); }'
  ].join('\n');

  // -- fluido de cada foto. uv con el origen ABAJO; velocidad en altos de lienzo por segundo
  // zona(): 1 donde se puede deshacer, 0 donde se protege (la cara, y lo que esta fuera del agua)
  var ZONA = [
    'uniform vec4 uMar; uniform vec3 uFoco; uniform float uLinea,uAsp,uDis;',
    'vec2 caja(vec2 u){ return (vec2(u.x,1.-u.y)-uMar.xy)/uMar.zw; }',
    'float zona(vec2 u){ vec2 b=caja(u); if(uLinea>=0.) return smoothstep(uLinea+.01,uLinea+.30,b.y);',
    '  vec2 d=(b-uFoco.xy)*vec2(uAsp*uMar.z/uMar.w,1.); float z=smoothstep(uFoco.z*.75,uFoco.z*2.1,length(d));',
    '  vec2 e=min(b,1.-b); return max(z*.13,1.-smoothstep(.0,.17,min(e.x,e.y))); }'
  ].join('\n');
  var VEL = CAB + ZONA + '\n' + [
    'uniform sampler2D uV,uRui; uniform float uDt,uRadio; uniform vec2 uEmp; uniform vec4 uToque;',
    'float pot(vec2 p){ return texture(uRui,p*.325+vec2(uT*.016,-uT*.011)).g+.5*texture(uRui,p*.356+vec2(-uT*.021,uT*.015)).b; }',
    'void main(){ vec2 as=vec2(uAsp,1.); vec2 w=texture(uV,v).xy; w=texture(uV,v-uDt*w/as).xy*(1.-.55*uDt);',
    // corriente propia: rotacional de un potencial, asi no crea ni se come agua
    '  vec2 p=v*as; float e=.02,a=pot(p); vec2 cur=vec2(pot(p+vec2(0,e))-a,-(pot(p+vec2(e,0))-a))/e;',
    '  float z=zona(v); w+=cur*uDt*(uLinea>=0.?.030*z:.040*z+.55*uDis);',
    '  w.y-=uDt*.022*z;',                                   // la tinta pesa: cae
    '  w+=uEmp*(.35+.65*z);',                               // al navegar, el agua arrastra
    '  vec2 d=(v-uToque.xy)*as; w+=uToque.zw*exp(-dot(d,d)/(uRadio*uRadio));',
    '  vec2 m=min(v,1.-v); w*=smoothstep(0.,.03,min(m.x,m.y)); o=vec4(clamp(w,-3.,3.),0,1); }'
  ].join('\n');
  var DIV = CAB + 'uniform sampler2D uV; uniform vec2 uPx; void main(){ o=vec4(.5*(texture(uV,v+vec2(uPx.x,0)).x-texture(uV,v-vec2(uPx.x,0)).x+texture(uV,v+vec2(0,uPx.y)).y-texture(uV,v-vec2(0,uPx.y)).y),0,0,1); }';
  var PRE = CAB + 'uniform sampler2D uP,uD; uniform vec2 uPx; void main(){ o=vec4((texture(uP,v+vec2(uPx.x,0)).x+texture(uP,v-vec2(uPx.x,0)).x+texture(uP,v+vec2(0,uPx.y)).x+texture(uP,v-vec2(0,uPx.y)).x-texture(uD,v).x)*.25,0,0,1); }';
  var GRA = CAB + 'uniform sampler2D uP,uV; uniform vec2 uPx; void main(){ vec2 g=.5*vec2(texture(uP,v+vec2(uPx.x,0)).x-texture(uP,v-vec2(uPx.x,0)).x,texture(uP,v+vec2(0,uPx.y)).x-texture(uP,v-vec2(0,uPx.y)).x); o=vec4(texture(uV,v).xy-g,0,1); }';
  // desplazamiento: RG de donde viene cada punto, B cuanta tinta se solto
  var DES = CAB + ZONA + '\n' + [
    'uniform sampler2D uV,uS; uniform float uDt;',
    'void main(){ vec2 as=vec2(uAsp,1.); vec2 w=texture(uV,v).xy; vec2 dv=uDt*w/as; vec3 s=texture(uS,v-dv).xyz;',
    '  float z=zona(v); s.xy-=dv;',
    '  s.xy*=exp(-uDt*mix(3.4,1.05,z)*(1.-.8*uDis));',       // vuelve a su sitio; rapido en la cara
    '  s.z+=uDt*(length(w)*1.1*(.2+.8*z)); s.z*=exp(-uDt*mix(3.2,1.2,z));',
    '  if(uLinea>=0.) s*=smoothstep(uLinea-.015,uLinea+.02,caja(v).y);',
    '  o=vec4(clamp(s,-1.5,1.5),1); }'
  ].join('\n');
  var FOTO = CAB + LUZ + '\n' + ZONA + '\n' + [
    'uniform sampler2D uS,uA; uniform vec4 uCorA,uLienzo; uniform float uAltoPx,uRecorte,uSorb,uSube; uniform vec2 uDren;',
    'float fbm(vec2 p){ return texture(uRui,p*.125).r; }',
    'vec4 toma(vec2 b){',
    '  float m; if(uRecorte>.5) m=step(0.,b.x)*step(b.x,1.)*step(0.,b.y)*step(b.y,1.);',
    '  else { vec2 q=abs(b-.5)*2.,q2=q*q; float f=fbm(b*vec2(uAsp,1.)*4.2+vec2(uT*.045,-uT*.03))-.47; float r=pow(q2.x*q2.x*q.x+q2.y*q2.y*q.y+1e-6,.2); m=1.-smoothstep(.72,1.02,r+f*.42); }',
    '  return m<=.002?vec4(0.):texture(uA,uCorA.xy+clamp(b,0.,1.)*uCorA.zw)*m; }',
    'void main(){ vec2 vv=v; if(uSube>-9e3){ vec2 w=uLienzo.xy+vec2(v.x,1.-v.y)*uLienzo.zw; if(w.y<uSube+5.*sin(w.x*.011+uT*2.6)+3.*sin(w.x*.023-uT*3.7)){ o=vec4(0); return; } } if(uSorb>0.){ vec2 D=uLienzo.xy+vec2(v.x,1.-v.y)*uLienzo.zw-uDren; float R=length(D),q=sqrt(R*R+uSorb),a=.50*log((R*R+uSorb)/(R*R+400.)),c=cos(a),n=sin(a);',
    '    vec2 S=(uDren+mat2(c,n,-n,c)*D/max(R,1.)*q-uLienzo.xy)/uLienzo.zw; vv=vec2(S.x,1.-S.y); if(vv.x<0.||vv.x>1.||vv.y<0.||vv.y>1.){ o=vec4(0); return; } }',
    '  vec2 b=caja(vv); if(uLinea>=0.&&(b.x<-.2||b.x>1.2||b.y>1.2||b.y<-.02)){ o=vec4(0); return; }',
    '  vec3 s=texture(uS,vv).xyz; float z=zona(vv), dis=clamp(uDis*(.55+.45*z)+s.z*.75,0.,1.);',
    '  vec2 px=vec2(b.x*uAsp*uMar.z/uMar.w,b.y)*uAltoPx; float h=1.;',
    '  if(uLinea>=0.){ float w=uLinea+(sin(px.x*.021+uT*1.5)*3.4+sin(px.x*.047-uT*2.1)*1.8)/uAltoPx; h=(b.y-w)*uAltoPx; }',
    '  float hum=smoothstep(0.,1.5,h); vec2 g=mar(px/900.)+mar(px/300.+.21)*.42;',
    // refraccion: la misma pendiente que mueve la superficie
    '  vec2 osc=g*(uLinea>=0.?17.*hum*smoothstep(0.,40.,h+6.):1.6+9.*smoothstep(0.,.13,z))/uAltoPx;',
    '  vec2 d=vec2(s.x/uMar.z,-s.y/uMar.w)*(uLinea>=0.?1.:mix(smoothstep(0.,.5,z),1.,smoothstep(0.,.3,uDis))); float ab=mix(.04,.60,smoothstep(.12,.75,dis));',
    // tomas a lo largo del arrastre: quieta son la misma y la foto queda nitida; movida, hilos de tinta
    '  vec4 k=vec4(0.); for(int i=0;i<9;i++) k+=toma(b+osc+d*(1.-ab*float(i)/8.)); k/=9.;',
    '  float n=fbm((b+d*.8)*vec2(uAsp,1.)*5.5+vec2(0.,-uT*.07)); float queda=1.-smoothstep(0.,.42,dis*1.45-n*1.05);',
    '  float hondo=uLinea>=0.?smoothstep(uLinea+.02,1.,b.y+(n-.5)*.35):0.; queda*=1.-smoothstep(.30,.98,hondo);',
    '  vec3 c=k.a>.001?k.rgb/k.a:vec3(0.);',
    '  float az=clamp(dis*.55+(uLinea>=0.?hum*(.30+.5*hondo):.36+.28*smoothstep(0.,.6,z)),0.,.85);',
    '  c=mix(c,c*vec3(.46,.74,1.06)+vec3(.0,.10,.25),az); if(uLinea<0.) c=mix(c,vec3(.04,.42,.84),.08+.15*b.y);',
    '  c+=luz((px+g*40.)/430.+d*.6,.4)*vec3(.62,.88,.90)*(uLinea>=0.?hum*1.15:(.34+.50*smoothstep(0.,.5,z)))*(1.-dis*.5);',
    '  float a=k.a*mix(1.,queda,uLinea>=0.?hum:1.); if(uLinea<0.) a*=1.-smoothstep(.50,.93,uDis);',
    '  if(uLinea>=0.){ float cu=step(.4,toma(vec2(b.x,uLinea)).a+toma(vec2(b.x-6./uAltoPx,uLinea)).a+toma(vec2(b.x+6./uAltoPx,uLinea)).a);',
    '    float ra=clamp((1.-smoothstep(.6,2.4,abs(h)))+(1.-smoothstep(.5,2.2,abs(h-9.)))*.4,0.,1.)*cu*.8; c=mix(c,vec3(.9,.98,1.),ra); a=max(a,ra); }',
    '  o=vec4(c*a,a); }'
  ].join('\n');

  // ------------------------------------------------------------------ utiles GL
  function pieza(gl, tipo, src) {
    var s = gl.createShader(tipo); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function contexto(lienzo, alfa) {
    var gl = lienzo.getContext('webgl2', { alpha: alfa, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
    var TODO = '#version 300 es\nout vec2 v; void main(){ vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); v=p*.5+.5; gl_Position=vec4(p,0,1); }';
    var vs = pieza(gl, gl.VERTEX_SHADER, TODO);
    gl.bindVertexArray(gl.createVertexArray());
    var c = {
      gl: gl,
      prog: function (fs, vsPropio) {
        var p = gl.createProgram(), u = {}; gl.attachShader(p, vsPropio ? pieza(gl, gl.VERTEX_SHADER, vsPropio) : vs); gl.attachShader(p, pieza(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        var q = { usa: function () { gl.useProgram(p); }, u: function (n) { return n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n)); } };
        q.f = function (n, a, b, c, d) { var l = q.u(n); if (d !== undefined) gl.uniform4f(l, a, b, c, d); else if (c !== undefined) gl.uniform3f(l, a, b, c); else if (b !== undefined) gl.uniform2f(l, a, b); else gl.uniform1f(l, a); };
        q.t = function (n, tex, i) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(q.u(n), i); };
        return q;
      },
      rejilla: function (w, h, op) {
        op = op || {}; var t = gl.createTexture(), f = gl.createFramebuffer(), z = op.fino ? gl.RGBA8 : gl.RGBA16F; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, z, w, h, 0, gl.RGBA, op.fino ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT, null); ajusta(gl, op.repite);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('fbo');
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        return { t: t, f: f, w: w, h: h };
      },
      doble: function (w, h) { var d = { a: c.rejilla(w, h), b: c.rejilla(w, h) }; d.gira = function () { var x = d.a; d.a = d.b; d.b = x; }; return d; },
      borra: function (r) { if (!r) return; (r.a ? [r.a, r.b] : [r]).forEach(function (x) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }); },
      dibuja: function (dest, w, h) { gl.bindFramebuffer(gl.FRAMEBUFFER, dest ? dest.f : null); gl.viewport(0, 0, dest ? dest.w : w, dest ? dest.h : h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    };
    // el horno
    var ray = c.prog(RAYOS_F, RAYOS_V), ton = c.prog(TONO), nor = c.prog(NORMA), rui = c.prog(RUIDO), N = 380, M = 1024;
    var bruto = c.rejilla(M, M, { repite: true });
    ray.usa(); ray.f('uN', N); ray.f('uF', .115); gl.bindFramebuffer(gl.FRAMEBUFFER, bruto.f); gl.viewport(0, 0, M, M);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.drawArrays(gl.TRIANGLES, 0, N * N * 6); gl.disable(gl.BLEND);
    var cau = c.rejilla(M, M, { repite: true, fino: true }); ton.usa(); ton.f('uPx', 1 / M, 1 / M); ton.t('uX', bruto.t, 0); c.dibuja(cau); c.borra(bruto);
    gl.bindTexture(gl.TEXTURE_2D, cau.t); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    var no = c.rejilla(256, 256, { repite: true }); nor.usa(); c.dibuja(no);
    c.fina = function (t, an) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); var x = an && gl.getExtension('EXT_texture_filter_anisotropic'); if (x) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, 4); };
    c.fina(no.t);
    var ru = c.rejilla(256, 256, { repite: true }); rui.usa(); c.dibuja(ru);
    c.luces = function (p, i) { p.t('uCau', cau.t, i); p.t('uNor', no.t, i + 1); p.t('uRui', ru.t, i + 2); };
    c.ruido = ru.t;
    return c;
  }
  function ajusta(gl, repite) {
    var m = repite ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, m); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, m);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }
  // 0: todos los cuadros. 1: 30 por segundo. 2 y 3: ademas menos resolucion, nunca por debajo de 1.5 en pantallas densas
  var nivel = 0;
  function finura() { var d = Math.min(devicePixelRatio || 1, 2.5); if (fase === 'vaciando' || fase === 'llenando') return Math.min(d, nivel > 1 ? .8 : 1.15); return Math.max(Math.min(d, 1.5), d * [1, 1, .8, .65][nivel]); }

  // ------------------------------------------------------------------ superficie
  var elFondo = document.getElementById('agua'), elBorde = document.querySelector('[data-borde]'), sup = null, gotas = [], acum = 0;
  var hondura = +document.body.dataset.hondura || 0, metaHondura = hondura;
  // burbujas sueltas por los bordes, para no cruzar los textos: x, y, radio, velocidad
  var BURB = [[.045, .22, 30, .021], [.93, .16, 17, .034], [.965, .62, 38, .017], [.025, .71, 15, .041], [.085, .93, 23, .027], [.89, .87, 13, .038], [.52, .10, 11, .031]];
  var dBurb = new Float32Array(28), dGo = new Float32Array(144), dGota = new Float32Array(16);

  var elNombre = document.getElementById('nombre'), letra = null;
  var SUAVE = CAB + 'uniform sampler2D uX; uniform vec2 uPx; void main(){ float s=0.,k=0.; for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ float w=exp(-float(x*x+y*y)*.32); s+=texture(uX,v+vec2(x,y)*uPx).r*w; k+=w; } o=vec4(s/k); }';
  function cargaLetra() {
    var img = elNombre && elNombre.querySelector('img'); if (!img || img.dataset.oida) return trae();
    img.dataset.oida = '1'; img.addEventListener('load', trae); if (img.complete) trae();
    function trae() {
      if (!img) return; var src = (img.currentSrc || img.src).replace('.svg', '.png'); if (!src || (letra && letra.src === src)) return;
      var m = new Image(); m.onload = function () {
        if (!sup) return; var gl = sup.c.gl, t = gl.createTexture(); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, m); ajusta(gl);
        // el PNG tiene 256 niveles: sin suavizar en coma flotante, el bisel sale a escalones
        var r = sup.c.rejilla(m.naturalWidth, m.naturalHeight); sup.suave.usa(); sup.suave.f('uPx', 1 / r.w, 1 / r.h); sup.suave.t('uX', t, 0); sup.c.dibuja(r); gl.deleteTexture(t);
        if (letra) sup.c.borra(letra.r); letra = { r: r, t: r.t, src: src }; elNombre.classList.add('viva'); if (!vivo) fijo();
      }; m.src = src;
    }
  }
  function montaSuperficie() {
    var c = contexto(elFondo, false); if (!c) return;
    sup = { c: c, onda: c.prog(ONDA), fondo: c.prog(FONDO), suave: c.prog(SUAVE), h: null, mos: c.rejilla(1536, 1536, { repite: true, fino: true }) };
    var mos = c.prog(MOSAICO); mos.usa(); c.dibuja(sup.mos); c.fina(sup.mos.t, true);
    pintaSuperficie(3); elFondo.classList.add('viva'); cargaLetra();
  }
  function simulaSuperficie(t) {
    var gl = sup.c.gl, k = 420 / Math.max(innerWidth, innerHeight), w = Math.max(48, Math.round(innerWidth * k)), h = Math.max(48, Math.round(innerHeight * k));
    // un cambio chico (la barra del navegador del telefono) no borra las ondas
    if (!sup.h || Math.abs(sup.h.a.w / w - 1) > .16 || Math.abs(sup.h.a.h / h - 1) > .16) { sup.c.borra(sup.h); sup.h = sup.c.doble(w, h); }
    w = sup.h.a.w; h = sup.h.a.h;
    sup.onda.usa(); sup.onda.f('uT', t); sup.onda.f('uPx', 1 / w, 1 / h); sup.onda.f('uAsp', innerWidth / innerHeight);
    for (var n = 0; n < 2; n++) {
      dGota.fill(0); for (var i = 0; i < 4; i++) { var g = gotas.shift(); if (g) dGota.set([g.x / innerWidth, 1 - g.y / innerHeight, g.r / innerHeight, g.f], i * 4); else dGota[i * 4 + 2] = 1; }
      gl.uniform4fv(sup.onda.u('uGota[0]'), dGota); sup.onda.f('uOla', olaDesde, ola, cont ? 1 : 0); ola = 0;
      sup.onda.t('uH', sup.h.a.t, 0); sup.c.dibuja(sup.h.b); sup.h.gira();
    }
  }
  function pintaSuperficie(t) {
    var gl = sup.c.gl, e = finura(), W = innerWidth, H = innerHeight, w = Math.max(1, Math.round(W * e)), h = Math.max(1, Math.round(H * e));
    if (elFondo.width !== w || elFondo.height !== h) { elFondo.width = w; elFondo.height = h; }
    if (!sup.h) simulaSuperficie(t);
    var k = Math.max(.62, Math.min(1.25, W / 1200)), f = sup.fondo, s = quieto.matches ? 0 : sc() * .30;
    for (var i = 0; i < 7; i++) {
      var b = BURB[i], y = (b[1] - t * b[3] * .55) % 1; if (y < 0) y += 1;
      dBurb.set([(W < 900 && !i ? -9 : b[0]) * W + Math.sin(t * (.5 + i * .07) + i * 2) * 12 * k + balX * .3, y * (H + 140) - 70, b[2] * k * (1 + Math.sin(t * 1.7 + i) * .04), 0], i * 4);
    }
    f.usa(); f.f('uT', t + 20); f.f('uVista', W, H); f.f('uPx', 1 / sup.h.a.w, 1 / sup.h.a.h); f.f('uDpr', e); f.f('uProf', hondura); f.f('uAgit', agit);
    f.f('uBal', cont ? bal : balX, cont ? balX : bal); f.f('uCorre', cont ? s : 0, cont ? 0 : s); f.f('uBorde', elBorde ? elBorde.getBoundingClientRect().bottom : 0);
    var n = letra && elNombre.getBoundingClientRect(), ve = n && n.right > -60 && n.left < W + 60 && n.bottom > -60 && n.top < H + 60;
    f.f('uCajaL', ve ? n.left : 0, ve ? n.top : 0, ve ? n.width : 0, ve ? n.height : 0); f.t('uLet', letra ? letra.t : sup.c.ruido, 1);
    f.f('uNivel', nv); f.f('uSorb', sorb); f.f('uOrilla', orilla); f.f('uSube', altura); f.f('uMuro', muro); f.f('uGir', giro); f.f('uMoj', moj); f.f('uDren', dren[0], dren[1]); gl.uniform4fv(f.u('uGo[0]'), dGo);
    gl.uniform4fv(f.u('uBurb[0]'), dBurb); f.t('uH', sup.h.a.t, 0); sup.c.luces(f, 2); f.t('uMos', sup.mos.t, 5); sup.c.dibuja(null, w, h);
  }

  // ------------------------------------------------------------------ fotos
  var fot = null, lz = null, fotos = [];
  function montaFotos() {
    if (!lz) {
      lz = document.createElement('canvas'); lz.width = lz.height = 4;
      lz.addEventListener('webglcontextlost', function (e) { e.preventDefault(); fotos.forEach(function (f) { f.el.classList.remove('viva'); if (f.lienzo) f.lienzo.remove(); mira.unobserve(f.el); }); fot = null; fotos = []; });
      lz.addEventListener('webglcontextrestored', function () { try { montaFotos(); } catch (e) { fot = null; } });
    }
    var c = contexto(lz, true); if (!c) return;
    fot = { c: c, vel: c.prog(VEL), div: c.prog(DIV), pre: c.prog(PRE), gra: c.prog(GRA), des: c.prog(DES), foto: c.prog(FOTO) };
    Array.prototype.forEach.call(document.querySelectorAll('[data-agua]'), adopta);
  }
  function sube(img) {
    var gl = fot.c.gl, t = gl.createTexture(); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); ajusta(gl);
    gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return { t: t, w: img.naturalWidth, h: img.naturalHeight };
  }
  // el mismo recorte que object-fit: cover, centrado
  function corte(tex, asp) { var a = tex.w / tex.h, w = 1, h = 1; if (a > asp) w = asp / a; else h = a / asp; return [(1 - w) / 2, (1 - h) / 2, w, h]; }
  function nums(s, def) { return s ? s.split(',').map(Number) : def; }

  function adopta(el) {
    var img = el.querySelector('img'), fija = el.dataset.fija !== undefined; if (!img || !fot) return;
    var f = { el: el, img: img, fija: fija, foco: nums(el.dataset.foco, [.5, .4, .3]), linea: el.dataset.linea ? +el.dataset.linea : -1, dis: 1, metaDis: fija ? 1 : 0, sig: null, toques: [], emp: 0, visto: false, tex: null };
    if (f.linea >= 0) f.dis = 0;                    // la portada nace entera: nada que esperar
    function lista() {
      if (!fot) return;
      if (!fija) f.tex = sube(img);                 // la del fondo empieza vacia: la primera foto la pide script.js
      f.lienzo = document.createElement('canvas'); f.lienzo.setAttribute('aria-hidden', 'true'); f.ctx = f.lienzo.getContext('2d'); el.appendChild(f.lienzo);
      fotos.push(f); mira.observe(el); if (!vivo) fijo();
    }
    if (fija || (img.complete && img.naturalWidth)) lista(); else img.addEventListener('load', lista, { once: true });
  }
  var mira = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      flotan.forEach(function (f) { if (f.el === e.target) f.visto = e.isIntersecting; });
      fotos.forEach(function (f) { if (f.el === e.target) { f.visto = e.isIntersecting; if (!f.visto && f.linea < 0 && !f.fija) f.dis = 1; } });
    });
  }, { rootMargin: '60px' });

  function comunes(p, f, t) { p.f('uT', t + 20); p.f('uMar', f.mar[0], f.mar[1], f.mar[2], f.mar[3]); p.f('uFoco', f.foco[0], f.foco[1], f.foco[2]); p.f('uLinea', f.linea); p.f('uAsp', f.asp); p.f('uDis', f.dis); }
  function midefoto(f) {
    var c = f.lienzo.getBoundingClientRect(), i = f.el.getBoundingClientRect(); f.r = c; if (!c.width || !c.height) return false;
    if (f.linea >= 0) i = f.img.getBoundingClientRect();
    f.mar = [(i.left - c.left) / c.width, (i.top - c.top) / c.height, i.width / c.width, i.height / c.height];
    f.asp = c.width / c.height; f.cajaAsp = i.width / i.height;
    var n = 120, w = Math.min(240, Math.round(f.asp > 1 ? n * f.asp : n)), h = Math.min(240, Math.round(f.asp > 1 ? n : n / f.asp)), F = fot.c;
    if (!f.v || Math.abs(f.v.a.w - w) > 6 || Math.abs(f.v.a.h - h) > 6) { [f.v, f.s, f.p, f.d].forEach(F.borra); f.v = F.doble(w, h); f.s = F.doble(w, h); f.p = F.doble(w, h); f.d = F.rejilla(w, h); }
    return true;
  }
  function simulaFoto(f, t, dt) {
    var F = fot, d = F.c.dibuja, px = [1 / f.v.a.w, 1 / f.v.a.h], q = f.toques.shift(), i;
    F.vel.usa(); comunes(F.vel, f, t); F.vel.f('uDt', dt); F.vel.f('uEmp', cont ? -f.emp : 0, cont ? 0 : f.emp); f.emp = 0;
    F.vel.f('uToque', q ? q[0] : 0, q ? q[1] : 0, q ? q[2] : 0, q ? q[3] : 0); F.vel.f('uRadio', q ? q[4] : 1); F.vel.t('uV', f.v.a.t, 0); F.vel.t('uRui', F.c.ruido, 1); d(f.v.b); f.v.gira();
    F.div.usa(); F.div.f('uPx', px[0], px[1]); F.div.t('uV', f.v.a.t, 0); d(f.d);
    F.pre.usa(); F.pre.f('uPx', px[0], px[1]); F.pre.t('uD', f.d.t, 1);
    for (i = 0; i < 10; i++) { F.pre.t('uP', f.p.a.t, 0); d(f.p.b); f.p.gira(); }
    F.gra.usa(); F.gra.f('uPx', px[0], px[1]); F.gra.t('uP', f.p.a.t, 0); F.gra.t('uV', f.v.a.t, 1); d(f.v.b); f.v.gira();
    F.des.usa(); comunes(F.des, f, t); F.des.f('uDt', dt); F.des.t('uV', f.v.a.t, 0); F.des.t('uS', f.s.a.t, 1); d(f.s.b); f.s.gira();
  }
  function pintaFoto(f, t) {
    var F = fot, gl = F.c.gl, e = finura(), w = Math.round(f.r.width * e), h = Math.round(f.r.height * e);
    if (lz.width < w || lz.height < h) { lz.width = Math.max(lz.width, w); lz.height = Math.max(lz.height, h); }
    if (f.lienzo.width !== w || f.lienzo.height !== h) { f.lienzo.width = w; f.lienzo.height = h; }
    var p = F.foto, a = f.linea >= 0 ? [0, 0, 1, 1] : corte(f.tex, f.cajaAsp); p.usa(); comunes(p, f, t); p.t('uS', f.s.a.t, 0); p.t('uA', f.tex.t, 1); F.c.luces(p, 2);
    p.f('uCorA', a[0], a[1], a[2], a[3]); p.f('uAltoPx', f.r.height * f.mar[3]); p.f('uRecorte', f.linea >= 0 ? 1 : 0); p.f('uSorb', sorb); p.f('uSube', altura); p.f('uDren', dren[0], dren[1]); p.f('uLienzo', f.r.left, f.r.top, f.r.width, f.r.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); F.c.dibuja(null, w, h);
    f.ctx.clearRect(0, 0, w, h); f.ctx.drawImage(lz, 0, lz.height - h, w, h, 0, 0, w, h);
    if (!f.el.classList.contains('viva')) f.el.classList.add('viva');       // recien ahora se oculta el <img>
  }

  // Aparicion del fondo: la foto que hay se deshace del todo, cambia (y con `alCambiar`, de sitio) y se junta la nueva.
  // Sin `img`, se deshace y no vuelve. Devuelve false si no hay simulacion, para que la pagina lo resuelva con CSS.
  function aparece(el, img, foco, alCambiar) {
    var f = fotos.filter(function (x) { return x.el === el; })[0]; if (!f || serio) return false;
    if (f.sig) fot.c.gl.deleteTexture(f.sig.t);
    f.sig = img ? sube(img) : null; f.focoSig = foco || f.foco; f.alCambiar = alCambiar; f.metaDis = 1;
    if (!vivo) { if (f.sig) termina(f); else f.dis = 1; fijo(); }
    return true;
  }
  function termina(f) {
    if (f.tex) fot.c.gl.deleteTexture(f.tex.t);
    f.tex = f.sig; f.foco = f.focoSig; f.sig = null; f.metaDis = 0;
    if (f.alCambiar) { f.alCambiar(); f.alCambiar = null; }
  }
  function avanzaFoto(f, t, dt) {
    f.dis += (f.metaDis - f.dis) * (1 - Math.exp(-dt * (f.metaDis ? 3.4 : 1.9))); if (f.dis < .002) f.dis = 0;
    if (f.sig && f.dis > .93) { termina(f); if (!midefoto(f)) return; }
    simulaFoto(f, t, dt);
  }

  // ------------------------------------------------------------------ el tapon
  // nv: 1 piscina llena, 0 seca, en medio mientras cambia. serio: ya se cambio al modo sobrio
  // sorb: cuanto se ha tragado el sumidero (px al cuadrado). orilla: radio del agua que queda. altura: hasta donde ha subido el agua al llenar
  var nv = 1, giro = 0, moj = 0, sorb = 0, orilla = 9e3, altura = -1e4, muro = 1, alcance = 0, cada = null, dren = [0, 0], fase = 'llena', tF = 0, serio = false, medio = null, fin = null, goteo = [], dormido = false;
  function tramo(a, b, x) { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
  function brota() {
    var W = innerWidth, H = innerHeight, k = W < 900 ? .85 : 1; goteo = [];
    for (var i = 0; i < 36; i++) goteo.push({ x: Math.random() * W, y: H * (.1 + Math.random() * .88), r: (2.4 + 8.6 * Math.pow(Math.random(), 1.8)) * k, w: Math.random(), edad: 0, vida: 7 + Math.random() * 21 });
  }
  function llama(n) { var f = n === 'medio' ? medio : fin; if (n === 'medio') medio = null; else fin = null; if (f) f(); }
  function corre(dt) {
    if (fase === 'vaciando') {
      tF = Math.min(1, tF + dt / 4.2); var g = Math.pow(Math.max(0, (tF - .03) / .97), 1.75); nv = .5; giro = tramo(0, .20, tF) * (1 - tramo(.93, 1, tF));
      sorb = alcance * alcance * g; orilla = alcance * Math.sqrt(Math.max(0, 1 - g)); muro = 1 - tramo(0, .12, tF); agit = Math.min(1.4, agit + dt);
      if (cada) cada(sorb);
      if (g > .76 && medio) { serio = true; brota(); moj = 1; fotos.forEach(function (f) { if (f.fija) f.lienzo.style.cssText = ''; }); llama('medio'); }
      if (tF >= 1) { nv = 0; giro = 0; sorb = 0; orilla = 9e3; fase = 'seca'; llama('fin'); }
    } else if (fase === 'llenando') {
      tF = Math.min(1, tF + dt / 4.6); nv = .5; agit = 1.2; moj = Math.max(0, moj - dt); muro = tramo(.86, 1, tF);
      altura = innerHeight + 30 - (innerHeight + 70) * (tF * .55 + tramo(0, 1, tF) * .45);
      if (Math.random() < dt * 16) onda(dren[0] + (Math.random() - .5) * 60, Math.max(8, altura + 14 + Math.random() * 20), -.32, 15);
      if (Math.random() < dt * 7) onda(Math.random() * innerWidth, altura + 20 + Math.random() * 60, .14, 22);
      if (cada) cada(altura, reloj + 20);
      if (tF >= 1) { nv = 1; altura = -1e4; muro = 1; goteo = []; dGo.fill(0); fase = 'llena'; llama('fin'); }
    }
    if (goteo.length) {
      if (fase === 'seca') moj = Math.max(0, moj - dt / 15);
      dGo.fill(0); goteo = goteo.filter(function (g) { return g.edad < g.vida; });
      goteo.forEach(function (g, i) { g.edad += dt; if (g.r > 6.5 && g.edad < 2.6) g.y += dt * g.r * 2.4; dGo.set([g.x, g.y, g.r * Math.sqrt(Math.max(0, 1 - g.edad / g.vida)), g.w], i * 4); });
      if (!goteo.length && fase === 'seca') { moj = 0; dGo.fill(0); }
    }
  }
  // op.paso se llama en cada cuadro para que la pagina se mueva con el agua; op.medio al pasar a serio; op.fin al acabar
  function cambiaNivel(a, x, y, op) {
    if (fase === 'vaciando' || fase === 'llenando') return;
    dren = [x, y]; cada = op.paso; medio = op.medio; fin = op.fin; tF = 0; dormido = false;
    alcance = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) * 1.12;
    if (!sup || quieto.matches) { nv = a === 'vaciando' ? 0 : 1; serio = !nv; fase = nv ? 'llena' : 'seca'; goteo = []; dGo.fill(0); moj = 0; llama('medio'); llama('fin'); if (!vivo) fijo(); return; }
    if (a === 'llenando') { serio = false; fotos.forEach(function (f) { if (f.fija) { f.dis = 1; f.metaDis = 1; } }); }
    // la foto del fondo tiene un lienzo chico: para que viaje hasta el tapon, su lienzo pasa a ser toda la ventana
    else fotos.forEach(function (f) { if (!f.fija || !f.tex) return; var q = f.el.getBoundingClientRect(); f.lienzo.style.cssText = 'left:' + -q.left + 'px;top:' + -q.top + 'px;width:' + innerWidth + 'px;height:' + innerHeight + 'px'; });
    fase = a; arranca();
  }
  try { if (sessionStorage.getItem('jeison-modo') === 'serio') { nv = 0; serio = true; fase = 'seca'; document.documentElement.classList.add('seco'); } } catch (e) { /* modo privado */ }

  // ------------------------------------------------------------------ bucle
  // el vaiven: un resorte flojo al que empuja el scroll. Lo que flota se mece con el mismo valor
  var bal = 0, vBal = 0, balX = 0, agit = 0, ola = 0, olaDesde = 0, reloj = 0, flotan = [];
  function mece(ds, dt) {
    var L = cont ? innerWidth : innerHeight, k = Math.max(-1, Math.min(1, ds / L * 3)), f, y, q, i;
    vBal += k * 150; vBal += (-bal * 15 - vBal * 1.9) * dt; bal = Math.max(-60, Math.min(60, bal + vBal * dt)); balX = Math.sin(reloj * 1.6) * bal * .45;
    agit = Math.min(1.4, agit * Math.exp(-dt * .9) + Math.abs(ds) / L * 1.2);
    if (Math.abs(ds) > 1) { olaDesde = cont ? (ds > 0 ? 1 : 0) : (ds > 0 ? 0 : 1); ola = Math.max(-.16, Math.min(.16, ds / L * 1.2)); }
    reloj += dt * (1 + agit * .7);
    for (i = 0; i < flotan.length; i++) {
      f = flotan[i]; if (!f.visto) continue; y = serio ? 0 : bal * f.peso; q = Math.abs(y) < .15; if (q && f.en0) continue; f.en0 = q;
      f.el.style.transform = q ? '' : 'translate3d(' + (cont ? y : balX * f.peso * .5).toFixed(2) + 'px,' + (cont ? balX * f.peso * .5 : y).toFixed(2) + 'px,0) rotate(' + (balX * f.peso * .05).toFixed(3) + 'deg)';
    }
  }
  var vivo = false, raf = 0, ultimo = 0, desde = 0, lentos = 0, holgado = 0, paciencia = 9000, prevScroll = sc();
  function paso(t, dt, ciego) {
    var ds = sc() - prevScroll; prevScroll = sc(); mece(ds, dt); corre(dt); t = reloj;
    hondura += (metaHondura - hondura) * (1 - Math.exp(-dt * 3));
    if (sup) {
      // paso fijo de 1/60: las ondas van igual de rapido en una pantalla de 60 que en una de 120
      if (nv > 0) acum = Math.min(acum + dt, .05); else acum = 0;
      for (var n = 0; acum >= 1 / 60 - 1e-4 && n < 3; n++) { simulaSuperficie(t); acum -= 1 / 60; }
      if (!ciego) pintaSuperficie(t);
    }
    if (fot && !(serio && nv <= 0)) fotos.forEach(function (f) {
      if (f.fija && fase === 'llenando') return;
      if (!f.visto || (f.fija && !f.sig && (!f.tex || (f.metaDis && f.dis > .985))) || !midefoto(f)) return;
      f.emp = Math.max(-.16, Math.min(.16, ds / (cont ? innerWidth : f.r.height) * (f.fija ? .30 : .55)));
      avanzaFoto(f, t, dt); if (!ciego && f.tex) pintaFoto(f, t);
    });
  }
  function cuadro(ms) {
    if (!vivo) return; raf = requestAnimationFrame(cuadro);
    // Por TIEMPO, no uno si y otro no. Y solo si ya hubo un cuadro antes: arranca() pone ultimo en 0, y sin esa
    // condicion d valia siempre 16, se descartaba este cuadro y todos los siguientes, y el agua quedaba clavada para
    // siempre al abrir la pluma o al volver a la pestana en cualquier equipo que hubiera bajado de nivel.
    if (nivel >= 1 && ultimo && ms - ultimo < 29) return;
    var d = ultimo ? ms - ultimo : 16;
    ultimo = ms; if (!desde) desde = ms;
    // Los primeros segundos no cuentan: ahi se decodifican fotos. Bajar de nivel pide lentitud sostenida, y siempre se
    // puede volver a subir. Antes un tiron al cargar dejaba el agua a media resolucion el resto de la visita.
    if (ms - desde > 2500 && d < 400) {
      if (d > (nivel ? 48 : 25)) { lentos += 1; holgado = 0; } else { lentos = Math.max(0, lentos - .7); holgado += d; }
      if (lentos > 40 && nivel < 3) { if (nivel === 0) paciencia *= 2; nivel++; lentos = 0; holgado = 0; }
      else if (nivel && holgado > (nivel === 1 ? paciencia : 6000)) { nivel--; holgado = 0; lentos = 0; }
    }
    paso(0, Math.min(.05, Math.max(.004, d / 1000)));
    // seca y sin gotas: no queda nada que mover, el bucle descansa hasta que se abra la pluma
    if (fase === 'seca' && !goteo.length && Math.abs(bal) < .1) { dormido = true; vivo = false; cancelAnimationFrame(raf); }
  }
  function fijo() {
    hondura = metaHondura;
    if (sup) pintaSuperficie(3);
    if (fot && !serio) fotos.forEach(function (f) { if (f.sig) termina(f); f.dis = f.metaDis; if (f.tex && midefoto(f) && f.r.right > 0 && f.r.left < innerWidth && f.r.bottom > 0 && f.r.top < innerHeight) pintaFoto(f, 3); });
  }
  var pend = 0; function fijoLuego() { if (vivo || pend) return; pend = requestAnimationFrame(function () { pend = 0; if (!vivo) fijo(); }); }
  function arranca() { cancelAnimationFrame(raf); vivo = !document.hidden && !quieto.matches && !dormido; ultimo = 0; desde = 0; if (vivo) raf = requestAnimationFrame(cuadro); else if (!document.hidden) fijo(); }

  function onda(x, y, fuerza, radio) { if (gotas.length < 12) gotas.push({ x: x, y: y, r: radio || 16, f: fuerza }); }
  function toca(x, y, dx, dy, radio) {
    fotos.forEach(function (f) { var r = f.r; if (!f.visto || !r || x < r.left || x > r.right || y < r.top || y > r.bottom || f.toques.length > 5) return; f.toques.push([(x - r.left) / r.width, 1 - (y - r.top) / r.height, dx / r.height, -dy / r.height, radio]); });
  }

  window.Agua = {
    quieta: function () { return quieto.matches; },
    vacia: function (x, y, op) { cambiaNivel('vaciando', x, y, op); }, llena: function (x, y, op) { cambiaNivel('llenando', x, y, op); },
    seria: function () { return serio; },
    onda: onda, aparece: aparece, hondura: function (v) { metaHondura = v; if (!vivo) fijoLuego(); },
    // para las pruebas: avanzar la fisica a mano, sin reloj
    prueba: {
      para: function () { vivo = false; cancelAnimationFrame(raf); }, paso: paso, estado: function () { return { superficie: !!sup, fotos: fotos.length, nivel: nivel, hondura: hondura, vaiven: bal, finura: finura(), letra: !!letra, fase: fase, nv: nv, gotas: goteo.length }; },
      toca: function (x, y, dx, dy) { toca(x, y, dx, dy, .1); }, nivel: function (n) { nivel = n; },
      // cuanto esta corrida la foto, en fraccion del lienzo: media en el borde, en el centro y en la cara
      movido: function (el) {
        var f = fotos.filter(function (q) { return q.el === el; })[0], gl = fot.c.gl, w = f.s.a.w, h = f.s.a.h, d = new Float32Array(w * h * 4), s = { borde: [0, 0], centro: [0, 0], cara: [0, 0] };
        gl.bindFramebuffer(gl.FRAMEBUFFER, f.s.a.f); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, d);
        for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
          var bx = ((x + .5) / w - f.mar[0]) / f.mar[2], by = (1 - (y + .5) / h - f.mar[1]) / f.mar[3], m = Math.min(bx, 1 - bx, by, 1 - by); if (m < 0) continue;
          var i = (y * w + x) * 4, v = Math.hypot(d[i], d[i + 1]), k = Math.hypot(bx - f.foco[0], by - f.foco[1]) < f.foco[2] * .6 ? 'cara' : m < .1 ? 'borde' : 'centro'; s[k][0] += v; s[k][1]++;
        }
        return { borde: s.borde[0] / s.borde[1], centro: s.centro[0] / s.centro[1], cara: s.cara[0] / s.cara[1], dis: f.dis };
      }
    }
  };

  function avisa(que, e) { if (window.console) console.warn('agua: ' + que, e && e.message); }
  if (elFondo) {
    elFondo.addEventListener('webglcontextlost', function (e) { e.preventDefault(); sup = null; letra = null; elFondo.classList.remove('viva'); if (elNombre) elNombre.classList.remove('viva'); });
    elFondo.addEventListener('webglcontextrestored', function () { try { montaSuperficie(); } catch (e) { sup = null; } });
    try { montaSuperficie(); } catch (e) { sup = null; avisa('superficie', e); }
  }
  if (document.querySelector('[data-agua]')) { try { montaFotos(); } catch (e) { fot = null; avisa('fotos', e); } }
  Array.prototype.forEach.call(document.querySelectorAll('[data-flota]'), function (el) { flotan.push({ el: el, peso: +el.dataset.flota || .2, visto: false, en0: true }); mira.observe(el); });

  var px = null, py = 0;
  addEventListener('pointermove', function (e) {
    if (!vivo) return; if (px === null) { px = e.clientX; py = e.clientY; return; }
    var dx = e.clientX - px, dy = e.clientY - py, l = Math.hypot(dx, dy); if (l < 5) return; px = e.clientX; py = e.clientY;
    onda(px, py, Math.min(.11, .02 + l * .0016), 11); toca(px, py, dx * 4.2, dy * 4.2, .085);
  }, { passive: true });
  addEventListener('pointerdown', function (e) { if (!vivo) return; px = e.clientX; py = e.clientY; onda(px, py, -.55, 20); toca(px, py, 0, 90, .13); }, { passive: true });
  addEventListener('resize', fijoLuego); (cont || window).addEventListener('scroll', fijoLuego, { passive: true });
  document.addEventListener('visibilitychange', arranca);
  if (quieto.addEventListener) quieto.addEventListener('change', arranca);
  arranca();
})();
