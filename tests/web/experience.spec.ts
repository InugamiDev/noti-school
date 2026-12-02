import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const artifacts=fileURLToPath(new URL('./artifacts/',import.meta.url));
const id='11111111-1111-4111-8111-111111111111';
const error={error:{code:'provider_unavailable',message:'Synthetic unavailable fixture',request_id:id,retryable:false,capability:'answers'}};
const capability={state:'disabled',reason:'not_configured'};
async function fixture(page:Page){await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;if(path.endsWith('/capabilities'))return route.fulfill({json:{mode:'disabled',answers:{state:'available',reason:'ready'},indexing:capability,discovery:capability,google:capability,email:capability,password:capability,passkey:capability,identity:capability}});if(path.endsWith('/institutions'))return route.fulfill({json:{items:[{id,slug:'demo',name:'Demo university · synthetic test',kind: 'school', domains: [], coverage: 'synthetic_demo'}],next_cursor:null}});return route.fulfill({status:503,json:error});});}
// The cold-load splash covers the hero until the app has mounted; frames are compared only after it is gone.
async function canvasShot(page:Page,name:string){await expect(page.locator('#splash')).toHaveCount(0);const canvas=page.locator('canvas');await expect(canvas).toBeVisible();const hide=await page.addStyleTag({content:'.hero-content,.motion-control,.archive-shade{visibility:hidden!important}'});const bytes=await canvas.screenshot({path:`${artifacts}${name}.png`,animations:'allow'});await hide.evaluate(el=>el.remove());return createHash('sha256').update(bytes).digest('hex');}
// A still canvas: two consecutive frames are identical. A scene that is still moving never gets
// there, so this fails (it does not pass) when pause or reduced motion does not stop the animation.
async function settledShot(page:Page,name:string){let previous=await canvasShot(page,name);await expect.poll(async()=>{await page.waitForTimeout(250);const next=await canvasShot(page,name);const same=next===previous;previous=next;return same;},{timeout:40_000,intervals:[0],message:`${name}: the canvas never became still`}).toBe(true);return previous;}
test.beforeAll(async()=>{await mkdir(artifacts,{recursive:true});});
for(const size of [{name:'desktop',width:1440,height:900},{name:'wide',width:1920,height:1080},{name:'mobile',width:390,height:844}])test(`render ${size.name}: scene, responsive prompt, keyboard, failure`,async({page})=>{
 await page.setViewportSize(size);await fixture(page);await page.goto('/');await expect(page.getByRole('heading',{name:'noti.school',exact:true})).toBeVisible();await page.waitForTimeout(2200);
 // Software WebGL cannot capture a surface taller than 8192 px while the canvas is live: the context is
 // lost and Chromium blocks WebGL for later tests. The full-page shot is capped at 8000 px.
 const tall=await page.evaluate(()=>document.documentElement.scrollHeight);await page.screenshot({path:`${artifacts}${size.name}.png`,fullPage:true,clip:{x:0,y:0,width:size.width,height:Math.min(tall,8000)}});await page.screenshot({path:`${artifacts}${size.name}-viewport.png`});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const prompt=page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ });await prompt.fill('Tôi có thể tìm quy chế học vụ và các biểu mẫu chính thức ở đâu? '.repeat(3));
 expect(await prompt.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})).toBe(true);
 await page.keyboard.press('Tab');await expect(page.getByLabel(/^(Answer language|Ngôn ngữ trả lời)$/)).toBeFocused();
 await page.getByRole('button', { name: /^(Ask|Hỏi)$/ }).click();await expect(page.getByRole('alert')).toContainText('Answers are temporarily unavailable');
 await expect(prompt).toHaveValue(/Tôi có thể/);await page.getByRole('link',{name:/^(Sign in|Đăng nhập)$/}).first().click();
 // The Vietnamese question set the answer language, and the account page follows it; site navigation keeps the chosen language.
 await expect(page.getByRole('heading',{name:/^(Welcome to noti\.school|Chào mừng đến với noti\.school)$/})).toBeVisible();
 await expect(page.getByText(/Sign-in availability is not confirmed\.|Chưa xác nhận được tình trạng đăng nhập\./)).toBeVisible();await expect(page.locator('form').getByRole('button',{name:/^(Sign in|Đăng nhập)$/})).toHaveCount(0);await expect(page.getByRole('button',{name:/passkey/i})).toHaveCount(0);
 await page.getByRole('link',{name:/^(Sources|Nguồn)$/}).click();await expect(page.getByRole('alert')).toContainText('unavailable');
 await page.goto('/#/');await expect(page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ })).toHaveValue(/Tôi có thể/);
});
test('available identity still reports a failed sign-in request without claiming success',async({page})=>{
 await fixture(page);await page.route('**/api/v1/capabilities',route=>route.fulfill({json:{mode:'disabled',answers:capability,indexing:capability,discovery:capability,google:capability,email:capability,password:{state:'available',reason:'ready'},passkey:capability,identity:{state:'available',reason:'ready'}}}));
 await page.goto('/#/auth');await page.getByLabel('Email',{exact:true}).fill('synthetic@example.test');await page.getByLabel('Password',{exact:true}).fill('synthetic-password');const submit=page.locator('form').getByRole('button',{name:'Sign in',exact:true});await expect(submit).toBeEnabled();await submit.click();await expect(page.getByRole('alert')).toContainText('unavailable');
});
for(const size of [{name:'desktop',width:1440,height:900},{name:'wide',width:1920,height:1080},{name:'mobile',width:390,height:844}])test(`actual canvas pixels move, pause, and reduced-motion remain stable: ${size.name}`,async({page})=>{
 // Stabilised, not weakened. The scene is drawn by software WebGL (SwiftShader) and each full-canvas
 // screenshot at 1920x1080 takes seconds, so on the shared homelab the wide case failed in two ways,
 // both reproduced at the base commit with 10 busy cores:
 // 1. "Test timeout of 30000ms exceeded": the test needs about 21 s on an idle machine. The budget
 //    is now 180 s; no wait was shortened.
 // 2. paused-a differed from paused-b: 150 ms (pause) or 1000 ms (reload) was not always enough for
 //    the last drawn frame to reach the screen, so the first "still" frame was a stale one. The first
 //    frame is now taken once two consecutive frames agree (settledShot), and the original check
 //    still follows: 550 ms later the canvas must be that same frame.
 test.setTimeout(180_000);
 await page.setViewportSize(size);await fixture(page);await page.goto('/');await page.waitForTimeout(2500);
 const first=await canvasShot(page,`${size.name}-motion-a`);await page.waitForTimeout(550);const second=await canvasShot(page,`${size.name}-motion-b`);expect(first).not.toBe(second);
 await page.getByRole('button',{name:'Pause animation'}).click();await page.waitForTimeout(150);const paused=await settledShot(page,`${size.name}-paused-a`);await page.waitForTimeout(550);expect(await canvasShot(page,`${size.name}-paused-b`)).toBe(paused);
 await page.emulateMedia({reducedMotion:'reduce'});await page.reload();await page.waitForTimeout(1000);const reduced=await settledShot(page,`${size.name}-reduced-a`);await page.waitForTimeout(550);expect(await canvasShot(page,`${size.name}-reduced-b`)).toBe(reduced);
 // Decode actual screenshot pixels, independently of any DOM scene marker.
 const sharp=createRequire(new URL('../../apps/web/package.json',import.meta.url))('sharp');const stats=await sharp(`${artifacts}${size.name}-motion-a.png`).stats();expect(Math.max(...stats.channels.map((c:{stdev:number})=>c.stdev))).toBeGreaterThan(5);
 await writeFile(`${artifacts}${size.name}-canvas-evidence.json`,JSON.stringify({motionHashes:[first,second],pausedHash:paused,reducedHash:reduced,channelStandardDeviation:stats.channels.map((c:{stdev:number})=>c.stdev)},null,2));
});
test('WebGL failure retains bitmap and usable composer',async({page})=>{
 await page.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type:string,...args:unknown[]){if(type==='webgl2'||type==='webgl')return null;return original.apply(this,[type,...args] as never); } as typeof original;});
 await fixture(page);await page.goto('/');await expect(page.locator('.archive')).toHaveClass(/fallback/);await expect(page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ })).toBeVisible();await expect(page.locator('.archive img')).toBeVisible();await page.screenshot({path:`${artifacts}webgl-fallback.png`});
});
test('immediate submit, one request, cancellation and context-loss fallback',async({page})=>{
 // The reply is held until Stop waiting is clicked, so a slow software renderer cannot race past the click.
 let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});
 await fixture(page);let calls=0;let headers:Record<string,string>={};await page.route('**/api/v1/answers',async route=>{calls++;headers=route.request().headers();await held;await route.fulfill({status:503,json:error}).catch(()=>{});});
 await page.goto('/');await expect(page.locator('canvas')).toBeVisible();await page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ }).fill('Synthetic test question');const start=Date.now();await page.getByRole('button', { name: /^(Ask|Hỏi)$/ }).click();await expect.poll(()=>calls).toBe(1);expect(Date.now()-start).toBeLessThan(1000);expect(headers['x-noti-csrf']).toBe('1');expect(headers['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/);await page.getByRole('button', { name: /^(Stop waiting|Dừng chờ)$/ }).click();release();await expect(page.getByRole('alert')).toContainText('Processing may continue');expect(calls).toBe(1);
 await page.goto('/#/');await expect(page.locator('canvas')).toBeVisible();await page.locator('canvas').evaluate(el=>el.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));await expect(page.locator('.archive')).toHaveClass(/fallback/);
});
test('offscreen, hidden and disposed scene stops actual WebGL draws',async({page})=>{
 await page.addInitScript(()=>{const target=window as Window&{drawCount:number;simulatedHidden:boolean};target.drawCount=0;target.simulatedHidden=false;Object.defineProperty(document,'hidden',{get:()=>target.simulatedHidden});for(const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced'] as const){const original=WebGL2RenderingContext.prototype[name];Object.defineProperty(WebGL2RenderingContext.prototype,name,{value:function(...args:number[]){target.drawCount++;return Reflect.apply(original,this,args);}});}});
 await page.setViewportSize({width:1440,height:500});await fixture(page);await page.goto('/');const draws=()=>page.evaluate(()=>(window as Window&{drawCount:number}).drawCount);await expect.poll(draws).toBeGreaterThan(0);
 await page.evaluate(()=>{(window as Window&{simulatedHidden:boolean}).simulatedHidden=true;document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(150);const hidden=await draws();await page.waitForTimeout(300);expect(await draws()).toBe(hidden);
 await page.evaluate(()=>{(window as Window&{simulatedHidden:boolean}).simulatedHidden=false;document.dispatchEvent(new Event('visibilitychange'));});await expect.poll(draws).toBeGreaterThan(hidden);
 await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));await page.waitForTimeout(400);const offscreen=await draws();await page.waitForTimeout(300);expect(await draws()).toBe(offscreen);
 await page.getByRole('link',{name:'For institutions'}).click();await expect(page.locator('canvas')).toHaveCount(0);const disposed=await draws();await page.waitForTimeout(300);expect(await draws()).toBe(disposed);
 await writeFile(`${artifacts}lifecycle-draws.json`,JSON.stringify({hidden,offscreen,disposed,afterDisposal:await draws(),hiddenSimulation:'document.hidden override + visibilitychange; offscreen uses real scrolling/IntersectionObserver'},null,2));
});

test('lazy scene import resolving after unmount creates no canvas',async({page})=>{
 await fixture(page);
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 let requested=false;
 await page.route('**/assets/scene-*.js',async route=>{requested=true;await gate;await route.continue();});
 await page.goto('/');
 await expect.poll(()=>requested).toBe(true);
 await page.getByRole('link',{name:'For institutions'}).click();
 release();
 await page.waitForTimeout(500);
 await expect(page.locator('canvas')).toHaveCount(0);
 await page.goto('/#/');
 await expect(page.locator('canvas')).toHaveCount(1);
});

test('instanced GPU resources are released on repeated unmounts',async({page})=>{
 await page.addInitScript(()=>{
  const buffers=new Set<WebGLBuffer>(),programs=new Set<WebGLProgram>();
  const proto=WebGL2RenderingContext.prototype;
  const createBuffer=proto.createBuffer,deleteBuffer=proto.deleteBuffer,createProgram=proto.createProgram,deleteProgram=proto.deleteProgram;
  proto.createBuffer=function(){const value=createBuffer.call(this);if(value)buffers.add(value);return value;};
  proto.deleteBuffer=function(value){if(value)buffers.delete(value);deleteBuffer.call(this,value);};
  proto.createProgram=function(){const value=createProgram.call(this);if(value)programs.add(value);return value;};
  proto.deleteProgram=function(value){if(value)programs.delete(value);deleteProgram.call(this,value);};
  Object.defineProperty(window,'archiveResources',{get:()=>({buffers:buffers.size,programs:programs.size})});
 });
 await fixture(page);await page.goto('/');
 const resources=()=>page.evaluate(()=>(window as Window&{archiveResources:{buffers:number;programs:number}}).archiveResources);
 for(let cycle=0;cycle<3;cycle++){
  if(cycle)await page.goto('/#/');
  await expect(page.locator('canvas')).toBeVisible();
  await expect.poll(async()=>(await resources()).buffers).toBeGreaterThan(0);
  await page.getByRole('link',{name:'For institutions'}).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect.poll(resources).toEqual({buffers:0,programs:0});
 }
 await writeFile(`${artifacts}gpu-disposal.json`,JSON.stringify({cycles:3,...await resources()},null,2));
});

test('entry dolly and submit zoom dispatch immediately without replaying history on return home',async({page})=>{
 await page.addInitScript(()=>{
  const target=window as Window&{cameraDepths:number[];submitTime:number;requestTime:number;requestCount:number};
  target.cameraDepths=[];target.submitTime=0;target.requestTime=0;target.requestCount=0;
  document.addEventListener('submit',()=>{target.submitTime=performance.now();},true);
  const fetch=window.fetch;
  window.fetch=function(input,init){if(String(input).endsWith('/api/v1/answers')){target.requestTime=performance.now();target.requestCount++;}return fetch.call(this,input,init);};
  // The lit instanced batches have identity world transforms, so their model-view
  // translation measures the camera. viewMatrix alone is optimized out by GLSL.
  const cameraUniforms=new WeakMap<WebGL2RenderingContext,WebGLUniformLocation>();
  const proto=WebGL2RenderingContext.prototype;
  const location=proto.getUniformLocation,matrix=proto.uniformMatrix4fv;
  proto.getUniformLocation=function(program,name){const result=location.call(this,program,name);if(result&&!cameraUniforms.has(this)&&name==='modelViewMatrix')cameraUniforms.set(this,result);return result;};
  proto.uniformMatrix4fv=function(...args:Parameters<typeof matrix>){
   if(args[0]===cameraUniforms.get(this)&&target.cameraDepths.length<10000)target.cameraDepths.push(Number(args[2][14]));
   return matrix.apply(this,args);
  };
 });
 await fixture(page);await page.setViewportSize({width:1440,height:900});await page.goto('/');
 await expect(page.locator('canvas')).toBeVisible();await page.waitForTimeout(2300);
 const entry=await page.evaluate(()=>(window as Window&{cameraDepths:number[]}).cameraDepths);
 expect(entry.length).toBeGreaterThan(2);
 expect(entry.at(-1)!-entry[0]!).toBeGreaterThan(0.2);
 await page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ }).fill('Synthetic zoom question');
 await page.evaluate(()=>{(window as Window&{cameraDepths:number[]}).cameraDepths=[];});
 await page.getByRole('button', { name: /^(Ask|Hỏi)$/ }).click();await page.waitForTimeout(700);
 const result=await page.evaluate(()=>{const target=window as Window&{cameraDepths:number[];submitTime:number;requestTime:number;requestCount:number};return {depths:target.cameraDepths,dispatchDelayMs:target.requestTime-target.submitTime,requestCount:target.requestCount};});
 expect(result.dispatchDelayMs).toBeGreaterThanOrEqual(0);expect(result.dispatchDelayMs).toBeLessThan(100);
 expect(result.requestCount).toBe(1);
 expect(Math.max(...result.depths)-entry.at(-1)!).toBeGreaterThan(0.4);
 await expect(page.locator('canvas')).toHaveCount(0);
 await page.evaluate(()=>{(window as Window&{cameraDepths:number[]}).cameraDepths=[];});
 // Navigate within the app: a reload would reset the historical submit counter.
 await page.locator('a.wordmark').click();
 await expect(page.locator('canvas')).toBeVisible();await page.waitForTimeout(2300);
 const returned=await page.evaluate(()=>{const target=window as Window&{cameraDepths:number[];requestCount:number};return {depths:target.cameraDepths,requestCount:target.requestCount};});
 expect(returned.requestCount).toBe(1);
 expect(returned.depths.length).toBeGreaterThan(2);
 expect(returned.depths[0]).toBeLessThan(-13);
 expect(returned.depths.at(-1)!-returned.depths[0]!).toBeGreaterThan(0.2);
 expect(Math.max(...returned.depths)).toBeLessThan(-11.8);
 await page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ }).fill('Synthetic subsequent zoom question');
 await page.evaluate(()=>{(window as Window&{cameraDepths:number[]}).cameraDepths=[];});
 await page.getByRole('button', { name: /^(Ask|Hỏi)$/ }).click();await page.waitForTimeout(700);
 const subsequent=await page.evaluate(()=>{const target=window as Window&{cameraDepths:number[];submitTime:number;requestTime:number;requestCount:number};return {depths:target.cameraDepths,dispatchDelayMs:target.requestTime-target.submitTime,requestCount:target.requestCount};});
 expect(subsequent.requestCount).toBe(2);
 expect(subsequent.dispatchDelayMs).toBeGreaterThanOrEqual(0);expect(subsequent.dispatchDelayMs).toBeLessThan(100);
 expect(Math.max(...subsequent.depths)-returned.depths.at(-1)!).toBeGreaterThan(0.4);
 await writeFile(`${artifacts}camera-request-evidence.json`,JSON.stringify({entryStart:entry[0],entryEnd:entry.at(-1),...result,returned,subsequent},null,2));
});

test('context loss releases scene GPU resources when the fallback starts',async({page})=>{
 await page.addInitScript(()=>{
  const buffers=new Set<WebGLBuffer>(),programs=new Set<WebGLProgram>();
  const proto=WebGL2RenderingContext.prototype;
  const createBuffer=proto.createBuffer,deleteBuffer=proto.deleteBuffer,createProgram=proto.createProgram,deleteProgram=proto.deleteProgram;
  proto.createBuffer=function(){const value=createBuffer.call(this);if(value)buffers.add(value);return value;};
  proto.deleteBuffer=function(value){if(value)buffers.delete(value);deleteBuffer.call(this,value);};
  proto.createProgram=function(){const value=createProgram.call(this);if(value)programs.add(value);return value;};
  proto.deleteProgram=function(value){if(value)programs.delete(value);deleteProgram.call(this,value);};
  Object.defineProperty(window,'archiveResources',{get:()=>({buffers:buffers.size,programs:programs.size})});
 });
 await fixture(page);await page.goto('/');
 const resources=()=>page.evaluate(()=>(window as Window&{archiveResources:{buffers:number;programs:number}}).archiveResources);
 await expect(page.locator('canvas')).toBeVisible();await expect.poll(async()=>(await resources()).buffers).toBeGreaterThan(0);
 await page.locator('canvas').evaluate(el=>el.dispatchEvent(new Event('webglcontextlost',{cancelable:true})));
 await expect(page.locator('.archive')).toHaveClass(/fallback/);
 await expect(page.locator('canvas')).toHaveCount(0);
 await expect.poll(resources).toEqual({buffers:0,programs:0});
 // Unmount after loss must not fail or double-release.
 await page.getByRole('link',{name:'For institutions'}).click();await expect(page.locator('.archive')).toHaveCount(0);
});
// Owner feedback 2026-11-24: every tab-out/tab-in made the hero lag. Hiding the tab must not switch site
// motion off (which stripped and replayed every animation) or rebuild the scene; it only pauses drawing.
test('tab out and back in keeps site motion on and the same scene canvas',async({page})=>{
 await page.addInitScript(()=>{const target=window as Window&{simulatedHidden:boolean};target.simulatedHidden=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>target.simulatedHidden});Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>target.simulatedHidden?'hidden':'visible'});});
 await page.emulateMedia({reducedMotion:'no-preference'});await fixture(page);await page.goto('/');
 const shell=page.locator('.app-shell');await expect(shell).toHaveAttribute('data-motion','on');await expect(page.locator('canvas')).toBeVisible();
 await page.locator('canvas').evaluate(el=>{(el as HTMLCanvasElement&{marker?:string}).marker='first';});
 await page.evaluate(()=>{(window as Window&{simulatedHidden:boolean}).simulatedHidden=true;document.dispatchEvent(new Event('visibilitychange'));});
 await expect(shell).toHaveAttribute('data-motion','on');
 await page.evaluate(()=>{(window as Window&{simulatedHidden:boolean}).simulatedHidden=false;document.dispatchEvent(new Event('visibilitychange'));});
 await expect(shell).toHaveAttribute('data-motion','on');
 expect(await page.locator('canvas').evaluate(el=>(el as HTMLCanvasElement&{marker?:string}).marker)).toBe('first');
 await expect(page.locator('canvas')).toHaveCount(1);
});
