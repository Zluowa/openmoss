import { type BrowserWindow, dialog } from "electron";
import { localizeText, type LocalizedText, type NativeMenuLocale } from "./nativeMenuLocalization";

const CONFIRM_BUTTON_INDEX = 1;
const NO: LocalizedText = {
  en: "No",
  "zh-CN": "否",
  ja: "いいえ",
  ko: "아니요",
  de: "Nein",
  fr: "Non",
  es: "No",
  "pt-BR": "Não",
  ru: "Нет",
  pl: "Nie",
  sv: "Nej",
};
const YES: LocalizedText = {
  en: "Yes",
  "zh-CN": "是",
  ja: "はい",
  ko: "예",
  de: "Ja",
  fr: "Oui",
  es: "Sí",
  "pt-BR": "Sim",
  ru: "Да",
  pl: "Tak",
  sv: "Ja",
};

export async function showDesktopConfirmDialog(
  message: string,
  ownerWindow: BrowserWindow | null,
  locale: NativeMenuLocale = "en",
): Promise<boolean> {
  const normalizedMessage = message.trim();
  if (normalizedMessage.length === 0) {
    return false;
  }

  const options = {
    type: "question" as const,
    buttons: [localizeText(NO, locale), localizeText(YES, locale)],
    defaultId: CONFIRM_BUTTON_INDEX,
    cancelId: 0,
    noLink: true,
    message: normalizedMessage,
  };
  const result = ownerWindow
    ? await dialog.showMessageBox(ownerWindow, options)
    : await dialog.showMessageBox(options);
  return result.response === CONFIRM_BUTTON_INDEX;
}
