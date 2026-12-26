import json,glob,sys,os
sys.path.insert(0,os.path.dirname(__file__));from check import check
u=a=0
for d in sys.argv[1:]:
    u=a=n=0;print(d)
    for p in sorted(glob.glob(os.environ.get('DATA','../dataset-final')+'/*.json')):
        b=os.path.basename(p)[:-5]
        if not os.path.exists(f'{d}/{b}.json'):continue
        r=check(json.load(open(p,encoding='utf-8')),json.load(open(f'{d}/{b}.json',encoding='utf-8')));o=json.load(open(f'{d}/{b}.rep.json',encoding='utf-8'))
        u+=r['used'];a+=r['area'];n+=1
        print(f"{b:18} {'OK' if r['ok'] else 'LOI'} {r['eff']:.2f}% vai {r['fabric_m']:.1f} m | {len(o['options'])} PA {[round(x['efficiency_pct'],2) for x in o['options']]} | {o['minutes']*60:.0f}s | "+' + '.join(f"{'/'.join(str(v) for v in m['ratio'].values())}x{m['plies']}({m['length_m']:.1f}m {m['efficiency_pct']:.1f})" for m in o['options'][0]['markers']))
    print(f'GOP {n} file: {100*u/a:.3f}%')
