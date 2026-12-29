/* Liberation: Captive II (CD32) -- world-generator + view-composer oracle.
 *
 * Runs the game's own code under musashi (no Amiga emulator): the four HUNK
 * executables `captiveII`, `PlotGen`, `CityGen` (and `BuildingGen`, loaded but
 * not called yet) are relocated into one flat 16 MB address space, AmigaOS is
 * replaced by a tiny exec/dos stub (AllocMem, OpenLibrary, Open/Read/Lock/
 * Examine for PlotGen's PGE/DTE/CTE.TXT), and each routine is called with the
 * register/param-block shape captiveII uses:
 *
 *   PlotGen  entry hunk+2, A0 = 'MM' block (world, flag), A1 = captiveII +0x3365E
 *            (captiveII +0x22C46 call shape)
 *   +0x22AAC captiveII param-block setup (A5+0x1D7A: grid, tables, callbacks)
 *   CityGen  entry hunk+2, A0 = A5+0x1D7A (captiveII +0x22BBA call shape)
 *   +0x36A0E city wall set (VGM number) for (world, zone)
 *   +0x36A68 city wall CMAP selection -> (32302,A5)
 *
 * Optional view mode (LIB_VIEWS="x,y,z,f;..."): loads WallNN.VGM, builds the
 * bank tables with +0x25208, runs +0x27F8E (5x5x3 window fill) and the slot
 * walk + CPU blitters from +0x255FA up to +0x256BA, with the vector-object
 * handlers skipped (LIB_NOOBJ, default on), and writes the 75-byte window plus
 * the 6 x 2400-byte planar 192x100 view per pose.
 *
 * Optional move mode (LIB_MOVES="x,y,z,f,key,seed;..." LIB_MOVEOUT=file): runs
 * the game's own player-command dispatcher +0x28CB0 (key codes 0x3e fwd, 0x2e
 * back, 0x2d/0x2f strafe, 0x3d/0x3f turn, 0x1f/0x1d climb up/down) with no
 * entities, then the fall routine +0x28FD8 until it rests. One 16-byte record
 * per command (see MOVE_REC below); the grid is restored between commands.
 * A command with a trailing "+" keeps the state of the previous one (so the
 * edge-bump counter can be exercised).
 *
 * usage: gen <game-data-dir> <world> <zone> <out.bin>
 * out.bin: grid 0x3000 | param block 1200 | u16 wall | u32 cmap(captiveII CODE offset)
 *
 * captiveII offsets are CODE-hunk-relative (file offset = 0x2C + value), as in
 * docs/liberation/cd32/data-structure.md.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <dirent.h>
#include "m68k.h"
#define MEM_SIZE 0x1000000
static unsigned char *mem;
unsigned int m68k_read_memory_8(unsigned int a){a&=0xffffff;return mem[a];}
unsigned int m68k_read_memory_16(unsigned int a){a&=0xffffff;return (mem[a]<<8)|mem[a+1];}
unsigned int m68k_read_memory_32(unsigned int a){a&=0xffffff;return (mem[a]<<24)|(mem[a+1]<<16)|(mem[a+2]<<8)|mem[a+3];}
unsigned int m68k_read_immediate_16(unsigned int a){return m68k_read_memory_16(a);}
unsigned int m68k_read_immediate_32(unsigned int a){return m68k_read_memory_32(a);}
unsigned int m68k_read_pcrelative_8(unsigned int a){return m68k_read_memory_8(a);}
unsigned int m68k_read_pcrelative_16(unsigned int a){return m68k_read_memory_16(a);}
unsigned int m68k_read_pcrelative_32(unsigned int a){return m68k_read_memory_32(a);}
unsigned int m68k_read_disassembler_8(unsigned int a){return m68k_read_memory_8(a);}
unsigned int m68k_read_disassembler_16(unsigned int a){return m68k_read_memory_16(a);}
unsigned int m68k_read_disassembler_32(unsigned int a){return m68k_read_memory_32(a);}
void m68k_write_memory_8(unsigned int a,unsigned int v){a&=0xffffff;mem[a]=v;}
#include "blitter.h"
static int blitting; /* only with the object libraries loaded: the generator runs keep their old memory */
void m68k_write_memory_16(unsigned int a,unsigned int v){a&=0xffffff;mem[a]=v>>8;mem[a+1]=v;if(a==0xDFF058&&blitting)blit(v&0xffff);}
void m68k_write_memory_32(unsigned int a,unsigned int v){m68k_write_memory_16(a,v>>16);m68k_write_memory_16(a+2,v&0xffff);}
void m68k_write_memory_32_pd(unsigned int a,unsigned int v){m68k_write_memory_32(a,v);}
unsigned int m68k_int_ack_callback(int l){return M68K_INT_ACK_AUTOVECTOR;}

#define CAP   0x010000   /* captiveII hunk 0 (CODE); hunk 1 (BSS) = A5 */
#define PG    0x200000
#define CG    0x240000
#define BG    0x280000
#define GRID  0x300000   /* (1986,A5): 0x3000 grid + tables */
#define PLOT  0x320000   /* (8816,A5): plot buffer, 16 KB */
#define VGM   0x500000
#define VTAB  0x560000
#define VIEW  0x580000
#define HEAP  0x600000
#define EXEC  0x009000   /* LVO slots below each base */
#define DOS   0x00B000
#define OTHER 0x00D000
#define STK   0x0F0000
#define RET   0x0F8000
static unsigned heap=HEAP, capA5; static int vecstub;
static const char *datadir;
static FILE *fh[16];
#define R(r) m68k_get_reg(NULL,r)
#define W(r,v) m68k_set_reg(r,v)
static unsigned rd32(unsigned a){return m68k_read_memory_32(a);}
static void wr32(unsigned a,unsigned v){m68k_write_memory_32(a,v);}
static void wr16(unsigned a,unsigned v){m68k_write_memory_16(a,v);}
static void cstr(unsigned a,char*o,int n){int i=0;while(i<n-1&&mem[a+i]){o[i]=mem[a+i];i++;}o[i]=0;}

/* case-insensitive open of <datadir>/<name after ':'> */
static FILE *openci(const char*b){
  char p[1024];FILE*f=0;DIR*d=opendir(datadir);struct dirent*e;
  while(d&&(e=readdir(d))){if(!strcasecmp(e->d_name,b)){snprintf(p,sizeof p,"%s/%s",datadir,e->d_name);f=fopen(p,"rb");break;}}
  if(d)closedir(d);return f;}
static FILE *openname(unsigned a){char n[256];cstr(a,n,256);char*c=strchr(n,':');return openci(c?c+1:n);}

/* HUNK loader: lay hunks back to back from `base` (8-aligned), apply RELOC32. Returns hunk bases. */
static int loadhunks(const char*name,unsigned base,unsigned*bases){
  FILE*f=openci(name);if(!f){fprintf(stderr,"missing %s\n",name);exit(1);}
  fseek(f,0,SEEK_END);long n=ftell(f);fseek(f,0,SEEK_SET);unsigned char*d=malloc(n);fread(d,1,n,f);fclose(f);
  long p=0;
#define U() (p+=4,(unsigned)(d[p-4]<<24|d[p-3]<<16|d[p-2]<<8|d[p-1]))
  if(U()!=0x3f3||U()!=0){fprintf(stderr,"%s: not a HUNK exe\n",name);exit(1);}
  U();unsigned first=U(),last=U();int nh=last-first+1;unsigned b=base;
  for(int i=0;i<nh;i++){unsigned s=U()&0x3fffffff;bases[i]=b;b+=s*4;b=(b+7)&~7u;}
  int h=-1;
  while(p<n){unsigned t=U()&0x3fffffff;
    if(t==0x3e9||t==0x3ea){h++;unsigned c=U();memcpy(mem+bases[h],d+p,c*4);p+=c*4;}
    else if(t==0x3eb){h++;U();}
    else if(t==0x3ec){for(;;){unsigned c=U();if(!c)break;unsigned th=U();for(unsigned i=0;i<c;i++){unsigned o=U();unsigned a=bases[h]+o;wr32(a,rd32(a)+bases[th]);}}}
    else if(t==0x3f2){}
    else {fprintf(stderr,"%s: hunk tag %x\n",name,t);exit(1);}}
  free(d);return nh;
#undef U
}

#define LIBS 0x2C0000
static unsigned libbase[3]; static const char*libname[3]={"math.library","tridee.library","vector.library"};
static int lvo(unsigned pc){
  unsigned base;
  if(pc<EXEC&&pc>=EXEC-0x1000)base=EXEC; else if(pc<DOS&&pc>=DOS-0x1000)base=DOS;
  else if(pc<OTHER&&pc>=OTHER-0x1000)base=OTHER; else return 0;
  int off=(int)pc-(int)base;unsigned d0=R(M68K_REG_D0),d1=R(M68K_REG_D1),d2=R(M68K_REG_D2),d3=R(M68K_REG_D3),a1=R(M68K_REG_A1);
  if(base==EXEC){
    if(off==-198){unsigned n=(d0+7)&~7u;unsigned p=heap;heap+=n+8;memset(mem+p,0,n);W(M68K_REG_D0,p);}
    else if(off==-216){W(M68K_REG_D0,0x400000);}
    else if(off==-210||off==-414||off==-132||off==-138){}
    else if(off==-552||off==-408){char n[64];cstr(a1,n,64);unsigned v=strcmp(n,"dos.library")?OTHER:DOS;
      for(int i=0;i<3;i++)if(libbase[i]&&!strcmp(n,libname[i]))v=libbase[i];W(M68K_REG_D0,v);}
    else {fprintf(stderr,"unhandled exec LVO %d\n",off);exit(2);}
  } else if(base==DOS){
    if(off==-30||off==-84){int i;for(i=1;i<16&&fh[i];i++);FILE*f=openname(d1);if(getenv("LIB_FILES")){char n[256];cstr(d1,n,256);fprintf(stderr,"open %s %s\n",n,f?"ok":"missing");}if(!f)W(M68K_REG_D0,0);else{fh[i]=f;W(M68K_REG_D0,(off==-84?0x100:0)+i);}}
    else if(off==-36||off==-90){unsigned k=d1&0xff;if(k<16&&fh[k]){fclose(fh[k]);fh[k]=0;}}
    else if(off==-42){size_t n=fread(mem+d2,1,d3,fh[d1]);W(M68K_REG_D0,n);}
    else if(off==-102){FILE*f=fh[d1&0xff];long c=ftell(f);fseek(f,0,SEEK_END);long s=ftell(f);fseek(f,c,SEEK_SET);memset(mem+d2,0,260);wr32(d2+4,(unsigned)-3);wr32(d2+124,s);W(M68K_REG_D0,1);}
    else if(off==-126){W(M68K_REG_D0,0);}
    else {fprintf(stderr,"unhandled dos LVO %d\n",off);exit(2);}
  } else if(vecstub){}   /* vector.library: polygon objects are not drawn */
  else {fprintf(stderr,"unhandled library LVO %d\n",off);exit(2);}
  unsigned sp=R(M68K_REG_SP);W(M68K_REG_PC,rd32(sp));W(M68K_REG_SP,sp+4);return 1;
}
static unsigned ring[32]; static unsigned libbase_fwd; static int rp; static unsigned lastpc; static unsigned stopat; static int noobj=1; static FILE*blog;
static int moving; static int lvolog; static int nowall; static int stepret; static int soundstubs;
static void rts(void){unsigned sp=R(M68K_REG_SP);W(M68K_REG_PC,rd32(sp));W(M68K_REG_SP,sp+4);}
static long budget=300000000L; static int soft,hung;
static void call(unsigned pc){
  if(hung)return;
  unsigned sp0=R(M68K_REG_SP)-4;wr32(sp0,RET);W(M68K_REG_SP,sp0);W(M68K_REG_PC,pc);
  long n=0;
  for(;;){unsigned p=R(M68K_REG_PC);if(p==RET)break;
    if(stopat&&p==stopat){W(M68K_REG_SP,sp0+4);break;}
    if(lvo(p))continue;
    if(lvolog&&libbase[2]&&p<libbase[2]&&p>=libbase[2]-0x800&&!((libbase[2]-p)%6)){fprintf(stderr,"v%d d0=%x d1=%x d2=%x d3=%x a0=%x a1=%x\n",(int)(p-libbase[2]),R(M68K_REG_D0),R(M68K_REG_D1),R(M68K_REG_D2),R(M68K_REG_D3),R(M68K_REG_A0),R(M68K_REG_A1));}
    if(moving){
      /* sound / message / damage routines: nothing the movement rule reads */
      if(p==CAP+0x4B36||p==CAP+0x4B62||p==CAP+0x4AC2||p==CAP+0x325A||p==CAP+0x4016||p==CAP+0x40A2){soundstubs++;rts();continue;}
      if(p==CAP+0x29406)stepret=(short)R(M68K_REG_D0);
    }
    if(blog&&p==CAP+0x259F8){unsigned a2=R(M68K_REG_A2);fprintf(blog,"%02x%02x%02x%02x d5=%d\n",mem[a2],mem[a2+1],mem[a2+2],mem[a2+3],(signed char)R(M68K_REG_D5));}
    if(nowall&&p==CAP+0x259F8){rts();continue;}                      /* street layers: the wall itself is not drawn */
    if(noobj&&p==CAP+0x256B6){W(M68K_REG_PC,CAP+0x25698);continue;} /* skip (2012) vector-object handler */
    if(noobj&&p==CAP+0x27C5C){rts();continue;}                       /* skip type 1/2 door/sign objects */
    if(noobj&&p==CAP+0x27B4C){rts();continue;}                       /* indoor type 5 wall: its fitting */
    if(p<0x1000||p>=MEM_SIZE||(p>=0x80000&&p<PG)||p>=LIBS+0x40000){unsigned sp=R(M68K_REG_SP);fprintf(stderr,"wild PC %x (last +%x, stack +%x +%x)\n",p,lastpc-CAP,rd32(sp)-CAP,rd32(sp+4)-CAP);for(int i=0;i<32;i++){unsigned q=ring[(rp+i)&31];fprintf(stderr,q<0x200000?"+%x ":"@%x ",q<0x200000?q-CAP:q);}fprintf(stderr,"\n");exit(3);}lastpc=p;ring[rp++&31]=p;
    m68k_execute(1);if(++n>budget){if(soft){hung=1;W(M68K_REG_SP,sp0+4);break;}fprintf(stderr,"timeout at pc %x\n",R(M68K_REG_PC));exit(4);}}
}
/* load libs/<name> from the game's disk, build its jump table and run its init (RTF_AUTOINIT) */
static void loadlib(int i){
  char path[1024];const char*dd=datadir;snprintf(path,sizeof path,"%s/libs",dd);datadir=path;
  unsigned hb[8];unsigned at=LIBS+i*0x10000;int nh=loadhunks(libname[i],at+0x1000,hb);(void)nh;datadir=dd;
  unsigned rt=0;for(unsigned a=hb[0];a<hb[0]+0x400;a+=2)if(m68k_read_memory_16(a)==0x4AFC&&rd32(a+2)==a){rt=a;break;}
  if(!rt||!(mem[rt+10]&0x80)){fprintf(stderr,"%s: no auto-init romtag\n",libname[i]);exit(1);}
  unsigned init=rd32(rt+22),size=rd32(init),funcs=rd32(init+4),ifn=rd32(init+12);
  unsigned base=at+0x800;memset(mem+base,0,size);
  for(int k=0;rd32(funcs+4*k)!=0xffffffffu;k++){wr16(base-6*(k+1),0x4EF9);wr32(base-6*(k+1)+2,rd32(funcs+4*k));}
  libbase[i]=base;
  W(M68K_REG_D0,base);W(M68K_REG_A0,hb[0]);W(M68K_REG_A6,EXEC);call(ifn);
  W(M68K_REG_A6,base);call(base-6);          /* Open */
}
int main(int argc,char**argv){
  if(argc<5){fprintf(stderr,"usage: gen <data-dir> <world> <zone> <out.bin>\n");return 1;}
  mem=calloc(1,MEM_SIZE);datadir=argv[1];
  unsigned hb[8];
  loadhunks("captiveII",CAP,hb);capA5=hb[1];
  loadhunks("PlotGen",PG,hb);loadhunks("CityGen",CG,hb);loadhunks("BuildingGen",BG,hb);
  int world=atoi(argv[2]),zone=atoi(argv[3]);
  if(getenv("LIB_OBJ"))noobj=0;
  wr32(4,EXEC);wr32(0,STK);
  m68k_init();m68k_set_cpu_type(M68K_CPU_TYPE_68020);m68k_pulse_reset();
  W(M68K_REG_SP,STK);
  unsigned A5=capA5;
  /* game-record fields captiveII +0x12E6 unpacks: world, zone, flag word */
  wr16(A5+7546,world&0x3fff);wr16(A5+7548,zone&15);wr16(A5+7550,0);
  wr32(A5+1986,GRID);wr32(A5+8816,PLOT);
  /* PlotGen */
  wr16(PLOT,0x4d4d);wr16(PLOT+2,world&0x3fff);wr16(PLOT+4,0);
  W(M68K_REG_A0,PLOT);W(M68K_REG_A1,CAP+0x3365E);W(M68K_REG_D0,0);W(M68K_REG_A5,A5);call(PG+2);
  /* param block */
  W(M68K_REG_A5,A5);call(CAP+0x22AAC);
  wr16(A5+7546+1066,0xffff); /* (8612,A5) start cell: none -> CityGen picks */
  wr16(A5+7546+1072,0xffff); /* cache key: force regeneration */
  wr16(A5+7546+1074,0);
  /* CityGen */
  W(M68K_REG_A0,A5+7546);W(M68K_REG_A5,A5);call(CG+2);
  /* city wall set and its CMAP */
  W(M68K_REG_A5,A5);call(CAP+0x36A0E);int wall=R(M68K_REG_D0)&0xff;
  W(M68K_REG_D0,wall);W(M68K_REG_A5,A5);call(CAP+0x36A68);unsigned cmap=rd32(A5+32302)-CAP;
  FILE*o=fopen(argv[4],"wb");
  fwrite(mem+GRID,1,0x3000,o);fwrite(mem+A5+7546,1,1200,o);
  unsigned char t[6]={wall>>8,wall,cmap>>24,cmap>>16,cmap>>8,cmap};fwrite(t,1,6,o);fclose(o);
  fprintf(stderr,"world %d zone %d: wall %d cmap +%x\n",world,zone,wall,cmap);

  /* Building mode (LIB_BUILD="x,y[,1 = underground entrance];..." LIB_BUILDOUT=file): captiveII's own
   * entry sequence (+0x5918) for the entrance of the building at (x,y),
   * then BuildingGen. The city is restored (full memory copy) between buildings.
   * Per building: grid 0x3000 | param block 1200 | u16 wall | u32 cmap |
   * u16 type | 0x400 bytes at (8816) .. (object records) */
  const char*build=getenv("LIB_BUILD");
  /* LIB_VIEWS / LIB_MOVES after LIB_BUILD run inside the last building built (mode 2) */
  int mode=1,bwall=0;
  if(build){
    unsigned char*snap=malloc(MEM_SIZE);memcpy(snap,mem,MEM_SIZE);unsigned heap0=heap;
    FILE*bo=fopen(getenv("LIB_BUILDOUT"),"wb");
    char*buf=strdup(build);
    for(char*tk=strtok(buf,";");tk;tk=strtok(0,";")){
      int x,y,under=0;sscanf(tk,"%d,%d,%d",&x,&y,&under);
      memcpy(mem,snap,MEM_SIZE);heap=heap0;hung=0;soft=1;budget=30000000L;
      unsigned cell=(y<<6)|x,p1=mem[GRID+4096+cell];
      wr16(A5+7548,zone&15);wr16(A5+11404,cell);mem[A5+11406]=under?5:1;mem[A5+11407]=p1^2;
      wr16(A5+11402,((under?0:1)<<12)|cell);wr16(A5+8614,under?0xffff:0);
      moving=1; /* message routines off */
      W(M68K_REG_A5,A5);call(CAP+0x580C);
      W(M68K_REG_A5,A5);call(CAP+0x5B90);
      W(M68K_REG_A5,A5);call(CAP+0x22AAC);
      wr16(A5+7578,cell);
      W(M68K_REG_A5,A5);call(CAP+0x56FC);
      W(M68K_REG_A5,A5);call(CAP+0x59CE);
      W(M68K_REG_A0,A5+7546);W(M68K_REG_A5,A5);call(BG+2);
      moving=0;
      W(M68K_REG_D0,mem[A5+7600]<<8|mem[A5+7601]);W(M68K_REG_A5,A5);call(CAP+0xEC6A);
      W(M68K_REG_D1,((under?0:1)<<12)|cell);W(M68K_REG_A5,A5);call(CAP+0x36A24);int bw=R(M68K_REG_D0)&0xff;
      W(M68K_REG_D0,bw);W(M68K_REG_D1,((under?0:1)<<12)|cell);W(M68K_REG_A5,A5);call(CAP+0x36A76);unsigned bc=rd32(A5+32302)-CAP;
      fwrite(mem+GRID,1,0x3000,bo);fwrite(mem+A5+7546,1,1200,bo);
      unsigned char t2[8]={bw>>8,bw,bc>>24,bc>>16,bc>>8,bc,mem[A5+8616],mem[A5+8617]};
      if(hung){t2[6]=t2[7]=0xff;}           /* this entrance does not finish: type 0xFFFF */
      fwrite(t2,1,8,bo);
      mode=2;bwall=bw;
    }
    fclose(bo);soft=0;hung=0;budget=300000000L;
  }
  unsigned handlers=mode==2?0x27B04:0x27BBA,types=mode==2?0x266F8:0x26C16;
  if(mode==2)wall=bwall;
  const char*views=getenv("LIB_VIEWS");
  if(views){
    wr16(A5+2016,mode);wr32(A5+2008,CAP+handlers);wr32(A5+2012,CAP+types);wr32(A5+2004,GRID); /* +0x22B6E / +0x59CE */
    if(mode==2){wr16(A5+11708,1);wr32(A5+352,OTHER);wr32(A5+356,OTHER);vecstub=noobj;} /* backdrop by the CPU path (+0x1D736) */
    W(M68K_REG_A5,A5);call(CAP+0x22B3E);
    W(M68K_REG_A5,A5);call(CAP+0x252AA);
    char vp[64];snprintf(vp,sizeof vp,"Wall%02d.VGM",wall);FILE*vf=openci(vp);fread(mem+VGM,1,0x40000,vf);fclose(vf);
    unsigned bank[4]={VGM,VGM+0xA226,VGM+0xA226+0xEC0A,VGM+0xA226+0xEC0A+28858};
    for(int b=0;b<4;b++){unsigned s=A5+1542+10*b;wr32(s,bank[b]);wr32(s+4,VTAB+b*0x400);wr16(s+8,0xffff); /* fast RAM -> CPU blitters */
      W(M68K_REG_A4,s);W(M68K_REG_A5,A5);call(CAP+0x25208);}
    wr32(A5+1198,VIEW);
    if(!noobj){
      /* the game's own 3D libraries and its set-up of the object renderer */
      for(int i=0;i<3;i++){loadlib(i);}
      blitting=1;
      vecstub=1;wr32(A5+336,DOS);wr32(A5+340,EXEC);wr32(A5+352,libbase[2]);wr32(A5+356,libbase[1]);wr32(A5+13472,libbase[0]);
      wr32(4,EXEC);   /* captiveII +0x2A152 reads the exec base here */
      W(M68K_REG_A5,A5);call(CAP+0x2A152);
      W(M68K_REG_A5,A5);call(CAP+0x29F70);
      W(M68K_REG_A5,A5);call(CAP+0x29FD2);
      W(M68K_REG_A5,A5);call(CAP+0x24EE2);
      /* LIB_POKE="hexaddr=hexbyte,...": experiments on the loaded object records */
      if(getenv("LIB_POKE")){char*q=getenv("LIB_POKE");unsigned at,v;int k;while(sscanf(q,"%x=%x%n",&at,&v,&k)==2){mem[at]=v;q+=k;if(*q==',')q++;}}
      /* LIB_MEMOUT=<file>: the machine's memory once the object sets are loaded */
      if(getenv("LIB_MEMOUT")){FILE*m=fopen(getenv("LIB_MEMOUT"),"wb");fwrite(mem,1,MEM_SIZE,m);fclose(m);fprintf(stderr,"a5 %x\n",A5);}
    }
    FILE*vo=fopen(getenv("LIB_VIEWOUT"),"wb");if(getenv("LIB_BLITLOG"))blog=fopen(getenv("LIB_BLITLOG"),"w");
    char*buf=strdup(views);
    for(char*tk=strtok(buf,";");tk;tk=strtok(0,";")){
      int x,y,z,f;sscanf(tk,"%d,%d,%d,%d",&x,&y,&z,&f);
      memset(mem+VIEW,0,0x3840);
      W(M68K_REG_A5,A5);call(CAP+0x1D6D4);         /* city backdrop copy (DATA AmSp) */
      wr16(A5+1584,x);wr16(A5+1586,y);wr16(A5+1588,z);W(M68K_REG_A5,A5);call(CAP+0x2528E);
      wr16(A5+1928,f&3);
      W(M68K_REG_A5,A5);call(CAP+0x27F8E);
      fwrite(mem+A5+566,1,75,vo);
      stopat=CAP+0x256BA;W(M68K_REG_A5,A5);call(CAP+0x255FA);stopat=0;
      fwrite(mem+VIEW,1,0x3840,vo);
    }
    fclose(vo);
    /* LIB_SPRITES=<requests> LIB_SPRITEOUT: object layers (line format: README.md). The window is
     * set to type 9 (nothing drawn) except one cell. Types above 7 (object slots): the view over
     * an all-set and an all-clear backdrop; walls 0-7: the view with and without the objects. */
    if(getenv("LIB_SPRITES")){
      int nolib=noobj;
      FILE*rq=fopen(getenv("LIB_SPRITES"),"r"),*so=fopen(getenv("LIB_SPRITEOUT"),"wb");
      int idx,cell,f,p1,p2,pos,px,py,pz;unsigned char win0[75];static unsigned char*bss;lvolog=!!getenv("LIB_LVOLOG");
      while(fscanf(rq,"%d %d %d %d %d %d %d %d %d",&idx,&cell,&f,&p1,&p2,&pos,&px,&py,&pz)==9){
        for(int k=0;k<2;k++){
          int wallcell=(cell&0x3f)<=7&&pos>=0; /* pos -1 (street): walls like object slots, the wall blit skipped */
          nowall=(cell&0x3f)<=7&&pos<0;
          if(k==0&&!bss){bss=malloc(0x10000);memcpy(bss,mem+A5,0x10000);}
          if(bss)memcpy(mem+A5,bss,0x10000);   /* no object state carries from one render to the next */
          wr16(A5+1584,px);wr16(A5+1586,py);wr16(A5+1588,pz);W(M68K_REG_A5,A5);call(CAP+0x2528E);
          wr16(A5+1928,f&3);W(M68K_REG_A5,A5);call(CAP+0x27F8E);
          if(idx<0){if(!k){for(int i=0;i<75;i++){int v;fscanf(rq,"%d",&v);win0[i]=v;}}memcpy(mem+A5+566,win0,75);wallcell=0;}
          else{memset(mem+A5+566,9,75);mem[A5+566+idx]=cell;
            if(pos>=0)wr16(A5+792+2*idx,pos);} /* street requests keep the fill's own position */
          memset(mem+VIEW,0,0x3840);if(wallcell||!k)memset(mem+VIEW+5*2400,0xff,2400);
          noobj=nolib||(wallcell&&k);
          stopat=CAP+0x256BA;W(M68K_REG_A5,A5);call(CAP+0x255FA);stopat=0;noobj=nolib;nowall=0;
          fwrite(mem+VIEW,1,0x3840,so);
        }
      }
      fclose(rq);fclose(so);
    }
  }
  const char*moves=getenv("LIB_MOVES");
  if(moves){
    /* MOVE_REC (big endian u16 x8): x y z facing stepret(0x7fff = no step) falls flags newzone|pos
     * flags: bit0 = entering a building (11406), bits 1-3 = (13042), bit4 = leaving (11420), bits 8-15 = (11407) */
    static unsigned char grid0[0x3000];
    wr16(A5+2016,mode);wr32(A5+2008,CAP+handlers);wr32(A5+2012,CAP+types);wr32(A5+2004,GRID);
    W(M68K_REG_A5,A5);call(CAP+0x22B3E);
    int gw=(mem[A5+2020]<<8)|mem[A5+2021],gh=(mem[A5+2022]<<8)|mem[A5+2023];
    memcpy(grid0,mem+GRID,0x3000);
    wr32(A5+2876,VTAB);memset(mem+VTAB,0,64);   /* empty entity list */
    memset(mem+A5+326,0xff,4);                    /* no droids: fall damage and zone sounds skip them */
    FILE*mo=fopen(getenv("LIB_MOVEOUT"),"wb");
    char*buf=strdup(moves);moving=1;
    for(char*tk=strtok(buf,";");tk;tk=strtok(0,";")){
      int x,y,z,f,key,seed=0,keep=0;
      if(*tk=='+'){keep=1;tk++;}
      sscanf(tk,"%d,%d,%d,%d,%d,%d",&x,&y,&z,&f,&key,&seed);
      if(!keep){
        memcpy(mem+GRID,grid0,0x3000);
        wr16(A5+1584,x);wr16(A5+1586,y);wr16(A5+1588,z);W(M68K_REG_A5,A5);call(CAP+0x2528E);
        wr16(A5+1928,f&3);wr16(A5+1592,f&3);
        wr16(A5+12398,0);mem[A5+1726]=0;mem[A5+12504]=0;mem[A5+12505]=0;mem[A5+12511]=0;mem[A5+12001]=0;
        wr16(A5+13042,0);wr16(A5+13044,0xffff);mem[A5+12722]=0;mem[A5+1930]=0;
        mem[GRID+(mode==2?(z*gh+y)*gw+x:(y<<6|x))]|=0x80;   /* the party occupies its cell (+0x292A4) */
      } else wr16(A5+1592,mem[A5+1929]&3);
      mem[A5+11406]=0;mem[A5+11407]=0;wr16(A5+7548,zone&15);mem[A5+12724]=0xff;wr16(A5+11540,seed);
      /* the game's loop checks for a fall before it takes a command: this also sets (12136) */
      W(M68K_REG_A5,A5);call(CAP+0x28FD8);int unstable=(R(M68K_REG_D0)&0xffff)!=0;
      stepret=0x7fff;
      mem[A5+11420]=0;
      W(M68K_REG_D1,key);W(M68K_REG_A5,A5);call(CAP+0x28CB0);
      int falls=0;
      /* every game tick reloads (1592) = (1928) & 3 (+0x28F46) before the fall check */
      for(;falls<32;){wr16(A5+1592,mem[A5+1929]&3);W(M68K_REG_A5,A5);call(CAP+0x28FD8);if(!(R(M68K_REG_D0)&0xffff))break;falls++;}
      unsigned short rec[8];
      rec[0]=(mem[A5+1584]<<8)|mem[A5+1585];rec[1]=(mem[A5+1586]<<8)|mem[A5+1587];
      rec[2]=(mem[A5+1588]<<8)|mem[A5+1589];rec[3]=mem[A5+1929]&3;
      rec[4]=stepret;rec[5]=unstable?0xffff:falls;
      rec[6]=(mem[A5+11406]&1)|((mem[A5+13043]&7)<<1)|((mem[A5+11420]&1)<<4)|(mem[A5+11407]<<8);
      rec[7]=mem[A5+12724];
      for(int i=0;i<8;i++){fputc(rec[i]>>8,mo);fputc(rec[i]&255,mo);}
    }
    fclose(mo);moving=0;
  }
  return 0;}
