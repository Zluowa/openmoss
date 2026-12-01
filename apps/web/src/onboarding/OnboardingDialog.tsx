// FILE: OnboardingDialog.tsx
// Purpose: First-run welcome tour: intro → feature tour → agents → appearance → project → done.
//          Owns step navigation and the per-run results the final summary reads.
// Layer: Web UI overlay (mounted once from the root route)
//
// Every step shares one 800×600 frame that follows the UI scale and is capped by the
// viewport, so the footer buttons stay put from step to step; hero steps (welcome, done)
// center their content in it. The dots in the footer are the only progress mark.

import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type RefObject } from "react";

import { useAppSettings } from "~/appSettings";
import { APP_BASE_NAME } from "~/branding";
import { MossLogo } from "~/components/MossLogo";
import { useAnnouncementSheetSlot } from "~/components/announcementSheetSlot";
import { useMossSignInState } from "~/components/auth/useMossGatewayUnreachable";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { CheckIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import { ONBOARDING_INSET_CLASS_NAME, ONBOARDING_TILE_CLASS_NAME } from "./layout";
import {
  isOnboardingSetupStep,
  nextOnboardingStep,
  previousOnboardingStep,
  resolveOnboardingReadiness,
  summarizeProviderSetup,
  type OnboardingStep,
} from "./logic";
import { useOnboardingDialogStore } from "./onboardingDialogStore";
import { OnboardingStepFooter } from "./OnboardingStepFooter";
import type { ProjectImportPrimaryAction } from "~/projectImport/ProjectImportPanel";
import { ProjectStep, type OnboardingProjectResult } from "./steps/ProjectStep";
import { OnboardingAgentLine, ProvidersStep, useOnboardingAgentRows } from "./steps/ProvidersStep";
import { ThemeStep } from "./steps/ThemeStep";
import { useProviderDetection } from "./useProviderDetection";
import { msg, useGT, useMessages } from "gt-react";

const STEP_TITLES: Record<OnboardingStep, string> = {
  welcome: msg("Welcome to {APP_BASE_NAME}", { APP_BASE_NAME }),
  providers: msg("Choose your agents"),
  theme: msg("Pick an appearance"),
  project: msg("Add your first project"),
  done: msg("You're all set"),
};

/** Welcome and Done are hero steps: a centered header and no body. */
function isHeroStep(step: OnboardingStep): boolean {
  return step === "welcome" || step === "done";
}

function OnboardingFlow(props: {
  onComplete: () => void;
  projectBusy: boolean;
  onProjectBusyChange: (busy: boolean) => void;
  primaryRef: RefObject<HTMLButtonElement | null>;
}) {
  const gt = useGT();
  const m = useMessages();

  const [step, setStep] = useState<OnboardingStep>("welcome");
  // Keyboard focus starts on each step's primary action, so Enter moves forward. It used to
  // land on "Skip setup", the first focusable control, and one Enter skipped the whole tour.
  const primaryRef = props.primaryRef;
  useEffect(() => {
    const frame = requestAnimationFrame(() => primaryRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [primaryRef, step]);
  const [projectResults, setProjectResults] = useState<ReadonlyArray<OnboardingProjectResult>>([]);
  // The import's own primary action, so "Import N conversations" stays in the footer.
  const [importAction, setImportAction] = useState<ProjectImportPrimaryAction | null>(null);
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Signed out, the welcome leads to signing in to Moss. Going there closes the tour without
  // finishing it, so it opens again after signing in or on 返回. While the answer is still
  // loading the welcome stays as it is.
  const signedOut = useMossSignInState() === "signed-out";
  const closeTour = useOnboardingDialogStore((store) => store.close);
  const providerDetection = useProviderDetection();
  const agentRows = useOnboardingAgentRows({ disabled: new Set(settings.disabledProviders) });
  const readiness = resolveOnboardingReadiness(
    summarizeProviderSetup(agentRows.map((row) => ({ provider: row.provider, state: row.state }))),
  );
  // The last step names what is still owed, each agent with its own button.
  const pendingAgents = agentRows.filter(
    (row) => row.state !== "disabled" && row.state !== "connected",
  );

  const goBack = () => setStep(previousOnboardingStep(step));
  const goNext = () => setStep(nextOnboardingStep(step));

  // Once the user reaches a setup step the first-run gate must not auto-close the dialog.
  const markEngaged = useOnboardingDialogStore((store) => store.markEngaged);
  useEffect(() => {
    if (isOnboardingSetupStep(step)) markEngaged();
  }, [markEngaged, step]);

  const title =
    step === "done" && readiness !== "ready"
      ? t("onboarding.done.almostReady")
      : m(STEP_TITLES[step]);
  const description =
    step !== "done"
      ? null
      : readiness === "checking"
        ? t("onboarding.done.checking")
        : readiness === "none-chosen"
          ? t("onboarding.done.noAgents")
          : null;
  const hero = isHeroStep(step);

  const primaryAction = (() => {
    switch (step) {
      case "welcome":
        if (signedOut) {
          return {
            label: t("onboarding.welcome.signIn"),
            // Close once the sign-in page shows: the first-run gate holds the tour there.
            onPrimary: () => void navigate({ to: "/login" }).then(closeTour),
          };
        }
        return { label: gt("Get started"), onPrimary: goNext };
      case "providers":
      case "theme":
        return { label: gt("Continue"), onPrimary: goNext };
      case "project":
        // Skipping lives only in the footer's 「跳过设置」; this step moves on with Continue.
        if (importAction) {
          return {
            label: importAction.label,
            onPrimary: importAction.run,
            disabled: importAction.disabled,
            secondary: "Continue",
          };
        }
        return { label: gt("Continue"), onPrimary: goNext };
      case "done":
        return {
          label: gt("Start using {APP_BASE_NAME}", { APP_BASE_NAME }),
          onPrimary: props.onComplete,
        };
    }
  })();

  return (
    <div
      className="flex min-h-0 flex-1 flex-col outline-none"
      tabIndex={-1}
      data-onboarding-step={step}
    >
      <DialogHeader
        className={cn(
          "shrink-0 gap-1.5 pt-8 pb-0",
          ONBOARDING_INSET_CLASS_NAME,
          hero && "min-h-0 flex-1 items-center justify-center-safe overflow-y-auto text-center",
        )}
      >
        {step === "welcome" || (step === "done" && readiness !== "ready") ? (
          <MossLogo aria-hidden className="mb-3.5 size-11" />
        ) : null}
        {step === "done" && readiness === "ready" ? (
          <span
            aria-hidden
            className="mb-3.5 flex size-11 items-center justify-center rounded-full bg-success/8 text-success dark:bg-success/16"
          >
            <CheckIcon className="size-5" />
          </span>
        ) : null}
        <DialogTitle className="text-title tracking-[-0.01em]">{title}</DialogTitle>
        {description ? (
          <DialogDescription className="max-w-[560px] text-ui-lg leading-normal">
            {description}
          </DialogDescription>
        ) : null}
        {step === "done" && readiness === "pending" ? (
          <ul className="mt-4 flex max-w-full flex-wrap justify-center gap-2 text-start">
            {pendingAgents.map((row) => (
              <li
                key={row.provider}
                className={cn(
                  "flex min-h-[calc(3.5rem*var(--app-ui-scale,1))] w-[calc(15rem*var(--app-ui-scale,1))] max-w-full items-center gap-ui-gap-sm px-ui-pad-md py-1",
                  ONBOARDING_TILE_CLASS_NAME,
                )}
              >
                <OnboardingAgentLine row={row} />
              </li>
            ))}
          </ul>
        ) : null}
      </DialogHeader>
      {/* The welcome is the logo, its title and its button; the last step is its title and,
          when something is still owed, the agents that owe it. Neither has a body. */}
      {hero ? null : (
        <div
          className={cn(
            "onboarding-scroll-fade flex min-h-0 flex-1 flex-col overflow-y-auto pt-6",
            step === "providers" && "overflow-hidden pt-4 [mask-image:none]",
            ONBOARDING_INSET_CLASS_NAME,
          )}
        >
          {step === "providers" ? <ProvidersStep detection={providerDetection} /> : null}
          {step === "theme" ? <ThemeStep /> : null}
          {step === "project" ? (
            <ProjectStep
              results={projectResults}
              onBusyChange={props.onProjectBusyChange}
              onImportActionChange={setImportAction}
              onResult={(result) =>
                setProjectResults((current) =>
                  current.some((entry) => entry.projectId === result.projectId)
                    ? current
                    : [...current, result],
                )
              }
            />
          ) : null}
        </div>
      )}
      <OnboardingStepFooter
        step={step}
        onBack={goBack}
        onSkip={props.onComplete}
        primaryRef={primaryRef}
        primaryLabel={primaryAction.label}
        onPrimary={primaryAction.onPrimary}
        primaryDisabled={"disabled" in primaryAction ? primaryAction.disabled : false}
        primaryBusy={step === "project" && props.projectBusy && !importAction}
        navigationLocked={props.projectBusy}
        {...("secondary" in primaryAction && primaryAction.secondary
          ? { secondaryLabel: primaryAction.secondary, onSecondary: goNext }
          : {})}
      />
    </div>
  );
}

export function OnboardingDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onComplete: () => void;
}) {
  // The first-run gate already decides eligibility. Replays remain available after
  // a startup handoff, but still share the slot with any surface currently showing.
  const { open } = useAnnouncementSheetSlot(props.open, true, false);
  // Project creation cannot be aborted: closing the tour mid-create would report a skip
  // while a project still appears afterwards, so dismissal waits for it to settle.
  const [projectBusy, setProjectBusy] = useState(false);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const handleOpenChange = (open: boolean) => {
    if (!open && projectBusy) return;
    props.onOpenChange(open);
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogPopup
        showCloseButton={false}
        initialFocus={primaryRef}
        // One height for every step, taken from the viewport: a percentage of the dialog's grid
        // row follows the content, which made the frame and its buttons jump between steps.
        className="h-[min(calc(600px*var(--app-ui-scale,1)),calc(100dvh-2rem))] max-h-full max-w-[800px] max-sm:h-[calc(100dvh-3rem)]"
      >
        {/* Remount per open so a replay from Settings starts at the first step. */}
        {open ? (
          <OnboardingFlow
            onComplete={props.onComplete}
            projectBusy={projectBusy}
            onProjectBusyChange={setProjectBusy}
            primaryRef={primaryRef}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
