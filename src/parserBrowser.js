// 浏览器端入口：由 Vite 处理 array.json 的具名导入。
import { typeArray, classArray, campArray, rarityArray, emblemArray, keyWordArray } from './array.json';
import { createParser } from './parser.js';

export const parseDraft = createParser({
  typeArray,
  classArray,
  campArray,
  rarityArray,
  emblemArray,
  keyWordArray
});
