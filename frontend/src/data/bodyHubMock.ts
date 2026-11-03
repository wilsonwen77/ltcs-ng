// bodyHub 健康中樞：八大系統面板示範資料（後端未連線時 DEV fallback、或量測資料缺項時補位）。
// 🔴 示範值供版面與離線預覽用；可量測項（血氧/呼吸/心率/血壓/體重）於有量測資料時由 bodyHub.ts 覆寫為實值並去除 demo 標記。
// 🔴 純顯示總覽：不送件、不申報、不寫入任何資源。
import type { BodyHubData } from '../api/bodyHub';

/** 八大系統示範資料：值對齊設計參考 ref-bodyhub-system-panels.png；錨點為人體 SVG 百分比座標。 */
export const BODY_HUB_MOCK: BodyHubData = {
  systems: [
    {
      id: 'brain',
      color: '#8b7cf0',
      anchor: { x: 50, y: 8 },
      metrics: [
        { key: 'sleepDuration', textKey: 'sleep', demo: true },
        { key: 'stressIndex', value: 32, trend: [40, 38, 36, 35, 33, 32], demo: true },
        { key: 'mood', textKey: 'good', tone: 'good', demo: true },
      ],
    },
    {
      id: 'respiratory',
      color: '#4bb7c4',
      anchor: { x: 54, y: 29 },
      metrics: [
        { key: 'spo2', value: 98, unit: '%', trend: [96, 97, 97, 98, 98, 98], demo: true },
        { key: 'respRate', value: 14, unit: '次/分', demo: true },
        { key: 'lungCapacity', value: 4.8, unit: 'L', trend: [4.5, 4.6, 4.6, 4.7, 4.8, 4.8], demo: true },
      ],
    },
    {
      id: 'cardiovascular',
      color: '#ef6b7f',
      anchor: { x: 46, y: 33 },
      metrics: [
        { key: 'restingHr', value: 62, unit: '次/分', trend: [66, 65, 64, 63, 62, 62], demo: true },
        { key: 'maxHr', value: 158, unit: '次/分', demo: true },
        { key: 'cardioFitness', value: 48, unit: 'VO₂max', trend: [42, 43, 45, 46, 47, 48], demo: true },
      ],
    },
    {
      id: 'digestive',
      color: '#f0a94b',
      anchor: { x: 52, y: 45 },
      metrics: [
        { key: 'bmr', value: 1620, unit: 'kcal', demo: true },
        { key: 'visceralFat', value: 6, trend: [8, 7, 7, 6, 6, 6], demo: true },
        { key: 'bodyType', textKey: 'standard', tone: 'good', demo: true },
      ],
    },
    {
      id: 'composition',
      color: '#5b8def',
      anchor: { x: 44, y: 53 },
      metrics: [
        { key: 'weight', value: 72.6, unit: 'kg', trend: [73.4, 73.1, 72.9, 72.8, 72.7, 72.6], demo: true },
        { key: 'bodyFat', value: 18.4, unit: '%', demo: true },
        { key: 'muscleMass', value: 54.2, unit: 'kg', trend: [53.6, 53.8, 54.0, 54.1, 54.2, 54.2], demo: true },
        { key: 'bodyWater', value: 60.1, unit: '%', demo: true },
      ],
    },
    {
      id: 'muscle',
      color: '#e0695f',
      anchor: { x: 56, y: 64 },
      metrics: [
        { key: 'skeletalMuscle', value: 29.8, unit: 'kg', trend: [28.9, 29.2, 29.4, 29.6, 29.7, 29.8], demo: true },
        { key: 'muscleRate', value: 40.2, unit: '%', demo: true },
        { key: 'muscleBalance', textKey: 'good', tone: 'good', demo: true },
      ],
    },
    {
      id: 'skeletal',
      color: '#f0943b',
      anchor: { x: 46, y: 78 },
      metrics: [
        { key: 'boneMineral', value: 2.8, unit: 'kg', trend: [2.6, 2.7, 2.7, 2.8, 2.8, 2.8], demo: true },
        { key: 'boneMineralRate', value: 3.9, unit: '%', demo: true },
        { key: 'boneAge', value: 28, unit: '歲', demo: true },
      ],
    },
    {
      id: 'exercise',
      color: '#5bbf6a',
      anchor: { x: 56, y: 83 },
      metrics: [
        { key: 'dailySteps', value: 8532, unit: '步', trend: [6200, 7100, 7800, 8100, 8400, 8532], demo: true },
        { key: 'exerciseKcal', value: 432, unit: 'kcal', trend: [300, 340, 380, 400, 420, 432], demo: true },
        { key: 'exerciseDuration', value: 56, unit: '分鐘', demo: true },
        { key: 'recoveryIndex', textKey: 'good', tone: 'good', demo: true },
      ],
    },
  ],
};
