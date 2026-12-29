/* Runs blitter.h on register sets read from stdin: per case 24 register words
 * (0xDFF040..0xDFF06E step 2, then 0x70 0x72 0x74, size), then writes the
 * 64 KB of memory to stdout. Memory is re-seeded per case from the same
 * generator test_blitter.py uses. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
static unsigned char mem[0x1000000];
#include "blitter.h"
int main(void){
  unsigned seed,r[28];
  while(scanf("%u",&seed)==1){
    memset(mem,0,0x10000);
    for(unsigned a=0;a<0x10000;a++){seed=seed*1664525u+1013904223u;mem[a]=seed>>24;}
    int zero; if(scanf("%d",&zero)!=1)return 1; if(zero)memset(mem,0,0x10000);
    for(int i=0;i<28;i++)if(scanf("%x",&r[i])!=1)return 1;
    for(int i=0;i<24;i++)bset(0x40+2*i,r[i]);
    bset(0x70,r[24]);bset(0x72,r[25]);bset(0x74,r[26]);
    blit(r[27]);
    fwrite(mem,1,0x10000,stdout);
  }
  return 0;
}
