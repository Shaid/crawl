/*
 * Black Crypt (Amiga) epilogue oracle: runs the bcdfu overlay's OWN main routine (hunk 0 + 0, the whole epilogue: bcdfv reads, RLE, fades, panel dissolves, the typed
 * narration, the text slide, the crypt flashes and ruin, the credits scroll, the vertical-blank click handler) in a musashi CPU core, with a minimal machine around it:
 *
 *   - the hunk file is loaded and relocated (HUNK_CODE / HUNK_DATA / HUNK_RELOC32) at 0x10000 / 0x20000; the caller's structure (A0 at entry) gives the bitmap buffer
 *     (+20) at BUF; the rest of it (screen, view port) is only passed to hooked library calls.
 *   - exec / dos / graphics / intuition are fake library bases; every LVO the overlay calls is hooked by PC (OpenLibrary, Disable/Enable, Open/Read/Close on the user's
 *     bcdfv, LoadRGB4, WaitTOF, WaitBOVP, OwnBlitter/DisownBlitter, ScreenToFront).
 *   - the custom chips: register writes are latched; a write to BLTSIZE runs an ascending-mode blit (channels A-D, masks, shifts, modulos, minterm) at once and DMACONR
 *     reports the blitter idle. POTGOR bit 10 and CIA-A PRA bit 6 are the right / left mouse buttons from the input script.
 *   - one "vblank" = the level-3 handler the overlay installed at $6C, run for real (its old-vector JMP lands on a sentinel). It is fired at every WaitTOF and at each pass of
 *     the three busy-wait loops (+0xA72 timer, +0xA7A timer-or-click, +0x1270 click), i.e. once per frame the loop spends waiting.
 *   - the MED music routines are hooked out and logged (+0x1D04 / +0x1D2C / +0x1D4C start a song, +0x1D6C stops) and so is the music cue wait +0xAF0 (it spins until track
 *     3's current command byte is 0x0F; the remake times it separately).
 *
 * stdin, one case per line:  <vblankHz> [press <from> <to> <L|R>]...   (button held for interrupt numbers from..to-1)
 * stdout, one line per case: the wait points in order. "t<n>" = n vblank waits (WaitTOF or loop pass) with nothing changed, "b<n>" = n WaitBOVP waits with nothing changed;
 * "T<s>.<p>" / "B<s>.<p>" = a wait at which the screen (FNV-1a 32 of the 48,000-byte bitmap) or the palette (FNV-1a of the last LoadRGB4's 32 words) changed since the
 * previous wait point; "m<k>" music call (1 = song A +0x1D04, 3 = song B +0x1D2C, 4 = song C +0x1D4C, 5 = stop +0x1D6C); "c" = music cue wait; "x<vblanks>" = return.
 * Mode `paula` (game-rules 30): the MED player's own routines (song start, tick, the music fade, stop) with every AUDx / DMACON / CIA write logged; see run_paula.
 *   For bcdfq's copy of the player pass bcdfq as the first file and source `q`.
 * Usage: oracle_ending <bcdfu> <bcdfv> < cases
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "m68k.h"

#define MEM_SIZE 0x200000
static unsigned char *mem;
static unsigned char *bcdfv; static size_t vlen, vpos;
#define H0 0x10000u
#define H1 0x20000u
#define BUF 0x100000u
#define CALLER 0x9000u
#define STACK_TOP 0x1F0000u
#define ISTACK 0x1F8000u
#define RET_SENTINEL 0x1000u
#define IRQ_SENTINEL 0x1004u
#define EXEC 0x4000u
#define DOS 0x5000u
#define GFX 0x6000u
#define INTU 0x7000u
#define RES 0x7800u
#define CHIP 0xDFF000u
static uint16_t creg[0x100];
static int btnL, btnR;

unsigned int m68k_read_memory_8(unsigned int a){
  if(a==0xBFE001) return btnL?0x00:0x40;
  if(a>=CHIP&&a<CHIP+0x200){ unsigned r=a-CHIP; static unsigned vh; if(r==0x16) return btnR?0x00:0x04; if(r==7||r==6) return (vh++)&0xff; return 0; }
  return a<MEM_SIZE?mem[a]:0; }
unsigned int m68k_read_memory_16(unsigned int a){
  if(a>=CHIP&&a<CHIP+0x200){ unsigned r=a-CHIP; if(r==0x16) return btnR?0:0x0400; if(r==2) return 0; return 0; }
  return a+1<MEM_SIZE?(mem[a]<<8)|mem[a+1]:0; }
unsigned int m68k_read_memory_32(unsigned int a){ return (m68k_read_memory_16(a)<<16)|m68k_read_memory_16(a+2); }
unsigned int m68k_read_immediate_16(unsigned int a){ return m68k_read_memory_16(a); }
unsigned int m68k_read_immediate_32(unsigned int a){ return m68k_read_memory_32(a); }
unsigned int m68k_read_pcrelative_8(unsigned int a){ return m68k_read_memory_8(a); }
unsigned int m68k_read_pcrelative_16(unsigned int a){ return m68k_read_memory_16(a); }
unsigned int m68k_read_pcrelative_32(unsigned int a){ return m68k_read_memory_32(a); }
unsigned int m68k_read_disassembler_8(unsigned int a){ return m68k_read_memory_8(a); }
unsigned int m68k_read_disassembler_16(unsigned int a){ return m68k_read_memory_16(a); }
unsigned int m68k_read_disassembler_32(unsigned int a){ return m68k_read_memory_32(a); }
static void blit(void);
static void chipw(unsigned r, unsigned v){ if(r<0x200){ creg[r>>1]=v; if(r==0x58) blit(); } }
static unsigned ciaTimer[2]; static int ciaSeen;
/* paula mode: every audio / DMACON / CIA write the player makes, in order (see run_paula) */
static int plog; static char *pbuf; static size_t pn, pcap;
static void plogf(const char *fmt, unsigned a, unsigned b){ char t[48]; int l=snprintf(t,sizeof t,fmt,a,b); if(pn+l+2>pcap){ pcap=(pcap+l+64)*2; pbuf=realloc(pbuf,pcap); } if(pn&&pbuf[pn-1]!=':') pbuf[pn++]=','; memcpy(pbuf+pn,t,l); pn+=l; pbuf[pn]=0; }
static void plogtag(const char *tag){ size_t l=strlen(tag); if(pn+l+3>pcap){ pcap=(pcap+l+64)*2; pbuf=realloc(pbuf,pcap); } if(pn) pbuf[pn++]=' '; memcpy(pbuf+pn,tag,l); pn+=l; pbuf[pn++]=':'; pbuf[pn]=0; }
static int audreg(unsigned r){ return (r>=0xA0&&r<0xE0)||r==0x96; }
void m68k_write_memory_8(unsigned int a, unsigned int v){ if(a>=0xBFD000&&a<0xBFF000){ if(a==0xBFD600||a==0xBFD400){ ciaTimer[0]=v&0xff; ciaSeen=1; if(plog) plogf("tlo=%x",v&0xff,0); } if(a==0xBFD700||a==0xBFD500){ ciaTimer[1]=v&0xff; ciaSeen=1; if(plog) plogf("thi=%x",v&0xff,0); } if(plog&&(a==0xBFDF00||a==0xBFDE00)) plogf("cr=%x",v&0xff,0); if(plog&&a==0xBFE001) plogf("led=%x",(v>>1)&1,0); return; } if(a>=CHIP&&a<CHIP+0x200){ if(plog&&audreg((a-CHIP)&~1u)) plogf("%x.b=%x",a-CHIP,v&0xff); return; } if(a<MEM_SIZE) mem[a]=v; }
void m68k_write_memory_16(unsigned int a, unsigned int v){ if(a>=CHIP&&a<CHIP+0x200){ if(plog&&audreg(a-CHIP)) plogf("%x=%x",a-CHIP,v&0xffff); chipw(a-CHIP,v&0xffff); return; } if(a+1<MEM_SIZE){mem[a]=v>>8;mem[a+1]=v;} }
void m68k_write_memory_32(unsigned int a, unsigned int v){ if(a>=CHIP&&a<CHIP+0x200){ unsigned r=a-CHIP; if(plog&&audreg(r)){ if((r&0xF)==0) plogf("lc%x=%x",(r-0xA0)>>4,v-H1); else { plogf("%x=%x",r,v>>16); plogf("%x=%x",r+2,v&0xffff); } } chipw(r,v>>16); chipw(r+2,v&0xffff); return; } if(a+3<MEM_SIZE){mem[a]=v>>24;mem[a+1]=v>>16;mem[a+2]=v>>8;mem[a+3]=v;} }
void m68k_write_memory_32_pd(unsigned int a, unsigned int v){ m68k_write_memory_32(a,v); }
unsigned int m68k_int_ack_callback(int l){ (void)l; return M68K_INT_ACK_AUTOVECTOR; }
static void w16(uint32_t a, unsigned v){ mem[a]=v>>8; mem[a+1]=v; }
static void w32(uint32_t a, uint32_t v){ mem[a]=v>>24; mem[a+1]=v>>16; mem[a+2]=v>>8; mem[a+3]=v; }
static uint32_t r32(uint32_t a){ return ((uint32_t)mem[a]<<24)|(mem[a+1]<<16)|(mem[a+2]<<8)|mem[a+3]; }
static unsigned r16(uint32_t a){ return (mem[a]<<8)|mem[a+1]; }

/* ascending-mode blit of the latched registers (no line mode, no fill, no descending: the overlay uses none of them) */
#define R(o) creg[(o)>>1]
static uint32_t PT(unsigned o){ return ((uint32_t)R(o)<<16)|R(o+2); }
static void blit(void){
  unsigned con0=R(0x40), con1=R(0x42), size=R(0x58);
  unsigned h=size>>6, w=size&63; if(!h) h=1024; if(!w) w=64;
  unsigned ash=con0>>12, bsh=con1>>12, lf=con0&0xff;
  int useA=con0&0x800, useB=con0&0x400, useC=con0&0x200, useD=con0&0x100;
  uint32_t ap=PT(0x50)&0x1ffffe, bp=PT(0x4C)&0x1ffffe, cp=PT(0x48)&0x1ffffe, dp=PT(0x54)&0x1ffffe;
  int am=(int16_t)R(0x64), bm=(int16_t)R(0x62), cm=(int16_t)R(0x60), dm=(int16_t)R(0x66);
  unsigned adat=R(0x74), bdat=R(0x72), cdat=R(0x70);
  unsigned aold=0, bold=0;   /* hyp: the shifter's previous word starts at 0 for every blit */
  for(unsigned y=0;y<h;y++){
    for(unsigned x=0;x<w;x++){
      unsigned a=useA?r16(ap):adat; if(useA) ap+=2;
      unsigned b=useB?r16(bp):bdat; if(useB) bp+=2;
      unsigned c=useC?r16(cp):cdat; if(useC) cp+=2;
      unsigned am_=a; if(x==0) am_&=R(0x44); if(x==w-1) am_&=R(0x46);
      unsigned as=((((uint32_t)aold<<16)|am_)>>ash)&0xffff; aold=am_;
      unsigned bs=((((uint32_t)bold<<16)|b)>>bsh)&0xffff; bold=b;
      unsigned d=0;
      for(int m=0;m<8;m++) if(lf&(1<<m)){ unsigned t=0xffff; t&=(m&4)?as:~as; t&=(m&2)?bs:~bs; t&=(m&1)?c:~c; d|=t; }
      if(useD){ w16(dp,d&0xffff); } dp+=2;
    }
    if(useA) ap+=am; if(useB) bp+=bm; if(useC) cp+=cm; dp+=dm;
  }
}

static uint32_t fnv(const unsigned char *p, size_t n){ uint32_t h=2166136261u; for(size_t i=0;i<n;i++){ h^=p[i]; h*=16777619u; } return h; }
static unsigned char pal[64];
static uint32_t lastS, lastP; static int runK=0, runN=0;
static char *outb; static size_t outn, outcap;
static void emit(const char *s){ size_t l=strlen(s); if(outn+l+2>outcap){ outcap=(outcap+l)*2; outb=realloc(outb,outcap); } memcpy(outb+outn,s,l); outn+=l; outb[outn++]=' '; }
static void flush(void){ if(runN){ char t[32]; snprintf(t,sizeof t,"%c%d",runK,runN); emit(t); runN=0; } }
static void wait_point(char k){ /* k = 't' or 'b' */
  uint32_t s=fnv(mem+BUF,48000), p=fnv(pal,64);
  if(s!=lastS||p!=lastP){ flush(); char t[48]; snprintf(t,sizeof t,"%c%08x.%08x",k-32,s,p); emit(t); lastS=s; lastP=p; }
  else { if(runN&&runK!=k) flush(); runK=k; runN++; }
}
static void note(const char *s){ flush(); emit(s); }

static int nPress; static unsigned pFrom[64], pTo[64]; static char pBtn[64];
static unsigned vbn;
static void fire_vblank(void){
  btnL=btnR=0; for(int i=0;i<nPress;i++) if(vbn>=pFrom[i]&&vbn<pTo[i]){ if(pBtn[i]=='R') btnR=1; else btnL=1; }
  vbn++;
  unsigned regs[16]; for(int i=0;i<16;i++) regs[i]=m68k_get_reg(NULL,(m68k_register_t)(M68K_REG_D0+i));
  unsigned pc=m68k_get_reg(NULL,M68K_REG_PC), sr=m68k_get_reg(NULL,M68K_REG_SR);
  m68k_set_reg(M68K_REG_A7,ISTACK); m68k_set_reg(M68K_REG_PC,r32(0x6C));
  long g=0; while(m68k_get_reg(NULL,M68K_REG_PC)!=IRQ_SENTINEL){ m68k_execute(1); if(++g>100000){ fprintf(stderr,"irq runaway\n"); exit(1);} }
  for(int i=0;i<16;i++) m68k_set_reg((m68k_register_t)(M68K_REG_D0+i),regs[i]);
  m68k_set_reg(M68K_REG_PC,pc); m68k_set_reg(M68K_REG_SR,sr);
}
static void do_rts(void){ uint32_t sp=m68k_get_reg(NULL,M68K_REG_A7); m68k_set_reg(M68K_REG_PC,r32(sp)); m68k_set_reg(M68K_REG_A7,sp+4); }

static int load_hunks(const unsigned char *d, size_t n){
  size_t p=0; uint32_t base[2]={H0,H1}; int cur=-1;
#define L() (p+=4, ((uint32_t)d[p-4]<<24)|(d[p-3]<<16)|(d[p-2]<<8)|d[p-1])
  if(L()!=0x3f3) return -1; L(); uint32_t nh=L(); L(); L(); for(uint32_t i=0;i<nh;i++) L();
  while(p+4<=n){
    uint32_t t=L()&0x3fffffff;
    if(t==0x3e9||t==0x3ea){ uint32_t sz=L()*4; cur++; memcpy(mem+base[cur],d+p,sz); p+=sz; }
    else if(t==0x3eb){ L(); cur++; }
    else if(t==0x3ec){ for(;;){ uint32_t c=L(); if(!c) break; uint32_t h=L(); for(uint32_t i=0;i<c;i++){ uint32_t o=L(); uint32_t a=base[cur]+o; w32(a,r32(a)+base[h]); } } }
    else if(t==0x3f2){}
    else return -2;
  }
  return 0;
}

/* paula mode: run one player routine (song start, tick, fade, stop) to its RTS with the library calls hooked; WaitTOF calls `tof` */
static void (*tof_cb)(void);
static int callsub(uint32_t entry, uint32_t a5, uint32_t stack){
  uint32_t sp=stack-4; w32(sp,RET_SENTINEL);
  m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_A5,a5); m68k_set_reg(M68K_REG_A1,0); m68k_set_reg(M68K_REG_PC,entry); m68k_set_reg(M68K_REG_SR,0x2000);
  for(long steps=0;;steps++){
    uint32_t pc=m68k_get_reg(NULL,M68K_REG_PC);
    if(pc==RET_SENTINEL) return 0;
    if(pc<0x8000 && pc>=0x3000){
      uint32_t base= pc>=RES-0x400&&pc<RES?RES: pc>=GFX-0x400&&pc<GFX?GFX: pc>=EXEC-0x400&&pc<EXEC?EXEC:0; int lvo=(int)pc-(int)base; unsigned d0=0;
      if(base==EXEC){ if(lvo==-498) d0=RES; else if(lvo==-120||lvo==-126){} else { fprintf(stderr,"paula: exec lvo %d\n",lvo); return 1; } }
      else if(base==RES){ d0=0; }   /* AddICRVector succeeds (timer B), RemICRVector */
      else if(base==GFX&&lvo==-270){ if(tof_cb) tof_cb(); }
      else { fprintf(stderr,"paula: lvo %d at %x\n",lvo,pc); return 1; }
      m68k_set_reg(M68K_REG_D0,d0); do_rts(); continue; }
    m68k_execute(1);
    if(steps>50000000L){ fprintf(stderr,"paula runaway at %x\n",pc); return 1; }
  }
}
/* time in units of 1 / (E-clock x vblank rate): a vblank lasts E units, a CIA timer period of `latch` E-clocks lasts latch x hz units (integers, exact) */
static uint64_t pT, pNextTick; static unsigned pHz, pTickN, pFrame; static uint32_t pTickPc, pA5;
static unsigned latchNow(void){ return ciaTimer[0]|(ciaTimer[1]<<8); }
static int run_tick(void){ unsigned L=latchNow(); char tg[16]; snprintf(tg,sizeof tg,"%u",++pTickN); plogtag(tg); pT=pNextTick;
  unsigned regs[16]; for(int i=0;i<16;i++) regs[i]=m68k_get_reg(NULL,(m68k_register_t)(M68K_REG_D0+i)); unsigned pc=m68k_get_reg(NULL,M68K_REG_PC), sr=m68k_get_reg(NULL,M68K_REG_SR);
  int r=callsub(pTickPc,pA5,ISTACK);
  for(int i=0;i<16;i++) m68k_set_reg((m68k_register_t)(M68K_REG_D0+i),regs[i]); m68k_set_reg(M68K_REG_PC,pc); m68k_set_reg(M68K_REG_SR,sr);
  pNextTick=pT+(uint64_t)L*pHz; return r; }
static void paula_tof(void){
  uint64_t E= pHz==50?709379u:715909u; uint64_t v=(pT/E+1)*E;
  while(pNextTick<=v) if(run_tick()) exit(1);
  pT=v; char tg[16]; snprintf(tg,sizeof tg,"f%u",++pFrame); plogtag(tg);
}
/* paula <u|q> <hz> <song>[@<module file>]:<n>[:<flags>]...: per segment the song start routine (tag S; song 1 / 3 / 4 = A / B / C of bcdfu, any for bcdfq's one song), n player ticks
   (tags = the tick number, counted over the whole case), then with flag f the overlay's music fade +0xA88 run for real (tag F; each WaitTOF advances to the next vertical
   blank, running the ticks due before it, tags f1..f106 for the fade's own writes) and with flag s the stop routine (tag X). The machine (channel structures, the player's
   variables, the module images) carries over from segment to segment, as in the overlay. One output line per case. */
static int run_paula(char *sv){
  char *src=strtok_r(NULL," \t\r\n",&sv); pHz=atoi(strtok_r(NULL," \t\r\n",&sv)); int q= src[0]=='q';
  uint32_t stopPc= q?0x11DE:0x1D6C; pTickPc=H0+(q?0xAD2:0x163C); pA5=H0+0x2EC;
  mem[EXEC+530]=pHz; m68k_pulse_reset(); pn=0; if(pbuf) pbuf[0]=0; pTickN=0; tof_cb=paula_tof; ciaTimer[0]=ciaTimer[1]=0;
  w32(pA5+8,GFX); plog=1;
  char *t; while((t=strtok_r(NULL," \t\r\n",&sv))){
    unsigned song=0, n=0; char fl[8]={0}, path[512]={0};
    if(strchr(t,'@')){ sscanf(t,"%u@%511[^:]:%u:%7s",&song,path,&n,fl);   /* a module file loaded over song C's place (0x1A1A0 in the chip hunk) before the start */
      FILE *mf=fopen(path,"rb"); if(!mf){ perror(path); return 1; } fread(mem+H1+0x1A1A0,1,MEM_SIZE-(H1+0x1A1A0)-0x100000,mf); fclose(mf); song=4; }
    else sscanf(t,"%u:%u:%7s",&song,&n,fl);
    uint32_t start= q?0x11B6: song==1?0x1D04:song==3?0x1D2C:0x1D4C;
    pT=0; pFrame=0; plogtag("S"); if(callsub(H0+start,pA5,STACK_TOP)) return 1;
    pNextTick=(uint64_t)latchNow()*pHz;
    for(unsigned k=0;k<n;k++) if(run_tick()) return 1;
    if(strchr(fl,'f')){ plogtag("F"); if(callsub(H0+0xA88,pA5,STACK_TOP)) return 1; }
    if(strchr(fl,'s')){ plogtag("X"); if(callsub(H0+stopPc,pA5,STACK_TOP)) return 1; }
  }
  plog=0; printf("%s\n",pbuf?pbuf:""); fflush(stdout); return 0;
}

int main(int argc,char**argv){
  if(argc<3){ fprintf(stderr,"usage: oracle_ending bcdfu bcdfv < cases\n"); return 2; }
  mem=calloc(1,MEM_SIZE);
  FILE*f=fopen(argv[1],"rb"); if(!f){perror("bcdfu");return 1;} unsigned char *u=malloc(1<<20); size_t ul=fread(u,1,1<<20,f); fclose(f);
  f=fopen(argv[2],"rb"); if(!f){perror("bcdfv");return 1;} bcdfv=malloc(1<<20); vlen=fread(bcdfv,1,1<<20,f); fclose(f);
  if(load_hunks(u,ul)){ fprintf(stderr,"bad hunk file\n"); return 1; }
  m68k_init(); m68k_set_cpu_type(M68K_CPU_TYPE_68000);
  w32(4,EXEC); w32(0x6C,IRQ_SENTINEL); w16(RET_SENTINEL,0x4E71); w16(IRQ_SENTINEL,0x4E71);
  w32(CALLER+20,BUF); w32(CALLER+72,0x9100); w32(CALLER+76,0x9200); w32(CALLER+84,0x9300);
  unsigned char *snap=malloc(MEM_SIZE); memcpy(snap,mem,MEM_SIZE);
  char line[4096];
  while(fgets(line,sizeof line,stdin)){
    memcpy(mem,snap,MEM_SIZE); memset(creg,0,sizeof creg); memset(pal,0,sizeof pal); vpos=0; vbn=0; nPress=0; outn=0; runN=0; lastS=lastP=0;
    char *sv=NULL; char *t=strtok_r(line," \t\r\n",&sv); if(!t) continue;
    if(!strcmp(t,"paula")){ if(run_paula(sv)) return 1; continue; }
    int music=0; unsigned song=0, nticks=0;
    if(!strcmp(t,"music")){ music=1; t=strtok_r(NULL," \t\r\n",&sv); song=atoi(strtok_r(NULL," \t\r\n",&sv)); nticks=atoi(strtok_r(NULL," \t\r\n",&sv)); }
    unsigned hz=(unsigned)strtol(t,NULL,0); mem[EXEC+530]=hz;
    while((t=strtok_r(NULL," \t\r\n",&sv))){ if(!strcmp(t,"press")&&nPress<64){ pFrom[nPress]=atoi(strtok_r(NULL," ",&sv)); pTo[nPress]=atoi(strtok_r(NULL," ",&sv)); char*b=strtok_r(NULL," \t\r\n",&sv); pBtn[nPress]=b?b[0]:'L'; nPress++; } }
    m68k_pulse_reset();
    uint32_t sp=STACK_TOP-4; w32(sp,RET_SENTINEL);
    m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_A0,CALLER); m68k_set_reg(M68K_REG_PC,H0); m68k_set_reg(M68K_REG_SR,0x2000);
    /* music mode: the song start routine (+0x1D04 / +0x1D2C / +0x1D4C) run for real, then the player tick +0x163C (the CIA-B interrupt server's is_Code) `nticks` times;
       per tick: the track-3 command byte the cue wait +0xAF0 polls (+0x14D4 + 4) and the CIA timer latch the player wrote (lo, hi) when it changed */
    unsigned phase=0, tick=0, lastByte=0x100, lastTimer=0x10000;
    if(music){ m68k_set_reg(M68K_REG_PC,H0+(song==1?0x1D04:song==3?0x1D2C:0x1D4C)); m68k_set_reg(M68K_REG_A5,H0+0x2EC); ciaSeen=0; }
    long steps=0; int fail=0;
    for(;;){
      uint32_t pc=m68k_get_reg(NULL,M68K_REG_PC);
      if(pc==RET_SENTINEL && music){
        if(phase>0){ unsigned b=mem[H0+0x14D4+4], tv=ciaTimer[0]|(ciaTimer[1]<<8); char e[48];
          if(tv!=lastTimer){ snprintf(e,sizeof e,"T%u:%u",tick-1,tv); emit(e); lastTimer=tv; }
          if(b!=lastByte){ snprintf(e,sizeof e,"%u:%x",tick-1,b); emit(e); lastByte=b; } }
        if(phase==0){ unsigned tv=ciaTimer[0]|(ciaTimer[1]<<8); char e[48]; snprintf(e,sizeof e,"S%u",tv); emit(e); lastTimer=tv; }
        if(tick>=nticks){ break; }
        phase=1; tick++;
        uint32_t sp2=STACK_TOP-4; w32(sp2,RET_SENTINEL); m68k_set_reg(M68K_REG_A7,sp2); m68k_set_reg(M68K_REG_A1,0); m68k_set_reg(M68K_REG_PC,H0+0x163C); continue; }
      if(pc==RET_SENTINEL){ flush(); char e[32]; snprintf(e,sizeof e,"x%u",vbn); emit(e); break; }
      /* library hooks */
      if(pc<0x8000 && pc>=0x3000){
        uint32_t base= pc>=RES-0x400&&pc<RES?RES: pc>=INTU-0x400&&pc<INTU?INTU: pc>=GFX-0x400&&pc<GFX?GFX: pc>=DOS-0x400&&pc<DOS?DOS: pc>=EXEC-0x400&&pc<EXEC?EXEC:0;
        int lvo=(int)pc-(int)base; unsigned d0=0;
        if(base==EXEC){ if(lvo==-498) d0=RES; else if(lvo==-552){ char *nm=(char*)mem+m68k_get_reg(NULL,M68K_REG_A1); d0= strstr(nm,"dos")?DOS: strstr(nm,"graphics")?GFX: strstr(nm,"intuition")?INTU:0; } else if(lvo==-120||lvo==-126){} else { fprintf(stderr,"exec lvo %d\n",lvo); fail=1; break; } }
        else if(base==DOS){ if(lvo==-30) d0=1; else if(lvo==-36){} else if(lvo==-42){ uint32_t b=m68k_get_reg(NULL,M68K_REG_D2), l=m68k_get_reg(NULL,M68K_REG_D3); if(vpos+l>vlen) l=vlen-vpos; memcpy(mem+b,bcdfv+vpos,l); vpos+=l; d0=l; } else { fprintf(stderr,"dos lvo %d\n",lvo); fail=1; break; } }
        else if(base==GFX){
          if(lvo==-270){ wait_point('t'); fire_vblank(); }
          else if(lvo==-402){ wait_point('b'); }
          else if(lvo==-192){ uint32_t a1=m68k_get_reg(NULL,M68K_REG_A1); unsigned n=m68k_get_reg(NULL,M68K_REG_D0)&0xffff; if(n>32) n=32; memcpy(pal,mem+a1,n*2); }
          else if(lvo==-456||lvo==-462||lvo==-228){}
          else { fprintf(stderr,"gfx lvo %d\n",lvo); fail=1; break; } }
        else if(base==RES){ d0=0; }
        else if(base==INTU){ if(lvo!=-252){ fprintf(stderr,"intuition lvo %d\n",lvo); fail=1; break; } }
        else { fprintf(stderr,"bad pc %x\n",pc); fail=1; break; }
        m68k_set_reg(M68K_REG_D0,d0); do_rts(); continue;
      }
      if(pc>=H0&&pc<H0+0x2034){
        uint32_t o=pc-H0; uint32_t A5=H0+0x2EC;
        if(!music && (o==0x1D04||o==0x1D2C||o==0x1D4C||o==0x1D6C)){ char e[8]; snprintf(e,sizeof e,"m%d",o==0x1D04?1:o==0x1D2C?3:o==0x1D4C?4:5); note(e); m68k_set_reg(M68K_REG_D0,0); do_rts(); continue; }
        if(o==0xAF0){ note("c"); do_rts(); continue; }
        if(o==0xA72 && r16(A5+38)) { wait_point('t'); fire_vblank(); }
        else if(o==0xA7A && r16(A5+38) && !r16(A5+40)) { wait_point('t'); fire_vblank(); }
        else if(o==0x1270 && !r16(A5+40)) { wait_point('t'); fire_vblank(); }
      }
      m68k_execute(1);
      if(++steps>400000000L){ fprintf(stderr,"runaway at %x\n",pc); fail=1; break; }
    }
    if(fail) return 1;
    outb[outn?outn-1:0]=0; printf("%s\n",outn?outb:"");
    fflush(stdout);
  }
  return 0;
}
