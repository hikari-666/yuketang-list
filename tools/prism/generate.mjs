import {readFileSync,writeFileSync} from 'node:fs';
import {buildTokens} from './tokens.mjs';
const sourceURL = new URL('../../yuketang-list.user.js',import.meta.url);
const source = readFileSync(sourceURL,'utf8');
const a='/* PRISM:TOKENS */ ',z=' /* PRISM:END */',left=source.indexOf(a),right=source.indexOf(z);
if(left<0||right<left||source.indexOf(a,left+1)!==-1||source.indexOf(z,right+1)!==-1)throw Error('Unexpected token boundary');
const next=JSON.stringify(buildTokens()),check=process.argv.includes('--check');
if(check){if(source.slice(left+a.length,right)!==next)throw Error('Release uses stale optical tokens');console.log('Optical tokens match all three pinned libraries.');}
else writeFileSync(sourceURL,source.slice(0,left+a.length)+next+source.slice(right));