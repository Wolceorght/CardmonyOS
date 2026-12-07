<script setup>
  import { ref } from 'vue';
  import { parseDraft as parseCardDraft } from './parserBrowser.js';

  const props = defineProps({
    customEmblems: { type: Array, default: () => [] }
  });

  const name = defineModel("name", {type: String}),
        cost = defineModel("cost", {type: String}),
        attack = defineModel("attack", {type: String}),
        health = defineModel("health", {type: String}),
        rune = defineModel("rune", {type: Object}),
        text = defineModel("text", {type: String}),
        race = defineModel("race", {type: String}),
        secondRace = defineModel("secondRace", {type: String}),

        isEnabled = defineModel("isEnabled", {type: Object}),
        chosen = defineModel("chosen", {type: Object});

  const displayingExpl = ref("");
  const draft = ref("");

  //把解析结果写回表单；未写出的字段恢复默认值
  function emitCard(card){
    name.value = card.name;
    cost.value = card.cost;
    attack.value = card.attack;
    health.value = card.health;
    rune.value.blood = card.rune.blood;
    rune.value.frost = card.rune.frost;
    rune.value.unholy = card.rune.unholy;
    text.value = card.text;
    race.value = card.race;
    secondRace.value = card.secondRace;

    isEnabled.value.secondClass = card.isEnabled.secondClass;
    isEnabled.value.multiClass = card.isEnabled.multiClass;
    isEnabled.value.dragon = card.isEnabled.dragon;
    isEnabled.value.secondRace = card.isEnabled.secondRace;
    isEnabled.value.mini = card.isEnabled.mini;

    if(chosen.value.rarity === card.chosen.rarity){
      chosen.value.changeWhenRarityRemains = !chosen.value.changeWhenRarityRemains;
    }
    chosen.value.type = card.chosen.type;
    chosen.value.class = card.chosen.class;
    chosen.value.secondClass = card.chosen.secondClass;
    chosen.value.multiClass = card.chosen.multiClass;
    chosen.value.rarity = card.chosen.rarity;
    chosen.value.banner = card.chosen.banner;
    chosen.value.emblem = card.chosen.emblem;
  }

  function parseDraft(str){
    let card;
    try{
      card = parseCardDraft(str, { customEmblems: props.customEmblems });
    } catch(err){
      console.error(err);
      const error = document.querySelector("div.subtitle-box h2 span:last-child");
      error.textContent = err;
      error.classList.add("visible");
      setTimeout(() => {
        error.classList.remove("visible");
        error.textContent = "";
      }, 1200);
      return; //解析失败时保留表单中已有的内容，不回写默认值
    }

    emitCard(card);
  }

  const isHelpDisplaying = ref(false);
  function displayHelp(){
    const help = document.getElementById("help");
    isHelpDisplaying.value = !isHelpDisplaying.value;
    if(isHelpDisplaying.value){
      help.style.maxHeight = "100dvh";
      document.body.style.overflow = "hidden";
    } else if(!isHelpDisplaying.value){
      help.style.maxHeight = "0";
      document.body.style.overflow = "auto";
    }
  }

</script>

<template>
  
  <div class="subtitle-box">
    <h2>文字稿<span>Beta</span><span></span></h2>
    <button @click="displayHelp()">?</button>
    <button id="submit" @click="parseDraft(draft)">提交</button>
  </div>
  <div class="text-box">
    <textarea name="draft"
              placeholder="点击右上处「?」了解该功能"
              autocomplete="off"
              v-model="draft">
    </textarea>
  </div>

  <div id="help">
    <div id="help-box">
      <div id="help-frame">
        <svg width="32" height="32" style="position: absolute; top: -16px; left: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="0" x2="32" y2="0" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="0" y1="0" x2="0" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
        <svg width="32" height="32" style="position: absolute; top: -16px; right: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="0" x2="32" y2="0" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="32" y1="0" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
        <svg width="32" height="32" style="position: absolute; bottom: -16px; left: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="0" y1="0" x2="0" y2="32" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="0" y1="32" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>
        <svg width="32" height="32" style="position: absolute; bottom: -16px; right: -16px" xmlns="http://www.w3.org/2000/svg">
          <line x1="32" y1="0" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
          <line x1="0" y1="32" x2="32" y2="32" stroke="#1a69fc" stroke-width="16"></line>
        </svg>

      </div>
      <div id="help-docs">
        <div id="help-title">
          文字稿
        </div>
        <p>「文字稿」功能是专为批量、快速制作卡牌而设计的功能。只需输入满足一定格式的文字稿，即可一键自动填写左侧表单，省却逐一选择的烦恼。</p>
        <p>文字稿由以下部分组成：（点击以展开详细说明）</p>
        <div id="manual">
          <div class="row">
            <b>第一行</b><br>
            <label>
              <span class="brackets">[</span>
              卡牌名称
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="name" v-model="displayingExpl">
            </label>
          </div>
          <div class="explanation" :class="{expanded: displayingExpl === 'name'}">
            <ul>
              <li>不能超过 <b>12</b> 个字符</li>
              <li>不能包含特殊符号</li>
              <li>可以省略</li>
            </ul>
          </div>
          <div class="split-line"></div>
          <div class="row">
            <b>第二行</b><br>
            <label>
              <span class="brackets">[</span>
              消耗、属性值
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="stat" v-model="displayingExpl">
            </label>&nbsp;&nbsp;
            <label>
              <span class="brackets">[</span>
              ~职业、稀有度、类型
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="crt" v-model="displayingExpl">
            </label>&nbsp;&nbsp;
            <label>
              <span class="brackets">[</span>
              *随从类型、法术派系
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="race" v-model="displayingExpl">
            </label>&nbsp;&nbsp;
            <label>
              <span class="brackets">[</span>
              符文
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="rune" v-model="displayingExpl">
            </label>&nbsp;&nbsp;
            <label>
              <span class="brackets">[</span>
              @系列水印
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="emblem" v-model="displayingExpl">
            </label>
          </div>
          <div class="explanation" :class="{expanded: displayingExpl === 'stat'}">
            <ul>
              <li>形如 <b>a/b/c</b>（随从、武器）、<b>a/c</b>（地标、英雄）或 <b>a</b>（法术、英雄技能）</li>
              <li>各项数字间以<b>斜杠 (/) </b>分隔</li>
              <li>可以完全省略，但不能省略其中某项</li>
            </ul>
          </div>
          <div class="explanation" id="crt" :class="{expanded: displayingExpl === 'crt'}">
            <ul>
              <li>以<b>浪纹 (~) </b>开头</li>
              <li>双职业间以<b>斜杠 (/) </b>分隔</li>
              <li>职业和稀有度可以省略，卡牌类型<b>不能</b>省略</li>
              <li>以上三项可以调换位置，之间不须分隔</li>
            </ul>
          </div>
          <div class="explanation" :class="{expanded: displayingExpl === 'race'}">
            <ul>
              <li>以<b>星号 (*) </b>开头</li>
              <li>双随从类型间以<b>斜杠 (/) </b>分隔</li>
              <li>可以省略</li>
            </ul>
          </div>
          <div class="explanation" :class="{expanded: displayingExpl === 'rune'}">
            <ul>
              <li>由「红」「蓝」「绿」组成，之间不须分隔</li>
              <li>可以省略</li>
            </ul>
          </div>
          <div class="explanation" id="emblem" :class="{expanded: displayingExpl === 'emblem'}">
            <ul>
              <li>以<b>@</b> 开头，后接系列名称，如「<b>@深暗领域</b>」</li>
              <li>自定义水印填其系列名称；<b>@无</b> 表示无</li>
              <li>可以省略，省略时为「无」</li>
            </ul>
          </div>
          <p>第二行的各部分可以调换位置，之间以<b>空格</b>分隔（全角空格、制表符亦可）。</p>
          <p>未写出的项会恢复默认值，因此当某项恰好等于默认值时可以省略。</p>
          <div class="split-line"></div>
          <div class="row">
            <b>剩余行</b><br>
            <label>
              <span class="brackets">[</span>
              卡牌描述
              <span class="brackets">]</span>
              <input type="radio" name="expl" value="text" v-model="displayingExpl">
            </label>
          </div>
          <div class="explanation" :class="{expanded: displayingExpl === 'text'}">
            <ul>
              <li>关键词（如「<b>战吼</b>」）和带括弧的注释（如「<i>（还剩3杯！）</i>」）会自动变为粗体、斜体</li>
              <li>可以换行，也可以完全省略</li>
            </ul>
          </div>
        </div>
        <div id="example">
          <p><b>e.g.</b></p>
          <div id="example-box">
            <p>
              <span :class="{chosen: displayingExpl === 'name'}">尖塔缚魂</span>
              <span class="s">↵</span>
            </p>
            <p>
              <span :class="{chosen: displayingExpl === 'stat'}">3/2/2</span>
              <span class="s">•</span>
              <span :class="{chosen: displayingExpl === 'crt'}">~死亡骑士/术士普通随从</span>
              <span class="s">•</span>
              <span :class="{chosen: displayingExpl === 'race'}">*亡灵</span>
              <span class="s">•</span>
              <span :class="{chosen: displayingExpl === 'rune'}">蓝绿</span>
              <span class="s">•</span>
              <span :class="{chosen: displayingExpl === 'emblem'}">@深暗领域</span>
              <span class="s">↵</span>
            </p>
            <p>
              <span :class="{chosen: displayingExpl === 'text'}">亡语：召唤一个法力值消耗等同于本随从攻击力的随从（最高不超过10点）。</span>
              <span class="s">↵</span></p>
            <p>
              <span :class="{chosen: displayingExpl === 'text'}">星舰组件</span>
            </p>
          </div>
        </div>
        
      </div>
    </div>
    <div id="back-button" @click="displayHelp()">
      返回
    </div>
  </div>
</template>

<style scoped>

  h2{
    font: 500 1.25em var(--font-family);
    line-height: 1;
    margin: 0 0 .4em 0;
    
    flex: 1;
  }
  .subtitle-box{
    margin: 0 .5em .25em .5em;
    display: flex;
    gap: .75em;
    align-items: center;
    justify-content: space-between;
  }
  .subtitle-box h2 span{
    margin-left: .5em;
    font-size: .8em;
  }
  .subtitle-box h2 span:first-child{
    color: var(--harmony-blue);
  }
  .subtitle-box h2 span:last-child{
    opacity: 0;
    color: var(--error-color);
    transition: opacity .2s ease;
  }
  .subtitle-box h2 span.visible{
    opacity: 1;
  }

  .subtitle-box button{
    transform: translateY(-.2em);
    padding: .2em;
    box-sizing: border-box;
    border: 0;
    border-radius: 4px;
    outline: .1em solid var(--background-color);
    background-color: var(--background-color);
    transition: all .2s ease;

    width: 1.4em;

    font: 500 1.25em var(--font-family);
    line-height: 1;
    color: var(--disabled-color);

    cursor: pointer;
  }
  .subtitle-box button:active{
    outline-color: var(--hover-color);
    background-color: var(--hover-color);
    color: var(--shape-color);
  }
  .subtitle-box button#submit{
    padding: .2em;
    width: auto;
  }

  /*
  .subtitle-box #submit.error{
    color: var(--error-color);
    outline-color: #ffe5e9;
    background-color: #ffe5e9;
  }
  */

  .text-box{
    flex: 1;
  }
  .text-box textarea{
    width: 100%;
    height: 100%;
    resize: none;
    border: 0;
    border-radius: 8px;
    outline: none;
    box-sizing: border-box;
    padding: .25em;
    margin: 0;
    font: 300 1.25em var(--font-family);
    line-height: 1.5;
    color: var(--shape-color);
    background-color: var(--background-color);
    transition: background-color .2s ease;
  }
  .text-box textarea:active, .text-box textarea:focus{
    background-color: var(--hover-color);
  }

  #help{
    width: 100%;
    height: 100dvh;
    max-height: 0;
    overflow: hidden;
    position: fixed;
    bottom: 0;
    left: 0;
    z-index: 10000;
    background-color: var(--background-color);
    transition: max-height .5s ease;
  }

  #help-box{
    width: 1200px;
    height: 70%;
    margin: 6.75em auto 4em auto;
    padding: 2em;
    border: 1px 0 solid var(--border-color);
    box-sizing: border-box;
    user-select: none;
    overflow-x: hidden;
    overflow-y: auto;
    
    color: var(--shape-color);
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  
  #help-frame{
    width: inherit;
    height: inherit;
    position: absolute;
    pointer-events: none;
    transform: translateY(-2em);
  }

  #help-title{
    width: fit-content;
    margin-bottom: 1.6em;
    font-size: 2.4em;
    font-weight: 500;
  }

  #back-button{
    width: 5em;
    margin: 0 auto;
    display: flex;
    border-radius: 8px;
    justify-content: center;
    align-items: center;
    font: 500 2em var(--font-family);
    line-height: 1.75em;
    background-color: var(--background-color);
    color: var(--disabled-color);
    transition: all .2s ease;
    cursor: pointer;
    user-select: none;
  }  
  #back-button:active{
    background-color: var(--hover-color);
    color: var(--shape-color);
  }

  #help-docs{
    font: 300 1.25em var(--font-family);
  }
  #help-docs > p{
    margin-top: 0;
    margin-bottom: 2em;
  }

  #manual{
    font-weight: 500;
    color: var(--shape-color);
  }

  #manual p{
    font-weight: 300;
  }

  #manual b{
    white-space: nowrap;
  }

  #example{
    margin-top: 1.5em;
  }
  #example p{
    margin: 0;
  }
  #example > p{
    margin-bottom: 1em;
  }
  #example-box{
    padding: .8em 1.3em .8em 1.8em;
    box-sizing: border-box;
    position: relative;
    background-color: var(--hover-color);
    border-radius: 0 8px 8px 0;
    touch-action: auto;
    white-space: nowrap; 
    overflow: auto;
  }
  #example-box::before{
    content: "";
    position: absolute;
    left: 0;
    transform: translateY(-.8em);
    width: .5em;
    height: 100%;
    background-color: var(--disabled-color);
  }
  #example-box > *{
    touch-action: inherit;
  }
  #example-box .s{
    color: #bbb;
  }
  #example-box span{
    position: relative;
  }
  #example-box span::after{
    content: "";
    position: absolute;
    bottom: 0;
    left: 0;
    width: 100%;
    height: 0;
    background-color: var(--harmony-blue);
    opacity: .5;
    transition: height .2s ease;
  }
  #example-box span.chosen::after{
    height: .4em;
  }

  b{
    font-weight: 500;
  }

  .split-line{
    display: block;
    height: 0;
    margin: 1.6em auto;
  }

  label{
    cursor: pointer;
    white-space: nowrap;
    font-size: 1.4em;
    color: var(--disabled-color);

    outline: .125em solid var(--background-color);
    border-radius: 4px;
    background-color: var(--background-color);
    transition: all .2s ease;
  }
  label input{
    display: none;
  }
  label:has(input:checked), label:active{
    color: var(--shape-color);
  }
  label:active{
    background-color: var(--hover-color);
    outline-color: var(--hover-color);
  }

  label .brackets{
    color: var(--disabled-color);
    transition: color .2s ease;
  }
  label:has(input:checked) .brackets, label:active .brackets{
    color: var(--harmony-blue);
  }
  
  .explanation{
    font-weight: 300;
    height: 0;
    overflow: hidden;
    transition: height .4s ease;
    display: flex;
  }
  .explanation ul{
    margin: auto 1px;
    list-style: "○　";
    padding-left: 1.8em;
  }
  .explanation li{
    margin-bottom: .5em;
  }
  .explanation li::marker{
    color: var(--disabled-color);
  }
  .explanation.expanded{
    height: 9.6em;
  }
  #crt.explanation.expanded{
    height: 12em !important;
  }

  .text-box textarea{
    border-bottom: 1.5px solid var(--border-color);
    transition: all .2s ease;
  }
  .text-box textarea:focus, .text-box textarea:active{
    border-bottom: 1.5px solid var(--harmony-blue);
  }

  #back-button{
    border-bottom: 1.5px solid var(--border-color);
    transition: all .2s ease;
  }
  #back-button:active{
    border-bottom: 1.5px solid var(--harmony-blue);
  }

  @media (max-width: 1200px) {
    .subtitle-box h2{
      white-space: nowrap;
    }



    #help-box{
      width: 100%;
      margin: 4em auto;
      max-width: 750px;
    }

    #help-frame{
      display: none;
    }

    #example div{
      max-width: calc(100vw - 3.2em);
    }
  }

  @media (hover: hover) {
    .subtitle-box button:hover{
      outline-color: var(--hover-color);
      background-color: var(--hover-color);
      color: var(--shape-color);
    }

    .text-box textarea:hover{
      background-color: var(--hover-color);
    }

    #back-button:hover{
      background-color: var(--hover-color);
      color: var(--shape-color);
    }

    label:hover .brackets{
      color: var(--harmony-blue);
    }
    label:hover{
      color: var(--shape-color);
      background-color: var(--hover-color);
      outline-color: var(--hover-color);
    }


    #help-box::-webkit-scrollbar{
      width: 4px;
    }
    #help-box::-webkit-scrollbar-thumb{
      background-color: #858585;
      border-radius: 2px;
    }
    #help-box::-webkit-scrollbar-track{
      background-color: var(--background-color);
      border-radius: 2px;
    }
    #help-box::-webkit-scrollbar-button{
      height: 4px;
      background-color: transparent;
    }
  }

  @media (prefers-color-scheme: dark){
    #example .s{
      color: #666;
    }
  }
</style>