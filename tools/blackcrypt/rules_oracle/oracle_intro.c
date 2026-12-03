/*
 * Black Crypt (Amiga) intro oracle: runs the bcdfq overlay's OWN entry (hunk 0 + 0: the whole intro: bcdfr reads, the Raven logo, the title, the banner dissolve, the
 * plot text, the fades, the music start / fade / stop, the left-button skip and the tick timer) in a musashi CPU core, with a minimal machine around it:
 *
 *   - the hunk file is loaded and relocated (HUNK_CODE / HUNK_DATA / HUNK_RELOC32) at 0x10000 / 0x20000; the caller's structure (A0 at entry) gives the bitmap buffer
 *     (+20) at BUF (the 48,000-byte screen and the 48,000-byte scratch at +0xBB80); +72 / +76 / +84 are only passed to hooked library calls.
 *   - exec / dos / graphics / intuition / ciab.resource are fake library bases with every LVO the overlay calls hooked by PC (OpenLibrary, OpenResource, Disable / Enable,
 *     AddICRVector, Open / Read / Close on the user's bcdfr, LoadRGB4, WaitTOF, BltClear, OwnBlitter / DisownBlitter, ScreenToFront).
 *   - the custom chips: register writes are latched; a write to BLTSIZE runs an ascending-mode blit at once and DMACONR reports the blitter idle. CIA-A PRA bit 6 is the
 *     left mouse button from the input script, sampled by the overlay's own tick entry.
 *   - time (as `oracle_ending`'s paula mode, game-rules 30): integer units of 1 / (E clock x vblank rate); a vertical blank lasts E units, a CIA timer period of `latch`
 *     E-clocks latch x hz units. The MED player is run for real (the song start inside the entry, its CIA-B tick entry +0xAD2, which first samples the button into the
 *     skip flag +0x24(A5) and counts down the intro timer +0x22(A5)); the timer is armed at the song start (time 0 = a vertical blank). A WaitTOF advances to the next
 *     vertical blank and runs the ticks due before it (a tick due at the blank runs first); a pass of one of the three busy-wait loops (+0x306 timer-or-skip, +0xE4 and
 *     +0xFE skip) advances to the next tick and runs it. File reads take no time.
 *
 * stdin, one case per line:  <vblankHz> [press <from> <to>]...   (left button held for ticks from..to-1, ticks numbered from 0)
 * stdout, one line per case: the wait points in order. "t<n>" = n WaitTOFs with nothing changed, "k<n>" = n busy-wait ticks with nothing changed; "T<s>.<p>" / "K<s>.<p>" = a
 * WaitTOF / busy-wait tick at which the screen (FNV-1a 32 of the 48,000-byte bitmap) or the shown palette (FNV-1a of the last LoadRGB4's 32 words) changed since the previous
 * wait point; "m1" = the song start (+0x11B6), "m5" = the stop (+0x11DE); "x<frames>.<ticks>" = the entry returned after that many vertical blanks and player ticks; "E" = 30,000 ticks passed without a return (the script gave no click).
 * Usage: oracle_intro <bcdfq> <bcdfr> < cases
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "m68k.h"

#define MEM_SIZE 0x200000
static unsigned char *mem;
static unsigned char *bcdfr; static size_t rlen, rpos;
#define H0 0x10000u
#define H1 0x20000u
#define BUF 0x100000u
#define CALLER 0x9000u
#define STACK_TOP 0x1F0000u
#define ISTACK 0x1F8000u
#define RET_SENTINEL 0x1000u
#define EXEC 0x4000u
#define DOS 0x5000u
#define GFX 0x6000u
#define INTU 0x7000u
#define RES 0x7800u
#define CHIP 0xDFF000u
#define TICK 0xAD2u
#define LOOP_TIMER 0x306u
#define LOOP_SKIP1 0xE4u
#define LOOP_SKIP2 0xFEu
#define SONG_START 0x11B6u
#define SONG_STOP 0x11DEu
#define VAR_A5 0x1ACu
static uint16_t creg[0x100];
static int btnL;

unsigned int m68k_read_memory_8(unsigned int a){
  if(a==0xBFE001) return btnL?0x00:0x40;
  if(a>=CHIP&&a<CHIP+0x200){ static unsigned vh; unsigned r=a-CHIP; if(r==6||r==7) return (vh++)&0xff; return 0; }   /* VHPOSR moves (the player's raster waits) */
  return a<MEM_SIZE?mem[a]:0; }
unsigned int m68k_read_memory_16(unsigned int a){
  if(a>=CHIP&&a<CHIP+0x200) return 0;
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
static unsigned ciaTimer[2];
void m68k_write_memory_8(unsigned int a, unsigned int v){ if(a>=0xBFD000&&a<0xBFF000){ if(a==0xBFD600||a==0xBFD400) ciaTimer[0]=v&0xff; if(a==0xBFD700||a==0xBFD500) ciaTimer[1]=v&0xff; return; } if(a>=CHIP&&a<CHIP+0x200) return; if(a<MEM_SIZE) mem[a]=v; }
void m68k_write_memory_16(unsigned int a, unsigned int v){ if(a>=CHIP&&a<CHIP+0x200){ chipw(a-CHIP,v&0xffff); return; } if(a+1<MEM_SIZE){mem[a]=v>>8;mem[a+1]=v;} }
void m68k_write_memory_32(unsigned int a, unsigned int v){ if(a>=CHIP&&a<CHIP+0x200){ unsigned r=a-CHIP; chipw(r,v>>16); chipw(r+2,v&0xffff); return; } if(a+3<MEM_SIZE){mem[a]=v>>24;mem[a+1]=v>>16;mem[a+2]=v>>8;mem[a+3]=v;} }
void m68k_write_memory_32_pd(unsigned int a, unsigned int v){ m68k_write_memory_32(a,v); }
unsigned int m68k_int_ack_callback(int l){ (void)l; return M68K_INT_ACK_AUTOVECTOR; }
static void w16(uint32_t a, unsigned v){ mem[a]=v>>8; mem[a+1]=v; }
static void w32(uint32_t a, uint32_t v){ mem[a]=v>>24; mem[a+1]=v>>16; mem[a+2]=v>>8; mem[a+3]=v; }
static uint32_t r32(uint32_t a){ return ((uint32_t)mem[a]<<24)|(mem[a+1]<<16)|(mem[a+2]<<8)|mem[a+3]; }
static unsigned r16(uint32_t a){ return (mem[a]<<8)|mem[a+1]; }

/* ascending-mode blit of the latched registers (as oracle_ending) */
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
  unsigned aold=0, bold=0;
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
static void emit(const char *s){ size_t l=strlen(s); if(outn+l+2>outcap){ outcap=(outcap+l)*2+64; outb=realloc(outb,outcap); } memcpy(outb+outn,s,l); outn+=l; outb[outn++]=' '; }
static void flush(void){ if(runN){ char t[32]; snprintf(t,sizeof t,"%c%d",runK,runN); emit(t); runN=0; } }
static void wait_point(char k){
  uint32_t s=fnv(mem+BUF,48000), p=fnv(pal,64);
  if(s!=lastS||p!=lastP){ flush(); char t[48]; snprintf(t,sizeof t,"%c%08x.%08x",k-32,s,p); emit(t); lastS=s; lastP=p; }
  else { if(runN&&runK!=k) flush(); runK=k; runN++; }
}
static void note(const char *s){ flush(); emit(s); }
static void do_rts(void){ uint32_t sp=m68k_get_reg(NULL,M68K_REG_A7); m68k_set_reg(M68K_REG_PC,r32(sp)); m68k_set_reg(M68K_REG_A7,sp+4); }

static int load_hunks(const unsigned char *d, size_t n){
  size_t p=0; uint32_t base[2]={H0,H1}; int cur=-1;
#define L() (p+=4, ((uint32_t)d[p-4]<<24)|(d[p-3]<<16)|(d[p-2]<<8)|d[p-1])
  if(L()!=0x3f3) return -1; L(); uint32_t nh=L(); L(); L(); for(uint32_t i=0;i<nh;i++) L();
  while(p+4<=n){
    uint32_t t=L()&0x3fffffff;
    if(t==0x3e9||t==0x3ea){ uint32_t sz=L()*4; cur++; if(cur>1) return -3; memcpy(mem+base[cur],d+p,sz); p+=sz; }
    else if(t==0x3eb){ L(); cur++; }
    else if(t==0x3ec){ for(;;){ uint32_t c=L(); if(!c) break; uint32_t h=L(); for(uint32_t i=0;i<c;i++){ uint32_t o=L(); uint32_t a=base[cur]+o; w32(a,r32(a)+base[h]); } } }
    else if(t==0x3f2){}
    else return -2;
  }
  return 0;
}

/* time */
static uint64_t T, nextTick; static unsigned hz, tickN, frameN, armed;
static int nPress; static unsigned pFrom[256], pTo[256];
static unsigned latchNow(void){ return ciaTimer[0]|(ciaTimer[1]<<8); }
static int hook(uint32_t pc, int *fail);
/* the tick entry as the CIA-B interrupt runs it (registers saved around it) */
static void run_tick(void){
  unsigned L=latchNow(); T=nextTick;
  btnL=0; for(int i=0;i<nPress;i++) if(tickN>=pFrom[i]&&tickN<pTo[i]) btnL=1;
  tickN++;
  unsigned regs[16]; for(int i=0;i<16;i++) regs[i]=m68k_get_reg(NULL,(m68k_register_t)(M68K_REG_D0+i));
  unsigned pc0=m68k_get_reg(NULL,M68K_REG_PC), sr=m68k_get_reg(NULL,M68K_REG_SR);
  uint32_t sp=ISTACK-4; w32(sp,RET_SENTINEL); m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_A1,0); m68k_set_reg(M68K_REG_PC,H0+TICK);
  for(long g=0;;g++){
    uint32_t pc=m68k_get_reg(NULL,M68K_REG_PC);
    if(pc==RET_SENTINEL) break;
    int fail=0; if(pc<0x8000&&pc>=0x3000){ if(hook(pc,&fail)||fail){ fprintf(stderr,"tick: lvo at %x\n",pc); exit(1); } continue; }
    m68k_execute(1);
    if(g>2000000){ fprintf(stderr,"tick runaway at %x\n",pc); exit(1); }
  }
  for(int i=0;i<16;i++) m68k_set_reg((m68k_register_t)(M68K_REG_D0+i),regs[i]);
  m68k_set_reg(M68K_REG_PC,pc0); m68k_set_reg(M68K_REG_SR,sr);
  nextTick=T+(uint64_t)L*hz;
}
static uint64_t E(void){ return hz==50?709379u:715909u; }
static void wait_tof(void){
  uint64_t v=(T/E()+1)*E();
  while(armed&&nextTick<=v) run_tick();
  T=v; frameN++;
}

/* the library calls; returns 1 when pc was a library entry (handled, RTS done) */
static int hook(uint32_t pc, int *fail){
  uint32_t base= pc>=RES-0x400&&pc<RES?RES: pc>=INTU-0x400&&pc<INTU?INTU: pc>=GFX-0x400&&pc<GFX?GFX: pc>=DOS-0x400&&pc<DOS?DOS: pc>=EXEC-0x400&&pc<EXEC?EXEC:0;
  int lvo=(int)pc-(int)base; unsigned d0=0;
  if(base==EXEC){
    if(lvo==-498) d0=RES;
    else if(lvo==-552){ char *nm=(char*)mem+m68k_get_reg(NULL,M68K_REG_A1); d0= strstr(nm,"dos")?DOS: strstr(nm,"graphics")?GFX: strstr(nm,"intuition")?INTU:0; }
    else if(lvo==-120||lvo==-126){}
    else { fprintf(stderr,"exec lvo %d\n",lvo); *fail=1; }
  }
  else if(base==DOS){
    if(lvo==-30) d0=1; else if(lvo==-36){}
    else if(lvo==-42){ uint32_t b=m68k_get_reg(NULL,M68K_REG_D2), l=m68k_get_reg(NULL,M68K_REG_D3); if(rpos+l>rlen) l=rlen-rpos; memcpy(mem+b,bcdfr+rpos,l); rpos+=l; d0=l; }
    else { fprintf(stderr,"dos lvo %d\n",lvo); *fail=1; }
  }
  else if(base==GFX){
    if(lvo==-270){ wait_point('t'); wait_tof(); }
    else if(lvo==-192){ uint32_t a1=m68k_get_reg(NULL,M68K_REG_A1); unsigned n=m68k_get_reg(NULL,M68K_REG_D0)&0xffff; if(n>32) n=32; memcpy(pal,mem+a1,n*2); }
    else if(lvo==-300){ uint32_t a1=m68k_get_reg(NULL,M68K_REG_A1), n=m68k_get_reg(NULL,M68K_REG_D0); if(a1+n<=MEM_SIZE) memset(mem+a1,0,n); }
    else if(lvo==-456||lvo==-462){}
    else { fprintf(stderr,"gfx lvo %d\n",lvo); *fail=1; }
  }
  else if(base==RES){ d0=0; }   /* AddICRVector succeeds, RemICRVector */
  else if(base==INTU){ if(lvo!=-252){ fprintf(stderr,"intuition lvo %d\n",lvo); *fail=1; } }
  else { fprintf(stderr,"bad pc %x\n",pc); *fail=1; return 1; }
  m68k_set_reg(M68K_REG_D0,d0); do_rts(); return 1;
}

int main(int argc,char**argv){
  if(argc<3){ fprintf(stderr,"usage: oracle_intro bcdfq bcdfr < cases\n"); return 2; }
  mem=calloc(1,MEM_SIZE);
  FILE*f=fopen(argv[1],"rb"); if(!f){perror("bcdfq");return 1;} unsigned char *u=malloc(1<<20); size_t ul=fread(u,1,1<<20,f); fclose(f);
  f=fopen(argv[2],"rb"); if(!f){perror("bcdfr");return 1;} bcdfr=malloc(1<<20); rlen=fread(bcdfr,1,1<<20,f); fclose(f);
  if(load_hunks(u,ul)){ fprintf(stderr,"bad hunk file\n"); return 1; }
  if(r16(H0+TICK)!=0x48E7||r16(H0+LOOP_TIMER)!=0x4A6D||r16(H0+LOOP_SKIP1)!=0x4A6D||r16(H0+LOOP_SKIP2)!=0x4A6D){ fprintf(stderr,"not the bcdfq this oracle knows\n"); return 1; }
  m68k_init(); m68k_set_cpu_type(M68K_CPU_TYPE_68000);
  w32(4,EXEC); w16(RET_SENTINEL,0x4E71);
  w32(CALLER+20,BUF); w32(CALLER+72,0x9100); w32(CALLER+76,0x9200); w32(CALLER+84,0x9300);
  unsigned char *snap=malloc(MEM_SIZE); memcpy(snap,mem,MEM_SIZE);
  char line[8192];
  while(fgets(line,sizeof line,stdin)){
    memcpy(mem,snap,MEM_SIZE); memset(creg,0,sizeof creg); memset(pal,0,sizeof pal); ciaTimer[0]=ciaTimer[1]=0;
    rpos=0; nPress=0; outn=0; runN=0; lastS=lastP=0; T=0; nextTick=0; tickN=0; frameN=0; armed=0; btnL=0;
    char *sv=NULL; char *t=strtok_r(line," \t\r\n",&sv); if(!t) continue;
    hz=(unsigned)strtol(t,NULL,0); mem[EXEC+530]=hz;
    while((t=strtok_r(NULL," \t\r\n",&sv))){ if(!strcmp(t,"press")&&nPress<256){ pFrom[nPress]=atoi(strtok_r(NULL," \t",&sv)); pTo[nPress]=atoi(strtok_r(NULL," \t\r\n",&sv)); nPress++; } }
    m68k_pulse_reset();
    uint32_t sp=STACK_TOP-4; w32(sp,RET_SENTINEL);
    m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_A0,CALLER); m68k_set_reg(M68K_REG_PC,H0); m68k_set_reg(M68K_REG_SR,0x2000);
    long steps=0; int fail=0; int inStart=0;
    for(;;){
      uint32_t pc=m68k_get_reg(NULL,M68K_REG_PC);
      if(pc==RET_SENTINEL){ flush(); char e[48]; snprintf(e,sizeof e,"x%u.%u",frameN,tickN); emit(e); break; }
      if(tickN>30000){ flush(); emit("E"); break; }   /* the script ran out (no click where the intro waits for one) */
      if(pc<0x8000 && pc>=0x3000){ hook(pc,&fail); if(fail) break; continue; }
      if(pc>=H0&&pc<H0+0x14A4){
        uint32_t o=pc-H0, A5=H0+VAR_A5;
        if(o==SONG_START&&!inStart){ note("m1"); inStart=1; }
        if(o==SONG_STOP) note("m5");
        if(inStart&&o==0x7C){ /* back in the entry after the start routine (the instruction after its BSR): the timer runs from here, time 0 */ inStart=0; armed=1; T=0; nextTick=(uint64_t)latchNow()*hz; }
        if(armed&&o==LOOP_TIMER&&r16(A5+34)&&!r16(A5+36)){ wait_point('k'); run_tick(); }
        else if(armed&&(o==LOOP_SKIP1||o==LOOP_SKIP2)&&!r16(A5+36)){ wait_point('k'); run_tick(); }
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
