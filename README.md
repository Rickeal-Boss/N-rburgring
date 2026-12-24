# · 自由驾驶

Vite + TypeScript + three.js 程序化三维赛道。**20.83 km**，自由驾驶 + 圈速计时；
无刹停玩法、无失败判定、无计分。

## 运行

```bash
npm install
npm run dev      # 开发
npm run build    # tsc --noEmit && vite build
npm run preview  # 预览构建产物
npm test         # vitest
```

## 目录

```
src/track/nordschleife.ts   中心线/坐标架/closestS（纯数据）
src/render/Track.ts         路面/路缘/路肩/护栏/起终线
src/render/Landscape.ts     横向剖面地形
src/render/FarHills.ts      远山天际线
src/render/Scenery.ts       树/岩石/公里牌/起点建筑群
src/render/Landmarks.ts     白石城堡地标（城门/城堡/主殿）摆放
src/render/scene/castleKit.ts  程序化城堡构件库（旧仓移植）
src/core/Drive.ts           驾驶模型（自行车模型 + 抓地钳 + 手刹漂移）
src/core/LapTimer.ts        圈速/分段/最佳
src/core/AutoPilot.ts       #autodrive 自动巡游（QA）
src/ui/Hud.ts               圈速 HUD + 小地图
src/core/Game.ts            装配与帧循环
```
