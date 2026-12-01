// FILE: placeNames.ts
// Purpose: One name per place in Moss, the desktop's: what its sidebar and settings call
//          them. The desktop's localization and the phone's tabs, place list and settings
//          read these, so the two never name one thing twice.
// Layer: Shared (desktop and phone)
// Exports: PLACE_NAMES, PlaceNameId, placeName

export const PLACE_NAMES = {
  en: {
    mossbots: "Mossbot",
    scheduled: "Scheduled",
    space: "Space",
    plugins: "Plugins",
    modelsAndAgents: "Models & agents",
  },
  zh: {
    mossbots: "Mossbot",
    scheduled: "定时任务",
    space: "资料空间",
    plugins: "插件",
    modelsAndAgents: "模型与智能体",
  },
} as const;

export type PlaceNameId = keyof (typeof PLACE_NAMES)["en"];

export function placeName(id: PlaceNameId, locale: keyof typeof PLACE_NAMES): string {
  return PLACE_NAMES[locale][id];
}
