import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { PageHeader } from "~/components/ui/page-header";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { ChevronLeftIcon, PlusIcon, RefreshCwIcon, ResetIcon } from "~/lib/icons";
import { useTranslation } from "~/localization";
import { useGT } from "gt-react";

/**
 * Models & agents in the same frame as every other settings page: the title, then rows. A provider
 * or agent opens in place of the list, with the page name as the way back.
 */
export function ProvidersPage(props: {
  readonly detailTitle: string | null;
  readonly onBack: () => void;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onAddProvider: () => void;
  /** Set on a detail page whose settings differ from the defaults; the page-top Restore defaults. */
  readonly onRestoreDefaults: (() => void) | null;
  readonly children: ReactNode;
}) {
  const gt = useGT();

  const { t } = useTranslation();
  const pageTitle = t("settings.nav.providers.label");
  const refreshLabel = props.refreshing ? gt("Checking…") : gt("Refresh status");

  return (
    <div data-testid="providers-page">
      <PageHeader
        className="mb-7 py-0"
        title={props.detailTitle ?? pageTitle}
        leading={
          props.detailTitle === null ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-ms-2 text-muted-foreground"
              aria-label={gt("Back to {pageTitle}", { pageTitle })}
              onClick={props.onBack}
            >
              <ChevronLeftIcon className="size-4" />
            </Button>
          )
        }
        actions={
          props.detailTitle === null ? (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground"
                      disabled={props.refreshing}
                      aria-label={refreshLabel}
                      onClick={props.onRefresh}
                    >
                      {props.refreshing ? (
                        <Spinner aria-label="" className="size-4" />
                      ) : (
                        <RefreshCwIcon className="size-4" />
                      )}
                    </Button>
                  }
                />
                <TooltipPopup side="bottom">{refreshLabel}</TooltipPopup>
              </Tooltip>
              <Button
                type="button"
                variant="outline"
                size="sm"
                shape="capsule"
                onClick={props.onAddProvider}
              >
                <PlusIcon className="size-3.5" />
                {gt("Add provider")}
              </Button>
            </>
          ) : props.onRestoreDefaults ? (
            <Button
              size="xs"
              variant="ghost"
              className="shrink-0 text-muted-foreground"
              onClick={props.onRestoreDefaults}
            >
              <ResetIcon className="size-4" />
              {t("settings.dialog.restoreDefaults")}
            </Button>
          ) : null
        }
      />
      {props.children}
    </div>
  );
}
