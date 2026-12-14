import {test, expect, type Browser, type BrowserContext, type Page} from '@playwright/test';

// Let Chromium exercise the 3D path even on runners without a physical GPU.
test.use({launchOptions: {args: ['--enable-unsafe-swiftshader']}});

const names = ['北辰', '青川', '南风'];
const terrainURL = /\/assets\/kaykit-medieval-[^/]+\.glb$/;
async function createTrio(browser:Browser, roles:string[], options: {noWebGLClient?: number; missingTerrainClient?: number} = {}) {
  const contexts:BrowserContext[] = [];
  const pages:Page[] = [];
  const errors:string[] = [];
  for (const width of [360, 390, 430]) {
    const context = await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true});
    if (contexts.length === options.noWebGLClient) {
      await context.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
          value(this: HTMLCanvasElement, name: string, ...options: unknown[]) {
            if (name.startsWith('webgl') || name === 'experimental-webgl') return null;
            return Reflect.apply(getContext, this, [name, ...options]);
          },
        });
      });
    }
    if (contexts.length === options.missingTerrainClient) {
      await context.route(terrainURL, route => route.fulfill({status: 503, body: 'Terrain unavailable'}));
    }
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

test('local 3D terrain, touch targets, missing models and lost WebGL context', async ({browser}) => {
  const trio = await createTrio(browser, ['韩信', '股神', '曹操'], {missingTerrainClient: 2});
  try {
    const [page, , missing] = trio.pages;
    const board = page.locator('.board-shell');
    await expect(board).toHaveAttribute('data-map', '3d');
    const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(e => e.name));
    const models = resources.filter(url => terrainURL.test(url));
    expect(models).toHaveLength(1);
    expect(new URL(models[0]).origin).toBe(new URL(page.url()).origin);

    // Exercise the upper part of each landmark, well above the HTML label.
    await page.evaluate(() => window.scrollTo(0, 0));
    const stage = (await board.locator('.sandbox-stage').boundingBox())!;
    for (const id of 'ABCDE') {
      const marker = board.getByRole('button', {name: new RegExp(`^${id}区 `)});
      const box = (await marker.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2 - stage.width * .26);
      await expect(marker).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.allocation-row.is-targeted').getByLabel(`${id}区分兵`)).toBeInViewport();
    }
    await page.getByLabel('E区分兵', {exact: true}).fill('3');
    await board.locator('canvas').evaluate(canvas => {
      canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}));
    });
    for (const client of [page, missing]) {
      const flat = client.locator('.board-shell');
      await expect(flat.getByRole('status')).toHaveText('3D 暂不可用，已切换为平面地图');
      await expect(flat).toHaveAttribute('data-map', 'flat');
      await expect(flat.getByRole('button', {name: '3D 沙盘'})).toBeDisabled();
      await flat.getByRole('button', {name: /^D区 西隘/}).tap();
      await expect(client.locator('.allocation-row.is-targeted').getByLabel('D区分兵')).toBeVisible();
    }
    await expect(page.getByLabel('E区分兵', {exact: true})).toHaveValue('3');
    expect(trio.errors).toEqual([]);
  } finally { await trio.close(); }
});

test('three phones finish ten rounds, restore a locked action, reconnect and rematch',async({browser})=>{
  const trio = await createTrio(browser,['黑帮老大','黑帮老大','黑帮老大']);
  const {pages,contexts}=trio;
  try {
    for (let round=1;round<=10;round++) {
      for(let i=0;i<3;i++) {
        await expect(pages[i].getByRole('heading',{name:new RegExp(`ROUND ${String(round).padStart(2,'0')}`)})).toBeVisible();
        if (round === 2 && i === 0) {
          const page = pages[0];
          const board = page.getByRole('region', {name: '战区占领者公告', exact: true});
          await expect(board).toHaveAttribute('data-map', '3d');
          await expect(board.locator('.sandbox-troops')).toHaveCount(0);
          const north = board.getByRole('button', {name: 'A区 北境，北辰', exact: true});
          await page.evaluate(() => window.scrollTo(0, 0));
          await expect(north).toBeInViewport();
          const bounds = (await north.boundingBox())!;
          const tapX = bounds.x + bounds.width / 2;
          const tapY = bounds.y - 10;
          expect(await north.evaluate((button, [x, y]) => button.contains(document.elementFromPoint(x, y)), [tapX, tapY])).toBe(true);
          // Tap the model above the label and edit the promoted deployment row.
          await page.touchscreen.tap(tapX, tapY);
          await expect(north).toHaveAttribute('aria-pressed', 'true');
          const targeted = page.locator('.allocation-row.is-targeted');
          await expect(targeted.getByLabel('A区分兵')).toBeVisible();
          await targeted.getByRole('button', {name: 'A区增加1兵'}).tap();
          await expect(targeted.getByLabel('A区分兵')).toHaveValue('1');
          await board.getByRole('button', {name: '平面', exact: true}).tap();
          await expect(board).toHaveAttribute('data-map', 'flat');
          await expect(targeted.getByLabel('A区分兵')).toHaveValue('1');
          await board.getByRole('button', {name: '3D 沙盘', exact: true}).tap();
          await expect(board).toHaveAttribute('data-map', '3d');
          await expect(north).toHaveAttribute('aria-pressed', 'true');
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({path: 'test-results/mobile-sandbox.png', animations: 'disabled'});
        }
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
    const board = pages[0].locator('.board-shell');
    await expect(board).toHaveAttribute('data-map', '3d');
    await expect(board.locator('.sandbox-troops')).toHaveCount(5);
    await pages[0].screenshot({path:'test-results/mobile-final.png', fullPage:true, animations:'disabled'});
    await pages[0].getByRole('button',{name:'重新选角，再来一局',exact:true}).click();
    for(const page of pages) await expect(page.getByRole('heading',{name:'选择角色',exact:true})).toBeVisible();
    expect(trio.errors).toEqual([]);
  } finally {await trio.close();}
});

for (const roles of [['毒师','千里眼','矛与盾'],['赌神','神诸葛','神盗']]) {
  test(`mobile skill controls finish a game: ${roles.join(' / ')}`,async({browser})=>{
    const noWebGL = roles[0] === '毒师';
    const trio = await createTrio(browser, roles, {noWebGLClient: noWebGL ? 2 : undefined});
    try {
      if (noWebGL) {
        const board = trio.pages[2].locator('.board-shell');
        await expect(board.getByRole('status')).toHaveText('3D 暂不可用，已切换为平面地图');
        await expect(board.getByRole('button', {name: '平面', exact: true})).toHaveAttribute('aria-pressed', 'true');
        await expect(board).toHaveAttribute('data-map', 'flat');
      }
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
          if (round < 10) await trio.pages[1].getByRole('button',{name:'跳过技能',exact:true}).click();
          else {
            await trio.pages[1].getByLabel('修改A区公告', {exact:true}).check();
            await trio.pages[1].getByLabel('A区公告占领者', {exact:true}).selectOption({label:'无人占领'});
            await trio.pages[1].getByRole('button', {name:'确认公告', exact:true}).click();
          }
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
      if (roles[0] === '赌神') {
        const board = trio.pages[0].locator('.board-shell');
        await expect(board.getByRole('group', {name: /^A区 北境，北辰，/})).toBeVisible();
        await board.getByRole('button', {name: '最后公告', exact: true}).tap();
        await expect(board.getByRole('group', {name: 'A区 北境，无人占领', exact: true})).toBeVisible();
        await expect(board.locator('.sandbox-troops, .zone-troops')).toHaveCount(0);
        await board.getByRole('button', {name: '真实结果', exact: true}).tap();
        await expect(board.getByRole('group', {name: /^A区 北境，北辰，/})).toBeVisible();
      }
      expect(trio.errors).toEqual([]);
    } finally {await trio.close();}
  });
}
