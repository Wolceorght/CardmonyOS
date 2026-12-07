// 各卡型插画裁剪区域的包围盒（画布坐标，540x670）。
// 用于默认把插画按 cover 方式对齐到显示范围：短边铺满、长边溢出，然后居中。
// minion / weapon 由椭圆、圆解析得到；其余由裁剪路径采样得到。
export const illustrationBounds = {
  minion: { cx: 271, cy: 243, width: 234, height: 326 },
  spell: { cx: 269.47, cy: 251.94, width: 300.86, height: 249.81 },
  weapon: { cx: 271.5, cy: 244, width: 264, height: 264 },
  location: { cx: 269.86, cy: 225.3, width: 330.69, height: 285.48 },
  hero: { cx: 269.71, cy: 227.83, width: 223.85, height: 254.02 },
  power: { cx: 270.47, cy: 233.27, width: 170.89, height: 165.29 }
};

/**
 * 计算把图片铺满显示范围（cover）的初始缩放与偏移。
 * 等比缩放，直到图片的短边填满显示范围；两轴分别居中。
 */
export function fitIllustration(imageWidth, imageHeight, type, padding = 2){
  const bounds = illustrationBounds[type] || illustrationBounds.minion;
  const width = bounds.width + padding * 2;
  const height = bounds.height + padding * 2;
  const scale = Math.max(width / imageWidth, height / imageHeight);

  return {
    scale,
    offsetX: bounds.cx - (imageWidth * scale) / 2,
    offsetY: bounds.cy - (imageHeight * scale) / 2
  };
}
