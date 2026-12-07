// 文字稿解析回归测试：node scripts/parser-test.mjs
/* global process */
import { parseDraft } from '../src/parserNode.js';

let pass = 0, fail = 0;
function check(label, cond, detail){
  if(cond){ pass++; }
  else { fail++; console.log('FAIL  ' + label + (detail === undefined ? '' : '  ->  ' + detail)); }
}
function err(fn){
  try { fn(); return null; } catch(e){ return String(e); }
}

let c = parseDraft('火焰冲击\n~英雄技能\n造成1点伤害。');
check('英雄技能类型', c.chosen.type === 'power', c.chosen.type);
check('英雄技能名称', c.name === '火焰冲击', c.name);
check('英雄技能无费用', c.cost === '', c.cost);

c = parseDraft('尖塔缚魂\n3/2/2 ~死亡骑士/术士普通随从 *亡灵 蓝绿\n亡语：召唤一个随从（测试）。');
check('标准稿-名称', c.name === '尖塔缚魂', c.name);
check('标准稿-攻防费用', c.cost === '3' && c.attack === '2' && c.health === '2', [c.cost, c.attack, c.health].join('/'));
check('标准稿-主职业', c.chosen.class === 'dk', c.chosen.class);
check('标准稿-第二职业', c.chosen.secondClass === 'warlock', c.chosen.secondClass);
check('标准稿-第二职业开关', c.isEnabled.secondClass === true, c.isEnabled.secondClass);
check('标准稿-稀有度', c.chosen.rarity === 'common', c.chosen.rarity);
check('标准稿-类型', c.chosen.type === 'minion', c.chosen.type);
check('标准稿-种族', c.race === '亡灵', c.race);
check('标准稿-符文', c.rune.frost === '1' && c.rune.unholy === '1' && c.rune.blood === '', JSON.stringify(c.rune));
check('标准稿-关键词加粗', c.text.includes('<b>亡语：</b>'), c.text);
check('标准稿-括注斜体', c.text.includes('<i>（测试）</i>'), c.text);

c = parseDraft('测试卡\n~法师随从\n第~回合 @符号');
check('描述中的 ~ 与 @ 原样保留', c.text.includes('第~回合 @符号'), c.text);

c = parseDraft('测试卡\n~法师随从　*元素');
check('全角空格分隔参数', c.race === '元素', c.race);

c = parseDraft('测试卡\n~法师随从 @深暗领域');
check('@系列水印', c.chosen.emblem === 'gdb', c.chosen.emblem);

let e = err(() => parseDraft('测试卡\n~法师随从 @不存在'));
check('未知水印报错', e === '未知系列水印：不存在', e);
e = err(() => parseDraft('测试卡\n~法师随从 @深暗领域 @暗影崛起'));
check('重复水印报错', e === '系列水印赘余', e);
e = err(() => parseDraft('只有名字'));
check('缺少类型报错', e === '缺少卡牌类型', e);

c = parseDraft('~法师随从\n描述文本');
check('省略名称', c.name === '' && c.chosen.type === 'minion', c.name + '/' + c.chosen.type);

e = err(() => parseDraft('测试卡\n~随从\n' + '字'.repeat(60)));
check('描述过长报错', e === '卡牌描述过长', e);

c = parseDraft('测试卡\n～法师随从 ＊元素 ＠深暗领域');
check('全角 ~ * @ 归一化', c.chosen.type === 'minion' && c.race === '元素' && c.chosen.emblem === 'gdb', [c.chosen.type, c.race, c.chosen.emblem].join('/'));

c = parseDraft('测试卡\n~法师随从 *元素/龙');
check('双类型', c.race === '元素' && c.secondRace === '龙' && c.isEnabled.secondRace === true, [c.race, c.secondRace, c.isEnabled.secondRace].join('/'));

c = parseDraft('测试卡\n~污手党随从');
check('多职业阵营', c.isEnabled.multiClass === true && c.chosen.multiClass === 'goons', c.chosen.multiClass);

e = err(() => parseDraft('   \n\n  '));
check('空稿报错', e === '缺少卡牌类型', e);

c = parseDraft('测试卡\n~法师随从');
check('未写字段恢复默认', c.cost === '' && c.attack === '' && c.chosen.emblem === 'none' && c.rune.blood === '', [c.cost, c.chosen.emblem, c.rune.blood].join('/'));

c = parseDraft('测试卡\n~法师随从 @我的系列', { customEmblems: [{ id: 7, name: '我的系列' }] });
check('自定义水印按名称匹配', c.chosen.emblem === 7, c.chosen.emblem);

e = err(() => parseDraft('技能\n~法师英雄技能'));
check('英雄技能带职业报错', e === '职业赘余', e);

c = parseDraft('~随从\n第~回合');
check('省略名称+描述含 ~', c.name === '' && c.text.includes('第~回合'), c.text);

c = parseDraft('传说卡\n~法师传说随从');
check('传说自动龙框', c.isEnabled.dragon === true, c.isEnabled.dragon);

c = parseDraft('普通卡\n~法师普通随从');
check('非传说无龙框', c.isEnabled.dragon === false, c.isEnabled.dragon);

e = err(() => parseDraft('名字太长的卡牌名称超过十二个字\n~随从'));
check('名称过长报错', e === '卡牌名称过长', e);

c = parseDraft('测试卡\n~法师随从\n<img src=x onerror=alert(1)>战吼：抽一张牌。');
check('剥离非 b/i 标签', !c.text.includes('<img') && c.text.includes('<b>战吼：</b>'), c.text);

c = parseDraft('测试卡\n~法师随从\n已腐蚀');
check('已腐蚀整词加粗', c.text === '<b>已腐蚀</b>', c.text);
c = parseDraft('测试卡\n~法师随从\n腐蚀：抽一张牌。');
check('腐蚀单独仍加粗', c.text === '<b>腐蚀：</b>抽一张牌。', c.text);
c = parseDraft('测试卡\n~法师随从\n已注能');
check('已注能整词加粗', c.text === '<b>已注能</b>', c.text);
c = parseDraft('测试卡\n~法师随从\n注能（5）：抽一张牌。');
check('注能带括号加粗', c.text === '<b>注能（5）：</b>抽一张牌。', c.text);
c = parseDraft('测试卡\n~法师随从\n无限注能（5）：抽一张牌。');
check('无限注能整词加粗', c.text === '<b>无限注能（5）：</b>抽一张牌。', c.text);
c = parseDraft('测试卡\n~法师随从\n任务线：抽一张牌。');
check('任务线整词加粗', c.text === '<b>任务线：</b>抽一张牌。', c.text);
c = parseDraft('测试卡\n~法师随从\n支线任务：抽一张牌。');
check('支线任务整词加粗', c.text === '<b>支线任务：</b>抽一张牌。', c.text);
c = parseDraft('测试卡\n~法师随从\n任务：抽一张牌。');
check('任务单独仍加粗', c.text === '<b>任务：</b>抽一张牌。', c.text);
c = parseDraft('测试卡\n~法师随从\n已腐蚀已注能任务线');
check('关键词无嵌套加粗', !c.text.includes('<b><b>') && c.text.includes('<b>已腐蚀</b>') && c.text.includes('<b>已注能</b>') && c.text.includes('<b>任务线</b>'), c.text);

c = parseDraft('测试卡\n~法师随从\n可交易');
check('可交易旗帜（末行）', c.chosen.banner === 'tradeable', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n可交易\n战吼：抽一张牌。');
check('可交易旗帜（换行）', c.chosen.banner === 'tradeable', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n可交易。\n战吼：抽一张牌。');
check('可交易旗帜（句号）', c.chosen.banner === 'tradeable', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n可交易，\n战吼：抽一张牌。');
check('可交易旗帜（逗号）', c.chosen.banner === 'tradeable', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n可交易。战吼：抽一张牌。');
check('可交易旗帜（句号后接正文）', c.chosen.banner === 'tradeable', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n战吼：抽一张牌。可交易。');
check('可交易在行中不误判', c.chosen.banner === 'none', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n锻造：获得+1/+1。');
check('锻造旗帜', c.chosen.banner === 'forge', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n预备\n战吼：抽一张牌。');
check('预备旗帜', c.chosen.banner === 'prepare', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n预备');
check('预备旗帜（末行）', c.chosen.banner === 'prepare', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n预备。\n战吼：抽一张牌。');
check('预备旗帜（句号）', c.chosen.banner === 'prepare', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n预备，\n战吼：抽一张牌。');
check('预备旗帜（逗号）', c.chosen.banner === 'prepare', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n预备。战吼：抽一张牌。');
check('预备旗帜（句号后接正文）', c.chosen.banner === 'prepare', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n战吼：抽一张牌。预备。');
check('预备在行中不误判', c.chosen.banner === 'none', c.chosen.banner);
c = parseDraft('测试卡\n~法师随从\n战吼：抽一张牌。');
check('普通卡无旗帜', c.chosen.banner === 'none', c.chosen.banner);

console.log(`PASS=${pass} FAIL=${fail}`);
process.exit(fail ? 1 : 0);
