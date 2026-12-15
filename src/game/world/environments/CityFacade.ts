// Draw the remaining windows in the weathered wall material. The collapsed
// floors, gaps between wings, slabs and columns are actual geometry.
export const CITY_FACADE = /* glsl */ `
  float pane=0.;
  if (abs(vFace.y)<.5) {
    float side=abs(vFace.x);
    float halfWidth=mix(vHalf.x,vHalf.z,side);
    float u=mix(vBox.x,vBox.z,side);
    float seed=dot(vHalf,vec3(7.1,1.7,3.9))+dot(vFace,vec3(1.,0.,2.));
    float office=step(.5,fract(sin(floor(seed)*7.19)*618.71));
    float bays=max(1.,floor(halfWidth*2./mix(3.6,2.65,office)+.5));
    vec2 bay=vec2((u/halfWidth+.99999)*.5*bays,(vBox.y+vHalf.y)*.25);
    vec2 f=fract(bay);
    vec2 cell=floor(bay);
    vec3 pick=texture2D(field,(cell+vec2(seed,seed*.61))*.073).rgb;
    vec2 inset=mix(vec2(.15,.23),vec2(.045,.13),office);
    vec2 rim=min(f,1.-f)-inset;
    vec2 aa=clamp(fwidth(bay),.002,.19);
    vec2 mask=smoothstep(-aa,aa,rim);
    float window=mask.x*mask.y;
    float scar=texture2D(field,vec2(vWeather.x+vWeather.z,vWeather.y*.64)*.016).r;
    float fire=smoothstep(.49,.72,scar+.18*(fine.r-.5)+.11*runs);
    float soot=smoothstep(.44,.61,scar+.17*(stains.g-.5)+.1*runs);
    diffuseColor.rgb*=1.-.64*soot;
    // Soot darkens the window reveals. Only a few panes still catch the sky.
    float lip=1.-smoothstep(.01,.085,min(rim.x,rim.y));
    float hole=step(.43-.48*fire,pick.g);
    float split=step(.35,abs(f.x-.5)+.14*grain.r);
    pane=(1.-hole)*smoothstep(.29,.44,pick.b+.17*split+.19*chips.r-.44*fire);
    float sky=.5+.5*dot(normalize(vViewPosition),vFrame[1]);
    vec3 glass=vec3(.055,.098,.117)*(.22+sky+pick.r*.55+stains.b*.21);
    vec3 inside=vec3(.009,.010,.011)*(.35+pick.r*1.4);
    vec3 opening=mix(inside,glass,pane);
    float mullion=1.-smoothstep(.012,.024+aa.x,abs(f.x-.5));
    opening=mix(opening,diffuseColor.rgb*.42,max(lip,mullion*.78)*(1.-.8*fire));
    diffuseColor.rgb=mix(diffuseColor.rgb,opening,window);
    // Fractured concrete around burned-out bays and long soot streaks.
    float damage=scar+.32*(chips.r-.5)+.23*(fine.g-.5)+.18*runs;
    float breakage=smoothstep(.56,.73,damage);
    vec3 spall=vec3(.122,.102,.086)*(.32+grain.r+chips.r*.45);
    spall*=1.-.89*smoothstep(.65,.75,damage);
    diffuseColor.rgb=mix(diffuseColor.rgb,spall,breakage);
    pane*=window*(1.-breakage);
  }
`;
