// 卡牌描述长度上限（中文按 2 个字符、西文按 1 个字符计）。
// 数值与 CardGenerate.vue 中 drawText 的字号档位一一对应：
// 超过最后一档即会被判定为「卡牌描述过长」，此处用于在提交文字稿时提前校验。
export const maxTextLength = {
  minion: 118,
  spell: 114,
  weapon: 114,
  location: 108,
  hero: 92,
  power: 84
};

//中文2字符，西文1字符
export function strLength(str){
  let len = 0;
  const plain = str
    .replace(/<b>/g, "").replace(/<\/b>/g, "")
    .replace(/<i>/g, "").replace(/<\/i>/g, "");
  for(let i = 0; i < plain.length; i++){
    len += plain.charCodeAt(i) > 127 ? 2 : 1;
  }
  return len;
}
