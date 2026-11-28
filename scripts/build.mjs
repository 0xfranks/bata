import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync,mkdtempSync,renameSync,rmSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {basename,join,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
process.chdir(root);
const listFiles = directory => readdirSync(directory,{recursive:true,withFileTypes:true})
  .filter(entry=>entry.isFile())
  .map(entry=>relative(directory,join(entry.parentPath,entry.name)).split(sep).join('/'))
  .sort();
function fingerprint(directory,files,seed='') {
  const hash=createHash('sha256').update(seed);
  for(const file of files) {
    const digest=createHash('sha256').update(readFileSync(join(directory,file))).digest('hex');
    hash.update(JSON.stringify([file,digest]));
  }
  return hash.digest('hex').slice(0,16);
}

const output=mkdtempSync(join(root,'node_modules/.bata-build-'));
try {
  const result=spawnSync(process.execPath,['node_modules/typescript/bin/tsc','--outDir',join(output,'js')],{stdio:'inherit'});
  if(result.status!==0) {
    process.exitCode=result.status??1;
  } else {
    const referenceFiles=new Set(['ejercicios-de-lectura-i.pdf','original-sheet.png']);
    for(const path of ['manifest.webmanifest','assets']) {
      cpSync(path,join(output,path),{recursive:true,filter:source=>!referenceFiles.has(basename(source))});
    }
    const html=readFileSync('index.html','utf8');
    const css=readFileSync('style.css','utf8');
    // Version the entire module graph together. Every relative import stays in
    // the same build, even when an older service worker still controls the page.
    const jsVersion=fingerprint(join(output,'js'),listFiles(join(output,'js')),html);
    const jsDirectory=`js-${jsVersion}`;
    const stylesheet=`style-${createHash('sha256').update(css).digest('hex').slice(0,16)}.css`;
    renameSync(join(output,'js'),join(output,jsDirectory));
    writeFileSync(join(output,stylesheet),css);
    writeFileSync(join(output,'index.html'),html.replace('./js/app.js',`./${jsDirectory}/app.js`).replace('./style.css',`./${stylesheet}`));

    // Keep the offline cache in sync with every file deployed to Pages.
    const files=listFiles(output);
    const worker=readFileSync('sw.js','utf8');
    const version=fingerprint(output,files,worker);
    writeFileSync(join(output,'sw.js'),`const VERSION = ${JSON.stringify(version)};\nconst FILES = ${JSON.stringify(files)};\n\n${worker}`);
    rmSync('dist',{recursive:true,force:true});
    renameSync(output,'dist');
    console.log('Static site built in dist/');
  }
} finally {
  rmSync(output,{recursive:true,force:true});
}
