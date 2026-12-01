// FILE: SheetLocaleDialog.tsx
// Purpose: 区域和时区 for one 电子表格: how numbers are written for everyone who opens it
//          (1,234.5 or 1.234,5) and the time zone TODAY and NOW use.
// Layer: 资料空间 电子表格 (dialog)
// Exports: SheetLocaleDialog.

import { SHEET_LOCALES, type SheetLocale } from "@moss/shared/spaceItems/sheetWorkbook";
import { useMemo, useState } from "react";

import { Button } from "../../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Choice } from "./sheetControls";
import { T, useGT } from "gt-react";

const DEVICE = "device";

function zoneList(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [
      "Asia/Shanghai",
      "Asia/Tokyo",
      "Europe/London",
      "Europe/Berlin",
      "America/New_York",
      "America/Los_Angeles",
      "UTC",
    ];
  }
}

export function SheetLocaleDialog(props: {
  readonly locale: SheetLocale;
  readonly timeZone: string | null;
  readonly readOnly: boolean;
  readonly onApply: (locale: SheetLocale, timeZone: string | null) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();

  const [locale, setLocale] = useState<SheetLocale>(props.locale);
  const [zone, setZone] = useState(props.timeZone ?? DEVICE);
  const device = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const zones = useMemo(
    () => [
      { value: DEVICE, label: gt("Your time zone ({device})", { device }) },
      ...zoneList().map((name) => ({ value: name, label: name })),
    ],
    [device, gt],
  );
  return (
    <Dialog open onOpenChange={(open) => !open && props.onCancel()}>
      <DialogPopup className="max-w-md" showCloseButton>
        <form
          className="flex flex-col gap-4 p-5"
          data-sheet-locale-dialog
          onSubmit={(event) => {
            event.preventDefault();
            props.onApply(locale, zone === DEVICE ? null : zone);
          }}
        >
          <div className="flex flex-col gap-1">
            <DialogTitle>
              <T>Region and time zone</T>
            </DialogTitle>
            <DialogDescription>
              <T>The same for everyone who opens this sheet.</T>
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-ui-sm text-muted-foreground">
              <T>Region</T>
            </span>
            <Choice
              label={gt("Region")}
              value={locale}
              options={Object.entries(SHEET_LOCALES).map(([value, { label, sample }]) => ({
                value,
                label: `${label} · ${sample}`,
              }))}
              onChange={(value) => setLocale(value as SheetLocale)}
              className="w-full"
            />
            <span className="text-ui-sm text-muted-foreground">
              <T>
                Sets how numbers are written: decimal point and thousands separator. Dates follow
                each cell’s own format.
              </T>
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-ui-sm text-muted-foreground">
              <T>Time zone</T>
            </span>
            <Choice
              label={gt("Time zone")}
              value={zone}
              options={zones}
              onChange={setZone}
              className="w-full"
            />
            <span className="text-ui-sm text-muted-foreground">
              <T>The current date and time (NOW and TODAY) are calculated in this time zone.</T>
            </span>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={props.onCancel}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={props.readOnly} data-testid="sheet-locale-apply">
              <T>OK</T>
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
