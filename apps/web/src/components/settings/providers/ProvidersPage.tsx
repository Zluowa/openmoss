import type { ReactNode } from "react";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { ChevronLeftIcon, PlusIcon, RefreshCwIcon } from "~/lib/icons";
import { useTranslation } from "~/localization";
import { PAGE_TITLE_CLASS_NAME } from "~/surfaceStyles";

/**
 * 模型与智能体 in the same frame as every other settings page: the title, then rows. A provider
 * or agent opens in place of the list, with the page name as the way back.
 */
export function ProvidersPage(props: {
  readonly detailTitle: string | null;
  readonly onBack: () => void;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onAddProvider: () => void;
  readonly children: ReactNode;
}) {
  const { locale, t } = useTranslation();
  const isZh = locale === "zh-CN";
  const pageTitle = t("settings.nav.providers.label");
  const refreshLabel = props.refreshing
    ? isZh
      ? "正在检查…"
      : "Checking…"
    : isZh
      ? "刷新状态"
      : "Refresh status";

  return (
    <div data-testid="providers-page">
      <header className="mb-7 flex items-center justify-between gap-4">
        {props.detailTitle === null ? (
          <h1 className={PAGE_TITLE_CLASS_NAME}>{pageTitle}</h1>
        ) : (
          <div className="flex min-w-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-ms-2 text-muted-foreground"
              aria-label={isZh ? `返回${pageTitle}` : `Back to ${pageTitle}`}
              onClick={props.onBack}
            >
              <ChevronLeftIcon className="size-4" />
            </Button>
            <h1 className={PAGE_TITLE_CLASS_NAME}>{props.detailTitle}</h1>
          </div>
        )}
        {props.detailTitle === null ? (
          <div className="flex shrink-0 items-center gap-1.5">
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
              {isZh ? "添加服务商" : "Add provider"}
            </Button>
          </div>
        ) : null}
      </header>
      {props.children}
    </div>
  );
}
