<script setup>
  import { onMounted, onBeforeUnmount, ref, computed, watch } from 'vue';
  import { rasterizeNodeWithFonts } from './exportRasterizer.js';
  import { fitIllustration } from './illustrationBounds.js';
  import { strLength } from './cardSpec.js';

  const props = defineProps({
    name: String,
    cost: String,
    attack: String,
    health: String,
    rune: Object,
    text: String,
    race: String,
    secondRace: String,

    isEnabled: Object,
    chosen: Object,

    imgUrl: String,
    
    isPreviewed: Boolean,

    //由外部驱动渲染（渲染页 / 无头服务），不响应 props 变化自动重绘
    manual: { type: Boolean, default: false },

    //是否绑定插画拖拽/缩放交互
    interactive: { type: Boolean, default: true }
  })
  const emit = defineEmits(["previewCardRequest", "cardSaved"]);
  emit("previewCardRequest");

  const loaded = ref(false);
  let resolveLoaded;
  const loadedPromise = new Promise((resolve) => { resolveLoaded = resolve; });
  function markLoaded(){
    loaded.value = true;
    resolveLoaded();
  }

  const f = ref(null),
        t = ref(null),
        i = ref(null),
        fctx = ref(null),
        tctx = ref(null),
        ictx = ref(null),
        width = ref(''),
        height = ref(''),
        nameOverlayRef = ref(null),
        textOverlayRef = ref(null),
        hiddenRef = ref(null);

  const isTextTooLong = ref(false);
  const isSaving = ref(false);

  // 最新优先（Latest-Wins）渲染代号，作废过期的异步渲染，彻底杜绝旧帧覆盖/文字重叠
  let frameRenderToken = 0;
  let textRenderToken = 0;
  let pendingFramePromise = null;
  let svgPathSeq = 0;

  function handleFontsLoaded(){
    if(props.manual || !loaded.value || !tctx.value) return;
    drawStatsAndRace(props.cost, props.attack, props.health, props.race, props.secondRace, props.chosen);
    renderLiveText();
  }

  // Canvas 2D 不会自动触发 unicode-range 字体分片下载，按需为数值/种族文本显式加载对应分片
  function ensureCanvasFontLoaded(text){
    if(!text || !document.fonts || !document.fonts.load) return;
    if(document.fonts.check("34px 'AR LisuGB Medium'", text)) return;
    document.fonts.load("34px 'AR LisuGB Medium'", text).catch(() => {});
  }

  onMounted(() => {
    f.value = document.getElementById("card"),
    t.value = document.getElementById("text"),
    i.value = document.getElementById("illustration");
    fctx.value = f.value.getContext("2d"), 
    tctx.value = t.value.getContext("2d"),
    ictx.value = i.value.getContext("2d");
    width.value = f.value.width;
    height.value = f.value.height;

    // 挂载后立即开始渐进式渲染，不再等待 window.load 阻塞首屏
    markLoaded();

    // 预热数字分片（约十几 KB），并监听后续按需加载完成的字体分片以刷新 Canvas 与文本居中
    if(document.fonts){
      document.fonts.addEventListener?.("loadingdone", handleFontsLoaded);
      document.fonts.load?.("114px 'AR LisuGB Medium'", "0123456789").catch(() => {});
      document.fonts.ready?.then(handleFontsLoaded);
    }

    //禁用插画图层右键
    i.value.addEventListener("contextmenu", handleIllustrationContextMenu);
    if(props.interactive){
      bindIllustrationListeners();
    }
  })

  onBeforeUnmount(() => {
    document.fonts?.removeEventListener?.("loadingdone", handleFontsLoaded);
    i.value?.removeEventListener("contextmenu", handleIllustrationContextMenu);
    unbindIllustrationListeners();
  })

  // 精细化分层依赖：编辑卡名/描述/数值内容时不再触发卡框重绘
  const frameKey = computed(() => {
    const cho = props.chosen || {};
    const ena = props.isEnabled || {};
    const ru = props.rune || {};
    return JSON.stringify([
      cho.type,
      cho.class,
      cho.secondClass,
      cho.multiClass,
      cho.rarity,
      cho.banner,
      cho.emblem,
      Boolean(ena.secondClass),
      Boolean(ena.multiClass),
      Boolean(ena.dragon),
      Boolean(ena.multiTag),
      Boolean(ena.mini),
      props.attack !== "",
      props.health !== "",
      props.race !== "",
      props.secondRace !== "",
      ru.blood || "",
      ru.frost || "",
      ru.unholy || ""
    ]);
  });

  const statsRaceKey = computed(() => {
    const cho = props.chosen || {};
    return JSON.stringify([
      cho.type,
      props.cost,
      props.attack,
      props.health,
      props.race,
      props.secondRace
    ]);
  });

  watch(
    [frameKey, loaded],
    () => {
      if(props.manual || !loaded.value || !fctx.value) return;
      pendingFramePromise = drawFrame(
        props.attack,
        props.health,
        props.rune,
        props.race,
        props.secondRace,
        props.isEnabled,
        props.chosen
      );
    }
  );

  watch(
    [statsRaceKey, loaded],
    () => {
      if(props.manual || !loaded.value || !tctx.value) return;
      drawStatsAndRace(
        props.cost,
        props.attack,
        props.health,
        props.race,
        props.secondRace,
        props.chosen
      );
    }
  );

  watch(
    [() => props.name, () => props.chosen.type, loaded],
    () => {
      if(props.manual || !loaded.value) return;
      renderLiveName();
    }
  );

  watch(
    [() => props.text, () => props.chosen.type, loaded],
    () => {
      if(props.manual || !loaded.value) return;
      renderLiveText();
    }
  );

  watch(
    isTextTooLong, (newVal) => {
      const h2 = document.querySelector("div.text h2");
      if(!h2) return;
      if(newVal){
        h2.classList.add("error");
        h2.textContent = "卡牌描述过长";
      } else{
        h2.classList.remove("error");
        h2.textContent = "卡牌描述";
      }
    }
  )

  watch(
    [() => props.imgUrl, () => props.chosen.type, loaded],
    () => {
      if(props.manual || !loaded.value) return;
      if(props.imgUrl !== ""){
        const options = pendingIllustrationTransform || {};
        pendingIllustrationTransform = null;
        adjustIllustration(props.imgUrl, props.chosen, options);
      } else {
        pendingIllustrationTransform = null;
        clearIllustration();
      }
    }
  );

  function sortRunes(ru){  //将符文对象输出为数组
    let count = 0, r = {};
    for(let i in ru){
      if(!isNaN(parseInt(ru[i]))){
        count += parseInt(ru[i]);
        r[i] = parseInt(ru[i]);
      } else{
        r[i] = 0;
      }
    }
    let result = Object.keys(r).sort().map(key => ({
      key: key,
      value: r[key]
    }))
    result.push(count);
    return result;
  }

  //导入图片（WebP 格式 + Map 索引实现 O(1) 查找）
  const imgModule = import.meta.glob("@/assets/img/*.webp");
  const imgLoaderMap = new Map();
  for(const path in imgModule){
    const match = path.match(/([^/]*?)\.[^/.]+$/);
    if(match){
      imgLoaderMap.set(match[1], imgModule[path]);
    }
  }
  const imgCache = new Map();
  const imgLoadingPromises = new Map();

  async function getImg(val){
    if(imgCache.has(val)){
      return imgCache.get(val);
    }

    if(imgLoadingPromises.has(val)){
      return imgLoadingPromises.get(val);
    }

    const loader = imgLoaderMap.get(val);
    if(!loader){
      throw new Error(`Image asset not found: ${val}`);
    }

    const promise = (async () => {
      try{
        const imgElement = new Image();
        const module = await loader();
        const imgUrl = module.default;

        await new Promise((resolve, reject) => {
          imgElement.onload = resolve;
          imgElement.onerror = reject;
          imgElement.src = imgUrl;
        });

        imgCache.set(val, imgElement);
        return imgElement;
      } finally {
        imgLoadingPromises.delete(val);
      }
    })();

    imgLoadingPromises.set(val, promise);
    return promise;
  }

  // 从 IndexedDB 获取自定义 emblem
  const customEmblemCache = {};
  
  async function getCustomEmblem(id){
    // 检查缓存
    if(customEmblemCache[id]){
      return customEmblemCache[id];
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open("customResource", 1);
      
      request.onsuccess = (event) => {
        const db = event.target.result;
        const transaction = db.transaction("emblems", "readonly");
        const emblemStore = transaction.objectStore("emblems");
        const getRequest = emblemStore.get(parseInt(id));
        
        getRequest.onsuccess = (event) => {
          const emblem = event.target.result;
          if (emblem) {
            const imgElement = new Image();
            imgElement.onload = () => {
              // 缓存结果
              customEmblemCache[id] = imgElement;
              resolve(imgElement);
            };
            imgElement.onerror = reject;
            imgElement.src = URL.createObjectURL(emblem.imgBlob);
          } else {
            reject(new Error("Emblem not found"));
          }
        };
        
        getRequest.onerror = (event) => {
          reject(event.target.error);
        };
      };
      
      request.onerror = (event) => {
        reject(event.target.error);
      };
    });
  }

  // 复用离屏画布减少水印混合时的临时分配
  let emblemCanvas1 = null,
      emblemCanvas2 = null,
      emblemCtx1 = null,
      emblemCtx2 = null;

  function ensureEmblemCanvases(){
    if(!emblemCanvas1){
      emblemCanvas1 = document.createElement("canvas");
      emblemCanvas2 = document.createElement("canvas");
      emblemCanvas1.width = emblemCanvas2.width = 540;
      emblemCanvas1.height = emblemCanvas2.height = 670;
      emblemCtx1 = emblemCanvas1.getContext("2d");
      emblemCtx2 = emblemCanvas2.getContext("2d");
    }
  }

  async function loadEmblemImage(ena, cho){
    if(!isNaN(parseInt(cho.emblem))){
      return await getCustomEmblem(cho.emblem);
    }
    return ena.mini ? await getImg(`emblem-${cho.emblem}-mini`) : await getImg(`emblem-${cho.emblem}`);
  }

  function drawEmblemImage(emblem, ra, cho){
    ensureEmblemCanvases();
    const w = 540, h = 670;
    const c1 = emblemCanvas1, c2 = emblemCanvas2;
    const ctx1 = emblemCtx1, ctx2 = emblemCtx2;

    ctx1.globalCompositeOperation = "source-over";
    ctx1.clearRect(0, 0, w, h);
    ctx2.globalCompositeOperation = "source-over";
    ctx2.clearRect(0, 0, w, h);

    let y = (ra !== "" && (cho.type === "minion" || cho.type === "spell")) ? -10 : 0;
    let dx, dy, scale;

    switch(cho.type){
      case "minion":
        ctx1.fillStyle = "#d9d9d9";
        ctx1.fillRect(0, 0, w, h);
        ctx1.globalCompositeOperation = "destination-in";
        ctx1.drawImage(emblem, 0, y);
        fctx.value.globalAlpha = .95;  
        fctx.value.globalCompositeOperation = "color-burn";
        fctx.value.drawImage(c1, 0, 0);
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, 0, y);
        fctx.value.globalAlpha = 1;

        ctx2.fillStyle = "#585858";
        ctx2.fillRect(0, 0, w, h);
        ctx2.globalCompositeOperation = "destination-in";
        ctx2.drawImage(emblem, 0, y);
        fctx.value.globalAlpha = .68;  
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, 0, y);
        fctx.value.globalCompositeOperation = "color-dodge";
        fctx.value.drawImage(c2, 0, 0);
        fctx.value.globalCompositeOperation = "source-over";
        fctx.value.globalAlpha = 1;
        break;

      case "spell":
        scale = .9;
        dx = -5 + w * (1 - scale) / 2, dy = 19 + h * (1 - scale) / 2, 

        ctx1.fillStyle = "#e9e9e9";
        ctx1.fillRect(0, 0, w, h);
        ctx1.globalCompositeOperation = "destination-in";
        ctx1.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .95;  
        fctx.value.globalCompositeOperation = "color-burn";
        fctx.value.drawImage(c1, 0, 0);
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = 1;

        ctx2.fillStyle = "#505050";
        ctx2.fillRect(0, 0, w, h);
        ctx2.globalCompositeOperation = "destination-in";
        ctx2.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .68;  
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalCompositeOperation = "color-dodge";
        fctx.value.drawImage(c2, 0, 0);
        fctx.value.globalCompositeOperation = "source-over";
        fctx.value.globalAlpha = 1;
        break;

      case "weapon":
        scale = .96;
        dx = -4 + w * (1 - scale) / 2, dy = h * (1 - scale) / 2, 

        ctx1.fillStyle = "#484848";
        ctx1.fillRect(0, 0, w, h);
        ctx1.globalCompositeOperation = "destination-in";
        ctx1.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .95;  
        fctx.value.globalCompositeOperation = "color-dodge";
        fctx.value.drawImage(c1, 0, 0);
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = 1;

        ctx2.fillStyle = "#272727";
        ctx2.fillRect(0, 0, w, h);
        ctx2.globalCompositeOperation = "destination-in";
        ctx2.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .68;  
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalCompositeOperation = "color-dodge";
        fctx.value.drawImage(c2, 0, 0);
        fctx.value.globalCompositeOperation = "source-over";
        fctx.value.globalAlpha = 1;
        break;

      case "location":
        scale = .78;
        dx = -2 + w * (1 - scale) / 2, dy = 46 + h * (1 - scale) / 2, 

        ctx1.fillStyle = "#e9e9e9";
        ctx1.fillRect(0, 0, w, h);
        ctx1.globalCompositeOperation = "destination-in";
        ctx1.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .95;  
        fctx.value.globalCompositeOperation = "color-burn";
        fctx.value.drawImage(c1, 0, 0);
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = 1;

        ctx2.fillStyle = "#505050";
        ctx2.fillRect(0, 0, w, h);
        ctx2.globalCompositeOperation = "destination-in";
        ctx2.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .68;  
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalCompositeOperation = "color-dodge";
        fctx.value.drawImage(c2, 0, 0);
        fctx.value.globalCompositeOperation = "source-over";
        fctx.value.globalAlpha = 1;
        break;

      case "hero":
        scale = .78;
        dx = -6 + w * (1 - scale) / 2, dy = 35 + h * (1 - scale) / 2, 

        ctx1.fillStyle = "#e9e9e9";
        ctx1.fillRect(0, 0, w, h);
        ctx1.globalCompositeOperation = "destination-in";
        ctx1.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .95;  
        fctx.value.globalCompositeOperation = "color-burn";
        fctx.value.drawImage(c1, 0, 0);
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = 1;

        ctx2.fillStyle = "#505050";
        ctx2.fillRect(0, 0, w, h);
        ctx2.globalCompositeOperation = "destination-in";
        ctx2.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalAlpha = .68;  
        fctx.value.globalCompositeOperation = "multiply";
        fctx.value.drawImage(emblem, dx, y + dy, w * scale, h * scale);
        fctx.value.globalCompositeOperation = "color-dodge";
        fctx.value.drawImage(c2, 0, 0);
        fctx.value.globalCompositeOperation = "source-over";
        fctx.value.globalAlpha = 1;
        break;
    }
  }

  async function drawFrame(atk, hp, ru, ra, secRa, ena, cho){
    const token = ++frameRenderToken;

    // 收集本次绘制所需的所有素材，并行加载后再原子性绘制，避免串行等待与闪烁
    const ops = [];
    const assetKeys = new Set();
    const addAsset = (key, x = 0, y = 0, shadow = false) => {
      assetKeys.add(key);
      ops.push({ kind: "img", key, x, y, shadow });
    };

    let hasEmblem = false;
    if(cho.type !== "power"){
      if(ena.secondClass){
        addAsset(`${cho.type}-left-${cho.class}`);
        addAsset(`${cho.type}-right-${cho.secondClass}`);
      } else{
        addAsset(`${cho.type}-${cho.class}`);
      }

      if(cho.type === "location"){
        addAsset("location-border");
      }

      if(ena.dragon){
        addAsset(`${cho.type}-dragon`);
      }

      if(ena.multiClass){
        if(ena.multiTag){
          addAsset("multi-class");
        }
        if(cho.multiClass !== "none"){
          addAsset(`camp-${cho.multiClass}`);
        }
      }

      addAsset(`${cho.type}-text`);

      if(cho.type === "minion" || cho.type === "spell"){
        if(ra !== "" && secRa !== ""){
          addAsset("minion-second-race");
        } else if(ra !== "" || secRa !== ""){
          addAsset(`${cho.type}-race`);
        }
      }

      if(cho.rarity !== "free"){
        addAsset(`${cho.type}-ra-base`);
        addAsset(`${cho.type}-ra-${cho.rarity}`);
      }

      if(cho.emblem !== "none"){
        hasEmblem = true;
        ops.push({ kind: "emblem" });
      }

      addAsset(`${cho.type}-name`);

      if(cho.banner !== "none"){
        addAsset(`ba-${cho.banner}`, 0, cho.type === "location" ? 8 : 0);
      }

      const runes = sortRunes(ru);
      let completed = 0;
      if(runes[3] > 0 && runes[3] <= 3){
        addAsset("ru-base");
        for(const obj of runes){
          if(typeof obj !== "object") continue;
          for(let k = 0; k < obj.value; k++){
            if(runes[3] === 3){
              addAsset(`ru-${obj.key}-${completed + k + 1}-3`);
            } else{
              addAsset(`ru-${obj.key}-${completed + k + 1}`);
            }
          }
          completed += obj.value;
        }
      }

      if(cho.type === "location"){
        addAsset("cost", 0, 8, true);
      } else{
        addAsset("cost", 0, 0, false);
      }

      if(atk !== "" && (cho.type === "minion" || cho.type === "weapon")){
        addAsset(`${cho.type}-atk`);
      }
      if(hp !== ""){
        switch(cho.type){
          case "minion":
            addAsset("minion-hp"); break;
          case "weapon":
          case "location":
            addAsset("weapon-hp"); break;
          case "hero":
            addAsset("hero-hp"); break;
        }
      }
    } else if(cho.type === "power"){
      addAsset("power-base");
      addAsset("power-cost");
    }

    const keysArray = Array.from(assetKeys);
    const emblemPromise = hasEmblem
      ? loadEmblemImage(ena, cho).catch((err) => {
          if(props.manual) throw err;
          console.error(err);
          return null;
        })
      : Promise.resolve(null);

    const [loadedImages, emblemImg] = await Promise.all([
      Promise.all(keysArray.map((key) => getImg(key))),
      emblemPromise
    ]);

    // 若已有更新的绘制任务，丢弃当前过期结果
    if(token !== frameRenderToken || !fctx.value){
      return;
    }

    const imgMap = new Map();
    for(let idx = 0; idx < keysArray.length; idx++){
      imgMap.set(keysArray[idx], loadedImages[idx]);
    }

    fctx.value.clearRect(0, 0, width.value, height.value);

    for(const op of ops){
      if(op.kind === "emblem"){
        if(emblemImg){
          drawEmblemImage(emblemImg, ra, cho);
        }
      } else{
        const asset = imgMap.get(op.key);
        if(!asset) continue;
        if(op.shadow){
          fctx.value.shadowBlur = 6;
          fctx.value.shadowColor = "rgba(0, 0, 0, 0.3)";
          fctx.value.shadowOffsetX = 6;
          fctx.value.shadowOffsetY = 6;
          fctx.value.drawImage(asset, op.x, op.y);
          fctx.value.shadowColor = "transparent";
          fctx.value.shadowBlur = 0;
          fctx.value.shadowOffsetX = 0;
          fctx.value.shadowOffsetY = 0;
        } else{
          fctx.value.drawImage(asset, op.x, op.y);
        }
      }
    }
  }

  function drawStrokedNumber(str, size, x, y){
    tctx.value.font = `${size}px 'AR LisuGB Medium'`;
    tctx.value.textAlign = "center";
    tctx.value.textBaseline = "middle";
    tctx.value.fillStyle = "#111";
    tctx.value.shadowColor = "#111";
    if(navigator.userAgent.indexOf("Chrome") !== -1){
      tctx.value.shadowBlur = props.chosen.type === "power" ? 2.56 : 3.2;
    } else{
      tctx.value.shadowBlur = props.chosen.type === "power" ? 2.4 : 3;
    }
    for(let i = 0; i < 64; i++){
      tctx.value.fillText(str, x, y);
    }
    tctx.value.fillStyle = "#fff";
    tctx.value.shadowColor = "transparent";
    tctx.value.fillText(str, x, y);
    
    tctx.value.strokeStyle = "#111";
    tctx.value.lineWidth = .2;
    tctx.value.strokeText(str, x, y);

    /*
    const c1 = document.createElement("canvas"),
          c2 = document.createElement("canvas");
    const w = c1.width = c2.width = 540, h = c1.height = c2.height = 670;
    const ctx1 = c1.getContext("2d"),
          ctx2 = c2.getContext("2d");

    ctx1.font = "114px 'AR LisuGB Medium'";
    ctx1.textAlign = "center";
    ctx1.textBaseline = "middle";
    ctx1.fillStyle = "#111";
    ctx1.shadowColor = "#111";
    ctx1.shadowBlur = 2.7;
    ctx1.fillText(str, x, y);
    const cData = ctx1.getImageData(0, 0, w, h);
    for(let i = 0; i < cData.data.length; i += 4){
      if(cData.data[i + 3] !== 0){
        cData.data[i + 3] = 255;
      }
    }
    tctx.value.putImageData(cData, 0, 0);
    tctx.value.font = "114px 'AR LisuGB Medium'";
    tctx.value.textAlign = "center";
    tctx.value.textBaseline = "middle";
    tctx.value.fillStyle = "#fff";
    tctx.value.fillText(str, x, y);
    */
  }

  function buildNameSpec(str, type){
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    const svgPath = document.createElementNS(ns, "path");
    const svgText = document.createElementNS(ns, "text");
    const svgTextPath = document.createElementNS(ns, "textPath");
    const svgTextNode = document.createTextNode(str);

    const nameBox = document.createElement("div");
    const transformBox = document.createElement("div");
    const pathId = `card-name-path-${++svgPathSeq}`;
    
    let size = 36, x, y, w, h, dy1, dy2;
    let nameLength = strLength(str);
    
    svgPath.setAttribute("id", pathId);
    svgPath.setAttribute("visibility", "hidden");

    switch(type){
      case "minion":{
        x = 98.57, y = 349.56;
        w = 340, h = 70;
        dy1 = .75, dy2 = .25;
        size = 37;

        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        svg.setAttribute("viewBox", `${-w / 2} ${-h / 2}, ${w}, ${h}`);
        transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px) rotateX(3deg) rotateY(-1deg)");
        
        const userAgent = navigator.userAgent;
        if(userAgent.indexOf("Safari") !== -1 && userAgent.indexOf("Chrome") === -1 && userAgent.indexOf("Edge") === -1){
          transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px) rotateX(3deg) rotateY(-1deg) skewX(5deg)");
          nameBox.style.transform = "perspective(100px)";
        }

        svgPath.setAttribute("d", "M -165.0601 15.4342 c 0 0 27.869 12.5645 96.9358 -5.684 c 61.5273 -16.1543 118.6117 -20.1929 140.2876 -20.1929 c 21.5413 0 63.0082 3.1411 87.7807 20.1929");

        svgText.setAttribute("letter-spacing", ".01em");
        svgText.setAttribute("dy", "6.67");
        svgText.setAttribute("transform", "scale(1, 0.9) skewX(-2)");
        svgText.setAttribute("stroke-width", "5");
        break;
      }
      case "spell":
        x = 83, y = 347.9;
        w = 380, h = 61;
        dy1 = .9, dy2 = .3;

        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        svg.setAttribute("viewBox", `${-w / 2} ${-h / 2}, ${w}, ${h}`);
        transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px) rotateX(1deg);");

        svgPath.setAttribute("d", "M -190 29.485 c 0 0 94.9096 -30.9256 189.9525 -30.9256 c 94.9096 0 189.9525 31.992 189.9525 31.992");
        
        svgText.setAttribute("transform", "scale(1, 0.95)");
        svgText.setAttribute("stroke-width", "5.5");
        break;

      case "weapon":
        x = 108.9, y = 352.98;
        w = 324, h = 49;
        dy1 = .9, dy2 = .3;
        size = 36;
        
        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        svg.setAttribute("viewBox", `${-w / 2} ${-h / 2}, ${w}, ${h}`);
        transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px) rotateX(-.5deg);");
        
        svgPath.setAttribute("d", "M-165.5119 6.1462H165.1574");

        svgText.setAttribute("letter-spacing", ".005em");
        svgText.setAttribute("stroke-width", "5.5");
        break;

      case "location":
        x = 106, y = 356.4;
        w = 342, h = 51;
        dy1 = .75, dy2 = .25;

        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        svg.setAttribute("viewBox", `${-w / 2} ${-h / 2}, ${w}, ${h}`);
        transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px) rotateX(1.5deg);");

        svgPath.setAttribute("d", "M-171-4.6605c0 0 69.9825 21.8345 170.8906 22.1145 2.666 0 5.4653 0 8.1313 0 29.7259-.2799 56.7858-1.2597 80.2466-4.6188 40.3899-5.7386 65.7169-12.4569 82.1128-17.4956");

        svgText.setAttribute("transform", "scale(1, 0.95)");
        svgText.setAttribute("stroke-width", "5.5");
        break;

      case "hero":
        x = 100.05, y = 345.02;
        w = 339, h = 83;
        dy1 = .9, dy2 = .3;
        size = 38.5;

        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        svg.setAttribute("viewBox", `${-w / 2} ${-h / 2}, ${w}, ${h}`);
        transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px) rotateX(-1deg);");

        svgPath.setAttribute("d", "M-177.5551 40.7461c0 0 169.6376-107.8397 355.5111-.2666");

        svgText.setAttribute("letter-spacing", "-.02em");
        svgText.setAttribute("transform", "scale(0.95, 1)");
        svgText.setAttribute("stroke-width", "5.5");
        break;
      
      case "power":
        x = 125, y = 340;
        w = 292 , h = 38;
        dy1 = .9, dy2 = .3;
        size = 31.82;
        
        svg.setAttribute("width", w);
        svg.setAttribute("height", h);
        svg.setAttribute("viewBox", `${-w / 2} ${-h / 2}, ${w}, ${h}`);
        transformBox.setAttribute("style", "transform-style: preserve-3d; transform: perspective(100px);");

        svgPath.setAttribute("d", "M-146 11.9256h291.927");
        
        svgText.setAttribute("stroke-width", "5.5");
    }

    for(let idx = 0; idx < nameLength; idx++){
      if(idx < 18) continue;
      else if(idx < 22){
        size *= .935;
        y -= dy1;
      } else{
        size *= .98;
        y -= dy2;
      }
    }

    svg.style.display = "block";
    nameBox.style.width = `${w}px`;
    nameBox.style.height = `${h}px`;

    svgText.setAttribute("text-anchor", "middle");
    svgText.setAttribute("font-family", "'AR LisuGB Medium'");
    svgText.setAttribute("font-size", size + "");
    svgText.setAttribute("fill", "#fff");
    svgText.setAttribute("stroke", "#000");
    
    svgText.setAttribute("stroke-linejoin", "round");
    svgText.setAttribute("paint-order", "stroke");
    
    svgTextPath.setAttribute("href", `#${pathId}`);
    svgTextPath.setAttribute("startOffset", "50%");

    svgTextPath.appendChild(svgTextNode);
    svgText.appendChild(svgTextPath);
    svg.appendChild(svgPath);
    svg.appendChild(svgText);
    transformBox.appendChild(svg);
    nameBox.appendChild(transformBox);

    return { node: nameBox, x, y, w, h };
  }

  // 编辑态实时渲染弧形卡名（纯 DOM/SVG，< 1ms）
  function renderLiveName(){
    const slot = nameOverlayRef.value;
    if(!slot) return;
    slot.replaceChildren();
    if(!props.name) return;

    const spec = buildNameSpec(props.name, props.chosen.type);
    slot.style.left = `${spec.x}px`;
    slot.style.top = `${spec.y}px`;
    slot.style.width = `${spec.w}px`;
    slot.style.height = `${spec.h}px`;
    slot.appendChild(spec.node);
  }

  // 导出态按需光栅化弧形卡名（并行缓存字体分片 + Safari SVGImage 解码稳定校验）
  async function rasterizeNameToCanvas(str, type){
    if(!str) return null;
    if(document.fonts && document.fonts.load){
      await document.fonts.load("36px 'AR LisuGB Medium'", str).catch(() => {});
    }
    const hidden = hiddenRef.value || document.getElementById("hidden");
    const spec = buildNameSpec(str, type);
    hidden.appendChild(spec.node);
    try{
      const canvas = await rasterizeNodeWithFonts(spec.node, {
        width: spec.w,
        height: spec.h,
        fontSpecs: [
          { family: "AR LisuGB Medium", weight: "400", text: str }
        ]
      });
      return { canvas, x: spec.x, y: spec.y };
    } finally {
      spec.node.remove();
    }
  }

  // 各类型的最后一档 len 即描述长度上限，与 src/cardSpec.js 的 maxTextLength 保持一致
  const TEXT_SIZE_SET = {
    minion: [
      { len: 50, size: 30.5 },
      { len: 70, size: 27.5 },
      { len: 90, size: 24 },
      { len: 118, size: 22.5 }
    ],
    spell: [
      { len: 44, size: 30.5 },
      { len: 68, size: 26.5 },
      { len: 74, size: 24 },
      { len: 82, size: 22.5 },
      { len: 114, size: 21.5 }
    ],
    weapon: [
      { len: 44, size: 30.5 },
      { len: 68, size: 26.5 },
      { len: 74, size: 24 },
      { len: 82, size: 22.5 },
      { len: 114, size: 21.5 }
    ],
    location: [
      { len: 44, size: 30.5 },
      { len: 48, size: 27.5 },
      { len: 62, size: 26.5 },
      { len: 70, size: 24 },
      { len: 78, size: 22.5 },
      { len: 108, size: 21 }
    ],
    hero: [
      { len: 44, size: 30.5 },
      { len: 64, size: 27.5 },
      { len: 76, size: 24 },
      { len: 92, size: 22.5 }
    ],
    power: [
      { len: 44, size: 29.5 },
      { len: 60, size: 26.5 },
      { len: 72, size: 23 },
      { len: 84, size: 21 }
    ]
  };

  function buildTextSpec(te, type){
    const len = strLength(te);
    const chosenSize = TEXT_SIZE_SET[type];
    if(!chosenSize) return null;

    let sizeIndex = -1;
    for(let idx = 0; idx < chosenSize.length; idx++){
      if(len <= chosenSize[idx].len){
        sizeIndex = idx;
        break;
      }
    }
    if(sizeIndex === -1){
      return null;
    }

    const leftShape = document.createElement("div");
    const rightShape = document.createElement("div");
    const textBox = document.createElement("div");
    const textContent = document.createElement("p");
    textContent.innerHTML = te;

    let color = type === "weapon" ? "#ddd" : (type === "power" ? "#000" : "#1e1710");
    let x, y, w, h;

    textBox.style.overflow = "hidden";
    textBox.style.textAlign = "center";
    textContent.style.margin = "0";
    textContent.style.fontWeight = "400";
    textContent.style.fontFamily = "BlizzardGlobal";
    textContent.style.letterSpacing = ".01em";
    textContent.style.lineBreak = "strict";
    textContent.style.color = color;
    textContent.style.whiteSpace = "pre-wrap";
    textContent.style.lineHeight = "1.13";
    textContent.style.fontSize = chosenSize[sizeIndex].size + "px";

    const boldText = textContent.querySelectorAll("b");
    boldText.forEach(element => {
      element.style.fontWeight = "bold";
      element.style.lineHeight = "inherit";
    });

    switch(type){
      case "minion":
        x = 121, y = 454, w = 300, h = 128;

        textBox.style.width = "300px";
        textBox.style.height = "128px";

        leftShape.style.width = "128px";
        leftShape.style.height = "128px";
        leftShape.style.float = "left";
        leftShape.style.shapeOutside = "circle(50px at 0px 135px)";

        rightShape.style.width = "128px";
        rightShape.style.height = "128px";
        rightShape.style.float = "right";
        rightShape.style.shapeOutside = "circle(50px at 128px 135px)";
        break;

      case "spell":
        x = 135.5, y = 460, w = 262, h = 128;

        textBox.style.width = "262px";
        textBox.style.height = "128px";

        leftShape.style.width = "128px";
        leftShape.style.height = "128px";
        leftShape.style.float = "left";
        leftShape.style.shapeOutside = len > 90
          ? "ellipse(36px 34px at 0 -10px)"
          : "ellipse(38px 32px at 0 0)";
        
        rightShape.style.width = "128px";
        rightShape.style.height = "128px";
        rightShape.style.float = "right";
        rightShape.style.shapeOutside = len > 90
          ? "ellipse(36px 34px at 128px -10px)"
          : "ellipse(38px 32px at 128px 0)";
        break;

      case "weapon":
        x = 142, y = 454, w = 254, h = 134;

        textBox.style.width = "254px";
        textBox.style.height = "134px";

        leftShape.style.width = "100px";
        leftShape.style.height = "134px";
        leftShape.style.float = "left";

        rightShape.style.width = "100px";
        rightShape.style.height = "134px";
        rightShape.style.float = "right";
        
        if(len <= 44){
          leftShape.style.shapeOutside = "inset(86px 66px 0 0)";
          rightShape.style.shapeOutside = "inset(86px 0 0 66px)"; 
        } else if(len > 60){
          leftShape.style.shapeOutside = "inset(80px 70px 0 0)";
          rightShape.style.shapeOutside = "inset(80px 0 0 70px)";
        } else{
          leftShape.style.shapeOutside = "inset(80px 66px 0 0)";
          rightShape.style.shapeOutside = "inset(80px 0 0 66px)";
        }
        break;
      
      case "location":
        x = 138, y = 464, w = 260, h = 122;

        textBox.style.width = "260px";
        textBox.style.height = "122px";
        
        leftShape.style.width = "122px";
        leftShape.style.height = "122px";
        leftShape.style.float = "left";
        
        rightShape.style.width = "122px";
        rightShape.style.height = "122px";
        rightShape.style.float = "right";

        if(len > 78){
          leftShape.style.shapeOutside = "inset(84px 94px 0 0)";
          rightShape.style.shapeOutside = "inset(84px 0 0 94px)";  
        } else{
          leftShape.style.shapeOutside = "ellipse(42px 56px at 0 122px)";
          rightShape.style.shapeOutside = "ellipse(42px 56px at 122px 122px)";
        }
        break;

      case "hero":
        x = 142, y = 450, w = 254, h = 128;
        
        textBox.style.width = "254px";
        textBox.style.height = "128px";
        
        leftShape.style.width = "100px";
        leftShape.style.height = "128px";
        leftShape.style.float = "left";
        
        rightShape.style.width = "100px";
        rightShape.style.height = "128px";
        rightShape.style.float = "right";

        if(len <= 50 || len > 64){
          leftShape.style.shapeOutside = "inset(91px 72px 0 0)";
          rightShape.style.shapeOutside = "inset(91px 0 0 72px)";
        } else{
          leftShape.style.shapeOutside = "inset(74px 72px 0 0)";
          rightShape.style.shapeOutside = "inset(74px 0 0 72px)";
        }
        break;

      case "power":
        x = 137, y = 434, w = 256, h = 128;

        textBox.style.width = "256px";
        textBox.style.height = "128px";

        leftShape.style.width = "100px";
        leftShape.style.height = "128px";
        leftShape.style.float = "left";
        
        rightShape.style.width = "100px";
        rightShape.style.height = "128px";
        rightShape.style.float = "right";

        if(len > 72){
          leftShape.style.shapeOutside = "inset(80px 70px 0 0)";
          rightShape.style.shapeOutside = "inset(80px 0 0 70px)";
        } else{
          leftShape.style.shapeOutside = "ellipse(64px 64px at 0 135px)";
          rightShape.style.shapeOutside = "ellipse(64px 64px at 100px 135px)";
        }
        break;
    }

    textBox.appendChild(leftShape);
    textBox.appendChild(rightShape);
    textBox.appendChild(textContent);

    return { node: textBox, textContent, chosenSize, sizeIndex, x, y, w, h };
  }

  // 安全缩字号并垂直居中（修复原先越界崩溃与不居中问题）
  function fitTextElement(spec){
    const { textContent, chosenSize, h } = spec;
    let idx = spec.sizeIndex;

    while(true){
      textContent.style.margin = "0";
      textContent.style.transform = "";
      textContent.style.fontSize = chosenSize[idx].size + "px";

      const oldHeight = textContent.offsetHeight;
      const marginHeight = (h - oldHeight) / 2;
      textContent.style.marginTop = marginHeight + "px";
      const newHeight = textContent.offsetHeight;

      if(newHeight <= h){
        if(oldHeight !== newHeight){
          textContent.style.transform = `translateY(${(oldHeight - newHeight) / 2}px)`;
        }
        return true;
      }

      if(idx >= chosenSize.length - 1){
        return false;
      }
      idx++;
    }
  }

  // 编辑态实时渲染卡牌描述（纯 DOM 浮层，< 1ms，零 snapdom 卡顿、零残留）
  function renderLiveText(){
    const slot = textOverlayRef.value;
    if(!slot) return;
    isTextTooLong.value = false;
    slot.replaceChildren();

    if(!props.text || strLength(props.text) === 0){
      return;
    }

    const spec = buildTextSpec(props.text, props.chosen.type);
    if(!spec){
      isTextTooLong.value = true;
      return;
    }

    slot.style.left = `${spec.x}px`;
    slot.style.top = `${spec.y}px`;
    slot.style.width = `${spec.w}px`;
    slot.style.height = `${spec.h}px`;
    slot.appendChild(spec.node);

    const fits = fitTextElement(spec);
    if(!fits){
      spec.node.remove();
      isTextTooLong.value = true;
    }
  }

  // 导出态按需光栅化卡牌描述（在 zoom:1 的 #hidden 内执行，try/finally 保证零残留）
  async function rasterizeTextToCanvas(te, type){
    isTextTooLong.value = false;
    if(!te || strLength(te) === 0){
      return null;
    }

    const spec = buildTextSpec(te, type);
    if(!spec){
      isTextTooLong.value = true;
      return null;
    }

    const hidden = hiddenRef.value || document.getElementById("hidden");
    hidden.appendChild(spec.node);
    try{
      const plainText = spec.textContent.textContent || "";
      const boldText = Array.from(spec.textContent.querySelectorAll("b"))
        .map((el) => el.textContent || "")
        .join("");

      if(document.fonts && document.fonts.load){
        const loads = [];
        if(plainText) loads.push(document.fonts.load("400 30px 'BlizzardGlobal'", plainText));
        if(boldText) loads.push(document.fonts.load("700 30px 'BlizzardGlobal'", boldText));
        await Promise.all(loads).catch(() => {});
      }

      const fits = fitTextElement(spec);
      if(!fits){
        isTextTooLong.value = true;
        return null;
      }

      const fontSpecs = [];
      if(plainText) fontSpecs.push({ family: "BlizzardGlobal", weight: "400", text: plainText });
      if(boldText) fontSpecs.push({ family: "BlizzardGlobal", weight: "700", text: boldText });

      const canvas = await rasterizeNodeWithFonts(spec.node, {
        width: spec.w,
        height: spec.h,
        fontSpecs
      });
      return { canvas, x: spec.x, y: spec.y };
    } finally {
      spec.node.remove();
    }
  }

  function drawRace(ra, secRa, type){
    tctx.value.textAlign = "center";
    tctx.value.textBaseline = "middle";
    tctx.value.fillStyle = "#fff";
    tctx.value.strokeStyle = "#111";
    tctx.value.lineWidth = 4.5;

    const userAgent = navigator.userAgent;
    const isSafari = userAgent.includes("Safari");

      if(ra !== "" && secRa !== ""){
        tctx.value.lineWidth = 3.2;
        tctx.value.font = `26px 'AR LisuGB Medium'`;
        tctx.value.strokeText(ra, 276.9, 600.3);
        tctx.value.fillText(ra, 276.9, 600.3);
        if(!isSafari){
          tctx.value.lineWidth = .2;
          tctx.value.strokeText(ra, 276.9, 600.3);
        }
        tctx.value.lineWidth = 3.2;
        tctx.value.strokeText(secRa, 276.9, 623.3);
        tctx.value.fillText(secRa, 276.9, 623.3);
        if(!isSafari){
          tctx.value.lineWidth = .2;
          tctx.value.strokeText(secRa, 276.9, 623.3);
        }
      } else if(ra !== ""){
        if(type === "minion"){
          tctx.value.font = `34.07px 'AR LisuGB Medium'`;
          tctx.value.strokeText(ra, 271.3, 603.1);
          tctx.value.fillText(ra, 271.3, 603.1);
          if(!isSafari){
            tctx.value.lineWidth = .2;
            tctx.value.strokeText(ra, 271.3, 603.1);
          }
        } else if(type === "spell"){
          tctx.value.font = `34.24px 'AR LisuGB Medium'`;
          tctx.value.strokeText(ra, 270.2, 605.4);
          tctx.value.fillText(ra, 270.2, 605.4);
          if(!isSafari){
            tctx.value.lineWidth = .2;
            tctx.value.strokeText(ra, 270.2, 605.4);
          }
        }
      } else if(secRa !== ""){
        if(type === "minion"){
          tctx.value.font = `34.07px 'AR LisuGB Medium'`;
          tctx.value.strokeText(secRa, 271.3, 603.1);
          tctx.value.fillText(secRa, 271.3, 603.1);
          if(!isSafari){
            tctx.value.lineWidth = .2;
            tctx.value.strokeText(secRa, 271.3, 603.1);
          }
          
        } else if(type === "spell"){
          tctx.value.font = `34.24px 'AR LisuGB Medium'`;
          tctx.value.strokeText(secRa, 270.2, 605.4);
          tctx.value.fillText(secRa, 270.2, 605.4);
          if(!isSafari){
            tctx.value.lineWidth = .2;
            tctx.value.strokeText(secRa, 270.2, 605.4);
          }
        }
      }
  }

  // 同步绘制数值与种族层（无需异步光栅化）
  function drawStatsAndRace(co, atk, hp, ra, secRa, cho){
    if(!tctx.value) return;
    ensureCanvasFontLoaded(`${co}${atk}${hp}${ra}${secRa}`);
    tctx.value.clearRect(0, 0, width.value, height.value);

    if(co !== ""){
      if(cho.type !== "power"){
        if(cho.type === "location"){
          drawStrokedNumber(co, 114, 112, 131);
        } else {
          drawStrokedNumber(co, 114, 112, 123);
        }
      } else{
        drawStrokedNumber(co, 92.8, 268, 109);
      }
    }

    switch(cho.type){
      case "minion":
      case "weapon":
        if(atk !== ""){
          drawStrokedNumber(atk, 106.7, 118, 592);
        }
        if(hp !== ""){
          drawStrokedNumber(hp, 106.7, 432, 594);
        }
        drawRace(ra, secRa, cho.type); break;
      case "spell":
        drawRace(ra, secRa, cho.type); break;
      case "location":
      case "hero":
        if(hp !== ""){
          drawStrokedNumber(hp, 106.7, 432, 594);
        }
    }
  }

  // manual 模式下将全部文字（含卡名与描述）光栅化绘制到 #text 画布（最新优先取消）
  async function drawTexts(na, co, atk, hp, te, ra, secRa, cho){
    const token = ++textRenderToken;

    let nameResult = null;
    let textResult = null;

    if(na !== ""){
      try{
        nameResult = await rasterizeNameToCanvas(na, cho.type);
      } catch(err){
        if(props.manual) throw err;
        console.error(err);
      }
    }
    if(token !== textRenderToken) return;

    if(te !== "" && strLength(te)){
      try{
        textResult = await rasterizeTextToCanvas(te, cho.type);
      } catch(err){
        if(props.manual) throw err;
        console.error(err);
      }
    }
    if(token !== textRenderToken) return;

    drawStatsAndRace(co, atk, hp, ra, secRa, cho);
    if(nameResult){
      tctx.value.drawImage(nameResult.canvas, nameResult.x, nameResult.y);
    }
    if(textResult){
      tctx.value.drawImage(textResult.canvas, textResult.x, textResult.y);
    }
  }

  let pendingIllustrationTransform = null;
  let illuCanvas1 = null;
  let illuCanvas2 = null;

  const illustrationState = {
    image: null,
    url: "",
    type: "minion",
    offset: { x: 0, y: 0 },
    scale: 1,
    baseScale: 1,
    loadSeq: 0,
    isDragging: false,
    lastPosition: { x: 0, y: 0 },
    isScaling: false,
    startPosition: { x: 0, y: 0 },
    midPoint: { x: 0, y: 0 },
    startDistance: 0,
    endDistance: 0
  };

  function handleIllustrationContextMenu(e){
    e.preventDefault();
  }

  function drawIllustration(type = illustrationState.type){
    if(!ictx.value || !illustrationState.image) return;
    if(!illuCanvas1){
      illuCanvas1 = document.createElement("canvas");
      illuCanvas2 = document.createElement("canvas");
      illuCanvas1.width = illuCanvas2.width = 540;
      illuCanvas1.height = illuCanvas2.height = 670;
    }
    const w = 540, h = 670;
    const ctx1 = illuCanvas1.getContext("2d");
    const ctx2 = illuCanvas2.getContext("2d");
    ctx1.clearRect(0, 0, w, h);
    ctx2.clearRect(0, 0, w, h);
    let path;

    ictx.value.clearRect(0, 0, width.value, height.value);

    ctx1.beginPath();
    switch(type){
      case "minion":
        ctx1.ellipse(271, 243, 163, 117, Math.PI / 2, 0, Math.PI * 2);
        break;
      case "spell":
        path = new Path2D("M121.9695 159.0269c0 0 64.3839-32.3919 149.0294-31.992S419.895 161.9595 419.895 161.9595v178.8886c0 0-39.1902 35.991-150.8956 35.991-100.1083 0-149.9625-33.0584-149.9625-33.0584V159.96L121.9695 159.0269z");
        break;
      case "weapon":
        ctx1.arc(271.5, 244, 132, 0, Math.PI * 2);
        break;
      case "location":
        path = new Path2D("M123.969 129.0344c0 0-20.5282 11.7304-18.9286 41.0564 0 0 23.1942 52.9201 18.9286 73.0484-4.2656 20.1283-18.9286 21.9945-18.9286 21.9945s-2.666 35.5911 3.999 46.9216c0 0 13.5966 39.8567 53.0534 55.986l223.944-1.0664c0 0 36.2576-23.5941 47.988-63.984 0 0 1.0664-1.7329 1.0664-9.9975 0-8.2646 0-26.9266 0-26.9266s-12.1303-6.1318-17.0624-14.9296c-4.7988-8.7978-6.5317-30.5257 11.997-69.9825l5.0654-11.0639c0 0 2.7993-29.1927-19.995-39.99 0 0-31.5921 13.1967-47.988-17.0624 0 0-19.8617-13.33-73.0484-14.9296 0 0-21.8612-34.2581-45.9885-1.0664 0 0-47.988 3.1992-73.9815 15.996C173.9565 113.0384 155.2945 145.1637 123.969 129.0344z");
        break;
      case "hero":
        path = new Path2D("M158.8936 354.8446l-1.0664-117.9705c0 0-3.1992-67.1832 45.9885-107.973s93.1767-34.2581 134.8996 1.0664 42.9226 97.9755 42.9226 97.9755v126.9016H158.8936z");
        break;
      case "power":
        path = new Path2D("M291.927 161.0264c0 0 5.4653-5.4653 9.1977-10.3974 32.1253 12.2636 54.7863 43.4558 54.7863 79.8467 0 47.1882-38.2571 85.4453-85.4453 85.4453s-85.4453-38.2571-85.4453-85.4453c0-35.7244 21.9945-66.3834 53.1867-79.1802 5.4653 3.7324 9.7309 9.7309 9.7309 9.7309H291.927z");
    }
    ctx1.fillStyle = "#fff";
    (type === "minion" || type === "weapon") ?
      ctx1.fill() :
      ctx1.fill(path);

    ictx.value.drawImage(illuCanvas1, 0, 0);
    ictx.value.globalCompositeOperation = "source-in";
    ictx.value.imageSmoothingQuality = "high";

    ictx.value.save();
    ictx.value.translate(illustrationState.offset.x, illustrationState.offset.y);
    ictx.value.scale(illustrationState.scale, illustrationState.scale);
    ictx.value.drawImage(illustrationState.image, 0, 0);
    ictx.value.restore();

    ctx2.save();
    ctx2.fillStyle = "#000";
    ctx2.fillRect(0, 0, w, h);
    ctx2.globalCompositeOperation = "destination-out";
    ctx2.drawImage(illuCanvas1, 0, 0);
    ctx2.globalCompositeOperation = "source-over";
    ctx2.shadowColor = "#000";
    ctx2.shadowBlur = 16;
    ctx2.drawImage(illuCanvas2, 0, 0);
    ctx2.restore();

    ictx.value.globalCompositeOperation = "source-atop";
    ictx.value.drawImage(illuCanvas2, 0, 0);
    ictx.value.globalCompositeOperation = "source-over";
  }

  function onIlluMouseDown(e){
    if(!illustrationState.image) return;
    illustrationState.isDragging = true;
    illustrationState.lastPosition = { x: e.clientX, y: e.clientY };
  }

  function onIlluMouseMove(e){
    if(!illustrationState.isDragging || !illustrationState.image) return;
    const dx = e.clientX - illustrationState.lastPosition.x;
    const dy = e.clientY - illustrationState.lastPosition.y;
    illustrationState.offset.x += dx;
    illustrationState.offset.y += dy;
    illustrationState.lastPosition = { x: e.clientX, y: e.clientY };
    drawIllustration();
  }

  function onIlluMouseUpOrLeave(){
    illustrationState.isDragging = false;
  }

  function onIlluWheel(e){
    if(!illustrationState.image) return;
    e.preventDefault();
    const rect = i.value.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const newScale = e.deltaY < 0 ? illustrationState.scale * 1.02 : illustrationState.scale / 1.02;
    if(newScale < illustrationState.baseScale * 0.1 || newScale > illustrationState.baseScale * 10) return;

    const factor = newScale / illustrationState.scale;
    illustrationState.offset.x = mx - factor * (mx - illustrationState.offset.x);
    illustrationState.offset.y = my - factor * (my - illustrationState.offset.y);
    illustrationState.scale = newScale;
    drawIllustration();
  }

  function onIlluTouchStart(e){
    if(!illustrationState.image) return;
    if(e.touches.length === 2){
      illustrationState.isScaling = true;
      illustrationState.isDragging = false;
      illustrationState.startPosition.x = Math.abs(e.touches[0].clientX - e.touches[1].clientX);
      illustrationState.startPosition.y = Math.abs(e.touches[0].clientY - e.touches[1].clientY);
      illustrationState.startDistance = Math.sqrt(
        illustrationState.startPosition.x * illustrationState.startPosition.x +
        illustrationState.startPosition.y * illustrationState.startPosition.y
      );
      const rect = i.value.getBoundingClientRect();
      const tx = [e.touches[0].clientX - rect.left, e.touches[1].clientX - rect.left];
      const ty = [e.touches[0].clientY - rect.top, e.touches[1].clientY - rect.top];
      illustrationState.midPoint.x = (tx[0] + tx[1]) / 2;
      illustrationState.midPoint.y = (ty[0] + ty[1]) / 2;
    } else if(e.touches.length === 1 && !illustrationState.isScaling){
      illustrationState.isDragging = true;
      illustrationState.lastPosition = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
  }

  function onIlluTouchMove(e){
    if(!illustrationState.image) return;
    if(e.touches.length === 2 && illustrationState.isScaling){
      const endPosition = {
        x: Math.abs(e.touches[0].clientX - e.touches[1].clientX),
        y: Math.abs(e.touches[0].clientY - e.touches[1].clientY)
      };
      illustrationState.endDistance = Math.sqrt(
        endPosition.x * endPosition.x + endPosition.y * endPosition.y
      );
      if(!illustrationState.startDistance) return;
      const newScale = (illustrationState.endDistance / illustrationState.startDistance) * illustrationState.scale;
      if(newScale < illustrationState.baseScale * 0.1 || newScale > illustrationState.baseScale * 10) return;

      const factor = newScale / illustrationState.scale;
      illustrationState.offset.x = illustrationState.midPoint.x - factor * (illustrationState.midPoint.x - illustrationState.offset.x);
      illustrationState.offset.y = illustrationState.midPoint.y - factor * (illustrationState.midPoint.y - illustrationState.offset.y);
      illustrationState.scale = newScale;

      illustrationState.startPosition.x = Math.abs(e.touches[0].clientX - e.touches[1].clientX);
      illustrationState.startPosition.y = Math.abs(e.touches[0].clientY - e.touches[1].clientY);
      illustrationState.startDistance = Math.sqrt(
        illustrationState.startPosition.x * illustrationState.startPosition.x +
        illustrationState.startPosition.y * illustrationState.startPosition.y
      );
      drawIllustration();
    } else if(e.touches.length === 1 && illustrationState.isDragging){
      const dx = e.touches[0].clientX - illustrationState.lastPosition.x;
      const dy = e.touches[0].clientY - illustrationState.lastPosition.y;
      illustrationState.offset.x += dx;
      illustrationState.offset.y += dy;
      illustrationState.lastPosition = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      drawIllustration();
    }
  }

  function onIlluTouchEnd(e){
    illustrationState.isScaling = false;
    if(e.touches.length === 1){
      illustrationState.isDragging = true;
      illustrationState.lastPosition = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } else if(e.touches.length === 0){
      illustrationState.isDragging = false;
    }
  }

  function bindIllustrationListeners(){
    const el = i.value;
    if(!el) return;
    el.addEventListener("mousedown", onIlluMouseDown);
    el.addEventListener("mousemove", onIlluMouseMove);
    el.addEventListener("mouseup", onIlluMouseUpOrLeave);
    el.addEventListener("mouseleave", onIlluMouseUpOrLeave);
    el.addEventListener("wheel", onIlluWheel, { passive: false });
    el.addEventListener("touchstart", onIlluTouchStart);
    el.addEventListener("touchmove", onIlluTouchMove);
    el.addEventListener("touchend", onIlluTouchEnd);
  }

  function unbindIllustrationListeners(){
    const el = i.value;
    if(!el) return;
    el.removeEventListener("mousedown", onIlluMouseDown);
    el.removeEventListener("mousemove", onIlluMouseMove);
    el.removeEventListener("mouseup", onIlluMouseUpOrLeave);
    el.removeEventListener("mouseleave", onIlluMouseUpOrLeave);
    el.removeEventListener("wheel", onIlluWheel);
    el.removeEventListener("touchstart", onIlluTouchStart);
    el.removeEventListener("touchmove", onIlluTouchMove);
    el.removeEventListener("touchend", onIlluTouchEnd);
  }

  function applyLoadedIllustration(illu, url, type, options = {}){
    const fit = fitIllustration(illu.width, illu.height, type);
    illustrationState.image = illu;
    illustrationState.url = url;
    illustrationState.type = type;
    illustrationState.baseScale = fit.scale;
    illustrationState.offset = {
      x: options.offsetX !== undefined ? options.offsetX : fit.offsetX,
      y: options.offsetY !== undefined ? options.offsetY : fit.offsetY
    };
    illustrationState.scale = options.scale !== undefined ? options.scale : fit.scale;
    if(props.interactive && i.value){
      i.value.style.cursor = "move";
    }
    drawIllustration(type);
  }

  function adjustIllustration(url, cho, options = {}){
    const seq = ++illustrationState.loadSeq;
    const type = cho.type;

    if(illustrationState.image && illustrationState.url === url){
      applyLoadedIllustration(illustrationState.image, url, type, options);
      return Promise.resolve(true);
    }

    if(loaded.value && ictx.value){
      ictx.value.clearRect(0, 0, width.value, height.value);
    }

    const illu = new Image();
    const illuLoaded = new Promise((resolve) => {
      illu.onload = () => {
        if(seq !== illustrationState.loadSeq){
          resolve(false);
          return;
        }
        applyLoadedIllustration(illu, url, type, options);
        resolve(true);
      };
      illu.onerror = () => resolve(false);
    });
    illu.src = url;
    return illuLoaded;
  }

  //无头渲染用：按给定参数绘制插画，不绑定交互
  function setIllustration(url, options = {}){
    return adjustIllustration(url, props.chosen, options);
  }

  function clearIllustration(){
    illustrationState.loadSeq++;
    illustrationState.image = null;
    illustrationState.url = "";
    illustrationState.isDragging = false;
    illustrationState.isScaling = false;
    if(i.value){
      i.value.style.cursor = "";
    }
    if(ictx.value){
      ictx.value.clearRect(0, 0, width.value, height.value);
    }
  }

  function getIllustrationState(){
    if(!illustrationState.image) return null;
    return {
      offsetX: illustrationState.offset.x,
      offsetY: illustrationState.offset.y,
      scale: illustrationState.scale
    };
  }

  function setPendingIllustrationTransform(transform){
    pendingIllustrationTransform = transform ? { ...transform } : null;
  }


  function composeCanvas(){
    const r = document.createElement("canvas");
    r.width = 540;
    r.height = 670;
    const rctx = r.getContext("2d");

    rctx.drawImage(i.value, 0, 0);
    rctx.drawImage(f.value, 0, 0);
    rctx.drawImage(t.value, 0, 0);
    return r;
  }

  // 交互编辑态导出：先等待最新卡框，再按需光栅化卡名与描述并合成
  async function composeExportCanvas(){
    await whenReady();
    if(pendingFramePromise){
      await pendingFramePromise;
    }

    const r = composeCanvas();
    if(props.manual){
      return r;
    }

    const rctx = r.getContext("2d");
    let nameResult = null;
    let textResult = null;

    if(props.name){
      try{
        nameResult = await rasterizeNameToCanvas(props.name, props.chosen.type);
      } catch(err){
        console.error(err);
      }
    }
    if(props.text && strLength(props.text) > 0){
      try{
        textResult = await rasterizeTextToCanvas(props.text, props.chosen.type);
      } catch(err){
        console.error(err);
      }
    }

    if(nameResult){
      rctx.drawImage(nameResult.canvas, nameResult.x, nameResult.y);
    }
    if(textResult){
      rctx.drawImage(textResult.canvas, textResult.x, textResult.y);
    }
    return r;
  }

  function composeDataURL(type = "image/png"){
    return composeCanvas().toDataURL(type);
  }

  function composeBlob(type = "image/png"){
    return new Promise((resolve) => composeCanvas().toBlob(resolve, type));
  }

  //等待挂载与字体就绪
  async function whenReady(){
    await loadedPromise;
    if(document.fonts && document.fonts.ready){
      await document.fonts.ready;
    }
    return true;
  }

  //按当前 props 完整重绘一次（供外部手动驱动调用）
  async function drawAll(){
    await whenReady();
    if(!fctx.value || !tctx.value){
      throw new Error("画布尚未初始化");
    }
    await drawFrame(props.attack,
                    props.health,
                    props.rune,
                    props.race,
                    props.secondRace,
                    props.isEnabled,
                    props.chosen);
    await drawTexts(props.name,
                    props.cost,
                    props.attack,
                    props.health,
                    props.text,
                    props.race,
                    props.secondRace,
                    props.chosen);
    return true;
  }

  async function createThumbnailBlob(exportCanvas){
    const thumb = document.createElement("canvas");
    thumb.width = 270;
    thumb.height = 335;
    const ctx = thumb.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(exportCanvas, 0, 0, thumb.width, thumb.height);
    const webp = await new Promise((resolve) => thumb.toBlob(resolve, "image/webp", 0.85));
    if(webp) return webp;
    return await new Promise((resolve) => thumb.toBlob(resolve, "image/png"));
  }

  const saveResult = async () => {
    if(isSaving.value) return;
    isSaving.value = true;
    try{
      const exportCanvas = await composeExportCanvas();
      const blob = await new Promise((resolve) => exportCanvas.toBlob(resolve, "image/png"));
      if(!blob) return;

      const resultUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.style.display = "none";
      document.body.appendChild(link);
      link.href = resultUrl;
      link.download = props.name || "card";
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(resultUrl), 1000);

      try{
        const thumbnailBlob = await createThumbnailBlob(exportCanvas);
        emit("cardSaved", {
          thumbnailBlob,
          illustrationTransform: getIllustrationState()
        });
      } catch(err){
        console.error("生成历史记录缩略图失败:", err);
      }
    } finally {
      isSaving.value = false;
    }
  }
  defineExpose({
    saveResult,
    drawAll,
    setIllustration,
    clearIllustration,
    getIllustrationState,
    setPendingIllustrationTransform,
    composeDataURL,
    composeBlob,
    whenReady
  });

</script>

<template>
  <div id="box">
    <canvas id="illustration" width="540" height="670"></canvas>
    <canvas id="card" width="540" height="670"></canvas>
    <canvas id="text" width="540" height="670"></canvas>
    <div id="live-overlay" v-if="!props.manual" aria-hidden="true">
      <div ref="nameOverlayRef" class="overlay-slot"></div>
      <div ref="textOverlayRef" class="overlay-slot"></div>
    </div>
    <div id="test"></div>
  </div>
  <div id="back-button"
       v-show="props.isPreviewed"
       @click="$emit('previewCardRequest')">
    返回
  </div>
  <div id="card-background"></div>
  <div id="hidden" ref="hiddenRef"></div>
  <Teleport to="body">
    <Transition name="saving-fade">
      <div v-if="isSaving" class="saving-overlay" role="status" aria-live="polite" aria-label="正在保存卡牌">
        <div class="saving-spinner"></div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>

  #box{
    zoom: .75;
    width: 540px;
    height: 670px;
    position: absolute;
  }
  #illustration{
    position: absolute;
    z-index: 2;
  }
  #card{
    position: absolute;
    z-index: 3;
    pointer-events: none;
  }
  #text{
    position: absolute;
    z-index: 4;
    pointer-events: none;
  }
  #live-overlay{
    position: absolute;
    top: 0;
    left: 0;
    width: 540px;
    height: 670px;
    z-index: 5;
    pointer-events: none;
    overflow: hidden;
  }
  .overlay-slot{
    position: absolute;
    pointer-events: none;
    overflow: hidden;
  }
  #card-background{
    background-color: var(--background-color);
    width: 405px;
    height: 502.5px;
    position: absolute;
    z-index: 1;
  }
  #hidden{
    position: absolute;
    top: 0;
    left: 0;
    width: 540px;
    height: 670px;
    z-index: -1;
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
  }
  #back-button{
    width: calc(100% - 2em);
    margin: 0 1em;
    display: flex;
    border-radius: 8px;
    justify-content: center;
    align-items: center;
    font: 500 2em var(--font-family);
    line-height: 1.75em;
    background-color: var(--background-color);
    color: var(--disabled-color);
    transition: all .2s ease;

    position: relative;
    top: 75dvh;
    z-index: 2;
  }

  @media (max-width: 1200px) {
    #box{
      width: 540px;
      height: 670px;
      top: 0;
      bottom: 20%;
      left: 0;
      right: 0;
      margin: auto;
    }

    #card-background{
      position: absolute;
      width: 100vw;
      height: 100dvh;
      bottom: 0;
      left: 0;
    }
  }

  @media (hover: none) {
    #back-button:active{
      background-color: var(--hover-color);
      color: var(--shape-color);
    }
  }

  .saving-overlay{
    position: fixed;
    inset: 0;
    z-index: 10000;
    background-color: rgba(0, 0, 0, .35);
    display: flex;
    align-items: center;
    justify-content: center;
    user-select: none;
  }

  .saving-spinner{
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: 4px solid rgba(255, 255, 255, .32);
    border-top-color: var(--harmony-blue);
    animation: saving-spin .8s linear infinite;
  }

  @keyframes saving-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .saving-fade-enter-active,
  .saving-fade-leave-active{
    transition: opacity .15s ease;
  }

  .saving-fade-enter-from,
  .saving-fade-leave-to{
    opacity: 0;
  }

</style>