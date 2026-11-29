/*
 * Black Crypt (Amiga) input-dispatcher oracle: runs the game's OWN input dispatcher (S_1 +0xD6D8) and the UI
 * handlers it descends into (screen-mode handlers, key ring, viewport-click table) in a musashi core.
 * Every call to a routine outside a small "descend" set is NOT executed: it is logged (S_1 offset + the first
 * four stack words + D0/D1) and skipped with a configurable return value in D0. The event read
 * (abs JSR to S_1 +0x1FD06, the library GetEvent) is replaced by a scripted event queue.
 *
 * Memory map as oracle_spell.c: S_1 at 0x80058, S_2 at 0xA8BF0, A4 = S_2 + 0x7FFE. S_1 offset = absolute - 0x80058.
 * (game-rules 16.2 earlier quoted the reader as +0x1FD5E, which is the absolute address minus 0x80000: the routine
 * starts at S_1 +0x1FD06; +0x1FD5E is a label inside it.)
 *
 * usage: oracle_input s1.bin s2.bin < script   one case per line:
 *   E code data x y     queue one event (code = the library event word at A4+0x1EB2, data = region id / key at +0x1EB4, x, y = +0x1EB6/+0x1EB8)
 *   a1 off v / a2 off v / a4 off v   poke byte / word / long at A4+off (off may be negative, 0x/dec)
 *   m1 addr v          poke an absolute byte (e.g. the key-config block that A4+0x1E6C points at)
 *   R off v             skipped routine at S_1 offset `off` returns D0 = v (default 0)
 *   F off               entry point (default 0xD6D8; 0 = none)
 *   L addr / P off / S off / M / A n v / D n v / m2 / m4 / Q addr n   input-library blocks: library state cell, routine run first, stop offset, main-entry register marker, register presets, absolute pokes, dump (used by the region-list vectors)
 * output: "in : <n leaf calls> | off:w0,w1,w2,w3/d0,d1 ... (w = first four stack words, d0/d1 low words at the call) | final1e88 | A4off:byte ... (changed bytes)"
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "m68k.h"

static unsigned char *mem;
#define MEM_SIZE 0x400000
#define S1_BASE 0x80058u
#define S2_BASE 0xA8BF0u
#define A4V (S2_BASE + 0x7FFEu)
#define RET_SENTINEL 0x1000u
#define STACK_TOP 0x300000u
unsigned int m68k_read_memory_8(unsigned int a){ return a<MEM_SIZE?mem[a]:0; }
unsigned int m68k_read_memory_16(unsigned int a){ return a+1<MEM_SIZE?(mem[a]<<8)|mem[a+1]:0; }
unsigned int m68k_read_memory_32(unsigned int a){ return a+3<MEM_SIZE?((unsigned)mem[a]<<24)|(mem[a+1]<<16)|(mem[a+2]<<8)|mem[a+3]:0; }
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
unsigned int m68k_int_ack_callback(int l){ (void)l; return M68K_INT_ACK_AUTOVECTOR; }
static void w16(uint32_t a,int v){ m68k_write_memory_16(a,(unsigned)v&0xffff); }
static void w8(uint32_t a,int v){ m68k_write_memory_8(a,(unsigned)v&0xff); }
static void w32(uint32_t a,uint32_t v){ m68k_write_memory_32(a,v); }
static unsigned r16(uint32_t a){ return m68k_read_memory_16(a); }
static unsigned r8(uint32_t a){ return m68k_read_memory_8(a); }

static const uint32_t DESCEND[]={0x2030E,0xD93E,0xD9E0,0xDA6C,0xDAB4,0xDC70,0xDD8E,0xE190,0xF0D6,0xFC18,0xF548,0};
static int descend(uint32_t off){ for(int i=0;DESCEND[i];i++) if(DESCEND[i]==off) return 1; return 0; }
#define GETEVENT 0x1FD06u
typedef struct { uint32_t off; uint16_t w[4]; uint32_t d0,d1,a0; } Leaf;
static Leaf leafs[512]; static int nleaf;
static uint32_t retoff[64]; static int retval[64]; static int nret;
typedef struct { int code,id,x,y; } Ev; static Ev evs[64]; static int nev, evi;

static void do_skip_call(uint32_t pc,uint32_t target,int len){
  uint32_t off=target-S1_BASE; uint32_t sp=m68k_get_reg(NULL,M68K_REG_A7);
  if(off==GETEVENT){
    uint32_t a0=m68k_get_reg(NULL,M68K_REG_A0);
    if(evi<nev){ w16(a0,evs[evi].code); w16(a0+2,evs[evi].id); w16(a0+4,evs[evi].x); w16(a0+6,evs[evi].y); evi++; m68k_set_reg(M68K_REG_D0,1); }
    else { w16(a0,0); w16(a0+2,0); w16(a0+4,0); w16(a0+6,0); m68k_set_reg(M68K_REG_D0,0); }
    m68k_set_reg(M68K_REG_PC,pc+len); return;
  }
  if(nleaf<512){ Leaf*l=&leafs[nleaf++]; l->off=off; for(int k=0;k<4;k++) l->w[k]=r16(sp+2*k); l->d0=m68k_get_reg(NULL,M68K_REG_D0); l->d1=m68k_get_reg(NULL,M68K_REG_D1); l->a0=m68k_get_reg(NULL,M68K_REG_A0); }
  int rv=0; for(int i=0;i<nret;i++) if(retoff[i]==off) rv=retval[i];
  m68k_set_reg(M68K_REG_D0,(uint32_t)rv);
  m68k_set_reg(M68K_REG_PC,pc+len);
}
static void push32(uint32_t v){ uint32_t sp=m68k_get_reg(NULL,M68K_REG_A7)-4; w32(sp,v); m68k_set_reg(M68K_REG_A7,sp); }

static uint32_t stop_pc=RET_SENTINEL; static uint32_t regv[16]; static unsigned regm=0;
static uint32_t libcell=0;
static long run(uint32_t off,uint32_t *final1e88){
  uint32_t sp=STACK_TOP-4; w32(sp,RET_SENTINEL);
  m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_A4,A4V); m68k_set_reg(M68K_REG_PC,S1_BASE+off);
  for(int i=0;i<16;i++) if(regm&(1u<<i)) m68k_set_reg((m68k_register_t)((i<8?M68K_REG_D0+i:M68K_REG_A0+(i-8))),regv[i]);
  long steps=0; int visits=0; *final1e88=0xDEAD;
  while(m68k_get_reg(NULL,M68K_REG_PC)!=RET_SENTINEL && m68k_get_reg(NULL,M68K_REG_PC)!=stop_pc){
    uint32_t pc=m68k_get_reg(NULL,M68K_REG_PC);
    if(off==0xD6D8 && pc==S1_BASE+0xD6E0){
      visits++;
      if(visits>1 && evi>=nev && r16(A4V+0x1E88)==0){ *final1e88=0; w16(A4V+0x1E88,0x7777); }
      else if(visits>1 && r16(A4V+0x1E88)!=0 && *final1e88==0xDEAD) *final1e88=r16(A4V+0x1E88);
    }
    unsigned op=r16(pc);
    if(op==0x4EB9){ uint32_t t=m68k_read_memory_32(pc+2); if(t>=S1_BASE&&t<S1_BASE+0x30000){ do_skip_call(pc,t,6); steps++; continue; } }
    else if(op==0x4EBA||(op==0x6100)){ uint32_t t=pc+2+(int16_t)r16(pc+2); uint32_t o=t-S1_BASE;
      if(!descend(o)){ do_skip_call(pc,t,4); steps++; continue; }
      push32(pc+4); m68k_set_reg(M68K_REG_PC,t); steps++; continue; }
    else if((op&0xFF00)==0x6100 && (op&0xFF)!=0 && (op&0xFF)!=0xFF){ uint32_t t=pc+2+(int8_t)(op&0xFF); uint32_t o=t-S1_BASE;
      if(!descend(o)){ do_skip_call(pc,t,2); steps++; continue; }
      push32(pc+2); m68k_set_reg(M68K_REG_PC,t); steps++; continue; }
    else if((op&0xFFF8)==0x4EA8||op==0x4EAE){ /* jsr d16(a0..a6): library call, not rules: skip */ m68k_set_reg(M68K_REG_D0,0); m68k_set_reg(M68K_REG_PC,pc+4); steps++; continue; }
    m68k_execute(1);
    if(++steps>400000){ fprintf(stderr,"runaway pc=%x\n",pc-S1_BASE); return -1; }
  }
  return steps;
}

int main(int argc,char**argv){
  if(argc<3){ fprintf(stderr,"usage: oracle_input s1.bin s2.bin < script\n"); return 2; }
  mem=calloc(1,MEM_SIZE);
  FILE*f=fopen(argv[1],"rb"); if(!f){perror("s1");return 1;} fread(mem+S1_BASE,1,0x30000,f); fclose(f);
  f=fopen(argv[2],"rb"); if(!f){perror("s2");return 1;} fread(mem+S2_BASE,1,0xA000,f); fclose(f);
  m68k_init(); m68k_set_cpu_type(M68K_CPU_TYPE_68000); w16(RET_SENTINEL,0x4E71);
  unsigned char*snap=malloc(MEM_SIZE); memcpy(snap,mem,MEM_SIZE);
  static char line[1<<14]; static unsigned char before[0xA000];
  while(fgets(line,sizeof line,stdin)){
    char*sp; char*t=strtok_r(line," \t\r\n",&sp); if(!t) continue;
    memcpy(mem,snap,MEM_SIZE); nleaf=0; nret=0; nev=0; evi=0; uint32_t entry=0xD6D8; uint32_t pre=0, stop=0; uint32_t pregv[16]={0}, mregv[16]={0}; unsigned prem=0, mrem=0; int inmain=0; uint32_t qaddr=0; int qn=0; stop_pc=RET_SENTINEL; regm=0;
    memcpy(before,mem+S2_BASE,0xA000);
    do{
      if(!strcmp(t,"E")){ evs[nev].code=strtol(strtok_r(NULL," \t\r\n",&sp),0,0); evs[nev].id=strtol(strtok_r(NULL," \t\r\n",&sp),0,0); evs[nev].x=strtol(strtok_r(NULL," \t\r\n",&sp),0,0); evs[nev].y=strtol(strtok_r(NULL," \t\r\n",&sp),0,0); nev++; }
      else if(!strcmp(t,"R")){ retoff[nret]=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); retval[nret]=strtol(strtok_r(NULL," \t\r\n",&sp),0,0); nret++; }
      else if(!strcmp(t,"F")){ entry=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); }
      else if(!strcmp(t,"P")){ pre=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); }              /* routine run first (e.g. SetRegions), registers from A/D tokens before it */
      else if(!strcmp(t,"S")){ stop=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); }              /* stop the main entry when PC reaches this S_1 offset */
      else if(!strcmp(t,"D")||!strcmp(t,"A")){ int n=atoi(strtok_r(NULL," \t\r\n",&sp)); uint32_t vv=(uint32_t)strtol(strtok_r(NULL," \t\r\n",&sp),0,0); int ix=(t[0]=='D'?0:8)+n; if(!inmain) { pregv[ix]=vv; prem|=1u<<ix; } else { mregv[ix]=vv; mrem|=1u<<ix; } }
      else if(!strcmp(t,"M")){ inmain=1; }                                                            /* following D/A tokens apply to the main entry */
      else if(!strcmp(t,"L")){ libcell=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); w32(S1_BASE+0x2099E,libcell); }  /* the input library state block (the routines find it through a pc-relative pointer cell at S_1 +0x2099E) */
      else if(!strcmp(t,"m2")){ uint32_t a=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); w16(a,strtol(strtok_r(NULL," \t\r\n",&sp),0,0)); }
      else if(!strcmp(t,"m4")){ uint32_t a=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); w32(a,strtoul(strtok_r(NULL," \t\r\n",&sp),0,0)); }
      else if(!strcmp(t,"Q")){ qaddr=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); qn=atoi(strtok_r(NULL," \t\r\n",&sp)); }   /* dump qn bytes at absolute qaddr after the run */
      else if(!strcmp(t,"m1")){ uint32_t a=strtoul(strtok_r(NULL," \t\r\n",&sp),0,0); w8(a,strtol(strtok_r(NULL," \t\r\n",&sp),0,0)); }
      else if(!strcmp(t,"a1")||!strcmp(t,"a2")||!strcmp(t,"a4")){ long o=strtol(strtok_r(NULL," \t\r\n",&sp),0,0); long v=strtol(strtok_r(NULL," \t\r\n",&sp),0,0);
        if(t[1]=='1') w8(A4V+o,v); else if(t[1]=='2') w16(A4V+o,v); else w32(A4V+o,(uint32_t)v); }
    } while((t=strtok_r(NULL," \t\r\n",&sp)));
    memcpy(before,mem+S2_BASE,0xA000);   /* after pokes: report only what the code wrote */
    uint32_t fin; long steps=0;
    if(pre){ memcpy(regv,pregv,sizeof regv); regm=prem; steps+=run(pre,&fin); }
    memcpy(regv,mregv,sizeof regv); regm=mrem; stop_pc=stop?S1_BASE+stop:RET_SENTINEL; if(entry) steps+=run(entry,&fin);
    printf("in : %d |",nleaf);
    for(int i=0;i<nleaf;i++) printf(" %x:%u,%u,%u,%u/%u,%u",leafs[i].off,leafs[i].w[0],leafs[i].w[1],leafs[i].w[2],leafs[i].w[3],(uint16_t)leafs[i].d0,(uint16_t)leafs[i].d1);
    printf(" | %x | %ld |",fin,steps);
    for(uint32_t i=0;i<0xA000;i++) if(before[i]!=mem[S2_BASE+i]){ int32_t ao=(int32_t)i-0x7FFE; printf(" %d:%u",ao,mem[S2_BASE+i]); }
    printf(" |"); for(int i=0;i<qn;i++) printf("%02x",r8(qaddr+i));
    printf("\n");
  }
  return 0;
}
