// Node 端入口：直接读取 array.json，供渲染服务与测试使用。
import { readFileSync } from 'node:fs';
import { createParser } from './parser.js';

const data = JSON.parse(readFileSync(new URL('./array.json', import.meta.url), 'utf8'));

export const parseDraft = createParser(data);
