import {test, expect, type BrowserContext, type Page} from '@playwright/test';

test('three phone browsers use the real LAN address, finish ten rounds and restore after refresh',async({browser,request})=>{
  const discovery=await request.get('/api/lan');
  const {urls}=await discovery.json() as {urls:string[]};
  test.skip(!urls.length,'This machine has no private IPv4 interface for a LAN connection.');
  const contexts:BrowserContext[]=[];
  const pages:Page[]=[];
  const errors:string[]=[];
  try {
    for(const width of [360,390,430]) {
      const context=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true});
      contexts.push(context);
      const page=await context.newPage();pages.push(page);
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(urls[0]);
      await expect(page.getByText('通讯已连接',{exact:true})).toBeVisible();
      await expect(page.getByRole('heading',{name:'局域网联机',exact:true})).toBeVisible();
      await expect(page.getByLabel('手机访问地址 1',{exact:true})).toHaveValue(urls[0]);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    expect(await pages[0].evaluate(()=>window.isSecureContext)).toBe(false);
    await pages[0].getByRole('button',{name:`复制局域网地址 ${urls[0]}`,exact:true}).click();
    await expect(pages[0].getByRole('status')).toContainText(/地址已复制|手动复制/);
    await pages[0].screenshot({path:'test-results/lan-home-360.png',fullPage:true});

    await pages[0].getByLabel('昵称',{exact:true}).fill('局域网甲');
    await pages[0].getByRole('button',{name:'创建房间',exact:true}).last().click();
    const roomButton=pages[0].getByRole('button',{name:/复制房间码/});
    await expect(roomButton).toBeVisible();
    const code=(await roomButton.getAttribute('aria-label'))!.match(/\d{6}/)![0];
    await pages[0].getByText('局域网联机 · 查看手机地址',{exact:true}).click();
    await expect(pages[0].getByLabel('手机访问地址 1',{exact:true})).toHaveValue(urls[0]);
    for(let i=1;i<3;i++) {
      await pages[i].getByLabel('昵称',{exact:true}).fill(`局域网${i}`);
      await pages[i].getByRole('button',{name:'加入房间',exact:true}).first().click();
      await pages[i].getByLabel('房间码',{exact:true}).fill(code);
      await pages[i].getByRole('button',{name:'加入房间',exact:true}).last().click();
    }
    for(const page of pages) {
      await page.getByRole('button',{name:/黑帮老大/}).click();
      await page.getByRole('button',{name:'准备',exact:true}).click();
    }
    await pages[0].getByRole('button',{name:'开始对局',exact:true}).click();
    for(let round=1;round<=10;round++) {
      for(let i=0;i<3;i++) {
        await expect(pages[i].getByRole('heading',{name:new RegExp(`ROUND ${String(round).padStart(2,'0')}`)})).toBeVisible();
        await pages[i].getByLabel(`${'ABC'[i]}区分兵`,{exact:true}).fill('12');
        await pages[i].getByRole('button',{name:'确认分兵',exact:true}).click();
        if(round===4&&i===0) {
          await pages[0].reload();
          await expect(pages[0].getByRole('heading',{name:'本阶段已锁定',exact:true})).toBeVisible();
        }
      }
    }
    for(const page of pages) {
      await expect(page.getByRole('heading',{name:'迷雾散去，胜负已定。',exact:true})).toBeVisible();
      await expect(page.locator('.ranking-row')).toHaveCount(3);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  } finally {await Promise.all(contexts.map(context=>context.close()));}
});

test('public mode and an unavailable discovery endpoint do not interrupt the game',async({page})=>{
  await page.route('**/api/lan',route=>route.fulfill({json:{urls:[]}}));
  await page.goto('/');
  await expect(page.getByText('通讯已连接',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'局域网联机',exact:true})).toHaveCount(0);
  await page.route('**/api/lan',route=>route.abort());
  await page.reload();
  await expect(page.getByText('通讯已连接',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'局域网联机',exact:true})).toHaveCount(0);
  await expect(page.getByLabel('昵称',{exact:true})).toBeEditable();
});
