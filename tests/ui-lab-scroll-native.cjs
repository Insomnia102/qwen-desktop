// Optional real-layout regression: node tests/ui-lab-scroll-native.cjs (after pnpm build).
// Uses only a local mock API; never calls a model or reads model credentials.
const path = require('node:path')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const flags =
    process.platform === 'linux'
      ? ['--no-sandbox', '--disable-gpu', '--headless', '--ozone-platform=headless']
      : []
  const child = spawnSync(require('electron'), [...flags, __filename], {
    env,
    stdio: 'inherit',
    timeout: 35000
  })
  if (child.error) throw child.error
  process.exit(child.status ?? 1)
}
const { app, BrowserWindow } = require('electron')
const { build } = require('esbuild')
const root = path.dirname(__dirname)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
app.disableHardwareAcceleration()
const deadline = setTimeout(() => app.exit(2), 30000)
const fixtureSource = `import {openSkillTests} from './src/renderer/src/skill-tests-panel';
const cases=[{id:'one',name:'First completed scenario',prompt:'Task one',files:[],checks:[{kind:'file-exists',path:'result.txt'}]},{id:'two',name:'Second running scenario',prompt:'Task two',files:[],checks:[{kind:'file-exists',path:'result.txt'}]}];
const suite={id:'suite',revision:'rev',scope:'user',name:'Long live report',skillId:'skill',skillName:'demo',sourceCwd:null,modelProfileId:null,permissionMode:'yolo',invocation:'explicit',useMcp:false,timeoutSeconds:600,maxTurns:60,maxToolCalls:150,cases};
const messages=Array.from({length:32},(_,i)=>({id:'m'+i,role:i%2?'assistant':'user',source:i%2?'agent':'actor',at:'2026-12-02',text:'Message '+i+'\\n\\n'+Array.from({length:5},(_,j)=>'Line '+j+' of message '+i+': a long useful paragraph explaining the mock task and its progress.').join('\\n\\n')}));
const first={id:'one',name:'First completed scenario',status:'running',answer:'Final answer',checks:[],trace:[],artifacts:[],dialogue:messages};
const second={id:'two',name:'Second running scenario',status:'running',answer:'Working',checks:[],trace:[],artifacts:[],dialogue:[{id:'second-start',role:'user',source:'initial',at:'2026-12-02',text:'Task two'}]};
const batch={id:'run',suiteId:'suite',name:'Long live report',purpose:'test',scope:'user',skillName:'demo',skillRevision:'revision',suiteSnapshot:suite,status:'running',createdAt:'2026-12-02',modelLabel:'Fixture',sourceCwd:null,cases:[first,second]};
const listeners=new Set();let reads=0;
const api={getSkills:async()=>({ok:true,value:{entries:[]}}),getStudio:async()=>({ok:true,value:{profiles:[]}}),getSkillTests:async()=>({ok:true,value:{suites:[suite],runs:[batch],activeBatchId:'run',permissions:[],inputs:[{id:'pending-native',batchId:'run',caseId:'two',reason:'Choose a service'}]}}),getSkillTestRun:async()=>{reads++;return {ok:true,value:structuredClone(batch)}},replySkillTest:async(id,text)=>{globalThis.lastNativeReply=text;return {ok:true}},onSkillTestEvent:cb=>{listeners.add(cb);return()=>listeners.delete(cb)}};
globalThis.fixture={get reads(){return reads},emit(){first.dialogue.push({id:'update-'+reads,role:'assistant',source:'agent',at:'2026-12-02',text:'New streamed update '+reads});second.trace.push({at:'now',type:'text',text:'Update '+reads});for(const cb of listeners)cb({type:'changed',batchId:'run',active:true})},batch};
openSkillTests(api,true,()=>{});`
app.whenReady().then(async () => {
  let directory, window
  let exitCode = 0
  try {
    directory = await fs.mkdtemp(path.join(tmpdir(), 'qwen-native-scroll-'))
    const bundle = await build({
      stdin: { resolveDir: root, contents: fixtureSource },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      write: false
    })
    const assets = path.join(root, 'out/renderer/assets')
    const cssName = (await fs.readdir(assets)).find((name) => name.endsWith('.css'))
    if (!cssName) throw Error('Run pnpm build before this native UI check')
    const css = await fs.readFile(path.join(assets, cssName), 'utf8')
    const html =
      '<!doctype html><html data-theme="dark" lang="ru"><head><meta charset="utf-8"><style>' +
      css +
      '</style></head><body><script>' +
      bundle.outputFiles[0].text.replaceAll('</script', '<\\/script') +
      '</script></body></html>'
    const file = path.join(directory, 'report.html')
    await fs.writeFile(file, html)
    window = new BrowserWindow({
      show: false,
      width: 1250,
      height: 920,
      webPreferences: { offscreen: true, backgroundThrottling: false }
    })
    await window.loadFile(file)
    // Ozone's headless display can report a 1x1 desktop; retain a realistic layout viewport.
    window.webContents.enableDeviceEmulation({
      screenPosition: 'desktop',
      screenSize: { width: 1250, height: 920 },
      viewPosition: { x: 0, y: 0 },
      viewSize: { width: 1250, height: 920 },
      deviceScaleFactor: 1,
      scale: 1
    })
    const run = (js) => window.webContents.executeJavaScript(js)
    for (let i = 0; i < 80; i++) {
      if (await run('!!document.querySelector("[data-test-run]")')) break
      await sleep(25)
    }
    await run('document.querySelector("[data-test-run]").click()')
    for (let i = 0; i < 80; i++) {
      if (await run('!!document.querySelector(".test-case-result")')) break
      await sleep(25)
    }

    await run(
      `document.querySelector('[data-key=one]').open=true;document.querySelector('[data-key="one:dialogue"]').open=true;`
    )
    await sleep(350)
    const results = []
    for (const top of [1200, 3000, 7000]) {
      await run(`document.querySelector('.studio-detail').scrollTop=${top}`)
      await sleep(50)
      const before = await run(
        `({top:document.querySelector('.studio-detail').scrollTop,reads:fixture.reads,html:document.querySelector('[data-key=one]').getBoundingClientRect().toJSON()})`
      )
      await run(
        `(()=>{globalThis.originalCase=document.querySelector('[data-key=one]');globalThis.originalMessage=document.querySelector('[data-view-anchor=\"one:message:m10\"]');const text=originalMessage.querySelector('p').firstChild;const range=document.createRange();range.setStart(text,0);range.setEnd(text,Math.min(8,text.textContent.length));getSelection().removeAllRanges();getSelection().addRange(range);fixture.emit()})()`
      )
      await sleep(150)
      const after = await run(
        `({top:document.querySelector('.studio-detail').scrollTop,reads:fixture.reads,open:document.querySelector('[data-key="one:dialogue"]').open})`
      )
      const retained = await run(
        `({caseNode:originalCase===document.querySelector('[data-key=one]'),messageNode:originalMessage===document.querySelector('[data-view-anchor=\"one:message:m10\"]'),selection:getSelection().toString()})`
      )
      assert.equal(after.top, before.top)
      assert.ok(retained.caseNode && retained.messageNode)
      assert.ok(retained.selection.length > 0)
      results.push({ before, after, retained, delta: after.top - before.top })
    }
    await run(
      `(()=>{const root=document.querySelector('.studio-detail');root.scrollTop=3000;globalThis.readingNode=Array.from(document.querySelectorAll('.test-dialogue-message')).find(n=>{const r=n.getBoundingClientRect();return r.bottom>root.getBoundingClientRect().top&&r.top<root.getBoundingClientRect().bottom});globalThis.readingTop=readingNode.getBoundingClientRect().top;fixture.batch.cases[0].checks.push({check:{kind:'file-exists',path:'output/report.json'},passed:true,detail:'Completed file check'});fixture.emit()})()`
    )
    await sleep(100)
    const inserted = await run(
      `({before:readingTop,after:readingNode.getBoundingClientRect().top,connected:readingNode.isConnected})`
    )
    assert.ok(inserted.connected)
    assert.ok(Math.abs(inserted.after - inserted.before) < 1, JSON.stringify(inserted))
    console.log('NATIVE_INSERT_ABOVE', JSON.stringify(inserted))
    await run(
      `(()=>{document.querySelector('[data-key=two]').open=true;const text=document.querySelector('.test-live-reply textarea');text.value='worker';text.dispatchEvent(new Event('input',{bubbles:true}));globalThis.originalInput=text;text.focus();text.setSelectionRange(1,4);fixture.emit()})()`
    )
    await sleep(100)
    const input = await run(
      `({same:originalInput===document.querySelector('.test-live-reply textarea'),value:document.querySelector('.test-live-reply textarea').value,start:document.querySelector('.test-live-reply textarea').selectionStart})`
    )
    assert.ok(input.same)
    assert.equal(input.value, 'worker')
    assert.equal(input.start, 1)
    await run(
      `originalInput.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`
    )
    await sleep(30)
    assert.equal(await run('lastNativeReply'), 'worker')
    console.log('NATIVE_INPUT', JSON.stringify(input))
    console.log('SCROLL_RESULTS', JSON.stringify(results))

    console.log(
      'PASS native Electron: long live report scroll, retained reader/selection, insertion above viewport and live reply/caret/submission'
    )
  } catch (error) {
    console.error(error)
    exitCode = 1
  } finally {
    clearTimeout(deadline)
    window?.destroy()
    if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 })
    app.exit(exitCode)
  }
})
