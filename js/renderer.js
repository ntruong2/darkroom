'use strict';
/* Engine xử lý ảnh bằng WebGL2. Toàn bộ chỉnh sửa được tính trong 1 fragment shader (không phá hủy ảnh gốc). */

const MAX_MASKS = 8;

const VS = `#version 300 es
in vec2 a_pos; out vec2 v_uv;
void main(){ v_uv = a_pos*0.5+0.5; gl_Position = vec4(a_pos,0.,1.); }`;

const FS_COPY = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 o; uniform sampler2D u_tex;
void main(){ o = texture(u_tex, v_uv); }`;

/* Hậu xử lý chung cho RAW: giới hạn vùng cháy, ma trận màu, độ lợi, vai mềm vùng sáng, gamma, tương phản nền */
const RAW_POST = `
uniform mat3 u_m; uniform float u_gain;
vec3 rawPost(vec3 rgb){
  rgb=clamp(rgb,0.,1.);
  vec3 lin=max(u_m*rgb,0.)*u_gain;
  float mx=max(lin.r,max(lin.g,lin.b)), t=0.7;
  if(mx>t){ float f=t+(1.-t)*(1.-exp(-(mx-t)/(1.-t))); lin*=f/mx; }
  vec3 g=pow(lin,vec3(1./2.2));
  return mix(g,g*g*(3.-2.*g),0.22);       // đường cong tương phản nền nhẹ
}
ivec2 orientMap(ivec2 q, ivec2 S, int o){
  if(o==3) return S-1-q;
  if(o==6) return ivec2(q.y,S.y-1-q.x);
  if(o==8) return ivec2(S.x-1-q.y,q.x);
  return q;
}`;

/* X-Trans bước 1: nội suy kênh xanh lá ở mọi điểm */
const FS_XT_G = `#version 300 es
precision highp float; out vec4 o;
uniform highp usampler2D u_cfa; uniform float u_blk[36]; uniform float u_mul[36]; uniform int u_per; uniform int u_xt[36]; uniform ivec2 u_size;
float P(ivec2 p){ p=clamp(p,ivec2(0),u_size-1); int k=(p.y%u_per)*u_per+(p.x%u_per); return min((float(texelFetch(u_cfa,p,0).r)-u_blk[k])*u_mul[k],1.); }
int col(ivec2 p){ p=clamp(p,ivec2(0),u_size-1); return u_xt[(p.y%6)*6+(p.x%6)]; }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  if(col(p)==1){ o=vec4(P(p)); return; }
  // hướng ngang/dọc theo độ dốc, rồi chéo
  float sh=0.,wh=0.,sv=0.,wv=0.;
  for(int d=-1;d<=1;d+=2){
    ivec2 a=p+ivec2(d,0), b=p+ivec2(0,d);
    if(col(a)==1){ sh+=P(a); wh+=1.; }
    if(col(b)==1){ sv+=P(b); wv+=1.; }
  }
  float g;
  if(wh>0.&&wv>0.){
    float gh=abs(P(p+ivec2(-1,0))-P(p+ivec2(1,0)))+abs(P(p+ivec2(-2,0))-P(p))+abs(P(p+ivec2(2,0))-P(p))*0.5;
    float gv=abs(P(p+ivec2(0,-1))-P(p+ivec2(0,1)))+abs(P(p+ivec2(0,-2))-P(p))+abs(P(p+ivec2(0,2))-P(p))*0.5;
    float a=1./(gh+1e-3), b=1./(gv+1e-3);
    g=(sh/wh*a+sv/wv*b)/(a+b);
  } else if(wh+wv>0.) g=(sh+sv)/(wh+wv);
  else {
    float s=0.,w=0.;
    for(int y=-1;y<=1;y+=2) for(int x=-1;x<=1;x+=2){ ivec2 q=p+ivec2(x,y); if(col(q)==1){ s+=P(q); w+=1.; } }
    g=w>0.?s/w:P(p);
  }
  o=vec4(g);
}`;

/* X-Trans bước 2: R, B bằng hiệu màu (R−G, B−G) trong cửa sổ 5x5 */
const FS_XT_RGB = `#version 300 es
precision highp float; out vec4 o;
uniform highp usampler2D u_cfa; uniform float u_blk[36]; uniform float u_mul[36]; uniform int u_per; uniform highp sampler2D u_g; uniform int u_xt[36]; uniform ivec2 u_size; uniform int u_orient;
${RAW_POST}
float P(ivec2 p){ p=clamp(p,ivec2(0),u_size-1); int k=(p.y%u_per)*u_per+(p.x%u_per); return min((float(texelFetch(u_cfa,p,0).r)-u_blk[k])*u_mul[k],1.); }
float G(ivec2 p){ p=clamp(p,ivec2(0),u_size-1); return texelFetch(u_g,p,0).r; }
int col(ivec2 p){ p=clamp(p,ivec2(0),u_size-1); return u_xt[(p.y%6)*6+(p.x%6)]; }
void main(){
  ivec2 q=ivec2(gl_FragCoord.xy);
  ivec2 p=orientMap(q,u_size,u_orient);
  float g=G(p); int c=col(p);
  float dr=0.,wr=0.,db=0.,wb=0.;
  for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){
    ivec2 n=p+ivec2(x,y); int cn=col(n);
    if(cn==1) continue;
    float w=1./(1.+float(x*x+y*y));
    float d=P(n)-G(n);
    if(cn==0){ dr+=d*w; wr+=w; } else { db+=d*w; wb+=w; }
  }
  float r=c==0?P(p):g+(wr>0.?dr/wr:0.);
  float b=c==2?P(p):g+(wb>0.?db/wb:0.);
  o=vec4(rawPost(vec3(r,g,b)),1.);
}`;

/* Khử khảm Bayer (Malvar–He–Cutler 5x5) + giới hạn vùng cháy + ma trận màu + độ lợi + vai mềm vùng sáng */
const FS_DEMOSAIC = `#version 300 es
precision highp float; out vec4 o;
uniform highp usampler2D u_cfa; uniform float u_blk[36]; uniform float u_mul[36]; uniform int u_per; uniform ivec4 u_pat; uniform int u_orient; uniform ivec2 u_size;
${RAW_POST}
float P(ivec2 p){ p=clamp(p,ivec2(0),u_size-1); int k=(p.y%u_per)*u_per+(p.x%u_per); return min((float(texelFetch(u_cfa,p,0).r)-u_blk[k])*u_mul[k],1.); }
int colorAt(ivec2 p){ int i=((p.y&1)<<1)|(p.x&1); return i==0?u_pat.x:i==1?u_pat.y:i==2?u_pat.z:u_pat.w; }
void main(){
  ivec2 q=ivec2(gl_FragCoord.xy); ivec2 p=orientMap(q,u_size,u_orient);
  float C=P(p);
  float N=P(p+ivec2(0,-1)),Sx=P(p+ivec2(0,1)),E=P(p+ivec2(1,0)),Wx=P(p+ivec2(-1,0));
  float NN=P(p+ivec2(0,-2)),SS=P(p+ivec2(0,2)),EE=P(p+ivec2(2,0)),WW=P(p+ivec2(-2,0));
  float NE=P(p+ivec2(1,-1)),NW=P(p+ivec2(-1,-1)),SE=P(p+ivec2(1,1)),SW=P(p+ivec2(-1,1));
  int c=colorAt(p);
  vec3 rgb;
  float gAtRB=(4.*C+2.*(N+Sx+E+Wx)-(NN+SS+EE+WW))/8.;
  float diagAtRB=(6.*C+2.*(NE+NW+SE+SW)-1.5*(NN+SS+EE+WW))/8.;
  float hAtG=(5.*C+4.*(E+Wx)-(EE+WW)+0.5*(NN+SS)-(NE+NW+SE+SW))/8.;
  float vAtG=(5.*C+4.*(N+Sx)-(NN+SS)+0.5*(EE+WW)-(NE+NW+SE+SW))/8.;
  if(c==0) rgb=vec3(C,gAtRB,diagAtRB);
  else if(c==2) rgb=vec3(diagAtRB,gAtRB,C);
  else {
    int ch=colorAt(p+ivec2(1,0));          // màu của hàng ngang
    rgb = ch==0 ? vec3(hAtG,C,vAtG) : vec3(vAtG,C,hAtG);
  }
  o=vec4(rawPost(rgb),1.);
}`;

const FS_BLUR = `#version 300 es
precision highp float; in vec2 v_uv; out vec4 o;
uniform sampler2D u_tex; uniform vec2 u_dir; uniform float u_sigma;
void main(){
  int R = int(ceil(u_sigma*2.5));
  float ws = 0.; vec4 acc = vec4(0.);
  for(int i=-40;i<=40;i++){
    if(i<-R||i>R) continue;
    float w = exp(-float(i*i)/(2.*u_sigma*u_sigma));
    acc += texture(u_tex, v_uv + u_dir*float(i))*w; ws += w;
  }
  o = acc/ws;
}`;

function buildMainFS() {
  let maskCode = '';
  for (let i = 0; i < MAX_MASKS; i++) {
    maskCode += `
  if(u_maskCount>${i}){
    vec4 E=u_mE[${i}];
    float m=maskBase(int(E.x+0.5),u_mA[${i}],u_mB[${i}],sp,ouv,co,b3);
    if(E.w>0.5){ vec2 br=texture(u_br${i},uv).rg; m=clamp(m+br.r,0.,1.)*(1.-br.g); }
    m*=rangeW(u_mC[${i}],u_mD[${i}],co);
    if(E.y>0.5) m=1.-m;
    if(u_showMask==${i}) msel=m;
    m*=E.z;
    a0+=m*u_mAdj[${i * 5}]; a1+=m*u_mAdj[${i * 5 + 1}]; a2+=m*u_mAdj[${i * 5 + 2}]; a3+=m*u_mAdj[${i * 5 + 3}]; a4+=m*u_mAdj[${i * 5 + 4}];
  }`;
  }
  let brushDecl = '';
  for (let i = 0; i < MAX_MASKS; i++) brushDecl += `uniform sampler2D u_br${i};\n`;

  return `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D u_src, u_b1, u_b2, u_b3, u_lut;
${brushDecl}
uniform vec2 u_srcSize;
uniform vec4 u_view;     // scale, offX, offY, targetH
uniform vec2 u_outSize;
uniform vec4 u_imgRect;
uniform vec4 u_crop;
uniform mat3 u_Hinv;
uniform vec4 u_lens;     // k, halfDiag, Wo, Ho
uniform vec3 u_orA; uniform vec3 u_orB;
uniform vec3 u_bg;
uniform int u_mode;      // 0 bình thường, 1 cắt, 2 ảnh gốc
uniform float u_split;   // x màn hình chia Trước/Sau (-1 = tắt)
uniform int u_clip;      // báo vùng cháy sáng / mất chi tiết tối
int MODE;
uniform vec4 u_fill;     // màu mở rộng, w: 0 màu / 1 mờ
uniform vec4 u_frameC;   // màu khung, w: 0 màu / 1 mờ
uniform vec4 u_g[5];
uniform vec4 u_prof; uniform vec4 u_prof2;
uniform float u_hue[8]; uniform float u_sat[8]; uniform float u_lum[8]; uniform float u_gray[8];
uniform vec4 u_gS, u_gM, u_gH, u_gG; uniform vec2 u_gBB;
uniform vec4 u_vig; uniform float u_vigHi;
uniform vec4 u_grain;
uniform vec4 u_sharp; uniform vec4 u_nr;
uniform vec4 u_opt; uniform float u_lensVigMid;
uniform int u_maskCount; uniform int u_showMask;
uniform vec4 u_mA[8]; uniform vec4 u_mB[8]; uniform vec4 u_mC[8]; uniform vec4 u_mD[8]; uniform vec4 u_mE[8];
uniform vec4 u_mAdj[40];

const float HC[8] = float[8](0.,30.,60.,120.,180.,240.,270.,300.);

float luma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
vec3 toLin(vec3 c){ return pow(max(c,vec3(0.)), vec3(2.2)); }
vec3 toGam(vec3 c){ return pow(max(c,vec3(0.)), vec3(1./2.2)); }
vec3 rgb2hsv(vec3 c){
  vec4 K=vec4(0.,-1./3.,2./3.,-1.);
  vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g));
  vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));
  float d=q.x-min(q.w,q.y); float e=1.0e-10;
  return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)), d/(q.x+e), q.x);
}
vec3 hsv2rgb(vec3 c){
  vec4 K=vec4(1.,2./3.,1./3.,3.);
  vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www);
  return c.z*mix(K.xxx, clamp(p-K.xxx,0.,1.), c.y);
}
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float hueW(float h, int i){
  float c=HC[i];
  float cp = i==0 ? HC[7]-360. : HC[i-1];
  float cn = i==7 ? HC[0]+360. : HC[i+1];
  float d=h-c; if(d>180.) d-=360.; if(d<-180.) d+=360.;
  float w = d<0. ? 1.+d/(c-cp) : 1.-d/(cn-c);
  w = clamp(w,0.,1.);
  return w*w*(3.-2.*w);
}
vec3 ycc(vec3 c){ return vec3(luma(c), c.b-luma(c), c.r-luma(c)); }

float maskBase(int t, vec4 A, vec4 B, vec2 sp, vec2 on, vec3 co, vec3 cb){
  if(t==1){ vec2 d=A.zw-A.xy; float l2=max(dot(d,d),1e-6); float x=dot(sp-A.xy,d)/l2; return 1.-smoothstep(0.,1.,x); }
  if(t==2){ vec2 d=sp-A.xy; float cs=cos(B.x), sn=sin(B.x);
    vec2 r=vec2(cs*d.x+sn*d.y, -sn*d.x+cs*d.y);
    float dist=length(r/max(A.zw,vec2(1.))); float f=max(B.y,0.001);
    return 1.-smoothstep(1.-f,1.,dist); }
  if(t==3) return 1.;
  if(t==4){ // bầu trời (heuristic: màu + độ sáng + vị trí)
    vec3 c=mix(co,cb,0.4); float L=luma(c);
    float mx=max(c.r,max(c.g,c.b)), mn=min(c.r,min(c.g,c.b));
    float blue=smoothstep(0.02,0.12,c.b-max(c.r*0.95,c.g*0.92))*smoothstep(0.2,0.45,L);
    float grey=smoothstep(0.62,0.85,L)*(1.-smoothstep(0.06,0.18,mx-mn));
    float warm=smoothstep(0.55,0.8,L)*smoothstep(0.1,0.3,c.r-c.b)*0.8;
    float score=max(blue,max(grey,warm));
    float pos=1.-smoothstep(0.25,0.75,on.y);
    float tex=1.-smoothstep(0.03,0.1,abs(luma(co)-luma(cb)));
    return clamp(score*pos*mix(0.6,1.,tex)*1.25,0.,1.);
  }
  return 0.;
}
float rangeW(vec4 C, vec4 D, vec3 co){
  if(C.x<0.5) return 1.;
  if(C.x<1.5){ float L=luma(co); float s=max(C.w,0.001);
    return smoothstep(C.y-s,C.y,L)*(1.-smoothstep(C.z,C.z+s,L)); }
  vec3 a=ycc(co), b=ycc(D.rgb);
  float dist=length(vec3((a.x-b.x)*0.6,(a.y-b.y)*2.,(a.z-b.z)*2.));
  return 1.-smoothstep(D.w*0.55,D.w,dist);
}

vec3 process(vec3 co, vec3 b1, vec3 b2, vec3 b3, vec4 a0, vec4 a1, vec4 a2, vec4 a3, vec4 a4, vec2 pn){
  vec3 c=co;
  float L=luma(c), L1=luma(b1), L2=luma(b2), L3=luma(b3);
  // ---- giảm nhiễu độ sáng
  float nr=clamp(u_nr.x/100.+a3.z/100.,0.,1.);
  if(nr>0.){
    float Ls=mix(L1,L2,nr*0.7);
    float thr=0.012+0.2*nr*(1.-u_nr.y/100.*0.7);
    float w=nr*(1.-smoothstep(thr,thr*2.5,abs(L-Ls)));
    c+=(Ls-L)*w; L=luma(c);
  }
  // ---- giảm nhiễu màu
  if(u_nr.w>0.){ float cn=clamp(u_nr.w/100.*1.5,0.,1.); vec3 ch2=b2-luma(b2); c=L+mix(c-L,ch2,cn); }
  // ---- quang sai màu / viền tím-xanh
  if(u_opt.x>0.||u_opt.y>0.||u_opt.z>0.5){
    float edge=smoothstep(0.015,0.1,abs(L-L2));
    float h=rgb2hsv(clamp(c,0.,1.)).x*360.;
    float pu=(u_opt.x/20.+u_opt.z*0.6)*(1.-smoothstep(15.,45.,abs(h-285.)));
    float gr=(u_opt.y/20.+u_opt.z*0.3)*(1.-smoothstep(15.,45.,abs(h-110.)));
    c=mix(c,vec3(L),clamp(max(pu,gr)*edge,0.,1.));
  }
  // ---- làm nét
  float sAmt=u_sharp.x/150.*1.8+a3.y/100.*1.3;
  if(sAmt!=0.){
    float rad=clamp((u_sharp.y-0.5)/2.5,0.,1.);
    float d=mix(L-L1,L-L2,rad*0.75);
    float lim=mix(0.03,0.3,u_sharp.z/100.); d=clamp(d,-lim,lim);
    float em=1.;
    if(u_sharp.w>0.){ float t=u_sharp.w/100.; em=smoothstep(t*0.02,t*0.08+0.004,abs(L1-L2)); }
    c+=d*sAmt*em;
  }
  // ---- kết cấu
  if(a2.x!=0.) c+=(L1-L2)*a2.x/100.*2.;
  // ---- độ rõ nét
  if(a2.y!=0.){ float w=1.-pow(abs(clamp(L,0.,1.)*2.-1.),2.); c+=(L-L3)*a2.y/100.*1.1*(0.35+0.65*w); }
  // ---- khử mờ
  if(a2.z!=0.){ float t=a2.z/100.;
    if(t>0.){ float dark=min(b3.r,min(b3.g,b3.b)); float hz=clamp(dark*t*0.95,0.,0.9);
      c=(c-hz)/(1.-hz); float l2=luma(c); c=l2+(c-l2)*(1.+t*0.25); }
    else { c=mix(c,vec3(0.78,0.8,0.83)*(0.6+0.5*L3),-t*0.5); }
  }
  vec3 lin=toLin(c);
  // ---- họa tiết ống kính (hiệu chỉnh)
  if(u_opt.w!=0.){ float r=clamp(length(pn),0.,1.); lin*=1.+u_opt.w/100.*1.2*pow(r,1.+u_lensVigMid/40.); }
  // ---- cân bằng trắng
  float tt=a0.x/100., ti=a0.y/100.;
  vec3 gain=vec3(exp(tt*0.34+ti*0.12), exp(-ti*0.3), exp(-tt*0.42+ti*0.12));
  gain/=luma(gain);
  lin*=gain;
  lin*=vec3(1.+u_prof.z,1.,1.-u_prof.z);
  // ---- phơi sáng
  lin*=exp2(a0.z);
  vec3 x=toGam(lin);
  float Lr3=pow(max(luma(toLin(b3)*gain)*exp2(a0.z),0.),1./2.2);
  // ---- trắng / đen
  float wp=1.-a1.z/100.*0.22, bp=-a1.w/100.*0.1;
  x=(x-bp)/(wp-bp);
  // ---- vùng sáng / vùng tối (thích ứng cục bộ)
  float Lx=luma(x);
  float Lloc=clamp(mix(Lx,Lr3,0.6),0.,1.5);
  float hw=smoothstep(0.38,1.,Lloc), sw=1.-smoothstep(0.,0.6,Lloc);
  float dl=a1.x/100.*0.3*hw+a1.y/100.*0.32*sw;
  x+=dl*(dl<0.?clamp(Lx*1.6,0.,1.):(1.-clamp(Lx,0.,1.)*0.5));
  // ---- tương phản
  float k=a0.w/100.+u_prof.y;
  vec3 xc=clamp(x,0.,1.);
  if(k>0.) x=mix(x,xc*xc*(3.-2.*xc),min(k,1.)*0.85);
  else x=mix(x,0.5+(x-0.5)*0.5,min(-k,1.));
  // ---- đường cong
  x=clamp(x,0.,1.);
  x=vec3(texture(u_lut,vec2(x.r*255./256.+0.5/256.,0.5)).r,
         texture(u_lut,vec2(x.g*255./256.+0.5/256.,0.5)).g,
         texture(u_lut,vec2(x.b*255./256.+0.5/256.,0.5)).b);
  if(u_prof2.x>0.) x=u_prof2.x+x*(1.-u_prof2.x*1.4);
  // ---- trộn màu HSL
  vec3 hsv=rgb2hsv(clamp(x,0.,1.));
  float hd=hsv.x*360., hs=0., ss=0., ls=0., gs=0.;
  for(int i=0;i<8;i++){ float w=hueW(hd,i); hs+=w*u_hue[i]; ss+=w*u_sat[i]; ls+=w*u_lum[i]; gs+=w*u_gray[i]; }
  float satw=smoothstep(0.,0.25,hsv.y);
  if(hs!=0.||ss!=0.||ls!=0.){
    hsv.x=fract(hsv.x+hs/100.*30./360.);
    hsv.y=clamp(hsv.y*(1.+ss/100.*satw),0.,1.);
    hsv.z*=1.+ls/100.*0.55*satw;
    x=hsv2rgb(hsv);
  }
  float srcSat=hsv.y;
  // ---- phân cấp màu (color grading)
  float Lg=luma(clamp(x,0.,1.));
  float bl=u_gBB.x/100., ba=u_gBB.y/100.;
  float piv=0.5-ba*0.3;
  float wS=1.-smoothstep(0.,piv*(0.6+bl),Lg);
  float wH=smoothstep(1.-(1.-piv)*(0.6+bl),1.,Lg);
  float wM=clamp(1.-wS-wH,0.,1.);
  x+=wS*u_gS.rgb+wM*u_gM.rgb+wH*u_gH.rgb+u_gG.rgb;
  x+=wS*u_gS.w+wM*u_gM.w+wH*u_gH.w+u_gG.w;
  // ---- độ rực / độ bão hòa
  float Lv=luma(x); vec3 ch=x-Lv;
  float cs=max(x.r,max(x.g,x.b))-min(x.r,min(x.g,x.b));
  float sat_=a3.x/100.+u_prof.x, vib=a3.w/100.;
  float skin=1.-smoothstep(10.,35.,abs(hd-25.));
  float vf=vib>0.?vib*(1.-clamp(cs,0.,1.))*(1.-skin*0.5)*1.3:vib;
  x=Lv+ch*max(0.,1.+sat_+vf);
  // ---- sắc độ (cục bộ)
  if(a2.w!=0.){ vec3 hv=rgb2hsv(clamp(x,0.,1.)); hv.x=fract(hv.x+a2.w/100.*0.12); x=hsv2rgb(hv); }
  // ---- màu phủ (cục bộ)
  x+=a4.rgb;
  // ---- đơn sắc
  if(u_prof.w>0.){
    float g=luma(x)*(1.+gs/100.*0.7*smoothstep(0.,0.3,srcSat));
    x=mix(x,vec3(g),u_prof.w);
  }
  return clamp(x,0.,1.);
}

vec3 checker(vec2 cp){ float c=mod(floor(cp.x/12.)+floor(cp.y/12.),2.); return vec3(0.15+0.04*c); }

vec3 shade(vec2 lp, vec2 cp, bool frameFill, out float msel){
  msel=0.;
  vec2 q=u_crop.xy+lp-u_crop.zw*0.5;
  vec3 h=u_Hinv*vec3(q,1.);
  vec2 p=h.xy/h.z;
  p*=1.+u_lens.x*dot(p,p)/(u_lens.y*u_lens.y);
  vec2 ouv=p/u_lens.zw+0.5;
  vec2 uv=vec2(dot(u_orA,vec3(ouv,1.)),dot(u_orB,vec3(ouv,1.)));
  bool outside=h.z<=0.||uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.;
  bool blurOnly=frameFill;
  if(outside&&!frameFill){
    if(MODE==1) return checker(cp);
    if(u_fill.w<0.5) return u_fill.rgb;
    blurOnly=true;
  }
  uv=clamp(uv,0.,1.);
  vec3 b3=texture(u_b3,uv).rgb;
  vec3 co,b1,b2;
  if(blurOnly){ co=b3; b1=b3; b2=b3; }
  else { co=texture(u_src,uv).rgb; b1=texture(u_b1,uv).rgb; b2=texture(u_b2,uv).rgb; }
  if(MODE==2) return co;
  vec4 a0=u_g[0],a1=u_g[1],a2=u_g[2],a3=u_g[3],a4=u_g[4];
  vec2 sp=uv*u_srcSize;
  ${maskCode}
  return process(co,b1,b2,b3,a0,a1,a2,a3,a4,p/u_lens.y);
}

void main(){
  vec2 cp=vec2(gl_FragCoord.x,u_view.w-gl_FragCoord.y);
  MODE=u_mode;
  if(u_split>=0.&&MODE==0&&cp.x<u_split) MODE=2;
  vec2 op=(cp-u_view.yz)/u_view.x;
  if(op.x<0.||op.y<0.||op.x>u_outSize.x||op.y>u_outSize.y){ o=vec4(u_bg,1.); return; }
  vec2 lp=op-u_imgRect.xy;
  float msel=0.;
  vec3 c;
  bool inImg=lp.x>=0.&&lp.y>=0.&&lp.x<=u_imgRect.z&&lp.y<=u_imgRect.w;
  if(!inImg){
    if(u_frameC.w<0.5){ o=vec4(u_frameC.rgb,1.); return; }
    vec2 sc=u_outSize/u_imgRect.zw; float s=max(sc.x,sc.y);
    vec2 lp2=(op-u_outSize*0.5)/s+u_imgRect.zw*0.5;
    c=shade(lp2,cp,true,msel)*0.8;
    o=vec4(c,1.); return;
  }
  c=shade(lp,cp,false,msel);
  if(MODE==0){
    if(u_vig.x!=0.){
      vec2 n=(lp/u_imgRect.zw-0.5)*2.;
      float asp=u_imgRect.z/u_imgRect.w, rnd=u_vig.w/100.;
      if(rnd>0.) n*=mix(vec2(1.),vec2(max(asp,1.),max(1./asp,1.)),rnd);
      float pw=2.+max(-rnd,0.)*6.;
      float d=pow(pow(abs(n.x),pw)+pow(abs(n.y),pw),1./pw);
      float inner=mix(0.2,1.15,u_vig.y/100.), wid=0.05+u_vig.z/100.;
      float v=smoothstep(inner-wid*0.5,inner+wid*0.5,d);
      float amt=u_vig.x/100.;
      if(amt<0.){ float hp=u_vigHi/100.*smoothstep(0.55,1.,luma(c)); c*=1.+amt*v*(1.-hp); }
      else c=mix(c,vec3(1.),amt*v);
    }
    if(u_grain.x>0.){
      float sz=0.6+u_grain.y/100.*3.5;
      vec2 gp=op/sz;
      float n=mix(vnoise(gp),hash(floor(gp*1.3)+0.5),u_grain.z/100.*0.7)-0.5;
      float L=luma(c);
      c+=n*u_grain.x/100.*0.32*(1.-abs(L-0.5)*1.2);
    }
  }
  if(u_showMask>=0) c=mix(c,vec3(0.95,0.12,0.12),msel*0.55);
  if(u_clip>0&&MODE==0){
    if(max(c.r,max(c.g,c.b))>=0.996) c=vec3(1.,0.,0.);
    else if(max(c.r,max(c.g,c.b))<=0.004) c=vec3(0.,0.35,1.);
  }
  c+=(hash(cp+0.37)-0.5)/255.;
  o=vec4(clamp(c,0.,1.),1.);
}`;
}

class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false });
    if (!gl) throw new Error('Trình duyệt không hỗ trợ WebGL2');
    this.gl = gl;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.pCopy = this.prog(FS_COPY);
    this.pBlur = this.prog(FS_BLUR);
    this.pMain = this.prog(buildMainFS());
    this.lutTex = this.makeTex(256, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, new Float32Array(256 * 4));
    this.emptyTex = this.makeTex(1, 1, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, new Uint8Array(2));
    this.brushTex = new Map();
    this.src = null;
  }

  prog(fs) {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'a_pos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p));
    p._u = {};
    return p;
  }
  u(p, n) { if (!(n in p._u)) p._u[n] = this.gl.getUniformLocation(p, n); return p._u[n]; }

  makeTex(w, h, internal, format, type, data, filter) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal ?? gl.RGBA8, w, h, 0, format ?? gl.RGBA, type ?? gl.UNSIGNED_BYTE, data ?? null);
    const f = filter ?? gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  makeTarget(w, h) {
    const gl = this.gl;
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    const tex = this.makeTex(w, h);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }
  freeTarget(t) { if (!t) return; this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); }

  _pass(prog, target, texs, setup) {
    const gl = this.gl;
    gl.useProgram(prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, target ? target.w : this.canvas.width, target ? target.h : this.canvas.height);
    texs.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    if (setup) setup();
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  _resample(tex, w, h) {
    const t = this.makeTarget(w, h);
    this._pass(this.pCopy, t, [tex], () => this.gl.uniform1i(this.u(this.pCopy, 'u_tex'), 0));
    return t;
  }
  _gauss(t, sigma) {
    const gl = this.gl, tmp = this.makeTarget(t.w, t.h), p = this.pBlur;
    const run = (src, dst, dx, dy) => this._pass(p, dst, [src.tex], () => {
      gl.uniform1i(this.u(p, 'u_tex'), 0);
      gl.uniform2f(this.u(p, 'u_dir'), dx, dy);
      gl.uniform1f(this.u(p, 'u_sigma'), sigma);
    });
    run(t, tmp, 1 / t.w, 0);
    run(tmp, t, 0, 1 / t.h);
    this.freeTarget(tmp);
  }

  freeSource() {
    const gl = this.gl;
    if (this.srcT) { gl.deleteFramebuffer(this.srcT.fbo); this.srcT = null; }
    if (this.src) { gl.deleteTexture(this.src); [this.b1, this.b2, this.b3].forEach(t => this.freeTarget(t)); this.src = null; }
  }
  /* Nạp RAW gốc: p = RawFull.prepare(...) ; trả về true nếu thành công */
  setRaw(p, gain, orient) {
    const gl = this.gl;
    this.freeSource();
    if (!this.pDemosaic) this.pDemosaic = this.prog(FS_DEMOSAIC);
    const hdr = !!gl.getExtension('EXT_color_buffer_float');
    const swap = orient === 6 || orient === 8;
    const W = swap ? p.h : p.w, H = swap ? p.w : p.h;
    // tải thẳng dữ liệu cảm biến 16-bit (chỉ vùng ảnh hữu ích), trừ đen/nhân WB làm trên GPU
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, p.W);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, p.cx);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, p.cy);
    const cfa = this.makeTex(p.w, p.h, gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, p.cfa, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    const blk = new Float32Array(36), mul = new Float32Array(36);
    blk.set(p.blk); mul.set(p.mul);
    const cfaU = pr => {
      gl.uniform1i(this.u(pr, 'u_cfa'), 0);
      gl.uniform1fv(this.u(pr, 'u_blk'), blk);
      gl.uniform1fv(this.u(pr, 'u_mul'), mul);
      gl.uniform1i(this.u(pr, 'u_per'), p.period);
    };
    const tex = this.makeTex(W, H, hdr ? gl.RGBA16F : gl.RGBA8, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const m = p.m;
    const common = pr => {
      gl.uniformMatrix3fv(this.u(pr, 'u_m'), true, new Float32Array(m));
      gl.uniform1f(this.u(pr, 'u_gain'), gain);
      gl.uniform1i(this.u(pr, 'u_orient'), orient || 1);
      gl.uniform2i(this.u(pr, 'u_size'), p.w, p.h);
    };
    if (p.period === 6) {
      if (!this.pXtG) { this.pXtG = this.prog(FS_XT_G); this.pXtRGB = this.prog(FS_XT_RGB); }
      const gT = this.makeTex(p.w, p.h, hdr ? gl.R16F : gl.R8, gl.RED, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null, gl.NEAREST);
      const gF = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, gF);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gT, 0);
      const xt = new Int32Array(p.pat);
      this._pass(this.pXtG, { fbo: gF, w: p.w, h: p.h }, [cfa], () => {
        cfaU(this.pXtG);
        gl.uniform1iv(this.u(this.pXtG, 'u_xt'), xt);
        gl.uniform2i(this.u(this.pXtG, 'u_size'), p.w, p.h);
      });
      const pr = this.pXtRGB;
      this._pass(pr, { fbo, w: W, h: H }, [cfa, gT], () => {
        cfaU(pr);
        gl.uniform1i(this.u(pr, 'u_g'), 1);
        gl.uniform1iv(this.u(pr, 'u_xt'), xt);
        common(pr);
      });
      gl.deleteFramebuffer(gF); gl.deleteTexture(gT);
    } else {
      const pr = this.pDemosaic;
      this._pass(pr, { fbo, w: W, h: H }, [cfa], () => {
        cfaU(pr);
        gl.uniform4i(this.u(pr, 'u_pat'), p.pat[0], p.pat[1], p.pat[2], p.pat[3]);
        common(pr);
      });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(cfa);
    this.W = W; this.H = H; this.src = tex; this.srcT = { tex, fbo, w: W, h: H };
    this.hdrSrc = hdr;
    this._buildBlurs();
    return true;
  }
  /* Ảnh nhỏ RGBA8 của nguồn (cho mặt nạ, ảnh thu nhỏ) */
  snapshot(maxDim) {
    const gl = this.gl, k = Math.min(1, maxDim / Math.max(this.W, this.H));
    const w = Math.max(1, Math.round(this.W * k)), h = Math.max(1, Math.round(this.H * k));
    const t = this._resample(this.src, w, h);
    const px = new Uint8ClampedArray(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.freeTarget(t);
    const cv = new OffscreenCanvas(w, h);
    cv.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
    return cv;
  }

  setImage(bitmap) {
    const gl = this.gl;
    this.freeSource();
    const W = bitmap.width, H = bitmap.height;
    this.W = W; this.H = H;
    this.hdrSrc = false;
    this.src = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this._buildBlurs();
  }
  _buildBlurs() {
    const W = this.W, H = this.H;
    // b1: mờ nhẹ (làm nét, giảm nhiễu)
    const s1 = W * H > 30e6 ? 0.5 : 1;
    this.b1 = this._resample(this.src, W * s1, H * s1);
    this._gauss(this.b1, 1.1);
    // b2: mờ vừa (kết cấu)
    this.b2 = this._resample(this.src, W / 2, H / 2);
    this._gauss(this.b2, 2.2);
    // b3: mờ lớn (độ rõ nét, vùng sáng/tối, khử mờ)
    let cur = this.b2, cw = cur.w, ch = cur.h;
    while (Math.max(cw, ch) > 700) {
      cw /= 2; ch /= 2;
      const nx = this._resample(cur.tex, cw, ch);
      if (cur !== this.b2) this.freeTarget(cur);
      cur = nx;
    }
    if (cur === this.b2) cur = this._resample(this.b2.tex, cw, ch);
    this._gauss(cur, 6);
    this._gauss(cur, 6);
    this.b3 = cur;
  }

  setBrush(id, w, h, data) {
    const gl = this.gl;
    let t = this.brushTex.get(id);
    if (!t || t.w !== w || t.h !== h) {
      if (t) gl.deleteTexture(t.tex);
      t = { tex: this.makeTex(w, h, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, data), w, h };
      this.brushTex.set(id, t);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RG, gl.UNSIGNED_BYTE, data);
    }
  }
  removeBrush(id) { const t = this.brushTex.get(id); if (t) { this.gl.deleteTexture(t.tex); this.brushTex.delete(id); } }

  /* Tính bảng tra đường cong (tham số + RGB + từng kênh) */
  buildLUT(curve) {
    const P = curve.param;
    const s1 = P.s1 / 100, s2 = P.s2 / 100, s3 = P.s3 / 100;
    const bump = (x, a, b) => (x <= a || x >= b ? 0 : Math.sin(Math.PI * (x - a) / (b - a)));
    const param = x => x + 0.22 * (P.shadows / 100 * bump(x, 0, s2) + P.darks / 100 * bump(x, s1 * 0.5, s3)
      + P.lights / 100 * bump(x, s1, (1 + s3) / 2 + 0.1) + P.highlights / 100 * bump(x, s2, 1.0001));
    const m = U.spline(curve.rgb), r = U.spline(curve.r), g = U.spline(curve.g), b = U.spline(curve.b);
    const out = new Float32Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const x = U.clamp(m(U.clamp(param(i / 255), 0, 1)), 0, 1);
      out[i * 4] = r(x); out[i * 4 + 1] = g(x); out[i * 4 + 2] = b(x); out[i * 4 + 3] = 1;
    }
    return out;
  }

  /* Đóng gói settings -> uniform */
  pack(s, W, H) {
    const P = PROFILES[s.profile.name] || PROFILES.adobe_color, f = s.profile.amount / 100;
    const l = s.light, c = s.color, e = s.effects;
    const zone = z => {
      const rgb = U.hslToRgb(z.h, 1, 0.5), L = U.luma(rgb[0], rgb[1], rgb[2]), k = z.s / 100 * 0.22;
      return [(rgb[0] - L) * k, (rgb[1] - L) * k, (rgb[2] - L) * k, z.l / 100 * 0.12];
    };
    const pk = {
      g: new Float32Array([c.temp, c.tint, l.exposure, l.contrast, l.highlights, l.shadows, l.whites, l.blacks,
        e.texture, e.clarity, e.dehaze, 0, c.saturation, 0, 0, c.vibrance, 0, 0, 0, 0]),
      prof: [P.sat * f, P.con * f, P.warm * f, P.mono ? 1 : 0],
      prof2: [(P.fade || 0) * f, 0, 0, 0],
      hue: s.hsl.hue, sat: s.hsl.sat, lum: s.hsl.lum, gray: s.gray,
      gS: zone(s.grade.shadows), gM: zone(s.grade.mid), gH: zone(s.grade.high), gG: zone(s.grade.global),
      gBB: [s.grade.blending, s.grade.balance],
      vig: [s.vignette.amount, s.vignette.midpoint, s.vignette.feather, s.vignette.roundness], vigHi: s.vignette.highlights,
      grain: [s.grain.amount, s.grain.size, s.grain.roughness, 0],
      sharp: [s.detail.sharpen, s.detail.radius, s.detail.detail, s.detail.masking],
      nr: [s.detail.nrLum, s.detail.nrDetail, s.detail.nrContrast, s.detail.nrColor],
      opt: [s.optics.defringePurple, s.optics.defringeGreen, s.optics.ca ? 1 : 0, s.optics.vignette], lensVigMid: s.optics.vignetteMid,
      lut: this.buildLUT(s.curve),
      fill: [...U.hexToRgb(s.crop.fill), s.crop.fillMode === 'blur' ? 1 : 0],
      frameC: [...U.hexToRgb(s.frame.color), s.frame.mode === 'blur' ? 1 : 0],
    };
    // mặt nạ
    const n = Math.min(MAX_MASKS, s.masks.length);
    const A = new Float32Array(32), B = new Float32Array(32), C = new Float32Array(32), D = new Float32Array(32), E = new Float32Array(32), ADJ = new Float32Array(160);
    const Lg = Math.max(W, H);
    const ids = [];
    for (let i = 0; i < n; i++) {
      const m = s.masks[i], o = i * 4;
      ids.push(m.id);
      let type = 0, rt = m.range.type === 'lum' ? 1 : m.range.type === 'color' ? 2 : 0;
      if (m.type === 'linear') { type = 1; A.set([m.geo.ax * W, m.geo.ay * H, m.geo.bx * W, m.geo.by * H], o); }
      else if (m.type === 'radial') { type = 2; A.set([m.geo.cx * W, m.geo.cy * H, m.geo.rx * Lg, m.geo.ry * Lg], o); B.set([m.geo.angle * Math.PI / 180, m.geo.feather / 100, 0, 0], o); }
      else if (m.type === 'all') type = 3;
      else if (m.type === 'color') { type = 3; rt = 2; }
      else if (m.type === 'luminance') { type = 3; rt = 1; }
      else if (m.type === 'sky') type = 4;
      C.set([rt, m.range.lo / 100, m.range.hi / 100, Math.max(0.005, m.range.smooth / 100)], o);
      D.set([m.range.color[0], m.range.color[1], m.range.color[2], 0.03 + m.range.tol / 100 * 0.5], o);
      E.set([type, m.invert ? 1 : 0, m.visible ? m.amount / 100 : 0, m.strokes.length ? 1 : 0], o);
      const a = m.adj;
      const rgb = U.hslToRgb(a.colorHue, 1, 0.5), L = U.luma(rgb[0], rgb[1], rgb[2]), k = a.colorSat / 100 * 0.3;
      ADJ.set([a.temp, a.tint, a.exposure, a.contrast, a.highlights, a.shadows, a.whites, a.blacks,
        a.texture, a.clarity, a.dehaze, a.hue, a.saturation, a.sharpness, a.noise, 0,
        (rgb[0] - L) * k, (rgb[1] - L) * k, (rgb[2] - L) * k, 0], i * 20);
    }
    Object.assign(pk, { mN: n, mA: A, mB: B, mC: C, mD: D, mE: E, mAdj: ADJ, mIds: ids });
    return pk;
  }

  /* Vẽ. opts: {L, pk, mode, showMask, view:{scale,offX,offY}, target, bg} */
  render(o) {
    const gl = this.gl, p = this.pMain, L = o.L, G = L.G, pk = o.pk;
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.FLOAT, pk.lut);
    const texs = [this.src, this.b1.tex, this.b2.tex, this.b3.tex, this.lutTex];
    for (let i = 0; i < MAX_MASKS; i++) {
      const id = pk.mIds[i];
      const bt = id && this.brushTex.get(id);
      texs.push(bt ? bt.tex : this.emptyTex);
    }
    const th = o.target ? o.target.vh : this.canvas.height;
    this._pass(p, o.target ? { fbo: o.target.fbo, w: o.target.vw, h: o.target.vh } : null, texs, () => {
      const u = n => this.u(p, n);
      ['u_src', 'u_b1', 'u_b2', 'u_b3', 'u_lut'].forEach((n, i) => gl.uniform1i(u(n), i));
      for (let i = 0; i < MAX_MASKS; i++) gl.uniform1i(u('u_br' + i), 5 + i);
      gl.uniform2f(u('u_srcSize'), this.W, this.H);
      gl.uniform4f(u('u_view'), o.view.scale, o.view.offX, o.view.offY, th);
      gl.uniform2f(u('u_outSize'), L.outW, L.outH);
      gl.uniform4f(u('u_imgRect'), L.img.x, L.img.y, L.img.w, L.img.h);
      gl.uniform4f(u('u_crop'), L.crop.cx, L.crop.cy, L.crop.w, L.crop.h);
      const m = G.Hinv;
      gl.uniformMatrix3fv(u('u_Hinv'), false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
      gl.uniform4f(u('u_lens'), G.k, G.hd, G.Wo, G.Ho);
      gl.uniform3f(u('u_orA'), G.M[0], G.M[1], G.M[2]);
      gl.uniform3f(u('u_orB'), G.M[3], G.M[4], G.M[5]);
      const bg = o.bg || [0.07, 0.07, 0.07];
      gl.uniform3f(u('u_bg'), bg[0], bg[1], bg[2]);
      gl.uniform1i(u('u_mode'), o.mode);
      gl.uniform1f(u('u_split'), o.split ?? -1);
      gl.uniform1i(u('u_clip'), o.clip ? 1 : 0);
      gl.uniform4fv(u('u_fill'), pk.fill);
      gl.uniform4fv(u('u_frameC'), pk.frameC);
      gl.uniform4fv(u('u_g'), pk.g);
      gl.uniform4fv(u('u_prof'), pk.prof);
      gl.uniform4fv(u('u_prof2'), pk.prof2);
      gl.uniform1fv(u('u_hue'), pk.hue); gl.uniform1fv(u('u_sat'), pk.sat); gl.uniform1fv(u('u_lum'), pk.lum); gl.uniform1fv(u('u_gray'), pk.gray);
      gl.uniform4fv(u('u_gS'), pk.gS); gl.uniform4fv(u('u_gM'), pk.gM); gl.uniform4fv(u('u_gH'), pk.gH); gl.uniform4fv(u('u_gG'), pk.gG);
      gl.uniform2fv(u('u_gBB'), pk.gBB);
      gl.uniform4fv(u('u_vig'), pk.vig); gl.uniform1f(u('u_vigHi'), pk.vigHi);
      gl.uniform4fv(u('u_grain'), pk.grain);
      gl.uniform4fv(u('u_sharp'), pk.sharp); gl.uniform4fv(u('u_nr'), pk.nr);
      gl.uniform4fv(u('u_opt'), pk.opt); gl.uniform1f(u('u_lensVigMid'), pk.lensVigMid);
      gl.uniform1i(u('u_maskCount'), o.mode === 2 ? 0 : pk.mN);
      gl.uniform1i(u('u_showMask'), o.showMask ?? -1);
      gl.uniform4fv(u('u_mA'), pk.mA); gl.uniform4fv(u('u_mB'), pk.mB); gl.uniform4fv(u('u_mC'), pk.mC);
      gl.uniform4fv(u('u_mD'), pk.mD); gl.uniform4fv(u('u_mE'), pk.mE);
      gl.uniform4fv(u('u_mAdj'), pk.mAdj);
    });
  }

  /* Biểu đồ histogram từ ảnh đã xử lý (độ phân giải thấp) */
  histogram(L, pk) {
    const gl = this.gl;
    const sc = Math.min(256 / L.outW, 256 / L.outH);
    const w = Math.max(1, Math.round(L.outW * sc)), h = Math.max(1, Math.round(L.outH * sc));
    if (!this._hT || this._hT.w !== w || this._hT.h !== h) { this.freeTarget(this._hT); this._hT = this.makeTarget(w, h); }
    const t = this._hT;
    this.render({ L, pk, mode: 0, view: { scale: sc, offX: 0, offY: 0 }, target: { fbo: t.fbo, vw: w, vh: h } });
    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) {
      r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++;
      l[Math.round(U.luma(px[i], px[i + 1], px[i + 2]))]++;
    }
    return { r, g, b, l };
  }

  /* Xuất ảnh độ phân giải đầy đủ, chia ô nếu ảnh lớn hơn giới hạn GPU */
  exportCanvas(L, pk, scale) {
    const gl = this.gl;
    const outW = Math.max(1, Math.round(L.outW * scale)), outH = Math.max(1, Math.round(L.outH * scale));
    const tile = Math.min(4096, this.maxTex);
    const t = this.makeTarget(tile, tile);
    const cv = document.createElement('canvas');
    cv.width = outW; cv.height = outH;
    const ctx = cv.getContext('2d');
    const buf = new Uint8Array(tile * tile * 4);
    for (let ty = 0; ty < outH; ty += tile) {
      for (let tx = 0; tx < outW; tx += tile) {
        const tw = Math.min(tile, outW - tx), thh = Math.min(tile, outH - ty);
        this.render({ L, pk, mode: 0, view: { scale, offX: -tx, offY: -ty }, target: { fbo: t.fbo, vw: tw, vh: thh } });
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
        gl.readPixels(0, 0, tw, thh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        const img = new ImageData(tw, thh);
        for (let y = 0; y < thh; y++) {
          const srcRow = (thh - 1 - y) * tw * 4;
          img.data.set(buf.subarray(srcRow, srcRow + tw * 4), y * tw * 4);
        }
        ctx.putImageData(img, tx, ty);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.freeTarget(t);
    return cv;
  }
}
