import { ChevronDownIcon, ChevronUpIcon } from "~/lib/icons";

import { IconButton } from "./ui/icon-button";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface DiffPanelChangeNavigation {
  canGoToPrevious: boolean;
  canGoToNext: boolean;
  previousShortcutLabel: string | null;
  nextShortcutLabel: string | null;
  onGoToPrevious: () => void;
  onGoToNext: () => void;
}

function withShortcut(label: string, shortcutLabel: string | null): string {
  return shortcutLabel ? `${label} (${shortcutLabel})` : label;
}

export function DiffPanelChangeNavigationButtons(props: {
  navigation: DiffPanelChangeNavigation;
  className?: string;
}) {
  const gt = useGT();

  const { navigation } = props;
  return (
    <>
      <IconButton
        variant="ghost"
        size="icon-xs"
        className={props.className}
        disabled={!navigation.canGoToPrevious}
        label={gt("Previous change")}
        title={withShortcut(m(msg("Previous change")), navigation.previousShortcutLabel)}
        onClick={navigation.onGoToPrevious}
      >
        <ChevronUpIcon className="size-3" />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-xs"
        className={props.className}
        disabled={!navigation.canGoToNext}
        label={gt("Next change")}
        title={withShortcut(m(msg("Next change")), navigation.nextShortcutLabel)}
        onClick={navigation.onGoToNext}
      >
        <ChevronDownIcon className="size-3" />
      </IconButton>
    </>
  );
}
