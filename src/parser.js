// 文字稿解析核心：不依赖 Vue、DOM、浏览器存储。
// 浏览器端（parserBrowser.js）与 Node 渲染服务（parserNode.js）共用这一份实现。
import { maxTextLength, strLength } from './cardSpec.js';

//根据卡牌描述里的关键词判断主动旗帜。
//放在解析器里，浏览器与无头渲染（机器人）共用同一套判定。
export function detectBanner(text){
  if(!text){
    return "none";
  }
  if(/(^|\n)[ \t]*<b>可交易[。，]?<\/b>([。，]|\n|$)/.test(text)){
    return "tradeable";
  }
  if(text.includes("<b>锻造：</b>") || /(^|\n)<b>锻造<\/b>(\n|$)/.test(text)){
    return "forge";
  }
  if(/(^|\n)[ \t]*<b>预备[。，]?<\/b>([。，]|\n|$)/.test(text)){
    return "prepare";
  }
  return "none";
}

export function createParser(data){
  const { typeArray, classArray, campArray, rarityArray, emblemArray, keyWordArray } = data;

  const statRegex = /^\d+(\/\d+){0,2}$/,
        raceRegex = /^\*/,
        runeRegex = /^[红蓝绿]+$/,
        CRTRegex = /^~/,
        emblemRegex = /^@/;

  //按字符长度降序排列候选项，避免短词抢先匹配长词（如「英雄」抢先匹配「英雄技能」）
  function buildNameRegex(arr){
    return new RegExp(
      `(${arr
        .map((obj) => obj.name)
        .sort((a, b) => b.length - a.length)
        .join("|")})`,
      "g"
    );
  }
  const classRegex = buildNameRegex(classArray),
        rarityRegex = buildNameRegex(rarityArray),
        typeRegex = buildNameRegex(typeArray),
        campRegex = buildNameRegex(campArray);

  function getValByName(name, arr){
    const item = arr.find((obj) => obj.name === name);
    if(!item){
      throw `未知参数：${name}`;
    }
    return item.value;
  }

  //根据系列名称（内置或自定义）取得水印标识
  function getEmblemByName(name, customEmblems){
    if(name === "none" || name === "无"){
      return "none";
    }
    const builtin = emblemArray.find((item) => item.name === name);
    if(builtin){
      return builtin.value;
    }
    const custom = customEmblems.find((item) => item.name === name);
    if(custom){
      return custom.id;
    }
    throw `未知系列水印：${name}`;
  }

  //将文字稿拆分为「卡牌名称 / 第二行参数 / 卡牌描述」
  //第一行不含波折号 (~) 时视为卡牌名称，否则视为省略了名称
  function splitDraft(str){
    const lines = str
      .replace(/\r\n?/g, "\n")
      .split("\n");

    //忽略首尾空行
    let start = 0,
        end = lines.length;
    while(start < end && lines[start].trim() === "") start++;
    while(end > start && lines[end - 1].trim() === "") end--;

    if(start === end){
      return { name: "", tokenLine: "", text: "" };
    }

    const body = lines.slice(start, end);

    if(body[0].includes("~") || body[0].includes("～")){ //省略卡牌名称
      return {
        name: "",
        tokenLine: normalizeTokenLine(body[0]),
        text: body.slice(1).join("\n")
      };
    }

    return {
      name: body[0].trim(),
      tokenLine: body.length > 1 ? normalizeTokenLine(body[1]) : "",
      text: body.slice(2).join("\n")
    };
  }

  //全角符号转换为半角，便于在中文输入法下书写参数
  function normalizeTokenLine(str){
    return str
      .trim()
      .replace(/[～]/g, "~")
      .replace(/[＊]/g, "*")
      .replace(/[＠]/g, "@");
  }

  function errorAnalysis(st, ru, na, crt, ra){
    if(na.length > 12) throw "卡牌名称过长";
    if(st.length > 3) throw "属性值赘余";

    if(ru.blood + ru.frost + ru.unholy > 3) throw "符文赘余";

    if(!crt.type) throw "缺少卡牌类型";
    if(crt.class) if(crt.class.length > 2) throw "职业赘余";
    if(crt.rarity) if(crt.rarity.length > 1) throw "稀有度赘余";
    if(crt.camp) if(crt.camp.length > 1) throw "多职业赘余";

    if(crt.camp && crt.class) if(crt.class.length > 1) throw "职业赘余";

    switch(crt.type[0]){
      case "minion":
        if(st.length > 0 && st.length < 3) throw "缺少属性值";
        if(ra.length > 2) throw "随从类型赘余";
        break;
      case "spell":
        if(st.length > 1) throw "属性值赘余";
        if(ra.length > 1) throw "法术派系赘余";
        break;
      case "weapon":
        if(st.length > 0 && st.length < 3) throw "缺少属性值";
        if(ra.length !== 0) throw "随从类型赘余";
        break;
      case "location":
      case "hero":
        if(st.length > 2) throw "属性值赘余";
        if(ra.length !== 0) throw "随从类型赘余";
        break;
      case "power":
        if(st.length > 1) throw "属性值赘余";
        if(ra.length !== 0) throw "随从类型赘余";

        if(crt.class) throw "职业赘余";
        if(crt.rarity) throw "稀有度赘余";
        if(crt.camp) throw "多职业赘余";
    }
  }

  function parseFrontMatter(nameData, tokenLine, customEmblems){
    let statData = [],
        runeData = {
          blood: 0,
          frost: 0,
          unholy: 0
        },
        CRTData = {
          class: "",
          secondClass: "",
          camp: "",
          rarity: "",
          type: ""
        },
        raceData = [],
        emblemData = "none",
        hasEmblem = false;

    //参数之间以任意空白分隔（含全角空格、制表符）
    const elseData = tokenLine.split(/\s+/u).filter(Boolean);

    for(const item of elseData){
      switch(true){
        case statRegex.test(item):
          statData = item.split("/");
          break;

        case raceRegex.test(item):
          raceData = item.replace("*", "").split("/");
          break;

        case runeRegex.test(item):
          runeData.blood = item.match(/红/g) ? item.match(/红/g).length : 0;
          runeData.frost = item.match(/蓝/g) ? item.match(/蓝/g).length : 0;
          runeData.unholy = item.match(/绿/g) ? item.match(/绿/g).length : 0;
          break;

        case CRTRegex.test(item): {
          const className = item.match(classRegex),
                rarityName = item.match(rarityRegex),
                typeName = item.match(typeRegex),
                campName = item.match(campRegex);

          CRTData.camp = campName ? Array.from(campName, (i) => getValByName(i, campArray)) : null;
          CRTData.class = className ? Array.from(className, (i) => getValByName(i, classArray)) : null;
          CRTData.rarity = rarityName ? Array.from(rarityName, (i) => getValByName(i, rarityArray)) : null;
          CRTData.type = typeName ? Array.from(typeName, (i) => getValByName(i, typeArray)) : null;

          break;
        }

        case emblemRegex.test(item): {
          if(hasEmblem) throw "系列水印赘余";
          emblemData = getEmblemByName(item.slice(1), customEmblems);
          hasEmblem = true;
          break;
        }

        default:
          throw "未知参数赘余";
      }
    }

    errorAnalysis(statData, runeData, nameData, CRTData, raceData);

    const card = {
      name: nameData,
      cost: statData[0] || "",
      attack: "",
      health: "",
      rune: {
        blood: runeData.blood !== 0 ? String(runeData.blood) : "",
        frost: runeData.frost !== 0 ? String(runeData.frost) : "",
        unholy: runeData.unholy !== 0 ? String(runeData.unholy) : ""
      },
      text: "",
      race: raceData[0] || "",
      secondRace: raceData.length === 2 ? raceData[1] : "",
      chosen: {
        type: "minion",
        class: "neutral",
        secondClass: "dk",
        multiClass: "none",
        rarity: "free",
        banner: "none",
        emblem: emblemData
      },
      isEnabled: {
        secondClass: false,
        multiClass: false,
        dragon: false,
        secondRace: raceData.length === 2,
        mini: false
      }
    };

    switch(statData.length){
      case 2:
        card.health = statData[1];
        break;
      case 3:
        card.attack = statData[1];
        card.health = statData[2];
        break;
    }

    if(CRTData.camp){
      card.isEnabled.multiClass = true;
      card.chosen.multiClass = CRTData.camp[0];
      card.chosen.class = CRTData.class ? CRTData.class[0] : "neutral";
    } else if(CRTData.class){
      card.chosen.class = CRTData.class[0];
      if(CRTData.class[1]){
        card.isEnabled.secondClass = true;
        card.chosen.secondClass = CRTData.class[1];
      }
    }

    if(CRTData.rarity){
      card.chosen.rarity = CRTData.rarity[0];
    }
    card.chosen.type = CRTData.type[0];
    card.isEnabled.dragon = card.chosen.rarity === "legendary";

    return card;
  }

  //一次性匹配全部关键词：避免短词抢先匹配长词（如「腐蚀」抢先匹配「已腐蚀」、
  //「任务」抢先匹配「任务线」），同时避免在已加粗的文本里重复匹配产生嵌套标签。
  const keywordRegex = new RegExp(
    `(${keyWordArray
      .slice()
      .sort((a, b) => b.length - a.length)
      .map((i) => `(?:${i})`)
      .join("|")})`,
    "g"
  );

  function parseCardText(str){
    str = str.replace(keywordRegex, "<b>$1</b>");
    //匹配一对括号及其内容，内容不能全为数字（法力值消耗），且后面不能跟着冒号（注能、法力渴求）
    const remarkRegex = /（(?!\d+）)[^）]*?）(?!：)/g;
    str = str.replace(remarkRegex, "<i>$&</i>");

    //只保留 <b>/<i>，避免文字稿里混入其它标签
    str = str.replace(/<(?!\/?[bi]>)[^>]*>/g, "");

    return str;
  }

  //提交前按卡牌类型校验描述长度，避免等到渲染时才发现过长
  function checkTextLength(cardText, type){
    const max = maxTextLength[type];
    if(max && strLength(cardText) > max){
      throw "卡牌描述过长";
    }
  }

  function parseDraft(str, options = {}){
    const customEmblems = options.customEmblems || [];
    const { name, tokenLine, text: cardText } = splitDraft(str);

    if(!name && !tokenLine && !cardText){
      throw "缺少卡牌类型";
    }

    const card = parseFrontMatter(name, tokenLine, customEmblems);
    checkTextLength(cardText, card.chosen.type);
    card.text = parseCardText(cardText);
    card.chosen.banner = detectBanner(card.text);

    return card;
  }

  return parseDraft;
}
