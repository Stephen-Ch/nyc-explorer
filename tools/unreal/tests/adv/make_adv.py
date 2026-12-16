import sys, json, math, struct, base64, os, copy, subprocess
# S0 reviewer's extra test files (R-* must PASS, W-* must FAIL). Writes to /tmp/p78-adv. Cloud only.
HERE=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))));sys.path.insert(0,HERE)
D=os.path.join(HERE,'data')
sys.argv=['x',D]
import make_test_files as M
B=M.B
OUT='/tmp/p78-adv'; os.makedirs(OUT, exist_ok=True)
def build(buildings, per=None, wrap=None, idx16=False, stride=False, flat=False, multiprim=False):
    nodes,meshes,acc,views,blob=[],[],[],[],bytearray()
    for i,b in enumerate(buildings):
        pts,tris=M.prism(b)
        if per: pts,tris=per(b,pts,tris)
        if flat:  # separate vertices per triangle
            np_=[];nt=[]
            for t in tris:
                nt.append((len(np_),len(np_)+1,len(np_)+2)); np_+= [pts[k] for k in t]
            pts,tris=np_,nt
        prims=[]
        groups=[tris] if not multiprim else [tris[:len(tris)//2],tris[len(tris)//2:]]
        for g in groups:
            off=len(blob)
            if stride:
                for p in pts: blob.extend(struct.pack('<3f',*p)+b'\0'*12)
            else:
                for p in pts: blob.extend(struct.pack('<3f',*p))
            while len(blob)%4: blob.append(0)
            ioff=len(blob)
            for t in g: blob.extend(struct.pack('<3H' if idx16 else '<3I',*t))
            while len(blob)%4: blob.append(0)
            v1={'buffer':0,'byteOffset':off,'byteLength':ioff-off}
            if stride: v1['byteStride']=24
            views+=[v1,{'buffer':0,'byteOffset':ioff,'byteLength':len(blob)-ioff}]
            acc+=[{'bufferView':len(views)-2,'componentType':5126,'count':len(pts),'type':'VEC3'},
                  {'bufferView':len(views)-1,'componentType':5123 if idx16 else 5125,'count':3*len(g),'type':'SCALAR'}]
            prims.append({'attributes':{'POSITION':len(acc)-2},'indices':len(acc)-1})
        meshes.append({'name':'SM_%d'%b['id'],'primitives':prims})
        nodes.append({'name':'B_%d'%b['id'],'mesh':len(meshes)-1})
    gl={'asset':{'version':'2.0'},'scene':0,'nodes':nodes,'meshes':meshes,'accessors':acc,'bufferViews':views,
        'buffers':[{'byteLength':len(blob),'uri':'data:application/octet-stream;base64,'+base64.b64encode(bytes(blob)).decode()}]}
    if wrap: gl=wrap(gl)
    gl['scenes']=[{'nodes':[i for i in range(len(gl['nodes'])) if not any(i in n.get('children',[]) for n in gl['nodes'])]}]
    return gl
def run(name,gl):
    p=os.path.join(OUT,name+'.gltf'); json.dump(gl,open(p,'w'))
    r=subprocess.run(['python3',os.path.join(HERE,'check.py'),D+'/blocks-1854.json',p],capture_output=True,text=True)
    print('%-28s %s'%(name,(r.stdout.splitlines() or [r.stderr[-200:]])[0][:60]), '|', (r.stdout.splitlines()[1] if len(r.stdout.splitlines())>1 else '')[:70])
def noroof(b,pts,tris):
    n=len(b['ring']); return pts,[t for t in tris if not all(k>=n for k in t)]
def nowall(b,pts,tris):
    n=len(b['ring']); caps=len(b['ring'])-2
    return pts,[t for t in tris if not (set(t)>= {0,1} and any(k>=n for k in t))]
def dup(b,pts,tris):
    n=len(pts); return pts+pts,tris+[(a+n,c+n,d+n) for a,c,d in tris]
# wrong ones
run('W-no-roof', build(B,per=noroof))
run('W-no-wall', build(B,per=nowall))
run('W-doubled-geom', build(B,per=dup))
run('W-extra-building', build(B+[dict(B[0])]))
x=dict(B[0]); x['id']=99999999; run('W-extra-unknown-id', build(B+[x]))
run('W-missing-one', build(B[1:]))
def idsuffix(gl):
    for n in gl['nodes']: n['name']=n['name']+'_2'
    return gl
run('R-ids-suffix', build(B,wrap=idsuffix))
def meshonly(gl):
    for n in gl['nodes']: n['name']='StaticMeshComponent0'
    return gl
run('R-ids-in-mesh-only', build(B,wrap=meshonly))
def parentchild(gl):
    # actor node with translation T, child comp node with -T, mesh shifted.. keep correct
    N=len(gl['nodes']); new=[]
    for i,n in enumerate(gl['nodes']):
        new.append({'name':n['name'],'translation':[5,0,-3],'rotation':[0,math.sin(math.radians(15)),0,math.cos(math.radians(15))],'children':[N+i]})
    kids=[]
    for i,n in enumerate(gl['nodes']):
        # inverse of parent: rotate -30deg about y then translate -T... use matrix
        c,s=math.cos(math.radians(-30)),math.sin(math.radians(-30))
        # parent M = T*R ; child must be R^-1 * T^-1 : as matrix column-major
        R=[c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]
        tx,ty,tz=-5,0,3
        m=R[:12]+[R[0]*tx+R[4]*ty+R[8]*tz, R[1]*tx+R[5]*ty+R[9]*tz, R[2]*tx+R[6]*ty+R[10]*tz,1]
        kids.append({'name':'StaticMeshComponent0','mesh':n['mesh'],'matrix':m})
    gl['nodes']=new+kids
    return gl
run('R-parent-child-xforms', build(B,wrap=parentchild))
run('R-flat-verts', build(B,flat=True))
run('R-uint16', build(B,idx16=True))
run('R-stride', build(B,stride=True))
run('R-multiprim', build(B,multiprim=True))
def flipone(b,pts,tris):
    n=len(b['ring']); t=list(tris); k=next(i for i,x in enumerate(t) if any(v<n for v in x) and any(v>=n for v in x)); a,c,d=t[k]; t[k]=(d,c,a); return pts,t
run('W-one-wall-tri-flipped', build(B,per=flipone))
