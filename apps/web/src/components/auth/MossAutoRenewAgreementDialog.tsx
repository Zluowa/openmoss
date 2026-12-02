import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { useTranslation } from "~/localization";

import { getAutoRenewAgreementDocument, subscriptionCopy } from "./mossSubscriptionCopy";

export function MossAutoRenewAgreementDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { locale } = useTranslation();
  if (!open) return null;
  const doc = getAutoRenewAgreementDocument(locale);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup
        bottomStickOnMobile={false}
        className="max-w-[540px]"
        data-testid="moss-auto-renew-agreement-dialog"
      >
        <DialogHeader>
          <DialogTitle>{doc.title}</DialogTitle>
        </DialogHeader>
        <DialogPanel className="space-y-4 text-ui-sm leading-relaxed text-foreground">
          <div className="space-y-1 text-ui-xs text-muted-foreground">
            {doc.updatedLine ? <p>{doc.updatedLine}</p> : null}
            <p>{doc.providerLine}</p>
          </div>
          {doc.sections.map((section) => (
            <section className="space-y-1.5" key={section.id}>
              <h3 className="text-ui font-semibold text-foreground">{section.heading}</h3>
              {section.intro ? <p className="text-foreground/90">{section.intro}</p> : null}
              {section.items.length > 0 ? (
                <ol className="list-decimal space-y-1 pl-5 text-foreground/90">
                  {section.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ol>
              ) : null}
            </section>
          ))}
        </DialogPanel>
        <DialogFooter>
          <DialogClose
            render={
              <Button size="sm" type="button" variant="outline">
                {subscriptionCopy("close", locale)}
              </Button>
            }
          />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
