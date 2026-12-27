// Party wall test (plan-draft3 P1), rewritten from the demo's test-switch.mjs. usage: node test-wall.mjs SITE_FOLDER
import {DatabaseSync} from 'node:sqlite';import {execFileSync as x} from 'child_process';import fs from 'fs';import crypto from 'crypto';import assert from 'assert';
const SITE=process.argv[2]||'/home/user/party-work/site';const HOST='nyc-explorer-nye.pages.dev';
const K1='a'.repeat(64),K2='b'.repeat(64),fp=k=>crypto.createHash('sha256').update(k).digest('hex');
const here=new URL('.',import.meta.url).pathname;
const T='t'+Date.now(),P='/home/user/party-work/packs/';x('python3',[here+'pack.py',T+'-b',fp(K1)+','+fp(K2),SITE]);x('python3',[here+'pack.py',T+'-a','-']);
fs.rmSync('/tmp/pw1',{recursive:true,force:true});fs.rmSync('/tmp/pw0',{recursive:true,force:true});fs.cpSync(P+T+'-b','/tmp/pw1',{recursive:true});fs.cpSync(P+T+'-a','/tmp/pw0',{recursive:true});fs.rmSync(P+T+'-b',{recursive:true});fs.rmSync(P+T+'-a',{recursive:true});
for(const d of['pw1','pw0'])fs.copyFileSync(`/tmp/${d}/_worker.js`,`/tmp/${d}.mjs`);
for(const bad of [[fp(K1)],[fp(K1),fp(K1)],[fp(K1),fp(K2),fp('c'.repeat(64))],[fp(K1).toUpperCase(),fp(K2)],['x',fp(K2)]]){let refused=false;try{x('python3',[here+'pack.py',T+'-bad',bad.join(','),SITE],{stdio:'pipe'})}catch{refused=true}assert(refused&&!fs.existsSync(P+T+'-bad'),'pack refuses '+bad.length)}
{let refused=false;try{x('python3',[here+'pack.py',T+'-bad2','-',SITE],{stdio:'pipe'})}catch{refused=true}assert(refused,'no site without keys')}
{let refused=false;try{x('python3',[here+'pack.py','../x',fp(K1)+','+fp(K2),SITE],{stdio:'pipe'})}catch{refused=true}assert(refused,'bad name refused')}
assert.deepStrictEqual(fs.readdirSync('/tmp/pw0').sort(),['_worker.js','index.html'],'upload A holds only the worker');
const W=(await import('/tmp/pw1.mjs?'+Date.now())).default,W0=(await import('/tmp/pw0.mjs?'+Date.now())).default;
// header values straight from the build's own _headers
const want={};for(const l of fs.readFileSync(SITE+'/_headers','utf8').split('\n').slice(1))if(l.trim()){const i=l.indexOf(':');want[l.slice(0,i).trim().toLowerCase()]=l.slice(i+1).trim()}
want['content-security-policy']="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";assert(!/script-src[^;]*unsafe-inline/.test(want['content-security-policy']),'no inline scripts');
const sql=new DatabaseSync(':memory:');const mk=()=>sql.exec('CREATE TABLE IF NOT EXISTS party (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL, on_at INTEGER NOT NULL); INSERT OR IGNORE INTO party VALUES (1,0,0)');let broken=0,assetHits=0;
const DB={prepare(q){let a=[];const o={bind:(...v)=>(a=v,o),run:async()=>{if(broken)throw Error('db');return{meta:{changes:Number(sql.prepare(q).run(...a).changes)}}},first:async()=>{if(broken){if(broken>0&&broken<9)broken--;throw Error('db')}return sql.prepare(q).get(...a)??null}};return o}};
const files=fs.readdirSync('/tmp/pw1',{recursive:true}).filter(f=>fs.statSync('/tmp/pw1/'+f).isFile()&&f!=='_worker.js');
const ASSETS={fetch:async r=>{assetHits++;let p=decodeURIComponent(new URL(r.url).pathname).slice(1)||'index.html';const f='/tmp/pw1/'+p;const tag='"'+p+'"';if(r.headers.get('if-none-match')===tag)return new Response(null,{status:304,headers:{etag:tag}});return fs.existsSync(f)?new Response(fs.readFileSync(f),{headers:{etag:tag,'cache-control':'public, max-age=99','content-security-policy':"default-src *"}}):new Response('no',{status:404})}};
const env={DB,ASSETS};let n=0;const ok=(c,m)=>{n++;assert(c,m)};
const get=(p,o={},w=W,e=env,h=HOST)=>w.fetch(new Request('https://'+h+p,o),e);
const act=async(want,rev,o={})=>{let body=o.method==='GET'?undefined:(o.raw??JSON.stringify({key:o.key??K1,want,rev}));const h={origin:o.origin??'https://'+HOST,'content-type':o.ctype??'application/json'};if(body!==undefined&&o.len!==null)h['content-length']=o.len??String(Buffer.byteLength(body));if(o.stream){const parts=o.stream(body);body=new ReadableStream({pull(c){const p=parts.shift();p===undefined?c.close():c.enqueue(new TextEncoder().encode(p))}});o.duplex=1}const r=await get('/switch/do',{method:o.method||'POST',body,headers:h,...(o.duplex?{duplex:'half'}:{})},o.w||W,o.env||env,o.host||HOST);let j={};try{j=await r.clone().json()}catch{}return{s:r.status,...j}};
const info=await(await get('/')).text();ok(info.includes('closed right now')&&!/demo/i.test(info.replace(/<[^>]+>/g,'')),'info page');
const sw=await(await get('/switch')).text();const visible=sw.replace(/<script>[\s\S]*?<\/script>/,'').replace(/<[^>]+>/g,' ')+[...sw.matchAll(/show\('[^']*','([^']*)','([^']*)'/g)].map(m=>m[1]+' '+m[2]).join(' ');
ok(!/demo/i.test(visible.replace(/demo-key/g,'')),'no word demo on the switch page: '+visible.match(/.{20}demo.{20}/i));ok(sw.includes('Turn on for 4 hours')&&sw.includes('Start 4 hours again'),'4 hours buttons');
const allowed=async(r,m)=>{const head=r.status!==304&&false;const b=Buffer.from(await r.arrayBuffer());if(b.length===0){ok(r.status!==304,'no 304 while closed '+m);n++;return}ok(r.headers.get('cache-control')==='no-store',m);ok(r.status===200||r.status===503,m+r.status);ok(head||b.toString()===info||b.toString()==='closed',m);ok(!/tile\.openstreetmap/.test(r.headers.get('content-security-policy')),'closed pages keep the strict set '+m)};
const sweep=async(h=HOST,e=env,w=W)=>{const was=assetHits;for(const f of [...files,'','_worker.js','_headers','index','nothing.js','closed.jpg'])for(const p of ['/'+f,'//'+f,'/'+f.toUpperCase(),'/'+f+'?a=1','/%2e/'+f,'/x/../'+f])for(const o of [{},{method:'HEAD'},{method:'POST',body:'x'},{headers:{range:'bytes=0-99'}},{headers:{'if-none-match':'"'+(f||'index.html')+'"'}}])await allowed(await get(p,o,w,e,h),p);ok(assetHits===was,'files never touched')};
await sweep();
ok((await act('look',0,{key:'no'})).s===400);ok((await act('on',0,{key:''})).s===400);ok((await act('on',0,{key:'c'.repeat(64)})).s===403,'third key refused');
ok((await act('on',0,{key:fp(K1)})).s===403,'a fingerprint is not a key');ok((await act('on',0,{ctype:'text/plain'})).s===400,'json only');ok((await act('on',0,{len:'9999'})).s===400,'size checked first');ok((await act('on',0,{ctype:'application/jsonx'})).s===400,'exact json type');
mk();ok((await act('look',0,{len:null})).s===200,'no length header is fine');ok((await act('look',0,{len:null,stream:b=>[b.slice(0,20),b.slice(20)]})).s===200,'chunked body is fine');
ok((await act('look',0,{len:null,stream:b=>[b,' '.repeat(600)]})).s===400,'over 500 bytes refused while reading');ok((await act('look',0,{len:'10',stream:b=>[b,' '.repeat(600)]})).s===400,'a false small length does not help');
{const r=await W.fetch(new Request('http://'+HOST+'/index.html'),env);ok((await r.text())===info,'plain http closed')}
ok((await act('on',-1)).s===400&&(await act('on',1.5)).s===400&&(await act('on','0')).s===400,'rev must be a whole number');ok((await act('jump',0)).s===400);ok((await act('on',0,{raw:'{"key":'})).s===400);
ok((await act('on',0,{host:'abc.nyc-explorer-nye.pages.dev'})).left===undefined,'other address cannot switch');ok((await act('on',0,{w:W0,host:'abc.nyc-explorer-nye.pages.dev'})).left===undefined,'other address closed before keys too');
{const r=await act('look',0,{env:{ASSETS}});ok(r.s===503&&r.error==='unknown','switch error is JSON')}ok((await act('on',0,{origin:'https://evil.example'})).s===405);ok((await act('on',0,{method:'GET'})).s===405);
mk();ok((await act('on',0,{w:W0})).s===403,'before a key exists nobody can switch');
{const src=fs.readFileSync('/tmp/pw1.mjs','utf8');for(const [i,kp] of [[1,[fp(K1)]],[2,[fp(K1),fp(K1)]],[3,[fp(K1),fp(K2),fp('c'.repeat(64))]],[4,[]]].entries()){const f=`/tmp/pwk${i}.mjs`;fs.writeFileSync(f,src.replace(/const KEY_PRINTS = \[[^\]]*\];/,'const KEY_PRINTS = '+JSON.stringify(kp)+';'));const Wk=(await import(f+'?'+Date.now())).default;sql.exec('UPDATE party SET on_at='+Date.now());await sweep(HOST,env,Wk);ok((await act('on',0,{w:Wk})).s===403,'switch refused with '+kp.length+' keys')}sql.exec('UPDATE party SET rev=0,on_at=0')}sql.exec('UPDATE party SET on_at='+Date.now());await sweep(HOST,env,W0);sql.exec('UPDATE party SET on_at=0');await sweep(HOST,env,W0);await sweep('abc.nyc-explorer-nye.pages.dev',env,W0);
let a=await act('on',0);ok(a.ok&&a.rev===1&&a.left>4*3600e3-1000&&a.left<=4*3600e3,'on 4h '+a.left);
for(const f of files){const r=await get('/'+f);ok(Buffer.from(await r.arrayBuffer()).equals(fs.readFileSync('/tmp/pw1/'+f)),f);ok(r.headers.get('cache-control')==='no-store',f);for(const [k,v] of Object.entries(want))ok(r.headers.get(k)===v,f+' '+k)}
await sweep('abc.nyc-explorer-nye.pages.dev');await sweep(HOST,{ASSETS});
broken=99;await sweep();broken=0;await act('on',3);broken=1;ok((await (await get('/index.html')).text())!==info&&broken===0,'one hiccup is retried');broken=0;
// restart with the second key: clock starts again
sql.prepare('UPDATE party SET on_at=?').run(Date.now()-3*3600e3);a=await act('on',1,{key:K2});ok(a.ok&&a.rev===2&&a.left>4*3600e3-1000,'restart by second key');
{const [x,y]=await Promise.all([act('on',2),act('off',2)]);ok((x.ok===true)+(y.ok===true)===1,'two taps at once: exactly one wins')}
sql.prepare('UPDATE party SET rev=2,on_at=?').run(Date.now());a=await act('off',2);ok(a.ok&&a.left===0&&a.rev===3);await sweep();
ok((await act('on',2)).ok===false,'a late ON after OFF does nothing');ok((await act('look',0)).left===0);await sweep();
const set=v=>sql.prepare('UPDATE party SET on_at=?').run(v),H=3600e3;
for(const [v,open] of [[Date.now()-4*H+60000,1],[Date.now()-4*H-1,0],[Date.now()+5*H,0],[0,0]]){set(v);ok(((await (await get('/index.html')).text())!==info)===!!open,v)}
const real=Date.now;set(real()-H);Date.now=()=>real()+3*H+1;ok((await (await get('/index.html')).text())===info,'closes by itself');Date.now=real;
const src=fs.readFileSync('/tmp/pw1/_worker.js','utf8');ok(!/\bdemo\b/i.test(src.match(/prepare\('[^']*'/g).join(' '))&&/party/.test(src),'SQL names only party');
for(const bad of ["rev='invalid'","rev=-1","rev=1.5","on_at='x'","on_at=-5","on_at=1.5"]){mk();sql.exec('UPDATE party SET rev=1,on_at='+Date.now());const was=assetHits;sql.exec('UPDATE party SET '+bad);for(const f of ['index.html','js/party-walk.js']){const t=await (await get('/'+f)).text();ok(t===(f.endsWith('.js')?'closed':info),'odd row closed: '+bad+' '+f)}ok(assetHits===was,'odd row touches no file');const r=await act('on',1);ok(r.s===503&&r.error==='unknown','odd row: switch refuses '+bad)}
sql.exec('DELETE FROM party');ok((await (await get('/index.html')).text())===info,'missing row closed');ok((await act('look',0)).s===503,'missing row: switch unknown');
// P1b checker: real worker must equal the tested one with only the key line changed
{const V=(...a)=>{try{return x('python3',['-I',here+'verify-pack.py',...a],{stdio:'pipe'}).toString()}catch(e){return 'STOP '+e.stdout}};const L='/tmp/pw-list.txt';x('bash',['-c',`cd '${SITE}' && find . -type f ! -name '*.zip' | sort | xargs sha256sum > ${L}`]);
const R1='1'.repeat(64),R2='2'.repeat(64);fs.rmSync('/tmp/pwr',{recursive:true,force:true});fs.cpSync('/tmp/pw1','/tmp/pwr',{recursive:true});fs.writeFileSync('/tmp/pwr/_worker.js',fs.readFileSync('/tmp/pw1/_worker.js','utf8').replace(/^const KEY_PRINTS = \[[^\]\n]*\];/m,'const KEY_PRINTS = ["'+R1+'", "'+R2+'"];'));
ok(V('/tmp/pwr',L,R1+','+R2,'/tmp/pw1/_worker.js').startsWith('PASS'),'real worker = tested + keys');ok(V('/tmp/pwr',L,R2+','+R1,'/tmp/pw1/_worker.js').startsWith('STOP'),'key order matters');
fs.appendFileSync('/tmp/pwr/_worker.js','\n//x');ok(V('/tmp/pwr',L,R1+','+R2,'/tmp/pw1/_worker.js').startsWith('STOP'),'changed worker refused');
fs.writeFileSync('/tmp/pwr/_worker.js','export default {}');ok(V('/tmp/pwr',L,R1+','+R2,'/tmp/pw1/_worker.js').startsWith('STOP'),'other worker refused');
ok(V('/tmp/pw0','-','-','/tmp/pw0/_worker.js').startsWith('PASS'),'upload A checks');fs.cpSync('/tmp/pw0','/tmp/pwa',{recursive:true});fs.writeFileSync('/tmp/pwa/x.js','1');ok(V('/tmp/pwa','-','-','/tmp/pw0/_worker.js').startsWith('STOP'),'A with an extra file refused');fs.rmSync('/tmp/pwa',{recursive:true});fs.rmSync('/tmp/pwr',{recursive:true})}
sql.exec('DROP TABLE party');await sweep();ok((await act('look',0)).s===503,'no table: switch says unknown, never creates it');ok(!/CREATE|INSERT/.test(src.replace(/\/\/[^\n]*/g,'')),'worker never creates or fills the table');
console.log(n,'checks passed,',files.length,'files');
