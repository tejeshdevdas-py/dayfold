'use strict';
const fs = require('node:fs');
const { buildSync } = require('esbuild');
const path = require('node:path');
const root = path.join(__dirname, '..');
for (const [file, globalName, contents] of [
  ['realtime','DayRealtime','export {RealtimeClient} from "@supabase/realtime-js"'],
  ['pack','DayPack','import LZ from "lz-string"; export const {compressToUTF16, decompressFromUTF16} = LZ'],
]) {
  buildSync({
    stdin:{contents,resolveDir:root}, bundle:true, platform:'browser',format:'iife',globalName,
    minify:true,target:'es2020',supported:{'template-literal':false},legalComments:'inline',charset:'ascii',
    banner:{js:'/*! See vendor/EXTENSIONS-LICENSE.txt */'},outfile:path.join(root,'vendor',file+'.js'),
  });
}
const notes=['@supabase/realtime-js/LICENSE','@supabase/phoenix/LICENSE.md','lz-string/LICENSE','tslib/LICENSE.txt']
 .map(file=>file+'\n\n'+fs.readFileSync(path.join(root,'node_modules',file),'utf8').replaceAll('\r\n','\n').trim());
fs.writeFileSync(path.join(root,'vendor','EXTENSIONS-LICENSE.txt'),notes.join('\n\n')+'\n');
