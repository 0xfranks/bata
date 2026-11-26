import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,cpSync,rmSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
process.chdir(root);
rmSync('dist',{recursive:true,force:true});
const result=spawnSync(process.execPath,['node_modules/typescript/bin/tsc'],{stdio:'inherit'});
if(result.status!==0)process.exit(result.status??1);
mkdirSync('dist',{recursive:true});
for(const path of ['index.html','style.css','manifest.webmanifest','assets'])cpSync(path,`dist/${path}`,{recursive:true});

// Keep the offline cache in sync with every file deployed to Pages.
const files = readdirSync('dist',{recursive:true,withFileTypes:true})
  .filter(entry=>entry.isFile())
  .map(entry=>relative('dist',join(entry.parentPath,entry.name)).split(sep).join('/'))
  .sort();
const worker = readFileSync('sw.js','utf8');
const hash = createHash('sha256').update(worker);
for(const file of files) {
  const digest = createHash('sha256').update(readFileSync(join('dist',file))).digest('hex');
  hash.update(JSON.stringify([file,digest]));
}
const version = hash.digest('hex').slice(0,16);
writeFileSync('dist/sw.js',`const VERSION = ${JSON.stringify(version)};\nconst FILES = ${JSON.stringify(files)};\n\n${worker}`);
console.log('Static site built in dist/');
