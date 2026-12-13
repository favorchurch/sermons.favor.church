// Run with: (echo 'const PART = "screens";'; cat scripts/phase-b-screens.mjs) | ego-browser nodejs
// PART is "screens" (Phase B feature states from the theme preview on :18769) or "splash" (before from the preview on :18770 at main 852e122, after from staging).
const fs = await import('node:fs/promises');
const root = '/Users/rico/.local/state/auto-office/worktrees/ca03a333/T9';
// Screenshots are evidence for Rico's sign-off and are never committed: they go outside the repository.
const shots = '/Users/rico/.claude/skills/rico-mode/state/evidence/sermons-phaseb';
await fs.mkdir(shots, {recursive:true});
const names = ['nav-all-sermons-selected','place-page-owner','place-tools-modal','place-tools-aliases-expanded','place-tools-merge-expanded','location-merge-preview','all-sermons-list','all-sermons-timeline-tag','tag-editor-default','search-scope-everything','search-scope-places','search-scope-sermons','search-scope-note-text','search-snippet-middle','people-pending-list','people-invite-copy-link','delete-confirm','trash-list','pdf-retry-owner','import-start-owner','import-review-owner','import-review-editor','first-run-welcome','first-run-places','first-run-next','detail-tag-link-viewer','detail-tag-link','all-sermons-link-two-tags','delete-return-all-sermons'];
const doc = await fs.readFile(`${root}/docs/qa/visual-states.md`, 'utf8');
const lines = new Map(doc.split('\n').filter(line => line.includes(' = navigate ')).map(line => [line.split(' = ')[0], line.split(' = ')[1]]));
const missing = names.filter(name => !lines.has(name));
if (missing.length) throw Error(`Missing visual states: ${missing.join(', ')}`);
if (!['screens', 'splash'].includes(PART)) throw Error('Set PART to screens or splash');
const task = await taskSpace('Sermon Bank Phase B evidence');
const page = task.page('p1');
console.log(`TaskSpace ${task.spaceId}`);
try {
  if (PART === 'screens') for (const width of [1280, 390]) {
    await page.cdp('Emulation.setDeviceMetricsOverride', {width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: false});
    const navClip = width === 1280 ? {x:0, y:0, width:560, height:260} : {x:0, y:0, width:390, height:150};
    for (const name of names) {
      const [commands, expected] = lines.get(name).split(' -> expect ');
      if (name === 'all-sermons-list') {
        // The view choice is saved with the account, so start every run from the List.
        await page.goto('http://127.0.0.1:18769/?preview=default&preview_layout=a&state=all-sermons-reset#/all-sermons');
        await page.waitForSelector('[data-all-view=list]', {state:'visible', timeout:15000});
        await page.click('[data-all-view=list]');
      }
      for (const step of commands.split(' ;; ')) {
        if (step.startsWith('navigate ')) await page.goto(`http://127.0.0.1:18769${step.slice(9)}`);
        else if (step.startsWith('wait ')) await page.waitForSelector(step.slice(5), {state:'visible', timeout:15000});
        else if (step.startsWith('click ')) {
          if (name === 'nav-all-sermons-selected') await page.screenshot({path:`${shots}/nav-library-before-${width}.png`, clip:navClip});
          if (name === 'detail-tag-link') {
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({path:`${shots}/detail-tag-links-${width}.png`, fullPage:true});
          }
          await page.evaluate(selector => document.querySelector(selector)?.scrollIntoView({block:'center'}), step.slice(6));
          await page.click(step.slice(6));
          await page.evaluate(async () => {
            await new Promise(resolve => requestAnimationFrame(resolve));
            const animations = [...document.querySelectorAll('dialog, [role=dialog], [data-dialog]')].flatMap(el => el.getAnimations({subtree:true})).filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity);
            await Promise.all(animations.map(a => a.finished.catch(() => {})));
          });
        }
        else if (step.startsWith('select ')) { const match = step.match(/^select (\S+) label:(.*)$/); await page.selectOption(match[1], {label:match[2]}); }
        else if (step.startsWith('type ')) { const match = step.match(/^type (\S+) (.*)$/); await page.fill(match[1], match[2]); }
        else throw Error(`Unsupported step ${step}`);
      }
      await page.waitForSelector(expected, {state:'visible', timeout:15000});
      if (name === 'people-invite-copy-link') await page.waitForFunction(() => !document.querySelector('#toast')?.textContent?.trim(), undefined, {timeout:10000});
      if (name === 'detail-tag-link' || name === 'all-sermons-link-two-tags') {
        const hash = await page.evaluate(() => location.hash);
        if (!hash.includes('tag=grace')) throw Error(`${name}: missing grace tag in ${hash}`);
      }
      if (name === 'import-review-owner' || name === 'import-review-editor') {
        await page.click('.import-table thead input[type=checkbox]');
        await page.waitForSelector('.import-table thead input:checked', {state:'visible', timeout:15000});
      }
      if (name === 'nav-all-sermons-selected') await page.mouse.move(1, 1);
      if (name === 'delete-confirm') { await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); }

      if (name === 'place-tools-aliases-expanded' || name === 'place-tools-merge-expanded') await page.evaluate(name => { const target = document.querySelector(`[data-tool-toggle=${name.includes('aliases') ? 'aliases' : 'merge'}]`); target?.scrollIntoView({block:'start'}); }, name);
      await page.evaluate(async () => {
        await document.fonts.ready;
        const dialogAnimations = () => [...document.querySelectorAll('dialog, [role=dialog], [data-dialog]')].flatMap(el => el.getAnimations({subtree:true})).filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity);
        await Promise.all(dialogAnimations().map(a => a.finished.catch(() => {})));
        await new Promise(resolve => requestAnimationFrame(resolve));
      });
      await page.screenshot({path:`${shots}/${name}-${width}.png`, fullPage:!name.startsWith('place-tools-') && name !== 'delete-confirm' && name !== 'location-merge-preview' && name !== 'nav-all-sermons-selected', ...(name === 'nav-all-sermons-selected' ? {clip:navClip} : {})});
      if (name === 'place-tools-modal') {
        await page.evaluate(() => document.querySelector('[data-place-tools]')?.scrollTo(0, 100000));
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        await page.screenshot({path:`${shots}/${name}-lower-${width}.png`});
      }
      if (name === 'delete-confirm') {
        await page.evaluate(() => document.querySelector('[data-dialog=edit-sermon]')?.scrollTo(0, 0));
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
        await page.screenshot({path:`${shots}/delete-confirm-top-${width}.png`});
      }
      if (name === 'import-review-owner') {
        // Every row's Confirm permission and Ignore buttons must be on screen and the topmost element at their centre, with no scrolling.
        const reach = await page.evaluate(() => [...document.querySelectorAll('.import-table tbody tr')].map(tr => [...tr.querySelectorAll('button')].filter(b => /Confirm permission|Ignore/.test(b.textContent)).map(b => { b.scrollIntoView({block:'center', inline:'nearest'}); const r = b.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.right <= window.innerWidth && r.left >= 0 && (hit === b || b.contains(hit)); })).flat());
        await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.table-wrap').scrollLeft = 0; });
        const sideScroll = await page.evaluate(() => { const w = document.querySelector('.table-wrap'); return w.scrollWidth - w.clientWidth; });
        console.log(`import-review-owner ${width}: table-wrap sideways overflow ${sideScroll}px`);
        const filter = await page.evaluate(() => { const f = document.querySelector('.import-filter'); return {rows: new Set([...f.children].map(b => Math.round(b.getBoundingClientRect().top))).size, scrolls: f.scrollWidth > f.clientWidth}; });
        console.log(`import-review-owner ${width}: actions reachable ${reach.every(Boolean)} (${reach.length} buttons); filter rows ${filter.rows}, scrolls ${filter.scrolls}`);
      }
      if (name === 'tag-editor-default') {
        const sizes = await page.evaluate(() => [...document.querySelectorAll('.tag-suggest-add, .tag-suggest-hide')].map(b => { const r = b.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); }));
        console.log(`tag-editor-default ${width}: suggestion buttons ${[...new Set(sizes)].join(', ')}`);
      }
      if (name === 'all-sermons-list') {
        const open = async () => { await page.evaluate(() => { document.querySelector('.all-compact-filter:not([open]) summary')?.click(); window.scrollTo(0, 0); }); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve))); };
        await open();
        await page.screenshot({path:`${shots}/all-sermons-sort-filter-${width}.png`});
        await page.click('[data-all-view=timeline]');
        await page.waitForSelector('.timeline', {state:'visible', timeout:15000});
        await open();
        await page.screenshot({path:`${shots}/all-sermons-timeline-sort-filter-${width}.png`});
        await page.evaluate(() => document.querySelector('.all-compact-filter[open] summary')?.click());
        await page.click('[data-all-view=list]');
        await page.waitForSelector('[data-sermon-row]', {state:'visible', timeout:15000});
        const desktopSelect = await page.evaluate(() => document.querySelectorAll('.all-sermons select').length);
        console.log(`all-sermons ${width}: native selects on the page ${desktopSelect}`);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      console.log(`captured ${name} ${width}${overflow > 0 ? ` OVERFLOW +${overflow}px` : ''}`);
    }
  }
  if (PART === 'splash') {
  const evidence = '/Users/rico/.claude/skills/rico-mode/state/evidence/sermons-logo-splash';
  await fs.mkdir(evidence, {recursive:true});
  await page.cdp('Network.enable');
  await page.cdp('Network.setBlockedURLs', {urls:['*/assets/js/main.js*']});
  for (const width of [1280, 390]) {
    await page.cdp('Emulation.setDeviceMetricsOverride', {width, height: width === 390 ? 844 : 800, deviceScaleFactor: 1, mobile: false});
    for (const variant of ['before', 'after', 'after-rest', 'after-reduced']) {
      await page.cdp('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:variant === 'after-reduced' ? 'reduce' : 'no-preference'}]});
      await page.goto(variant === 'before' ? 'http://127.0.0.1:18770/' : 'https://sermons-preview.favor.church/');
      await page.waitForSelector(variant === 'before' ? '.boot[role=status]' : '.splash-logo', {state:'visible',timeout:15000});
      await page.evaluate(async variant => {
        await document.fonts.ready;
        if (variant === 'after' || variant === 'after-rest') {
          const animation = document.querySelector('.splash-logo').getAnimations()[0];
          if (!animation) throw Error('Logo animation missing');
          // The pulse runs scale 1 to 1.05 and back over 2.4 s: 0 ms is rest, 1200 ms is the peak.
          animation.currentTime = variant === 'after' ? 1200 : 0;
          animation.pause();
        }
        await new Promise(resolve => requestAnimationFrame(resolve));
      }, variant);
      const filename = `logo-splash-${variant}-${width}.png`;
      await page.screenshot({path:`${shots}/${filename}`});
      await fs.copyFile(`${shots}/${filename}`, `${evidence}/${filename}`);
      console.log(`captured ${filename}`);
    }
  }
  }
} finally { await task.finish({keep:[]}); }
