// Карта и портреты для снимков README. Рисует их сам браузер: чужих картинок в репозитории нет.

/** Выполняется на странице, поэтому обходится без внешних переменных. */
function paint(kind, size) {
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
  const shape = (color, ...points) => {
    pen.fillStyle = color;
    pen.beginPath();
    points.forEach(([x, y]) => pen.lineTo(x, y));
    pen.closePath();
    pen.fill();
  };

  if (kind === 'map') {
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
  } else {
    const u = width / 100;
    pen.scale(u, u);
    const back = {
      goblin: '#5b3b24',
      troll: '#3a2440',
      elf: '#1f4a57',
      knight: '#5a2a2a',
      mage: '#2b2f66',
    };
    const light = pen.createRadialGradient(50, 40, 5, 50, 50, 70);
    light.addColorStop(0, '#ffffff55');
    light.addColorStop(1, '#00000066');
    circle(50, 50, 80, back[kind]);
    circle(50, 50, 80, light);
    const eyes = (y, gap, radius, color) => {
      for (const side of [-1, 1]) {
        circle(50 + side * gap, y, radius, color);
        circle(50 + side * gap, y, radius * 0.45, '#111');
      }
    };
    if (kind === 'goblin') {
      shape('#5d8a35', [30, 42], [2, 26], [28, 62]);
      shape('#5d8a35', [70, 42], [98, 26], [72, 62]);
      shape('#6b4a2c', [22, 100], [34, 76], [66, 76], [78, 100]);
      circle(50, 54, 27, '#74a845');
      eyes(50, 11, 6.5, '#ffd84a');
      shape('#567f31', [50, 54], [44, 66], [56, 66]);
      shape('#2a1a12', [36, 70], [64, 70], [56, 76], [44, 76]);
      shape('#fff', [41, 70], [45, 70], [43, 75]);
      shape('#fff', [55, 70], [59, 70], [57, 75]);
    } else if (kind === 'troll') {
      shape('#4c5f58', [6, 100], [20, 66], [80, 66], [94, 100]);
      circle(50, 48, 31, '#6d857b');
      shape('#2c3330', [22, 34], [36, 8], [46, 24], [54, 6], [62, 24], [78, 34], [50, 28]);
      eyes(46, 12, 5, '#ff6a3c');
      circle(50, 58, 8, '#5b7168');
      shape('#231714', [30, 68], [70, 68], [62, 76], [38, 76]);
      shape('#f3ead2', [32, 72], [39, 72], [34, 56]);
      shape('#f3ead2', [61, 72], [68, 72], [66, 56]);
    } else if (kind === 'elf') {
      shape('#2f8f7d', [10, 100], [18, 40], [50, 6], [82, 40], [90, 100]);
      circle(50, 50, 23, '#e8c3a0');
      shape('#e8c3a0', [30, 46], [14, 36], [30, 58]);
      shape('#e8c3a0', [70, 46], [86, 36], [70, 58]);
      shape('#d8d2b8', [28, 50], [34, 26], [50, 22], [66, 26], [72, 50], [58, 34], [40, 36]);
      eyes(52, 9, 4, '#dff');
      shape('#a8574c', [44, 64], [56, 64], [50, 67]);
    } else if (kind === 'knight') {
      shape('#8a2f2f', [44, 20], [50, 0], [62, 6], [56, 22]);
      shape('#7d858f', [12, 100], [26, 76], [74, 76], [88, 100]);
      shape('#aab3bd', [26, 78], [24, 38], [50, 14], [76, 38], [74, 78], [50, 90]);
      shape('#1a1d22', [28, 46], [47, 50], [47, 56], [28, 53]);
      shape('#1a1d22', [72, 46], [53, 50], [53, 56], [72, 53]);
      shape('#8a939e', [47, 20], [53, 20], [53, 88], [47, 88]);
    } else {
      circle(50, 58, 21, '#d9a986');
      shape('#dcdcdc', [30, 62], [50, 100], [70, 62], [58, 72], [42, 72]);
      shape('#4a53b5', [6, 48], [94, 48], [68, 38], [58, 2], [32, 38]);
      shape('#e8c14a', [32, 38], [68, 38], [70, 44], [30, 44]);
      eyes(56, 8, 4, '#cfe3ff');
    }
  }
  return canvas.toDataURL('image/png');
}

/** Рисует картинку, кладёт её в файлы мира и возвращает путь. */
export async function addArt(gm, kind, size = { width: 256, height: 256 }) {
  const name = JSON.stringify(`${kind}.png`);
  const path = await gm.eval(`await (async () => {
    const url = (${paint})(${JSON.stringify(kind)}, ${JSON.stringify(size)});
    const blob = await (await fetch(url)).blob();
    const file = new File([blob], ${name}, { type: 'image/png' });
    const { assets } = globalThis.__vttgBridge.api;
    return (await assets.upload('grimoire-shots', ${name}, file)).relativePath;
  })()`);
  if (!path) throw new Error(`Картинка ${kind} не загрузилась`);
  return path;
}
