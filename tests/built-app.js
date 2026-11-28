import {readFileSync} from 'node:fs';

const index=new URL('../dist/index.html',import.meta.url);
export const html=readFileSync(index,'utf8');
export const entry=new URL(html.match(/<script type="module" src="([^"]+)"/)[1],index);
export const stylesheet=html.match(/<link rel="stylesheet" href="\.\/([^"]+)"/)[1];
export const load=name=>import(new URL(name,entry));
