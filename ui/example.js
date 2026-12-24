// A synthetic document for trying the editor without granting screen access.
export function example() {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 718;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 1200, 718);
  function line(text, x, y, size = 24, bold = false, color = '#353432') {
    ctx.fillStyle = color;
    ctx.font = `${bold ? 650 : 400} ${size}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.fillText(text, x, y);
  }
  line('工作室  /  采购记录', 68, 76, 22, true, '#b8542c');
  line('示例文档', 1032, 76, 22, false, '#7f7b76');
  line('秋季展览物料清单', 68, 158, 46, true);
  line('经办人　林晓　　　　　邮箱　lin@example.com', 68, 220, 24, false, '#6b6863');
  const rows = [
    ['物料', '单价', '数量', '小计'], ['展览画册', '¥ 36', '100 本', '¥ 3,600'],
    ['邀请函', '¥ 6', '150 张', '¥ 900'], ['展厅指引牌', '¥ 120', '8 块', '¥ 960'],
    ['合计', '', '', '¥ 5,460'],
  ];
  rows.forEach((row, i) => {
    const y = 270 + 78 * i;
    ctx.fillStyle = i === 0 ? '#f4f2ee' : i === 4 ? '#fcf6ef' : '#ffffff';
    ctx.fillRect(68, y, 1064, 78);
    ctx.fillStyle = '#eae8e4';
    ctx.fillRect(68, y, 1064, 1);
    row.forEach((cell,j) => line(cell, [92, 494, 720, 963][j], y + 48, 25, i === 0 || i === 4));
  });
  return canvas;
}
