import {test, expect, type Browser, type BrowserContext, type Page} from '@playwright/test';

const names = ['北辰', '青川', '南风'];
async function createTrio(browser:Browser, roles:string[]) {
  const contexts:BrowserContext[] = [];
  const pages:Page[] = [];
  const errors:string[] = [];
  for (const width of [360, 390, 430]) {
    const context = await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true});
    contexts.push(context);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    pages.push(page);
    await page.goto('/');
  }
  await pages[0].getByLabel('昵称', {exact:true}).fill(names[0]);
  await pages[0].getByRole('button',{name:'创建房间',exact:true}).last().click();
  const roomButton = pages[0].getByRole('button',{name:/复制房间码/});
  await expect(roomButton).toBeVisible();
  const code = (await roomButton.getAttribute('aria-label'))!.match(/\d{6}/)![0];
  for (let i=1;i<3;i++) {
    await pages[i].getByLabel('昵称',{exact:true}).fill(names[i]);
    await pages[i].getByRole('button',{name:'加入房间',exact:true}).first().click();
    await pages[i].getByLabel('房间码',{exact:true}).fill(code);
    await pages[i].getByRole('button',{name:'加入房间',exact:true}).last().click();
  }
  for (let i=0;i<3;i++) {
    await pages[i].getByRole('button',{name:new RegExp(roles[i])}).click();
    await pages[i].getByRole('button',{name:'准备',exact:true}).click();
  }
  await pages[0].getByRole('button',{name:'开始对局',exact:true}).click();
  return {pages, contexts, errors, async close(){await Promise.all(contexts.map(c=>c.close()));}};
}

async function assertPhoneLayout(pages:Page[]) {
  for (const page of pages) {
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  }
}

test('three phones finish ten rounds, restore a locked action, reconnect and rematch',async({browser})=>{
  const trio = await createTrio(browser,['黑帮老大','黑帮老大','黑帮老大']);
  const {pages,contexts}=trio;
  try {
    for (let round=1;round<=10;round++) {
      for(let i=0;i<3;i++) {
        await expect(pages[i].getByRole('heading',{name:new RegExp(`ROUND ${String(round).padStart(2,'0')}`)})).toBeVisible();
        await pages[i].getByLabel(`${'ABC'[i]}区分兵`,{exact:true}).fill('12');
        await pages[i].getByRole('button',{name:'确认分兵',exact:true}).click();
        if(round===4&&i===0) {
          await expect(pages[0].getByRole('heading',{name:'本阶段已锁定',exact:true})).toBeVisible();
          await pages[0].reload();
          await expect(pages[0].getByRole('heading',{name:'本阶段已锁定',exact:true})).toBeVisible();
          await contexts[0].setOffline(true);
          await expect(pages[0].getByText('通讯中断，身份与行动保存在本机。')).toBeVisible();
          await contexts[0].setOffline(false);
          await expect(pages[0].getByText('通讯中断，身份与行动保存在本机。')).toBeHidden();
        }
      }
      await assertPhoneLayout(pages);
    }
    for(const page of pages) {
      await expect(page.getByRole('heading',{name:'迷雾散去，胜负已定。',exact:true})).toBeVisible();
      await expect(page.locator('.ranking-row')).toHaveCount(3);
      await expect(page.locator('.rank-score').filter({hasText:'120 兵'})).toHaveCount(3);
    }
    await pages[0].screenshot({path:'test-results/mobile-final.png',fullPage:true});
    await pages[0].getByRole('button',{name:'重新选角，再来一局',exact:true}).click();
    for(const page of pages) await expect(page.getByRole('heading',{name:'选择角色',exact:true})).toBeVisible();
    expect(trio.errors).toEqual([]);
  } finally {await trio.close();}
});

for (const roles of [['毒师','千里眼','矛与盾'],['赌神','神诸葛','神盗']]) {
  test(`mobile skill controls finish a game: ${roles.join(' / ')}`,async({browser})=>{
    const trio=await createTrio(browser,roles);
    try {
      if(roles[0]==='毒师') {
        for(const region of ['D','E']) await trio.pages[0].locator('.region-picker button').filter({hasText:new RegExp(`^${region}`)}).click();
        await trio.pages[0].getByRole('button',{name:'确认毒域',exact:true}).click();
      }
      for(let round=1;round<=10;round++) {
        for(let i=0;i<3;i++) {
          const page=trio.pages[i];
          await expect(page.getByRole('heading',{name:new RegExp(`ROUND ${String(round).padStart(2,'0')}`)})).toBeVisible();
          const input=page.getByLabel(`${'ABC'[i]}区分兵`,{exact:true});
          await expect(input).toBeVisible();
          let amount=roles[i]==='千里眼'?11:roles[i]==='赌神'?9:10;
          if(roles[i]==='矛与盾') {
            if(round%2===1) {await page.getByRole('button',{name:'攻势 · 15兵',exact:true}).click();amount=15;}
            else {await page.getByRole('button',{name:'守势 · 0兵',exact:true}).click();amount=0;}
          }
          if(amount>0) await input.fill(String(amount));
          await page.getByRole('button',{name:'确认分兵',exact:true}).click();
        }
        if(roles[0]==='赌神') {
          if(round<10) await trio.pages[0].getByRole('button',{name:'跳过技能',exact:true}).click();
          await trio.pages[1].getByRole('button',{name:'跳过技能',exact:true}).click();
          if(round<=2) {
            for(const region of ['D','E']) await trio.pages[2].locator('.region-picker button').filter({hasText:new RegExp(`^${region}`)}).click();
            await trio.pages[2].getByRole('button',{name:'确认交换',exact:true}).click();
          }
        } else if(round<=3) {
          await trio.pages[1].getByRole('button',{name:'发动窥见',exact:true}).click();
        }
        await assertPhoneLayout(trio.pages);
      }
      for(const page of trio.pages) await expect(page.getByRole('heading',{name:'迷雾散去，胜负已定。',exact:true})).toBeVisible();
      expect(trio.errors).toEqual([]);
    } finally {await trio.close();}
  });
}
