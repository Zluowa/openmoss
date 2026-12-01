// Adapted from OpenMaus @ 58378e8 (Apache-2.0). See third_party/openmaus/UI-PORTS.md.
import type { RefObject } from "react";
import { Users } from "./icons";
import { cn } from "~/lib/utils";
import { APP_TRANSLUCENT_POPUP_SURFACE_CLASS_NAME } from "~/components/chat/composerPickerStyles";
import { BotAvatar, type RoomBot } from "./host";
import { ComposerMenuRow } from "./ComposerMenuRow";
import { useMossbotCopy } from "../mossbot.copy";
export type MentionChoice = { id: string; name: string; bot?: RoomBot };
/**
 * The @ list above the room composer, on the surface every menu and popover uses. The composer
 * owns where it sits, when it shows and its keys (arrows, Enter, Escape stay in the field).
 */
export function MentionMenu({
  listRef,
  choices,
  highlight,
  everyoneCount,
  onPick,
  onHighlight,
  className,
}: {
  listRef: RefObject<HTMLDivElement | null>;
  choices: MentionChoice[];
  highlight: number;
  everyoneCount: number;
  onPick: (choice: MentionChoice) => void;
  onHighlight: (index: number) => void;
  className?: string;
}) {
  const { t } = useMossbotCopy();
  return (
    <div
      className={cn(
        APP_TRANSLUCENT_POPUP_SURFACE_CLASS_NAME,
        "absolute bottom-full start-2 z-20 mb-2 w-72",
        className,
      )}
    >
      <div
        ref={listRef}
        id="room-mention-options"
        role="listbox"
        aria-label={t("Mention an assistant")}
        className="max-h-72 overflow-x-hidden overflow-y-auto overscroll-contain p-1"
      >
        {choices.map((choice, i) => {
          const description =
            choice.bot?.title || (choice.bot ? "" : `${everyoneCount} ${t("Assistants")}`);
          return (
            <ComposerMenuRow
              key={choice.id}
              id={`composer-mention-${choice.id}`}
              data-mention-index={i}
              role="option"
              aria-selected={i === highlight}
              onClick={() => onPick(choice)}
              onMouseEnter={() => onHighlight(i)}
              selected={i === highlight}
              className="rounded-control"
              icon={
                choice.bot ? (
                  <BotAvatar bot={choice.bot} size={24} />
                ) : (
                  <span className="flex size-6 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Users size={14} aria-hidden="true" />
                  </span>
                )
              }
              name={choice.name}
              description={description || undefined}
              kind={choice.bot ? t("Assistant") : t("Group chat")}
            />
          );
        })}
      </div>
    </div>
  );
}
