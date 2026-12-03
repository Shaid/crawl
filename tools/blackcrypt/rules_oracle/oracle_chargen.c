/*
 * Black Crypt (Amiga) character-creation oracle: runs the bcdfp overlay's OWN creation screen routines (LAB_0068 the screen, LAB_0059 the event loop and everything it
 * calls: the portrait picker, the character panels and their stat arrows, the name entry, the blits) in a musashi CPU core, with a minimal machine around it:
 *
 *   - the hunk file is loaded and relocated (HUNK_CODE / HUNK_DATA+BSS / HUNK_BSS) at 0x10000 / 0x20000 / 0x30000; A4 = data hunk + 0x7FFE (SAS/C small data).
 *   - the global A5 frame (LAB_010B) is set as LAB_00A1 / LAB_00AB / LAB_0106 leave it: 0(A5) = the user's bcdfo, 12(A5) / 16(A5) the text printer's colour and mask
 *     scratch, 40(A5) / 64(A5) the plane tables of the two 48,000-byte screens (6 planes of 8,000 bytes, sequential), 988(A5) = the drawn table (64), 992(A5) = the shown
 *     one (40), 996 = 0, 1104(A5) = the custom chips. The frame's other fields are only read by the vertical blank (not run).
 *   - the custom chips: register writes are latched; a write to BLTSIZE runs an ascending-mode blit at once (width 0 = 64 words, height 0 = 1024 rows, as the hardware);
 *     DMACONR reads 0 (the blitter idle).
 *   - hooked by PC (each one returns at once): the input library's GetEvent LAB_00EA (hands over the case's next event: code, data, x, y; byte 202(A5) = its qualifier),
 *     the double-buffer swap LAB_0107 (done here as the vertical blank completes it: the shown and drawn tables trade places, a wait point), the fade LAB_0131, the copper
 *     effect calls LAB_00CD (on / off) / LAB_00CC (band = character) / LAB_00D1 (flash), and the library set-up calls LAB_00E8 / LAB_00E6 / LAB_00F7 / LAB_00F9 /
 *     LAB_00F6 / LAB_00F3.
 *   The run is bcdfp's main routine between LAB_00B7 and LAB_00B8: LAB_0068, LAB_0131(1), LAB_00CD(1), LAB_00CC(0), LAB_0107, LAB_0059, LAB_00CD(0), LAB_0131(0).
 *
 * stdin, one case per line: events "<code>:<data>:<x>:<y>:<qual>" (decimal; code 2 = a left press in region <data>, 8 = a key press with Amiga raw code <data>, any other code
 * is passed as it is).
 * stdout, one line per case: "S<s>" = a swap (FNV-1a 32 of the 48,000 bytes now shown), "w" = GetEvent called, "F<n>" / "C<n>" / "B<n>" / "L<n>" = LAB_0131 / LAB_00CD /
 * LAB_00CC / LAB_00D1 with D0 = n, "E" = the events ran out (the loop never returned); at the return "X<shown>.<drawn>" and the four templates (38 bytes each at A4-32440):
 * "P<name fnv>.<12 words: stats, pool, minimums, portrait>".
 * Usage: oracle_chargen <bcdfp> <bcdfo> < cases. The routine offsets are checked against the code (the bcdfp this oracle knows) and the run refuses another.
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
#define A5F 0x40000u
#define BCDFO 0x50000u
#define SCR_C 0x60000u
#define SCR_M 0x60800u
#define SCR0 0x100000u
#define SCR1 (SCR0 + 48000u)
#define STACK_TOP 0x1F0000u
#define RET_SENTINEL 0x1000u
#define CHIP 0xDFF000u
/* routine offsets in the code hunk */
#define O_0068 0x14DAu
#define O_0059 0x139Au
#define O_0107 0x3572u
#define O_0131 0x3F36u
#define O_00CD 0x2680u
#define O_00CC 0x2676u
#define O_00D1 0x26C4u
#define O_00EA 0x3200u
#define O_00E8 0x308Cu
#define O_00E6 0x3052u
#define O_00F7 0x3322u
#define O_00F9 0x33E2u
#define O_00F6 0x330Cu
#define O_00F3 0x32C8u
#define O_010B 0x35CEu
static uint16_t creg[0x100];

static unsigned r16(uint32_t a){ return (mem[a]<<8)|mem[a+1]; }
unsigned int m68k_read_memory_8(unsigned int a){ if(a>=CHIP&&a<CHIP+0x200) return 0; return a<MEM_SIZE?mem[a]:0; }
unsigned int m68k_read_memory_16(unsigned int a){ if(a>=CHIP&&a<CHIP+0x200) return 0; return a+1<MEM_SIZE?(mem[a]<<8)|mem[a+1]:0; }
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
void m68k_write_memory_8(unsigned int a, unsigned int v){ if(a>=0xBFD000&&a<0xBFF000) return; if(a>=CHIP&&a<CHIP+0x200) return; if(a<MEM_SIZE) mem[a]=v; }
void m68k_write_memory_16(unsigned int a, unsigned int v){ if(a>=CHIP&&a<CHIP+0x200){ chipw(a-CHIP,v&0xffff); return; } if(a+1<MEM_SIZE){mem[a]=v>>8;mem[a+1]=v;} }
void m68k_write_memory_32(unsigned int a, unsigned int v){ if(a>=CHIP&&a<CHIP+0x200){ unsigned r=a-CHIP; chipw(r,v>>16); chipw(r+2,v&0xffff); return; } if(a+3<MEM_SIZE){mem[a]=v>>24;mem[a+1]=v>>16;mem[a+2]=v>>8;mem[a+3]=v;} }
void m68k_write_memory_32_pd(unsigned int a, unsigned int v){ m68k_write_memory_32(a,v); }
static void w16(uint32_t a, unsigned v){ mem[a]=v>>8; mem[a+1]=v; }
static void w32(uint32_t a, uint32_t v){ mem[a]=v>>24; mem[a+1]=v>>16; mem[a+2]=v>>8; mem[a+3]=v; }
static uint32_t r32(uint32_t a){ return ((uint32_t)mem[a]<<24)|(mem[a+1]<<16)|(mem[a+2]<<8)|mem[a+3]; }

/* ascending-mode blit of the latched registers (as oracle_intro / oracle_ending) */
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
      if(useD&&dp+1<MEM_SIZE){ w16(dp,d&0xffff); } dp+=2;
    }
    if(useA) ap+=am; if(useB) bp+=bm; if(useC) cp+=cm; dp+=dm;
  }
}

static uint32_t fnv(const unsigned char *p, size_t n){ uint32_t h=2166136261u; for(size_t i=0;i<n;i++){ h^=p[i]; h*=16777619u; } return h; }
static char *outb; static size_t outn, outcap;
static void emit(const char *s){ size_t l=strlen(s); if(outn+l+2>outcap){ outcap=(outcap+l)*2+64; outb=realloc(outb,outcap); } memcpy(outb+outn,s,l); outn+=l; outb[outn++]=' '; }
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

/* the case's events */
#define MAXE 4096
static int nE, curE, eCode[MAXE], eData[MAXE], eX[MAXE], eY[MAXE], eQ[MAXE];
static uint32_t shownTable(void){ return r32(A5F+992); }
static uint32_t drawnTable(void){ return r32(A5F+988); }
static uint32_t screenOf(uint32_t table){ return r32(table); }   /* the first plane: the 6 planes are contiguous */

/* hooks: 1 = handled (RTS done), -1 = the events ran out */
static int hook(uint32_t o){
  char t[48]; unsigned d0=m68k_get_reg(NULL,M68K_REG_D0)&0xffff;
  switch(o){
    case O_0107: {
      uint32_t A5=A5F; uint32_t src=r32(A5+988); for(int i=0;i<6;i++) w32(A5+998+4*i, r32(src+4*i));
      mem[A5+997]=0; mem[A5+996]^=1;
      if(mem[A5+996]){ w32(A5+992,A5+64); w32(A5+988,A5+40); } else { w32(A5+992,A5+40); w32(A5+988,A5+64); }
      snprintf(t,sizeof t,"S%08x",fnv(mem+screenOf(shownTable()),48000)); emit(t);
      break; }
    case O_0131: snprintf(t,sizeof t,"F%u",d0&0xff); emit(t); break;
    case O_00CD: snprintf(t,sizeof t,"C%u",d0); emit(t); break;
    case O_00CC: snprintf(t,sizeof t,"B%u",d0); emit(t); break;
    case O_00D1: snprintf(t,sizeof t,"L%u",d0); emit(t); break;
    case O_00EA: {
      emit("w");
      if(curE>=nE) return -1;
      uint32_t a0=m68k_get_reg(NULL,M68K_REG_A0); int i=curE++;
      w16(a0,eCode[i]); w16(a0+2,eData[i]); w16(a0+4,eX[i]); w16(a0+6,eY[i]); mem[A5F+202]=eQ[i];
      break; }
    case O_00E8: case O_00E6: case O_00F7: case O_00F9: case O_00F6: case O_00F3: break;
    default: return 0;
  }
  do_rts(); return 1;
}

/* run the routine at code offset `o` with D0 = d0; 0 = returned, 1 = the events ran out, -1 = failure */
static int call(uint32_t o, unsigned d0){
  uint32_t sp=m68k_get_reg(NULL,M68K_REG_A7)-4; w32(sp,RET_SENTINEL); m68k_set_reg(M68K_REG_A7,sp);
  m68k_set_reg(M68K_REG_PC,H0+o); m68k_set_reg(M68K_REG_A4,A4V); m68k_set_reg(M68K_REG_D0,d0);
  long steps=0;
  for(;;){
    uint32_t pc=m68k_get_reg(NULL,M68K_REG_PC);
    if(pc==RET_SENTINEL) return 0;
    if(pc>=H0&&pc<H0+0x5610){ int h=hook(pc-H0); if(h<0) return 1; if(h) continue; }
    else { fprintf(stderr,"pc out of the code %x\n",pc); return -1; }
    m68k_execute(1);
    if(++steps>200000000L){ fprintf(stderr,"runaway at %x\n",pc); return -1; }
  }
}

int main(int argc,char**argv){
  if(argc<3){ fprintf(stderr,"usage: oracle_chargen bcdfp bcdfo < cases\n"); return 2; }
  mem=calloc(1,MEM_SIZE);
  FILE*f=fopen(argv[1],"rb"); if(!f){perror("bcdfp");return 1;} unsigned char *u=malloc(1<<20); size_t ul=fread(u,1,1<<20,f); fclose(f);
  if(load_hunks(u,ul)){ fprintf(stderr,"bad hunk file\n"); return 1; }
  f=fopen(argv[2],"rb"); if(!f){perror("bcdfo");return 1;} size_t ol=fread(mem+BCDFO,1,0x10000,f); fclose(f);
  if(ol!=63010){ fprintf(stderr,"bcdfo size %zu\n",ol); return 1; }
  /* the routines this oracle hooks or calls start where it expects (LINK / MOVEM / MOVE.L A5 / MOVEA.L LAB_010B) */
  if(r16(H0+O_0068)!=0x4E55||r16(H0+O_0059)!=0x4E55||r16(H0+O_0107)!=0x2F0D||r16(H0+O_00EA)!=0x48E7||r16(H0+O_0131)!=0x3200){ fprintf(stderr,"not the bcdfp this oracle knows\n"); return 1; }
  m68k_init(); m68k_set_cpu_type(M68K_CPU_TYPE_68000);
  w16(RET_SENTINEL,0x4E71);
  /* the A5 frame */
  w32(H0+O_010B,A5F);
  w32(A5F+0,BCDFO); w32(A5F+12,SCR_C); w32(A5F+16,SCR_M);
  for(int i=0;i<6;i++){ w32(A5F+40+4*i,SCR0+8000u*i); w32(A5F+64+4*i,SCR1+8000u*i); }
  w32(A5F+992,A5F+40); w32(A5F+988,A5F+64); mem[A5F+996]=0; w32(A5F+1104,CHIP);
  unsigned char *snap=malloc(MEM_SIZE); memcpy(snap,mem,MEM_SIZE);
  static char line[1<<16];
  while(fgets(line,sizeof line,stdin)){
    memcpy(mem,snap,MEM_SIZE); memset(creg,0,sizeof creg); outn=0; nE=0; curE=0;
    char *sv=NULL; char *t=strtok_r(line," \t\r\n",&sv);
    while(t&&nE<MAXE){ if(sscanf(t,"%d:%d:%d:%d:%d",&eCode[nE],&eData[nE],&eX[nE],&eY[nE],&eQ[nE])==5) nE++; t=strtok_r(NULL," \t\r\n",&sv); }
    m68k_pulse_reset(); m68k_set_reg(M68K_REG_A7,STACK_TOP); m68k_set_reg(M68K_REG_SR,0x2700);
    int r=call(O_0068,0);
    if(!r) r=call(O_0131,1);
    if(!r) r=call(O_00CD,1);
    if(!r) r=call(O_00CC,0);
    if(!r) r=call(O_0107,0);
    if(!r) r=call(O_0059,0);
    if(!r) r=call(O_00CD,0);
    if(!r) r=call(O_0131,0);
    if(r<0) return 1;
    { const char *dp=getenv("CG_DUMP"); if(dp){ FILE *g=fopen(dp,"wb"); if(g){ fwrite(mem+screenOf(shownTable()),1,48000,g); fclose(g); } } }   /* CG_DUMP=<file>: the shown screen at the end (debugging) */
    if(r==1) emit("E");
    else {
      char e[64]; snprintf(e,sizeof e,"X%08x.%08x",fnv(mem+screenOf(shownTable()),48000),fnv(mem+screenOf(drawnTable()),48000)); emit(e);
      for(int c=0;c<4;c++){
        uint32_t tp=A4V-32440+38*c; char p[160]; int n=snprintf(p,sizeof p,"P%08x",fnv(mem+tp,14));
        for(int k=0;k<12;k++) n+=snprintf(p+n,sizeof p-n,".%u",r16(tp+14+2*k));
        emit(p);
      }
    }
    outb[outn?outn-1:0]=0; printf("%s\n",outn?outb:"");
    fflush(stdout);
  }
  return 0;
}
