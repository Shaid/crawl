/*
 * Black Crypt (Amiga) menu-screen oracle: runs the BlackCrypt main executable's OWN menu routines (the menu screen of the main task: LAB_005F = show menu n and wait for a
 * choice, LAB_008A = the text page of message 10) in a musashi CPU core, with a minimal machine around it:
 *
 *   - the hunk file is loaded and relocated (HUNK_CODE / HUNK_DATA / HUNK_BSS / HUNK_RELOC32) at 0x10000 / 0x20000 / 0x30000; A4 = data hunk + 0x7FFE (SAS/C small data).
 *   - the globals the routines read are set as BlackCrypt's start-up leaves them: the 48,000-byte bitmap (-32654(A4)) at BUF, the graphics / exec bases (-32508, -32576),
 *     the window (-32598) whose +86 is its IDCMP port, the current BCMain message (-32556: word +22, text pointer +24) and the configuration byte -32580 (Configuration.Dat
 *     byte 6). LAB_00D7(bitmap, view port, graphics base) is run first, as start-up does.
 *   - exec / graphics are fake library bases with every LVO the routines call hooked: Wait (-318) hands over the next batch of the case's IntuiMessages, GetMsg (-372) pops
 *     them, ReplyMsg (-378); BltClear (-300) clears for real, WaitTOF (-270) is a wait point, LoadRGB4 (-192) latches the 32 shown colours.
 *
 * stdin, one case per line: one or more calls separated by ';' (run in order on the same machine, so the fade's working palette carries over):
 *     menu <n> <cfg> [B x:y:code ...]...         LAB_005F(n), configuration byte cfg; each "B" starts the next batch Wait() delivers (class 8 MOUSEBUTTONS, code, MouseX, MouseY)
 *     page <flag> <ptr0|1> [L<hex line>]... [B ...]...   LAB_008A: message word +22 = flag, text lines (NUL-ended, then an empty one) at +24; ptr1 = pass them as the argument instead
 *     config <cfg hex16> <file hex16|-> <open 0|1> [B ...]...   LAB_007C (the configuration menu, game-rules 31) with the 8 configuration bytes A4-32586..-32579 (Configuration.Dat);
 *                                                  dos.library hooked: Open (-30) succeeds when <open> is 1, Read (-42) gives <file>'s bytes, Write (-48) is logged, Close (-36).
 *                                                  A message token "k:<code>" is class 0x400 RAWKEY (code | 0x80 = key up) instead of a mouse button.
 * stdout, one line per case: "t<n>" = n WaitTOFs with nothing changed, "T<s>.<p>" = a WaitTOF at which the screen (FNV-1a 32 of the 48,000-byte bitmap) or the shown palette
 * (FNV-1a of the last LoadRGB4's 32 words) changed, "W<k>" = Wait() took batch k, "x<d0>.<s>" = LAB_005F returned d0 with the screen hash s after it (LAB_008A: "x.<s>"), "E" = the batches ran out (the call never returned).
 * LAB_007C: "o<0|1>" = an Open, "r" = a Read, "w<hex16>" = a Write of those 8 bytes, "x.<cfg hex16>.<s>" = returned with those configuration bytes.
 * Usage: oracle_menu <BlackCrypt> <LAB_00D7 off> <LAB_005F off> <LAB_008A off> [<LAB_007C off>] < cases   (offsets in the code hunk, found by make_vectors_menu.py)
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "m68k.h"

#define MEM_SIZE 0x200000
static unsigned char *mem;
#define H0 0x10000u
#define H1 0x20000u
#define H2 0x30000u
#define A4V (H1 + 0x7FFEu)
#define BUF 0x100000u
#define TEXT 0x0A000u
#define MSG 0x09000u
#define WIN 0x09100u
#define PORT 0x09200u
#define IMSG 0x09400u
#define STACK_TOP 0x1F0000u
#define RET_SENTINEL 0x1000u
#define EXEC 0x4000u
#define GFX 0x6000u
#define DOS 0x5000u
#define VP 0x8000u

unsigned int m68k_read_memory_8(unsigned int a){ return a<MEM_SIZE?mem[a]:0; }
unsigned int m68k_read_memory_16(unsigned int a){ return a+1<MEM_SIZE?(mem[a]<<8)|mem[a+1]:0; }
unsigned int m68k_read_memory_32(unsigned int a){ return (m68k_read_memory_16(a)<<16)|m68k_read_memory_16(a+2); }
unsigned int m68k_read_immediate_16(unsigned int a){ return m68k_read_memory_16(a); }
unsigned int m68k_read_immediate_32(unsigned int a){ return m68k_read_memory_32(a); }
unsigned int m68k_read_pcrelative_8(unsigned int a){ return m68k_read_memory_8(a); }
unsigned int m68k_read_pcrelative_16(unsigned int a){ return m68k_read_memory_16(a); }
unsigned int m68k_read_pcrelative_32(unsigned int a){ return m68k_read_memory_32(a); }
unsigned int m68k_read_disassembler_8(unsigned int a){ return m68k_read_memory_8(a); }
unsigned int m68k_read_disassembler_16(unsigned int a){ return m68k_read_memory_16(a); }
unsigned int m68k_read_disassembler_32(unsigned int a){ return m68k_read_memory_32(a); }
void m68k_write_memory_8(unsigned int a, unsigned int v){ if(a<MEM_SIZE) mem[a]=v; }
void m68k_write_memory_16(unsigned int a, unsigned int v){ if(a+1<MEM_SIZE){mem[a]=v>>8;mem[a+1]=v;} }
void m68k_write_memory_32(unsigned int a, unsigned int v){ if(a+3<MEM_SIZE){mem[a]=v>>24;mem[a+1]=v>>16;mem[a+2]=v>>8;mem[a+3]=v;} }
void m68k_write_memory_32_pd(unsigned int a, unsigned int v){ m68k_write_memory_32(a,v); }
static void w16(uint32_t a, unsigned v){ mem[a]=v>>8; mem[a+1]=v; }
static void w32(uint32_t a, uint32_t v){ mem[a]=v>>24; mem[a+1]=v>>16; mem[a+2]=v>>8; mem[a+3]=v; }
static uint32_t r32(uint32_t a){ return ((uint32_t)mem[a]<<24)|(mem[a+1]<<16)|(mem[a+2]<<8)|mem[a+3]; }

static uint32_t fnv(const unsigned char *p, size_t n){ uint32_t h=2166136261u; for(size_t i=0;i<n;i++){ h^=p[i]; h*=16777619u; } return h; }
static unsigned char pal[64];
static uint32_t lastS, lastP; static int runN=0;
static char *outb; static size_t outn, outcap;
static void emit(const char *s){ size_t l=strlen(s); if(outn+l+2>outcap){ outcap=(outcap+l)*2+64; outb=realloc(outb,outcap); } memcpy(outb+outn,s,l); outn+=l; outb[outn++]=' '; }
static void flush(void){ if(runN){ char t[32]; snprintf(t,sizeof t,"t%d",runN); emit(t); runN=0; } }
static void wait_point(void){
  uint32_t s=fnv(mem+BUF,48000), p=fnv(pal,64);
  if(s!=lastS||p!=lastP){ flush(); char t[48]; snprintf(t,sizeof t,"T%08x.%08x",s,p); emit(t); lastS=s; lastP=p; }
  else runN++;
}
static void do_rts(void){ uint32_t sp=m68k_get_reg(NULL,M68K_REG_A7); m68k_set_reg(M68K_REG_PC,r32(sp)); m68k_set_reg(M68K_REG_A7,sp+4); }

static int load_hunks(const unsigned char *d, size_t n){
  size_t p=0; uint32_t base[3]={H0,H1,H2}; int cur=-1;
#define L() (p+=4, ((uint32_t)d[p-4]<<24)|(d[p-3]<<16)|(d[p-2]<<8)|d[p-1])
  if(L()!=0x3f3) return -1; L(); uint32_t nh=L(); L(); L(); for(uint32_t i=0;i<nh;i++) L();
  while(p+4<=n){
    uint32_t t=L()&0x3fffffff;
    if(t==0x3e9||t==0x3ea){ uint32_t sz=L()*4; cur++; if(cur>2) return -3; memcpy(mem+base[cur],d+p,sz); p+=sz; }
    else if(t==0x3eb){ L(); cur++; }
    else if(t==0x3ec){ for(;;){ uint32_t c=L(); if(!c) break; uint32_t h=L(); for(uint32_t i=0;i<c;i++){ uint32_t o=L(); uint32_t a=base[cur]+o; w32(a,r32(a)+base[h]); } } }
    else if(t==0x3f2){}
    else return -2;
  }
  return 0;
}

/* the case's IntuiMessage batches */
#define MAXM 256
static int nB, bStart[MAXM+1], nM, mX[MAXM], mY[MAXM], mCode[MAXM], mClass[MAXM];
static int cfgOpen; static unsigned char cfgFile[8]; static int cfgHasFile;
static int curB, qHead, qEnd;   /* the batch Wait() handed over: messages qHead..qEnd-1 */

/* run the routine at pc with the stack args already pushed (ret sentinel on top); returns 0 = returned, 1 = batches ran out, -1 = failure */
static int run(uint32_t pc){
  m68k_set_reg(M68K_REG_PC,pc); m68k_set_reg(M68K_REG_A4,A4V); m68k_set_reg(M68K_REG_SR,0x2000);
  long steps=0;
  for(;;){
    pc=m68k_get_reg(NULL,M68K_REG_PC);
    if(pc==RET_SENTINEL) return 0;
    if(pc<0x8000 && pc>=0x3000){
      uint32_t base= pc>=GFX-0x400&&pc<GFX?GFX: pc>=DOS-0x400&&pc<DOS?DOS: pc>=EXEC-0x400&&pc<EXEC?EXEC:0;
      int lvo=(int)pc-(int)base; unsigned d0=0;
      if(base==EXEC){
        if(lvo==-318){ if(qHead<qEnd){ d0=1; } else { if(curB>=nB){ flush(); emit("E"); return 1; } char e[16]; snprintf(e,sizeof e,"W%d",curB); flush(); emit(e); qHead=bStart[curB]; qEnd=bStart[curB+1]; curB++; d0=1; } }
        else if(lvo==-372){ if(qHead<qEnd){ int i=qHead++; uint32_t m=IMSG+64*(i%64); memset(mem+m,0,64); w32(m+20,mClass[i]); w16(m+24,mCode[i]); w16(m+32,mX[i]); w16(m+34,mY[i]); d0=m; } else d0=0; }
        else if(lvo==-378){}
        else { fprintf(stderr,"exec lvo %d\n",lvo); return -1; }
      } else if(base==GFX){
        if(lvo==-270) wait_point();
        else if(lvo==-192){ uint32_t a1=m68k_get_reg(NULL,M68K_REG_A1); unsigned n=m68k_get_reg(NULL,M68K_REG_D0)&0xffff; if(n>32) n=32; memcpy(pal,mem+a1,n*2); }
        else if(lvo==-300){ uint32_t a1=m68k_get_reg(NULL,M68K_REG_A1), n=m68k_get_reg(NULL,M68K_REG_D0); if(a1+n<=MEM_SIZE) memset(mem+a1,0,n); }
        else { fprintf(stderr,"gfx lvo %d\n",lvo); return -1; }
      } else if(base==DOS){
        if(lvo==-30){ flush(); emit(cfgOpen?"o1":"o0"); d0=cfgOpen?1:0; }
        else if(lvo==-42){ uint32_t b=m68k_get_reg(NULL,M68K_REG_D2), l=m68k_get_reg(NULL,M68K_REG_D3); flush(); emit("r"); if(l>8) l=8; if(cfgHasFile) memcpy(mem+b,cfgFile,l); else l=0; d0=l; }
        else if(lvo==-48){ uint32_t b=m68k_get_reg(NULL,M68K_REG_D2), l=m68k_get_reg(NULL,M68K_REG_D3); char e[40]; int k=0; e[k++]='w'; for(uint32_t j=0;j<l&&j<8;j++) k+=snprintf(e+k,sizeof e-k,"%02x",mem[b+j]); flush(); emit(e); d0=l; }
        else if(lvo==-36){}
        else { fprintf(stderr,"dos lvo %d\n",lvo); return -1; }
      } else { fprintf(stderr,"bad pc %x\n",pc); return -1; }
      m68k_set_reg(M68K_REG_D0,d0); do_rts(); continue;
    }
    if(pc<H0||pc>=H0+0x4000){ fprintf(stderr,"pc out of code %x\n",pc); return -1; }
    m68k_execute(1);
    if(++steps>50000000L){ fprintf(stderr,"runaway at %x\n",pc); return -1; }
  }
}

int main(int argc,char**argv){
  if(argc<5){ fprintf(stderr,"usage: oracle_menu BlackCrypt off00D7 off005F off008A [off007C] < cases\n"); return 2; }
  mem=calloc(1,MEM_SIZE);
  FILE*f=fopen(argv[1],"rb"); if(!f){perror("BlackCrypt");return 1;} unsigned char *u=malloc(1<<20); size_t ul=fread(u,1,1<<20,f); fclose(f);
  uint32_t o00D7=strtoul(argv[2],0,0), o005F=strtoul(argv[3],0,0), o008A=strtoul(argv[4],0,0), o007C=argc>5?strtoul(argv[5],0,0):0;
  if(load_hunks(u,ul)){ fprintf(stderr,"bad hunk file\n"); return 1; }
  m68k_init(); m68k_set_cpu_type(M68K_CPU_TYPE_68000);
  w32(4,EXEC); w16(RET_SENTINEL,0x4E71);
  /* the globals (A4-relative, signed 16-bit offsets) */
  w32(A4V-32654,BUF); w32(A4V-32508,GFX); w32(A4V-32646,GFX); w32(A4V-32576,EXEC); w32(A4V-32598,WIN); w32(A4V-32556,MSG); w32(A4V-32590,VP); w32(A4V-32572,DOS);
  w32(WIN+86,PORT); mem[PORT+15]=5;
  /* start-up: LAB_00D7(D0 = bitmap, D1 = view port, D2 = graphics base) */
  m68k_pulse_reset();
  { uint32_t sp=STACK_TOP-4; w32(sp,RET_SENTINEL); m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_D0,BUF); m68k_set_reg(M68K_REG_D1,VP); m68k_set_reg(M68K_REG_D2,GFX);
    if(run(H0+o00D7)){ fprintf(stderr,"LAB_00D7 failed\n"); return 1; } }
  unsigned char *snap=malloc(MEM_SIZE); memcpy(snap,mem,MEM_SIZE);
  static char line[1<<16];
  while(fgets(line,sizeof line,stdin)){
    memcpy(mem,snap,MEM_SIZE); memset(pal,0,sizeof pal); outn=0; runN=0; lastS=lastP=0;
    char *sv1=NULL;
    for(char *call=strtok_r(line,";\r\n",&sv1); call; call=strtok_r(NULL,";\r\n",&sv1)){
      char *sv=NULL; char *t=strtok_r(call," \t",&sv); if(!t) continue;
      int isMenu=!strcmp(t,"menu"), isCfg=!strcmp(t,"config"); int a=0, b=0; unsigned char cfg0[8]={0};
      if(isCfg){ char *h=strtok_r(NULL," \t",&sv); for(int j=0;j<8;j++){ unsigned v; sscanf(h+2*j,"%2x",&v); cfg0[j]=v; }
        char *fh=strtok_r(NULL," \t",&sv); cfgHasFile= fh[0]!='-'; if(cfgHasFile) for(int j=0;j<8;j++){ unsigned v; sscanf(fh+2*j,"%2x",&v); cfgFile[j]=v; }
        cfgOpen=atoi(strtok_r(NULL," \t",&sv)); if(!o007C){ fprintf(stderr,"no LAB_007C offset\n"); return 1; } }
      else { a=atoi(strtok_r(NULL," \t",&sv)); b=atoi(strtok_r(NULL," \t",&sv)); }
      nB=0; nM=0; curB=0; qHead=qEnd=0; uint32_t tp=TEXT;
      while((t=strtok_r(NULL," \t",&sv))){
        if(t[0]=='B'){ if(nB<MAXM) bStart[nB++]=nM; }
        else if(t[0]=='L'){ size_t l=strlen(t+1)/2; for(size_t i=0;i<l;i++){ unsigned v; sscanf(t+1+2*i,"%2x",&v); mem[tp++]=v; } mem[tp++]=0; }
        else if(nB&&nM<MAXM&&t[0]=='k'){ mX[nM]=mY[nM]=0; sscanf(t+2,"%i",&mCode[nM]); mClass[nM]=0x400; nM++; }
        else if(nB&&nM<MAXM){ sscanf(t,"%d:%d:%i",&mX[nM],&mY[nM],&mCode[nM]); mClass[nM]=8; nM++; }
      }
      bStart[nB]=nM; mem[tp++]=0;
      uint32_t sp=STACK_TOP-16;
      if(isCfg) memcpy(mem+A4V-32586,cfg0,8);
      else if(isMenu){ mem[A4V-32580]=b; w16(sp+4,a); }
      else { w16(MSG+22,a); w32(MSG+24,b?0:TEXT); w32(sp+4,b?TEXT:0); }
      w32(sp,RET_SENTINEL); m68k_set_reg(M68K_REG_A7,sp);
      int r=run(H0+(isCfg?o007C:isMenu?o005F:o008A));
      if(r<0) return 1;
      if(r==1) break;
      flush(); char e[64];
      if(isCfg){ int k=snprintf(e,sizeof e,"x."); for(int j=0;j<8;j++) k+=snprintf(e+k,sizeof e-k,"%02x",mem[A4V-32586+j]); snprintf(e+k,sizeof e-k,".%08x",fnv(mem+BUF,48000)); }
      else if(isMenu) snprintf(e,sizeof e,"x%u.%08x",m68k_get_reg(NULL,M68K_REG_D0)&0xffff,fnv(mem+BUF,48000)); else snprintf(e,sizeof e,"x.%08x",fnv(mem+BUF,48000)); emit(e);
    }
    flush();
    if(!outb){ outb=malloc(16); outcap=16; }
    outb[outn?outn-1:0]=0; printf("%s\n",outn?outb:"");
    fflush(stdout);
  }
  return 0;
}
