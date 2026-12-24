"""Run the patched crypt.exe's own ending code (from 0x41bbd5) in Unicorn and compare every picture it draws, and the 20 ms blank it draws it at, with the verified port.
The game's and Windows' routines it calls are stand-ins; DirectDraw surfaces and the palette are fake objects read back at each flip.

  npx tsx scripts/crypt_ending/frames.ts /tmp/x/frames.json
  tools/wizardry6/oracle/.venv/bin/python scripts/crypt_ending/verify_exe.py <package dir> /tmp/x <quiet|clicks> <stage: 5 = won> <1 = files present>
"""
import sys,json,struct,os
from unicorn import *; from unicorn.x86_const import *
PK=sys.argv[1]+'/'; S=sys.argv[2]+'/'
exe,case,stage,have=PK+'crypt.exe',sys.argv[3],int(sys.argv[4]),sys.argv[5]=='1'
held={'quiet':lambda n:n>16000,'clicks':lambda n:n%700<3}[case]
b=open(exe,'rb').read(); u=Uc(UC_ARCH_X86,UC_MODE_32); u.mem_map(0x400000,0x200000)
nsec=struct.unpack_from('<H',b,0xe6)[0]
for i in range(nsec):
    vs,va,rs,ro=struct.unpack_from('<4I',b,0x1e0+40*i); u.mem_write(0x400000+va,b[ro:ro+min(rs,(vs+0xfff)&~0xfff)])
u.mem_map(0x10000000,0x2000000); SP=0x10010000; HEAP=[0x20000000]; u.mem_map(0x20000000,0x4000000); ST=0x11f00000
W=lambda a,v:u.mem_write(a,(v&0xffffffff).to_bytes(4,'little')); R=lambda a:int.from_bytes(u.mem_read(a,4),'little')
W16=lambda a,v:u.mem_write(a,v.to_bytes(2,'little')); s16=lambda v:(v&0xffff^0x8000)-0x8000
stubs={}
def stub(name,nargs,fn):
    a=ST+16*len(stubs); stubs[a]=(name,nargs,fn); u.mem_write(a,b'\x90\x90'); return a
now=[1000]; vb=[0]; polls=[0]; log=[]; files={}; frames=[]; pitch=352
surf=[0x11000000,0x11020000]; lastpal=[None]
def t(*a): return now[0]
def sleep(ms): now[0]+=ms; return 0
def cstr(p): return bytes(u.mem_read(p,80)).split(b'\0')[0].decode()
procs={}
def getproc(h,n):
    n=cstr(n); k={'waveOutOpen':6,'waveOutPrepareHeader':3,'waveOutWrite':3,'waveOutReset':1,'waveOutUnprepareHeader':3,'waveOutClose':1,'waveOutSetVolume':2}[n]
    def f(*a):
        if n=='waveOutOpen': W(a[0],0x1234)
        if n=='waveOutPrepareHeader': W(a[1]+16,R(a[1]+16)|2)
        extra=''
        if n=='waveOutWrite': extra=f' len={R(a[1]+4)} flags={R(a[1]+16)} loops={R(a[1]+20):x}'
        if n=='waveOutSetVolume': extra=f' {a[1]:x}'
        log.append((now[0],n+extra)); return 0
    procs[n]=procs.get(n) or stub(n,k,f); return procs[n]
W(0x42e208,stub('time',0,t)); W(0x42e0ec,stub('sleep',1,sleep)); W(0x42e084,stub('loadlib',1,lambda p:0x5000)); W(0x42e088,stub('getproc',2,getproc))
def lock(this,rc,dd,fl,ev): W(dd+16,pitch); W(dd+36,surf[0 if this==0x11e00000 else 1]); return 0
vt=0x11e10000; W(vt+100,stub('Lock',5,lock)); W(vt+128,stub('Unlock',2,lambda *a:0))
for i in (0,1): W(0x11e00000+0x100*i,vt); W(0x469998+4*i,0x11e00000+0x100*i)
W16(0x4699a4,1)
pv=0x11e20000; W(0x11e00800,pv); W(0x46bd44,0x11e00800); pal=[bytes(1024)]
def setent(this,fl,start,n,p): assert start==0 and n==256; pal[0]=bytes(u.mem_read(p,1024)); return 0
W(pv+24,stub('SetEntries',5,setent))
u.mem_write(0x46f84a,struct.pack('<H',stage))
def flip():
    cur=s16(R(0x4699a4)); d=bytes(u.mem_read(surf[cur],pitch*200)); p=pal[0]
    ix=b''.join(d[y*pitch:y*pitch+320] for y in range(200)); assert min(ix)>=16 and max(ix)<80
    key=[p[4*i:4*i+3]+b'\xff' for i in range(80)]
    rgba=b''.join(map(key.__getitem__,ix)); h=0x811c9dc5
    import ctypes
    h=fnv(rgba,len(rgba)); frames.append(((now[0]-1000)//20+1,h)); W16(0x4699a4,1-cur)
import ctypes,subprocess
if not os.path.exists(S+'fnv.so'):
    open(S+'fnv.c','w').write('unsigned fnv(const unsigned char*b,unsigned n){unsigned h=0x811c9dc5;while(n--){h^=*b++;h*=16777619u;}return h;}'); subprocess.check_call(['gcc','-O2','-shared','-fPIC',S+'fnv.c','-o',S+'fnv.so'])
fnv=ctypes.CDLL(S+'fnv.so').fnv; fnv.restype=ctypes.c_uint32
def fopen(n,m):
    n=cstr(n); p=PK+n; log.append((now[0],'open '+n))
    if not have or not os.path.exists(p): return 0
    files[len(files)+1]=open(p,'rb'); return len(files)
def fread(p,sz,n,f): x=files[f].read(sz*n); u.mem_write(p,x); return len(x)//sz
def malloc(n):
    a=HEAP[0]; HEAP[0]+=(n+15)&~15; 
    return a if HEAP[0]<0x24000000 else 0
def button(k):
    if k==1: polls[0]+=1
    return 1 if k==1 and held(polls[0]-1) else 0
page=[]
def mk(fn,n):
    def h(uc,a,s,_):
        e=uc.reg_read(UC_X86_REG_ESP); args=[R(e+4+4*i) for i in range(n)]; r=fn(*args)
        uc.reg_write(UC_X86_REG_EAX,(r or 0)&0xffffffff); uc.reg_write(UC_X86_REG_ECX,0xdeadbeef); uc.reg_write(UC_X86_REG_EDX,0xdeadbeef)
        uc.reg_write(UC_X86_REG_EIP,R(e)); uc.reg_write(UC_X86_REG_ESP,e+4)
    return h
for a,(fn,n) in {0x427357:(fopen,2),0x4273bc:(fread,4),0x42709c:(malloc,1),0x403310:(button,1),0x403bc0:(lambda:0,0),0x403bd0:(lambda:0,0),0x403d20:(flip,0),
  0x403be0:(lambda *a:log.append((now[0],'blit240')),2),0x40cc10:(lambda *a:log.append((now[0],'fill'+str(a))),5),0x402b40:(lambda k:page.append(k&0xffff),1)}.items(): u.hook_add(UC_HOOK_CODE,mk(fn,n),begin=a,end=a)
def onstub(uc,a,s,_):
    if a not in stubs: return
    n,k,fn=stubs[a]; e=uc.reg_read(UC_X86_REG_ESP); r=fn(*[R(e+4+4*i) for i in range(k)])
    uc.reg_write(UC_X86_REG_EAX,(r or 0)&0xffffffff); uc.reg_write(UC_X86_REG_ECX,0xdeadbeef); uc.reg_write(UC_X86_REG_EDX,0xdeadbeef); uc.reg_write(UC_X86_REG_EIP,R(e)); uc.reg_write(UC_X86_REG_ESP,e+4+4*k)
u.hook_add(UC_HOOK_CODE,onstub,begin=ST,end=ST+0x1000)
regs={UC_X86_REG_EBX:1,UC_X86_REG_ESI:0x22222222,UC_X86_REG_EDI:0,UC_X86_REG_EBP:0x4355b0}
for r,v in regs.items(): u.reg_write(r,v)
u.reg_write(UC_X86_REG_ESP,SP)
u.emu_start(0x41bbd5,0x41bbdf)
print(case,'stage',stage,'files',have,'| end eip',hex(u.reg_read(UC_X86_REG_EIP)),'esp ok',u.reg_read(UC_X86_REG_ESP)==SP,'regs ok',all(u.reg_read(r)==v for r,v in regs.items()),'page shown',page,'blanks',(now[0]-1000)//20)
if frames:
    exp=[tuple(x) for x in json.load(open(S+'frames.json'))[case]['frames']]; got=[]
    for f in frames:
        if not got or got[-1][1]!=f[1]: got.append(f)
    print('frames drawn',len(got),'expected',len(exp),'same pictures in order',[h for _,h in got]==[h for _,h in exp],'same blank numbers',got==exp)
    if got!=exp:
        i=next((i for i,(x,y) in enumerate(zip(got,exp)) if x!=y),min(len(got),len(exp))); print(i,got[i-2:i+3],exp[i-2:i+3])
    vols=[l for l in log if 'SetVolume' in l[1]]
    print([l for l in log if 'SetVolume' not in l[1]]); print(len(vols),'volume calls',vols[1][1],vols[106][1])
