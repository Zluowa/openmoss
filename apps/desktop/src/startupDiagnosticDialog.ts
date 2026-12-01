import {
  dialog,
  clipboard,
  type BrowserWindow,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
} from "electron";
import type { BetaDiagnostics } from "./betaDiagnostics";
import { desktopText, type LocalizedText } from "./nativeMenuLocalization";

/**
 * A parentless message box can open behind the main window and leave the
 * window looking like it loads for ever (2026-11-17). With a visible parent the
 * box is modal on top of it.
 */
function showMessageBox(
  options: MessageBoxOptions,
  parent: BrowserWindow | null,
): Promise<MessageBoxReturnValue> {
  return parent && !parent.isDestroyed()
    ? dialog.showMessageBox(parent, options)
    : dialog.showMessageBox(options);
}

const DIAGNOSTIC_ID_LINE: LocalizedText = {
  en: "Diagnostic ID: {id} ({status})",
  "zh-CN": "诊断 ID： {id} ({status})",
  ja: "診断 ID: {id}（{status}）",
  ko: "진단 ID: {id} ({status})",
  de: "Diagnose-ID: {id} ({status})",
  fr: "ID de diagnostic : {id} ({status})",
  es: "ID de diagnóstico: {id} ({status})",
  "pt-BR": "ID de diagnóstico: {id} ({status})",
  ru: "ID диагностики: {id} ({status})",
  pl: "ID diagnostyki: {id} ({status})",
  sv: "Diagnos-ID: {id} ({status})",
};
const REPORT_SENT: LocalizedText = {
  en: "report sent",
  "zh-CN": "报告已发送",
  ja: "レポート送信済み",
  ko: "보고서 전송됨",
  de: "Bericht gesendet",
  fr: "rapport envoyé",
  es: "informe enviado",
  "pt-BR": "relatório enviado",
  ru: "отчёт отправлен",
  pl: "raport wysłany",
  sv: "rapporten skickad",
};
const REPORT_QUEUED: LocalizedText = {
  en: "queued locally",
  "zh-CN": "已在本地排队",
  ja: "ローカルで送信待ち",
  ko: "로컬 대기열에 추가됨",
  de: "lokal in der Warteschlange",
  fr: "en attente en local",
  es: "en cola localmente",
  "pt-BR": "na fila local",
  ru: "в локальной очереди",
  pl: "w kolejce lokalnej",
  sv: "köad lokalt",
};
const REPORT_UNCONFIRMED: LocalizedText = {
  en: "upload not confirmed",
  "zh-CN": "未确认上传",
  ja: "アップロード未確認",
  ko: "업로드 확인 안 됨",
  de: "Upload nicht bestätigt",
  fr: "envoi non confirmé",
  es: "subida no confirmada",
  "pt-BR": "envio não confirmado",
  ru: "загрузка не подтверждена",
  pl: "przesłanie niepotwierdzone",
  sv: "uppladdningen inte bekräftad",
};
const COPY_DIAGNOSTIC_ID: LocalizedText = {
  en: "Copy diagnostic ID",
  "zh-CN": "复制诊断 ID",
  ja: "診断 ID をコピー",
  ko: "진단 ID 복사",
  de: "Diagnose-ID kopieren",
  fr: "Copier l’ID de diagnostic",
  es: "Copiar ID de diagnóstico",
  "pt-BR": "Copiar ID de diagnóstico",
  ru: "Копировать ID диагностики",
  pl: "Kopiuj ID diagnostyki",
  sv: "Kopiera diagnos-ID",
};

/** Preserve every recovery choice while letting Beta users copy the queued report ID. */
export async function showDiagnosticStartupDialog(
  options: MessageBoxOptions,
  id: string | null,
  diagnostics: Pick<BetaDiagnostics, "getReportStatus"> | null,
  parent: BrowserWindow | null = null,
): Promise<MessageBoxReturnValue> {
  if (!id || !options.buttons) return showMessageBox(options, parent);
  while (true) {
    const status = diagnostics?.getReportStatus(id);
    const result = await showMessageBox(
      {
        ...options,
        detail: `${options.detail ?? ""}\n\n${desktopText(DIAGNOSTIC_ID_LINE, {
          id,
          status: desktopText(
            status === "sent"
              ? REPORT_SENT
              : status === "queued"
                ? REPORT_QUEUED
                : REPORT_UNCONFIRMED,
          ),
        })}`,
        buttons: [...options.buttons, desktopText(COPY_DIAGNOSTIC_ID)],
        cancelId: options.cancelId ?? options.buttons.length - 1,
      },
      parent,
    );
    if (result.response !== options.buttons.length) return result;
    // A closed (aborted) box must not reopen just to offer the copy button again.
    if (options.signal?.aborted) return result;
    try {
      clipboard.writeText(id);
    } catch {
      /* Copy failure must not prevent recovery choices. */
    }
  }
}
