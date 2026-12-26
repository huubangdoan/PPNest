"""fresh.py when a solver misbehaves or the order is odd: the output must still pass the strict check.
python test_fresh.py [seconds per run, default 20]. Runs fresh.py with every call of bin6 sent through a wrapper; needs bin1 and bin6 built."""
import copy,json,os,subprocess,sys,tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
here=Path(__file__).resolve().parent;root=here.parent;secs='20'
def wrapped(real,case,cmd,**k):
    """subprocess.run as fresh.py sees it: bin6 runs for real, then its result is spoiled as `case` asks."""
    r=real(cmd,**k);a=[str(x) for x in cmd];env=k.get('env') or os.environ
    if Path(a[0]).name=='bin6' and len(a)>4:
        f=Path(a[3])/Path(a[4]).name
        if case=='silent' and 'FRESH' not in env or case=='mute': f.unlink(missing_ok=True)
        if f.exists() and (case=='broken' or case=='warm' and float(env['T0'])<=5):
            d=json.loads(f.read_text());p=d['placements']
            if case=='warm' or len({q['set_id'] for q in p})>=3:
                # Push the last piece 40 mm into its neighbours: shorter, and against the rules.
                q=max(p,key=lambda q:min(v[0] for v in q['vertices']));q['vertices']=[[x-40,y] for x,y in q['vertices']];f.write_text(json.dumps(d))
    return r
def run(case,order,*more):
    with tempfile.TemporaryDirectory() as t:
        t=Path(t);f=t/'x.json';f.write_text(json.dumps(order,ensure_ascii=False),encoding='utf-8');(t/'out').mkdir()
        p=subprocess.run([sys.executable,__file__,'--as',case,f,t/'out'/'x.json','--time',secs,'--procs','3',*more],capture_output=True,text=True)
        if p.returncode: return case,p.stderr.strip().splitlines()[-1:],p.stderr
        from strict import one
        err=one((f,t/'out',int(more[1]) if '--max-sets' in more else None,80,8000,0,0,'free'))[1]
        if {q['size'] for q in json.loads((t/'out'/'x.json').read_text())['placements']}!=set(order['order']): err.append('size names changed')
        return case,err,p.stderr
if __name__=='__main__' and sys.argv[1:2]==['--as']:
    import runpy
    real,case=subprocess.run,sys.argv[2];subprocess.run=lambda cmd,**k:wrapped(real,case,cmd,**k)
    sys.argv=[str(here/'fresh.py'),*sys.argv[3:]];sys.path[0]=str(here);runpy.run_path(sys.argv[0],run_name='__main__')
elif __name__=='__main__':
    secs=sys.argv[1] if len(sys.argv)>1 else secs
    d=json.loads((root/'data'/'54304.json').read_text());small=dict(d,order={k:v//10 for k,v in d['order'].items()});none=copy.deepcopy(small);q=copy.deepcopy(none['pieces'][0]);q.update(id='UNUSED',quantity=0);none['pieces'].append(q)
    # Names as a Vietnamese order has them, in UTF-8 whatever the code page of the machine is.
    ren=dict(zip(small['order'],('Đại','Bé 5','Lớn','Vừa')));names=dict(small,order={ren[s]:n for s,n in small['order'].items()},pieces=[dict(p,size=ren[p['size']]) for p in small['pieces']])
    jobs=[('broken',small),('silent',small),('mute',small),('warm',small,'--max-sets','1'),('unused piece',none),('utf-8 names',names)]
    with ThreadPoolExecutor(6) as ex: rs=list(ex.map(lambda j:run(*j),jobs))
    for c,e,_ in rs: print(f'{c:14s}','OK' if not e else ascii(e))
    assert not any(e for _,e,_ in rs);log={c:s for c,_,s in rs}
    # The two cases with invalid layouts must have gone through the final check.
    assert 'dropped after the final check' in log['broken'] and 'dropped after the final check' in log['warm'],(log['broken'],log['warm'])
    print('all good')
