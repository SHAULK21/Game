import {launch} from './browser.mjs'; import fs from 'node:fs';
const ls = JSON.parse(fs.readFileSync('ls.json')); const key = 'aethelgard_save_v1_data_437290420';
const save = JSON.parse(ls[key]); Object.assign(save.player, {level: 44, gold: 89882, energy: 88, worldPlace: 'settlement', royalBriefingStep: 99, name: 'Sanvile'}); delete save.player.firstJourney; delete save.player.firstJourneyDeparture;
ls[key] = JSON.stringify(save); ls.aethelgard_interface_style = process.argv[2] || 'modern'; ls['aeth_story_seen_v2_437290420'] = JSON.stringify(['reg_plains']);
const s = await launch({pageOptions: {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 2}, localState: ls, setupWorld: (w) => { Object.assign(w, JSON.parse(fs.readFileSync('world-after-reg.json'))); }});
const p = s.page; await p.waitForTimeout(9000);
const html = await p.evaluate(() => { const c = document.querySelector('header').cloneNode(true); c.querySelectorAll('svg').forEach(x => { x.innerHTML = ''; }); return c.outerHTML; });
fs.writeFileSync(`hdr-${process.argv[2] || 'modern'}.html`, html); console.log(html.length);
await s.close(); process.exit(0);
