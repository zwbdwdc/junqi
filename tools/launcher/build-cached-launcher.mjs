import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {planPayload,verifyArchiveListing} from './payload-files.mjs';
const options={root:path.resolve(import.meta.dirname,'../..'),runtime:'release/win-unpacked',output:'release/军棋暗战-便携版.exe',work:null,sevenzip:null};
for(let i=2;i<process.argv.length;i+=2){const name=process.argv[i].slice(2);assert.ok(name in options,'Unknown argument');options[name]=process.argv[i+1];assert.ok(options[name]);}
const root=path.resolve(options.root), runtime=path.resolve(root,options.runtime), output=path.resolve(root,options.output);
const work=options.work?path.resolve(root,options.work):fs.mkdtempSync(path.join(root,'analysis/cached-build-'));
fs.mkdirSync(work,{recursive:true});fs.mkdirSync(path.dirname(output),{recursive:true});
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version;
const pnpm=path.join(root,'node_modules/.pnpm');
const asarPackage=fs.readdirSync(pnpm).find(name=>name.startsWith('@electron+asar@'));
assert.ok(asarPackage,'Install the existing Electron builder dependencies first');
const asar=createRequire(import.meta.url)(path.join(pnpm,asarPackage,'node_modules/@electron/asar'));
const packedVersion=JSON.parse(asar.extractFile(path.join(runtime,'resources/app.asar'),'package.json')).version;
assert.equal(packedVersion,version,'Runtime app.asar version differs from project; build the runtime first');
const executable=fs.readdirSync(runtime).find(name=>name.endsWith('.exe')&&!/crashpad|notification/i.test(name));
assert.ok(executable);assert.match(version,/^\d+\.\d+\.\d+$/);
const entries=[];
function scan(directory){
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    assert.ok(!entry.isSymbolicLink());
    const full=path.join(directory,entry.name);
    if(entry.isDirectory())scan(full);
    else {
      assert.ok(entry.isFile());
      entries.push({name:path.relative(runtime,full).replaceAll('\\','/'),size:fs.statSync(full).size,sha256:sha(full)});
    }
  }
}
scan(runtime);
const {files,list}=planPayload(entries);
const listFile=path.join(work,'payload-files.txt');
fs.writeFileSync(listFile,list,'utf8');
const sevenDirectory=fs.readdirSync(pnpm).find(name=>name.startsWith('7zip-bin@'));
let seven=options.sevenzip;
if(!seven&&sevenDirectory)seven=path.join(pnpm,sevenDirectory,'node_modules/7zip-bin/win/x64/7za.exe');
if(!seven){const cache=path.join(process.env.LOCALAPPDATA,'electron-builder/Cache');for(const family of fs.readdirSync(cache).filter(name=>name.startsWith('7zip@')))for(const build of fs.readdirSync(path.join(cache,family))){const file=path.join(cache,family,build,'bin/7za.exe');if(fs.existsSync(file))seven=file;}}
assert.ok(seven,'Build Electron once to populate its 7-Zip cache, or pass --sevenzip');
const zip=path.join(work,'payload.zip');assert.ok(!fs.existsSync(zip),'Use a fresh build work directory');
function run(command,args,cwd,env){const result=spawnSync(command,args,{cwd,env:env?{...process.env,...env}:process.env,windowsHide:true,encoding:'utf8',timeout:180000,maxBuffer:2**20});if(result.status!==0)throw new Error(result.error?.message||result.stderr||result.stdout);return result.stdout;}
run(seven,['a','-tzip','-mx=5','-scsUTF-8',zip,'@'+listFile],runtime);
verifyArchiveListing(files,run(seven,['l','-slt','-ba','-sccUTF-8',zip],runtime));
// An upgrade can inherit this file from an installed Electron runtime. Its
// exact digest is checked if present, but no copy is shipped or installed.
const legacyLoader=entries.find(f=>f.name.toLowerCase()==='vulkan-1.dll')??null;
const manifest={version,executable,sha256:sha(zip),files,legacyLoader};
const manifestFile=path.join(work,'payload.json');fs.writeFileSync(manifestFile,JSON.stringify(manifest));
const assembly=path.join(work,'Version.cs');fs.writeFileSync(assembly,`using System.Reflection;\n[assembly: AssemblyTitle("军棋")]\n[assembly: AssemblyProduct("军棋")]\n[assembly: AssemblyVersion("${version}.0")]\n[assembly: AssemblyFileVersion("${version}.0")]\n[assembly: AssemblyInformationalVersion("${version}")]\n`);
const source=path.join(import.meta.dirname,'CachedLauncher.cs');
const compiler=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const helper=path.join(work,'cache-runner.exe');
run(compiler,['/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',`/out:${helper}`,`/win32icon:${path.join(root,'icon.ico')}`,
  '/r:System.Core.dll','/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Web.Extensions.dll','/r:System.Windows.Forms.dll','/r:System.Drawing.dll',
  `/resource:${manifestFile},payload.json`,source,assembly],root);
const builderPackage=fs.readdirSync(pnpm).find(name=>name.startsWith('app-builder-lib@'));
assert.ok(builderPackage);
const includes=path.join(pnpm,builderPackage,'node_modules/app-builder-lib/templates/nsis/include');
const windowsTools=createRequire(import.meta.url)(path.join(pnpm,builderPackage,'node_modules/app-builder-lib/out/toolsets/windows.js'));
// Use the builder's official download/checksum/cache path on clean machines too.
const [makensis,pluginRoot]=await Promise.all([windowsTools.getMakeNsisPath(null),windowsTools.getNsisPluginsPath(null)]);
const plugins=path.join(pluginRoot,'x86-unicode');
const nsis=path.join(work,'cached-launcher.nsi');
const escape=value=>value.replaceAll('$','$$').replaceAll('"','$\\"');
const template=fs.readFileSync(path.join(import.meta.dirname,'CachedLauncher.nsi'),'utf8');
const definitions={OUTPUT:output,HELPER:helper,PAYLOAD:zip,ICON:path.join(root,'icon.ico'),VERSION:version+'.0',INCLUDES:includes,PLUGINS:plugins};
fs.writeFileSync(nsis,'\ufeff'+Object.entries(definitions).map(([name,value])=>'!define '+name+' "'+escape(value)+'"').join('\n')+'\n'+template);
run(makensis.path,['/V2',nsis],root,makensis.env);
const report={version,output,executableSha256:sha(output),payloadSha256:manifest.sha256,asarSha256:sha(path.join(runtime,'resources/app.asar')),files:files.length,unpackedBytes:files.reduce((total,file)=>total+file.size,0),launcherSourceSha256:sha(source),nsisSourceSha256:sha(path.join(import.meta.dirname,'CachedLauncher.nsi')),helperSha256:sha(helper),manifestFile};
fs.writeFileSync(path.join(work,'build.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
