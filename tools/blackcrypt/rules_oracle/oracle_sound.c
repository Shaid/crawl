/*
 * Black Crypt (Amiga) sound oracle: runs the game's OWN sound-request routines and its vertical-blank Paula driver
 * from the decompressed bcdft S_1/S_2 images in a musashi CPU core (no OS; the custom-chip registers are a write log).
 *
 *   +0x004AE  PlaySfx(id, positional, x, y)    stereo effect request, channels 1 (right) and 0 (left)
 *   +0x002FE  the positional volume helper     (real, PC-relative from both callers)
 *   +0x0825C  MonsterSfx(object, x, y, kind)   monster sound request, channels 2 and 3, key = object word 0 low byte
 *   +0x26C64  sample request (id, volume, ch)  6-byte table +0x26C9A (offset, words, period)
 *   +0x26CEE / +0x26E44  monster key -> table +0x26DAE (kind != 0) / +0x26E56 (kind 0)
 *   +0x1EEF0  the per-vblank channel state machine (level-3 interrupt chain), writes AUDx LC/LEN/VOL/PER and DMACON
 *
 * Memory map as the other oracles: S_1 at 0x80058, S_2 at 0xA8BF0, A4 = S_2 + 0x7FFE. A5 (the custom-chip / buffer
 * frame) = 0x200000 with A5+0x28 = BANK (the bcdfa effect bank + the level bank) and A5+0x74 = NULLBUF; A6 = $DFF000.
 *
 * Input, one case per line, tokens (numbers in C syntax):
 *   w off v | b off v | l off v      A4-relative word / byte / long writes (the A4 image is fresh for every case)
 *   st ch v                          channel state byte +0x1EF80[ch] before the call
 *   sfx id flag x y                  call +0x4AE
 *   msfx obj x y kind                call +0x825C
 *   req id vol ch                    call +0x26C64 directly (the door slide marker, the pit landing)
 *   vb n                             run the driver n times
 * Output per case: "out" then, per call, nothing; per vblank "| v<k>" followed by every custom-chip write as
 * "reg=value" (reg hex offset from $DFF000, LC values relative to BANK / NULLBUF as b+n / z+n), and at the end
 * " ; st s0 s1 s2 s3 vol v0 v1 v2 v3 ptr p0 p1 p2 p3" (ptr = S_1 offset of the 6-byte table entry, 0 = none).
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
#define A5V 0x200000u
#define BANK 0x210000u
#define NULLBUF 0x220000u
#define CHIP 0xDFF000u

static char wlog[8192]; static int wlen = 0;
static void chip_write(unsigned a, unsigned v, int size){
  unsigned r = a - CHIP;
  if(size == 4 && (r & 0x0F) == 0 && r >= 0xA0 && r < 0xE0){
    if(v >= BANK && v < BANK + 0x10000) wlen += snprintf(wlog + wlen, sizeof wlog - wlen, " %x=b+%u", r, v - BANK);
    else if(v >= NULLBUF && v < NULLBUF + 0x1000) wlen += snprintf(wlog + wlen, sizeof wlog - wlen, " %x=z+%u", r, v - NULLBUF);
    else wlen += snprintf(wlog + wlen, sizeof wlog - wlen, " %x=L%x", r, v);
  } else wlen += snprintf(wlog + wlen, sizeof wlog - wlen, " %x=%x", r, v & (size == 4 ? 0xffffffffu : 0xffffu));
}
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
void m68k_write_memory_8(unsigned int a, unsigned int v){ if(a>=CHIP && a<CHIP+0x200){ chip_write(a,v,1); return; } if(a<MEM_SIZE) mem[a]=v; }
void m68k_write_memory_16(unsigned int a, unsigned int v){ if(a>=CHIP && a<CHIP+0x200){ chip_write(a,v,2); return; } if(a+1<MEM_SIZE){mem[a]=v>>8;mem[a+1]=v;} }
void m68k_write_memory_32(unsigned int a, unsigned int v){ if(a>=CHIP && a<CHIP+0x200){ chip_write(a,v,4); return; } if(a+3<MEM_SIZE){mem[a]=v>>24;mem[a+1]=v>>16;mem[a+2]=v>>8;mem[a+3]=v;} }
void m68k_write_memory_32_pd(unsigned int a, unsigned int v){ m68k_write_memory_32(a,v); }
unsigned int m68k_int_ack_callback(int l){ (void)l; return M68K_INT_ACK_AUTOVECTOR; }

static void w16(uint32_t a, unsigned v){ mem[a]=v>>8; mem[a+1]=v; }
static void w32(uint32_t a, uint32_t v){ mem[a]=v>>24; mem[a+1]=v>>16; mem[a+2]=v>>8; mem[a+3]=v; }
static unsigned r16(uint32_t a){ return m68k_read_memory_16(a); }

/* the routines under test stay real; every other absolute JSR target inside S_1 becomes an RTS */
static const uint32_t KEEP[] = { 0x004AE, 0x002FE, 0x0825C, 0x26C64, 0x26CEE, 0x26E44, 0 };
static int keep(uint32_t off){ for(int i=0;KEEP[i];i++) if(KEEP[i]==off) return 1; return 0; }
static void stub_externals(size_t s1len){
  for(size_t i=0;i+6<=s1len;i+=2){
    uint32_t a=S1_BASE+i; unsigned op=r16(a);
    if(op==0x4EB9||op==0x4EF9){
      uint32_t t=m68k_read_memory_32(a+2);
      if(t>=S1_BASE && t<S1_BASE+s1len){ uint32_t off=t-S1_BASE; if(!keep(off) && off<0x28000) w16(t,0x4E75); }
    }
  }
}

static unsigned long run(uint32_t pc, uint32_t sp){
  m68k_set_reg(M68K_REG_A7,sp); m68k_set_reg(M68K_REG_A4,A4V); m68k_set_reg(M68K_REG_PC,pc);
  unsigned long steps=0;
  while(m68k_get_reg(NULL,M68K_REG_PC)!=RET_SENTINEL){ m68k_execute(1); if(++steps>200000){ fprintf(stderr,"runaway at %x\n",pc); break; } }
  return steps;
}
static void call(uint32_t off, int n, const unsigned *args){   /* args in C order (args[0] = first parameter) */
  uint32_t sp=STACK_TOP;
  for(int i=n-1;i>=0;i--){ sp-=2; w16(sp,args[i]); }
  sp-=4; w32(sp,RET_SENTINEL);
  run(S1_BASE+off, sp);
}
static void vblank(void){
  /* the level-3 chain pushes the next handler; the driver ends with `bra +0x1E972` = `movea.l (a7)+,a0; jmp (a0)` */
  uint32_t sp=STACK_TOP; sp-=4; w32(sp,RET_SENTINEL);
  m68k_set_reg(M68K_REG_A5,A5V); m68k_set_reg(M68K_REG_A6,CHIP);
  run(S1_BASE+0x1EEF0, sp);
}

int main(int argc,char**argv){
  if(argc<3){ fprintf(stderr,"usage: oracle_sound s1.bin s2.bin < cases\n"); return 2; }
  mem=calloc(1,MEM_SIZE);
  FILE*f=fopen(argv[1],"rb"); if(!f){perror("s1");return 1;}
  size_t s1len=fread(mem+S1_BASE,1,0x30000,f); fclose(f);
  f=fopen(argv[2],"rb"); if(!f){perror("s2");return 1;}
  if(fread(mem+S2_BASE,1,0xA000,f)==0){ fprintf(stderr,"s2 empty\n"); return 1; } fclose(f);
  m68k_init(); m68k_set_cpu_type(M68K_CPU_TYPE_68000);
  w16(RET_SENTINEL,0x4E71);
  stub_externals(s1len);
  w32(A5V+0x28,BANK); w32(A5V+0x74,NULLBUF);
  unsigned char *snap=malloc(MEM_SIZE); memcpy(snap,mem,MEM_SIZE);
  char line[8192];
  while(fgets(line,sizeof line,stdin)){
    memcpy(mem,snap,MEM_SIZE);
    char *save=NULL; char *t=strtok_r(line," \t\r\n",&save); if(!t) continue;
    printf("out");
    int vbk=0;
    for(;t;t=strtok_r(NULL," \t\r\n",&save)){
      unsigned v[5]={0}; int need=!strcmp(t,"w")||!strcmp(t,"b")||!strcmp(t,"l")||!strcmp(t,"st")?2:!strcmp(t,"sfx")||!strcmp(t,"msfx")?4:!strcmp(t,"req")?3:!strcmp(t,"vb")?1:-1;
      if(need<0){ fprintf(stderr,"bad token %s\n",t); return 1; }
      char op[8]; strncpy(op,t,7); op[7]=0;
      for(int i=0;i<need;i++){ char*x=strtok_r(NULL," \t\r\n",&save); if(!x){ fprintf(stderr,"short %s\n",op); return 1; } v[i]=(unsigned)strtol(x,NULL,0); }
      int off=(int)v[0];
      if(!strcmp(op,"w")) w16(A4V+off,v[1]);
      else if(!strcmp(op,"b")) mem[A4V+off]=v[1];
      else if(!strcmp(op,"l")) w32(A4V+off,v[1]);
      else if(!strcmp(op,"st")) mem[S1_BASE+0x1EF80+v[0]]=v[1];
      else if(!strcmp(op,"sfx")) call(0x4AE,4,v);
      else if(!strcmp(op,"msfx")) call(0x825C,4,v);
      else if(!strcmp(op,"req")) call(0x26C64,3,v);
      else if(!strcmp(op,"vb")) for(unsigned k=0;k<v[0];k++){ wlen=0; wlog[0]=0; vblank(); printf(" | v%d%s",vbk++,wlog); }
    }
    printf(" ; st"); for(int c=0;c<4;c++) printf(" %u",mem[S1_BASE+0x1EF80+c]);
    printf(" vol"); for(int c=0;c<4;c++) printf(" %u",r16(S1_BASE+0x1EF94+2*c));
    printf(" ptr"); for(int c=0;c<4;c++){ uint32_t p=m68k_read_memory_32(S1_BASE+0x1EF84+4*c); printf(" %x",p?p-S1_BASE:0); }
    printf("\n");
  }
  return 0;
}
