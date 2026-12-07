<script setup>
  import { nextTick, onMounted, reactive, ref } from 'vue';
  import CardGenerate from '../CardGenerate.vue';

  const card = reactive({
    name: "",
    cost: "",
    attack: "",
    health: "",
    rune: {
      blood: "",
      frost: "",
      unholy: ""
    },
    text: "",
    race: "",
    secondRace: "",
    imgUrl: ""
  });

  const isEnabled = reactive({
    secondClass: false,
    multiClass: false,
    dragon: false,
    secondRace: false,
    mini: false,
    multiTag: true
  });

  const chosen = reactive({
    type: "minion",
    class: "neutral",
    secondClass: "dk",
    multiClass: "none",
    rarity: "free",
    banner: "none",
    emblem: "none"
  });

  const result = ref(null);

  function str(value){
    return value === undefined || value === null ? "" : String(value);
  }

  function applyCard(input = {}){
    card.name = str(input.name);
    card.cost = str(input.cost);
    card.attack = str(input.attack);
    card.health = str(input.health);
    card.text = str(input.text);
    card.race = str(input.race);
    card.secondRace = str(input.secondRace);
    card.imgUrl = ""; //插画由 setIllustration 单独绘制

    const rune = input.rune || {};
    card.rune.blood = str(rune.blood);
    card.rune.frost = str(rune.frost);
    card.rune.unholy = str(rune.unholy);

    //先复位，避免上一张卡的状态残留
    Object.assign(chosen, {
      type: "minion",
      class: "neutral",
      secondClass: "dk",
      multiClass: "none",
      rarity: "free",
      banner: "none",
      emblem: "none"
    });
    Object.assign(isEnabled, {
      secondClass: false,
      multiClass: false,
      dragon: false,
      secondRace: false,
      mini: false,
      multiTag: true
    });

    const chosenInput = input.chosen || {};
    const chosenKeys = ["type", "class", "secondClass", "multiClass", "rarity", "banner", "emblem"];
    for(const key of chosenKeys){
      if(input[key] !== undefined) chosen[key] = str(input[key]);
      if(chosenInput[key] !== undefined) chosen[key] = str(chosenInput[key]);
    }

    const enabledInput = input.isEnabled || {};
    for(const key of ["secondClass", "multiClass", "dragon", "secondRace", "mini", "multiTag"]){
      if(enabledInput[key] !== undefined){
        isEnabled[key] = Boolean(enabledInput[key]);
      }
    }
    if(input.dragon !== undefined){
      isEnabled.dragon = Boolean(input.dragon);
    }

    //只在调用方确实指定了对应字段时，才自动打开开关
    if(input.isEnabled?.secondClass === undefined && (input.secondClass !== undefined || chosenInput.secondClass !== undefined)){
      isEnabled.secondClass = true;
    }
    if(input.isEnabled?.multiClass === undefined && (input.multiClass !== undefined || chosenInput.multiClass !== undefined) && chosen.multiClass !== "none"){
      isEnabled.multiClass = true;
    }
    if(input.isEnabled?.secondRace === undefined && card.secondRace !== ""){
      isEnabled.secondRace = true;
    }
    //与 App 的行为一致：传说卡自动使用龙框
    if(input.isEnabled?.dragon === undefined && input.dragon === undefined && chosen.rarity === "legendary"){
      isEnabled.dragon = true;
    }
  }

  async function render(input = {}){
    if(!result.value){
      throw new Error("渲染器尚未挂载");
    }
    applyCard(input);
    await nextTick();

    //自定义水印存在浏览器的 IndexedDB 里，渲染页无此数据源
    if(chosen.emblem !== "none" && !isNaN(parseInt(chosen.emblem))){
      throw new Error("自定义水印暂不支持无头渲染");
    }

    await result.value.whenReady();

    await result.value.drawAll();

    if(input.illustration){
      const illustrated = await result.value.setIllustration(input.illustration, input.illustrationOptions || {});
      if(illustrated === false){
        throw new Error("插画加载失败");
      }
    } else{
      result.value.clearIllustration();
    }

    return result.value.composeDataURL(input.format === "webp" ? "image/webp" : "image/png");
  }

  window.renderCard = render;
  window.renderCardBlob = async (input = {}) => {
    const dataUrl = await render(input);
    return await (await fetch(dataUrl)).blob();
  };

  onMounted(() => {
    window.__cardRendererReady = true;
  });
</script>

<template>
  <CardGenerate :name="card.name"
                :cost="card.cost"
                :attack="card.attack"
                :health="card.health"
                :rune="card.rune"
                :text="card.text"
                :race="card.race"
                :second-race="card.secondRace"
                :is-enabled="isEnabled"
                :chosen="chosen"
                :img-url="card.imgUrl"
                :is-previewed="false"
                :manual="true"
                :interactive="false"
                ref="result">
  </CardGenerate>
</template>
