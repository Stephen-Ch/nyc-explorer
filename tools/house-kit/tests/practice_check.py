"""The picture check and the gate on doctored pictures: other bytes, other light, wrong house, black picture. python tests/practice_check.py (from the kit folder)"""
import tempfile
T = tempfile.mkdtemp()
import sys,os,csv,json,hashlib,shutil,random
sys.path.insert(0,'.');import idcheck
from PIL import Image
near=json.load(open('ties-250.json'))['near'];ids=[r['house_id'] for r in csv.DictReader(open('houses-s5.csv')) if r['house_id'] in near][:12]
near=json.load(open('ties-250.json'))['near']
d=T+'/pictures';H={}
for i,h in enumerate(ids):
    os.makedirs(f'{d}/{h}');im=Image.open(f'new/{h}/free.png' if i!=5 else f'new/{ids[1]}/free.png').convert('RGB')
    if i==6: im=Image.new('RGB',im.size)
    if i==7: im.paste(im.crop((20,20,24,24)).resize((150,200)),(255,50))      # brick over windows
    im.save(f'{d}/{h}.jpg',quality=92);b=open(f'{d}/{h}.jpg','rb').read()
    H[h]={'jpg_sha256':hashlib.sha256(b).hexdigest() if i!=2 else 'x'}
    L=dict(letter='E',exposure=-.8,white_balance=5500.,metering='<AutoExposureMethod.AEM_MANUAL: 2>')
    if i==3:L['exposure']=0
    if i==4:L['metering']='AEM_HISTOGRAM'
    json.dump({'light':L},open(f'{d}/{h}/done.txt','w'))
json.dump({'houses':H},open(d+'/result.json','w'))
r=idcheck.check('new','ties-250.json','houses-s5.csv',T+'/out.json',[d])
assert set(r['verified'])==set(ids)-{ids[k] for k in (2,3,4,5,6,7)}, r['verified']
assert 'covered' in r['refused'][ids[7]][0], r['refused']
print('SYN OK')
def g(v,t,sh=None,*a):
    json.dump(dict(verified=['']*v,missing=['']*(250-v),shifted=v,shifted_refused=v if sh is None else sh,house=v,group=0),open(T+'/g.json','w'));return idcheck.gate(T+'/g.json',t,*a)
A=('10','25','1')
G=[g(118,120,None,*A),g(118,120,117,*A),g(80,120,None,*A),g(118,120,None,'11','40','1'),g(0,0,None,*A)]
assert G==[True,False,False,False,False],G
ids3, twins = ['a', 'b', 'c'], {'a': ['b'], 'b': ['a'], 'c': []}
import numpy as np
says = lambda *row: idcheck.verdict(np.array(row), 'a', ids3, twins)[0]
assert says(.96, .98, .90) == 'group' and says(.98, .975, .90) == 'group' and says(.98, .96, .90) == 'house' and says(.904, .92, .80) == 'group' and says(.96, .90, .955).startswith('REFUSED')
G = [g(100, 125, None, '3', '18', '1'), g(120, 125, None, '3', '18', '1')]      # time for more houses than are left: only those left count
assert G == [False, True], G
print('ALL PASS')
