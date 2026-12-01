// FILE: EnvironmentAutomationsSection.tsx
// Purpose: Shows heartbeat automations attached to the active thread inside the Environment panel.
// Layer: Environment panel section
// Exports: EnvironmentAutomationsSection, EnvironmentAutomationPanelItem
// Depends on: automation shared formatters and Environment panel row primitives.

import type { AutomationDefinition } from "@moss/contracts";

import { formatCadence } from "~/routes/-automations.shared";
import { automationDisplayName } from "~/lib/automationDisplayName";
import { useTranslation } from "~/localization";
import { ClockIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";

import {
  ENVIRONMENT_ROW_ICON_CLASS_NAME,
  EnvironmentRow,
  EnvironmentSectionLabel,
} from "./EnvironmentRow";
import { T } from "gt-react";

export interface EnvironmentAutomationPanelItem {
  readonly definition: AutomationDefinition;
}

export function EnvironmentAutomationsSection({
  automations,
  onOpenAutomation,
}: {
  readonly automations: readonly EnvironmentAutomationPanelItem[];
  readonly onOpenAutomation: (definition: AutomationDefinition) => void;
}) {
  const { format, locale } = useTranslation();
  if (automations.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-0.5">
      <EnvironmentSectionLabel>
        <T>Automations</T>
      </EnvironmentSectionLabel>
      {automations.map(({ definition }) => {
        const cadence = definition.enabled ? formatCadence(definition.schedule) : "Paused";
        const name = automationDisplayName(definition, locale);
        return (
          <EnvironmentRow
            key={definition.id}
            icon={
              <ClockIcon
                className={cn(
                  ENVIRONMENT_ROW_ICON_CLASS_NAME,
                  !definition.enabled && "text-[var(--color-text-foreground-secondary)]",
                )}
                aria-hidden
              />
            }
            label={<span className="truncate">{name}</span>}
            trailing={
              <span className="max-w-24 truncate text-[var(--color-text-foreground-secondary)]">
                {cadence}
              </span>
            }
            aria-label={format("chat.environment.openAutomationAria", { name })}
            title={`${name} - ${cadence}`}
            onClick={() => onOpenAutomation(definition)}
          />
        );
      })}
    </div>
  );
}
