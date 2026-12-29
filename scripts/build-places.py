# Makes src/places/*.json from the YAML files of github.com/dwilkie/pumi (folder "data").
# Run: python -I scripts/build-places.py <folder with the .yml files and LICENSE.txt> src/places <commit>
import yaml,json,os,sys,collections,re
src,out,sha=sys.argv[1:4]
L={k:yaml.load(open(f'{src}/{k}.yml',encoding='utf8'),Loader=yaml.CSafeLoader)[k] for k in('provinces','districts','communes','villages')}
for k,d in L.items(): print(k,len(d))
clean=lambda v:re.sub(r'\s+',' ',v['name']['km'].replace('\u200b','')).strip()
empty=[(k,c) for k,d in L.items() for c,v in d.items() if not v['name'].get('km')]; print('no Khmer name:',empty[:9],len(empty))
odd=[(k,c,v['name']['km']) for k,d in L.items() for c,v in d.items() if re.search(r'[^\u1780-\u17ff\u19e0-\u19ff\s\u200b0-9A-Za-z()./\-«»]',v['name'].get('km') or '')]; print('odd letters:',odd[:9],len(odd))
print('longest:',max((len(clean(v)) for d in L.values() for v in d.values())))
kids={k:collections.defaultdict(list) for k in L}
for k,p,n in(('districts','provinces',2),('communes','districts',4),('villages','communes',6)):
    lost=[c for c in L[k] if c[:n] not in L[p]]; print(k,'without parent',len(lost),lost[:5])
    for c in sorted(L[k]): kids[k][c[:n]].append(c)
def names(k,parent):
    r=[];seen=collections.Counter(clean(L[k][c]) for c in kids[k][parent])
    for c in kids[k][parent]:
        n=clean(L[k][c])
        if seen[n]>1: dup.append((k,c,n,L[k][c]['administrative_unit']['km']))
        r.append((c,n))
    return r
dup=[];tree={}
os.makedirs(out,exist_ok=True);n=0
for p in sorted(L['provinces']):
    ds=[]
    for d,dn in names('districts',p):
        cs=[]
        for c,cn in names('communes',d):
            vs=list(dict.fromkeys(v for _,v in names('villages',c)))
            cs.append([cn,vs]);n+=len(vs)
        ds.append([dn,cs])
    tree[p]=ds
    json.dump(ds,open(f'{out}/{p}.json','w',encoding='utf8',newline='\n'),ensure_ascii=False,separators=(',',':'))
json.dump([[p,clean(L['provinces'][p])] for p in sorted(L['provinces'])],open(f'{out}/provinces.json','w',encoding='utf8',newline='\n'),ensure_ascii=False,separators=(',',':'))
by=collections.Counter(x[0] for x in dup);print('same name, same parent:',by,[x for x in dup if x[0]!='villages'][:12]);print('villages written',n)
open(f'{out}/LICENSE.txt','w',encoding='utf8',newline='\n').write(f"Names of the provinces, districts, communes and villages of Cambodia.\nMade from the data files of https://github.com/dwilkie/pumi (commit {sha}),\nwhich come from the gazetteer of NCDD, Cambodia. Only the Khmer names are kept.\n\n"+open(f'{src}/LICENSE.txt',encoding='utf8').read())
