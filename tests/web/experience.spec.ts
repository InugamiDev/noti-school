import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import { mkdir } from 'node:fs/promises';
const artifacts=fileURLToPath(new URL('./artifacts/',import.meta.url));
const id='11111111-1111-4111-8111-111111111111';
const error={error:{code:'provider_unavailable',message:'Synthetic unavailable fixture',request_id:id,retryable:false,capability:'answers'}};
const capability={state:'disabled',reason:'not_configured'};
async function fixture(page:Page){await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;if(path.endsWith('/capabilities'))return route.fulfill({json:{mode:'disabled',answers:{state:'available',reason:'ready'},indexing:capability,discovery:capability,google:capability,email:capability,password:capability,passkey:capability,identity:capability}});if(path.endsWith('/institutions'))return route.fulfill({json:{items:[{id,slug:'demo',name:'Demo university · synthetic test',kind: 'school', domains: [], coverage: 'synthetic_demo'}],next_cursor:null}});return route.fulfill({status:503,json:error});});}
test.beforeAll(async()=>{await mkdir(artifacts,{recursive:true});});
for(const size of [{name:'desktop',width:1440,height:900},{name:'wide',width:1920,height:1080},{name:'mobile',width:390,height:844}])test(`render ${size.name}: responsive prompt, keyboard, failure`,async({page})=>{
 await page.setViewportSize(size);await fixture(page);await page.goto('/');await expect(page.getByRole('heading',{level:1,name:/answered with sources/})).toBeVisible();
 await page.screenshot({path:`${artifacts}${size.name}.png`,fullPage:true});await page.screenshot({path:`${artifacts}${size.name}-viewport.png`});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const prompt=page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ });await prompt.fill('Tôi có thể tìm quy chế học vụ và các biểu mẫu chính thức ở đâu? '.repeat(3));
 expect(await prompt.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})).toBe(true);
 await page.keyboard.press('Tab');await expect(page.getByLabel(/^(Answer language|Ngôn ngữ trả lời)$/)).toBeFocused();
 await page.getByRole('button', { name: /^(Ask|Hỏi)$/ }).click();await expect(page.getByRole('alert')).toContainText('Answers are temporarily unavailable');
 await expect(prompt).toHaveValue(/Tôi có thể/);await page.getByRole('link',{name:/^(Sign in|Đăng nhập)$/}).first().click();
 // The Vietnamese question set the app language, and the account page and site navigation follow it.
 await expect(page.getByRole('heading',{name:/^(Welcome to noti\.school|Chào mừng đến với noti\.school)$/})).toBeVisible();
 await expect(page.getByText(/Sign-in availability is not confirmed\.|Chưa xác nhận được tình trạng đăng nhập\./)).toBeVisible();await expect(page.locator('form').getByRole('button',{name:/^(Sign in|Đăng nhập)$/})).toHaveCount(0);await expect(page.getByRole('button',{name:/passkey/i})).toHaveCount(0);
 if(size.width<=600)await page.getByRole('button',{name:/^(Open navigation|Mở menu điều hướng)$/}).click();/* At phone width Sources lives in the menu. */await page.getByRole('link',{name:/^(Sources|Nguồn)$/}).click();await expect(page.getByRole('alert')).toContainText('unavailable');
 await page.goto('/#/');await expect(page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ })).toHaveValue(/Tôi có thể/);
});
test('available identity still reports a failed sign-in request without claiming success',async({page})=>{
 await fixture(page);await page.route('**/api/v1/capabilities',route=>route.fulfill({json:{mode:'disabled',answers:capability,indexing:capability,discovery:capability,google:capability,email:capability,password:{state:'available',reason:'ready'},passkey:capability,identity:{state:'available',reason:'ready'}}}));
 await page.goto('/#/auth');await page.getByLabel('Email',{exact:true}).fill('synthetic@example.test');await page.getByLabel('Password',{exact:true}).fill('synthetic-password');const submit=page.locator('form').getByRole('button',{name:'Sign in',exact:true});await expect(submit).toBeEnabled();await submit.click();await expect(page.getByRole('alert')).toContainText('unavailable');
});
test('immediate submit, one request and cancellation',async({page})=>{
 await fixture(page);let calls=0;let headers:Record<string,string>={};await page.route('**/api/v1/answers',async route=>{calls++;headers=route.request().headers();await new Promise(resolve=>setTimeout(resolve,1200));await route.fulfill({status:503,json:error}).catch(()=>{});});
 await page.goto('/');await page.getByRole('textbox', { name: /^(Your question|Câu hỏi của bạn)$/ }).fill('Synthetic test question');const start=Date.now();await page.getByRole('button', { name: /^(Ask|Hỏi)$/ }).click();await expect.poll(()=>calls).toBe(1);expect(Date.now()-start).toBeLessThan(1000);expect(headers['x-noti-csrf']).toBe('1');expect(headers['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/);await page.getByRole('button', { name: /^(Stop waiting|Dừng chờ)$/ }).click();await expect(page.getByRole('alert')).toContainText('Processing may continue');expect(calls).toBe(1);
});
