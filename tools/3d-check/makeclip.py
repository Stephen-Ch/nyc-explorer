import json,sys
d=json.load(open(sys.argv[1]));S,N,W,E=40.7335,40.7375,-73.9935,-73.9875
out=[]
for f in d['features']:
    r=f['geometry']['coordinates'][0][:-1];cx=sum(p[0] for p in r)/len(r);cy=sum(p[1] for p in r)/len(r)
    if S<=cy<=N and W<=cx<=E:
        p=f['properties'];a=p.get('$.data.address') or {}
        out.append({'type':'Feature','properties':{'id':p['id'],'street':a.get('street'),'number':a.get('number'),'use':p.get('$.data.useType'),'materials':p.get('$.data.materials'),'class':p.get('$.data.class'),'stores':p.get('$.data.stores'),'name':p.get('name')},'geometry':f['geometry']})
json.dump({'type':'FeatureCollection','features':out},open(sys.argv[2],'w'),separators=(',',':'))
import collections
print(len(out)); print(collections.Counter((f['properties']['materials'],f['properties']['class']) for f in out).most_common(12))
