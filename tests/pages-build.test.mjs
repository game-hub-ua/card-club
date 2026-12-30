import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

test('Pages builder includes and versions the exact public paid-actions module, without exposing the rest of core', () => {
  const dir=mkdtempSync(join(tmpdir(),'club-pages-test-'));
  try {
    const put=(path,content)=>{const file=join(dir,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,content);};
    put('index.html','<meta name="club-build" content="development"><script type="module" src="./club-core.js"></script>');
    put('club-core.js',"import './core/paid-actions.mjs';");
    put('core/paid-actions.mjs','export const publicModule=true;');
    put('core/private-test.mjs','export const privateModule=true;');
    put('core/other-test.mjs','export const otherModule=true;');
    mkdirSync(join(dir,'scripts'));
    copyFileSync(new URL('../scripts/build-pages.mjs',import.meta.url),join(dir,'scripts/build-pages.mjs'));
    execFileSync('git',['init','-q'],{cwd:dir});
    execFileSync('git',['add','.'],{cwd:dir});
    const build='a'.repeat(40);
    execFileSync(process.execPath,['scripts/build-pages.mjs'],{cwd:dir,env:{...process.env,GITHUB_SHA:build}});
    assert.equal(readFileSync(join(dir,'dist/core/paid-actions.mjs'),'utf8'),'export const publicModule=true;');
    assert.match(readFileSync(join(dir,'dist/club-core.js'),'utf8'),new RegExp('paid-actions\\.mjs\\?v='+build));
    assert.ok(!existsSync(join(dir,'dist/core/private-test.mjs')));
    assert.ok(!existsSync(join(dir,'dist/core/other-test.mjs')));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
