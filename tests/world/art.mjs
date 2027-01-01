// Карта для снимков README. Рисует её сам браузер: чужих картинок в репозитории нет.

/** Выполняется на странице, поэтому обходится без внешних переменных. */
function paint(size) {
  const canvas = Object.assign(document.createElement('canvas'), size);
  const pen = canvas.getContext('2d');
  const { width, height } = canvas;
  // Одинаковая картинка при каждом запуске.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const between = (from, to) => from + random() * (to - from);
  const circle = (x, y, radius, color) => {
    pen.fillStyle = color;
    pen.beginPath();
    pen.arc(x, y, radius, 0, Math.PI * 2);
    pen.fill();
  };

  pen.fillStyle = '#3f5233';
  pen.fillRect(0, 0, width, height);
  for (let i = 0; i < 2600; i += 1) {
    const shade = ['#46593a', '#384a2e', '#4d6140', '#415537'][i % 4];
    pen.globalAlpha = 0.35;
    circle(random() * width, random() * height, between(6, 34), shade);
  }
  pen.globalAlpha = 1;
  const stroke = (path, color, thickness) => {
    pen.strokeStyle = color;
    pen.lineWidth = thickness;
    pen.lineCap = 'round';
    pen.stroke(new Path2D(path));
  };
  const river = `M1130 -60 C1060 200 1230 380 1140 560 S1060 860 1180 ${height + 60}`;
  for (const [color, thickness] of [
    ['#2f3b27', 214],
    ['#7a7250', 194],
    ['#2c5563', 172],
    ['#34687a', 140],
    ['#3d7a8c', 84],
  ])
    stroke(river, color, thickness);
  pen.setLineDash([46, 90]);
  stroke(river, '#5b9aab', 3);
  pen.setLineDash([]);

  const road = `M-60 640 C260 560 420 420 720 450 S1300 480 ${width + 60} 380`;
  for (const [color, thickness] of [
    ['#54482f', 132],
    ['#7d6b49', 116],
    ['#8b7852', 84],
  ])
    stroke(road, color, thickness);
  for (let i = 0; i < 260; i += 1) {
    const x = random() * width;
    const y = 600 - 170 * Math.min(1, x / 640) + between(-46, 46);
    if (Math.abs(x - 1150) > 130) circle(x, y, between(2, 6), '#6e5e40');
  }

  // Мост
  pen.save();
  pen.translate(1160, 462);
  pen.rotate(0.02);
  pen.fillStyle = '#0006';
  pen.fillRect(-142, -72, 292, 160);
  for (let x = -140; x < 140; x += 20) {
    pen.fillStyle = ['#8a643c', '#7c5933', '#936c43'][Math.floor(random() * 3)];
    pen.fillRect(x, -70, 18, 140);
  }
  for (const y of [-78, 66]) {
    pen.fillStyle = '#553b20';
    pen.fillRect(-148, y, 296, 12);
    for (let x = -146; x <= 146; x += 73) circle(x, y + 6, 10, '#3f2b17');
  }
  pen.restore();

  // Привал
  circle(330, 250, 74, '#6b5d40');
  for (let i = 0; i < 10; i += 1)
    circle(330 + 34 * Math.cos(i * 0.628), 250 + 34 * Math.sin(i * 0.628), 9, '#77756d');
  circle(330, 250, 24, '#2b1c12');
  const glow = pen.createRadialGradient(330, 250, 4, 330, 250, 190);
  glow.addColorStop(0, '#ffb347cc');
  glow.addColorStop(0.2, '#ff8a3c66');
  glow.addColorStop(1, '#ff8a3c00');
  circle(330, 250, 190, glow);
  circle(330, 250, 12, '#ffe08a');

  const isFree = (x, y) =>
    Math.abs(x - 1140) > 190 &&
    Math.abs(y - (600 - 170 * Math.min(1, x / 640))) > 150 &&
    Math.hypot(x - 330, y - 250) > 190 &&
    (y < 190 || y > height - 170 || x < 110 || x > width - 170);
  for (let i = 0; i < 420; i += 1) {
    const [x, y] = [random() * width, random() * height];
    if (!isFree(x, y)) continue;
    const radius = between(34, 62);
    circle(x + 10, y + 14, radius, '#0004');
    circle(x, y, radius, '#22381f');
    for (let leaf = 0; leaf < 16; leaf += 1) {
      const angle = random() * Math.PI * 2;
      const away = random() * radius * 0.72;
      const color = ['#2b4726', '#33542c', '#3c6133'][leaf % 3];
      circle(x + away * Math.cos(angle), y + away * Math.sin(angle), radius * 0.32, color);
    }
  }
  for (let i = 0; i < 26; i += 1) {
    const [x, y, radius] = [between(420, 960), between(210, 720), between(7, 15)];
    if (Math.abs(y - 450) < 90) continue;
    circle(x + 3, y + 4, radius, '#0004');
    circle(x, y, radius, '#6f716c');
    circle(x - 2, y - 3, radius * 0.6, '#8b8d86');
  }
  return canvas.toDataURL('image/png');
}

/** Рисует карту, кладёт её в файлы мира и возвращает путь. */
export async function addMap(gm, size) {
  const path = await gm.eval(`await (async () => {
    const url = (${paint})(${JSON.stringify(size)});
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], 'map.png', { type: 'image/png' });
    const { assets } = globalThis.__vttgBridge.api;
    return (await assets.upload('grimoire-shots', 'map.png', file)).relativePath;
  })()`);
  if (!path) throw new Error('Карта не загрузилась');
  return path;
}
