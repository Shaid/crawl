/* Amiga blitter (area with fill, and line mode) for the harness: enough for
 * vector.library's polygon drawing. Registers live at 0xDFF040..0xDFF074. */
#define BREG(o) ((mem[0xDFF000+(o)]<<8)|mem[0xDFF001+(o)])
#define BPTR(o) (((unsigned)BREG(o)<<16|BREG((o)+2))&0xfffffe)
static void bset(int o,unsigned v){mem[0xDFF000+o]=v>>8;mem[0xDFF001+o]=v;}
static void bsetp(int o,unsigned v){bset(o,v>>16);bset(o+2,v&0xffff);}
static unsigned cw(unsigned a){a&=0xfffffe;return (mem[a]<<8)|mem[a+1];}
static void ww(unsigned a,unsigned v){a&=0xfffffe;mem[a]=v>>8;mem[a+1]=v;}
static unsigned mint(unsigned m,unsigned a,unsigned b,unsigned c){
  unsigned d=0;
  if(m&0x80)d|=a&b&c; if(m&0x40)d|=a&b&~c; if(m&0x20)d|=a&~b&c; if(m&0x10)d|=a&~b&~c;
  if(m&0x08)d|=~a&b&c; if(m&0x04)d|=~a&b&~c; if(m&0x02)d|=~a&~b&c; if(m&0x01)d|=~a&~b&~c;
  return d&0xffff;
}
static long blits;
static void blit(unsigned size){
  unsigned con0=BREG(0x40),con1=BREG(0x42),afwm=BREG(0x44),alwm=BREG(0x46);
  int h=size>>6,w=size&63; if(!h)h=1024; if(!w)w=64;
  unsigned cpt=BPTR(0x48),bpt=BPTR(0x4c),apt=BPTR(0x50),dpt=BPTR(0x54);
  int cmod=(short)(BREG(0x60)&~1),bmod=(short)(BREG(0x62)&~1),amod=(short)(BREG(0x64)&~1),dmod=(short)(BREG(0x66)&~1);
  unsigned bdat=BREG(0x72),adat=BREG(0x74),mt=con0&0xff;
  blits++;
  if(con1&1){                                        /* line mode */
    int x=con0>>12,bsh=con1>>12,sign=(con1>>6)&1,sud=(con1>>4)&1,sul=(con1>>3)&1,aul=(con1>>2)&1,sing=(con1>>1)&1;
    int err=(short)(BREG(0x52)); unsigned p=cpt,d=dpt; int dotted=0;
    for(int i=0;i<h;i++){
      unsigned a=(adat&afwm)>>x, b=((bdat>>bsh)|(bdat<<(16-bsh)))&1?0xffff:0, c=cw(p);
      if(!(sing&&dotted)) ww(d,mint(mt,a,b,c));
      dotted=1;
      int dx=0,dy=0;
      if(!sign){ if(sud)dy=sul?-1:1; else dx=sul?-1:1; }
      if(sud)dx=aul?-1:1; else dy=aul?-1:1;
      if(dx>0){if(++x==16){x=0;p+=2;}} else if(dx<0){if(--x<0){x=15;p-=2;}}
      if(dy){p+=dy*cmod;dotted=0;}
      err+=sign?bmod:amod; err=(short)err; sign=err<0;
      bsh=(bsh-1)&15; d=p;
    }
    bsetp(0x48,p);bsetp(0x54,d);bset(0x52,err);
    return;
  }
  int desc=(con1>>1)&1,ife=(con1>>3)&1,efe=(con1>>4)&1,ash=con0>>12,bsh=con1>>12,step=desc?-2:2;
  unsigned preva=0,prevb=0,bhold=0;
  if(!(con0&0x400)) bhold=desc?((bdat<<bsh)&0xffff):(bdat>>bsh);
  for(int y=0;y<h;y++){
    int carry=(con1>>2)&1;
    for(int i=0;i<w;i++){
      unsigned a=adat,c=BREG(0x70);
      if(con0&0x800){a=cw(apt);apt+=step;}
      if(i==0)a&=afwm; if(i==w-1)a&=alwm;
      unsigned ashv=desc?((((a<<16)|preva)>>(16-ash))&0xffff):((((preva<<16)|a)>>ash)&0xffff);
      preva=a;
      if(con0&0x400){unsigned b=cw(bpt);bpt+=step;
        bhold=desc?((((b<<16)|prevb)>>(16-bsh))&0xffff):((((prevb<<16)|b)>>bsh)&0xffff);prevb=b;}
      if(con0&0x200){c=cw(cpt);cpt+=step;}
      unsigned d=mint(mt,ashv,bhold,c);
      if(ife||efe){unsigned o=0;for(int k=0;k<16;k++){int in=(d>>k)&1;int out=ife?(carry|in):(carry^in);carry^=in;o|=out<<k;}d=o;}
      if(con0&0x100){ww(dpt,d);dpt+=step;}
    }
    if(con0&0x800)apt+=desc?-amod:amod;
    if(con0&0x400)bpt+=desc?-bmod:bmod;
    if(con0&0x200)cpt+=desc?-cmod:cmod;
    if(con0&0x100)dpt+=desc?-dmod:dmod;
  }
  bsetp(0x48,cpt);bsetp(0x4c,bpt);bsetp(0x50,apt);bsetp(0x54,dpt);
}
