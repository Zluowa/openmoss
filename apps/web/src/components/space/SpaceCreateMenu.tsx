// FILE: SpaceCreateMenu.tsx
// Purpose: The 创建 menu of the 资料空间: every kind of item, templates and uploads: only
//          what can be created now (a new 资料空间 has its own + in the sidebar).
// Layer: Space UI

import type { ReactElement } from "react";

import {
  CloudUploadIcon,
  DataDashboardIcon,
  ImagesIcon,
  PageTextIcon,
  PaletteIcon,
  SlidesIcon,
  SparklesIcon,
  TableIcon,
  TemplateIcon,
  WindowAppIcon,
  type LucideIcon,
} from "~/lib/icons";

import { ComposerPickerMenuPopup } from "../chat/ComposerPickerMenuPopup";
import { Badge } from "../ui/badge";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator, MenuTrigger } from "../ui/menu";
import { spaceKindMeta } from "./spaceKinds";
import { msg, T, Var } from "gt-react";
import { m } from "~/i18n/catalog";

/** What the user picked; the destination decides what each one opens. */
export type SpaceCreateAction =
  | "page"
  | "slides"
  | "sheet"
  | "board"
  | "design"
  | "dashboard"
  | "site"
  | "app"
  | "image"
  | "space"
  | "template"
  | "upload";

interface SpaceCreateMenuEntry {
  readonly id: SpaceCreateAction;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly badge?: string;
}

const GROUPS: ReadonlyArray<ReadonlyArray<SpaceCreateMenuEntry>> = [
  [
    {
      id: "page",
      get label() {
        return m(msg("Document"));
      },
      icon: PageTextIcon,
    },
    {
      id: "slides",
      get label() {
        return m(msg("Slides"));
      },
      icon: SlidesIcon,
    },
    {
      id: "sheet",
      get label() {
        return m(msg("Sheet"));
      },
      icon: TableIcon,
      badge: "Beta",
    },
    {
      id: "board",
      get label() {
        return m(msg("Canvas"));
      },
      icon: spaceKindMeta("board").icon,
      badge: "Beta",
    },
    {
      id: "design",
      get label() {
        return m(msg("Design"));
      },
      icon: PaletteIcon,
    },
    {
      id: "dashboard",
      get label() {
        return m(msg("Dashboard"));
      },
      icon: DataDashboardIcon,
    },
    {
      id: "app",
      get label() {
        return m(msg("App page"));
      },
      icon: WindowAppIcon,
    },
    {
      id: "image",
      get label() {
        return m(msg("Images"));
      },
      icon: ImagesIcon,
    },
  ],
  [
    {
      id: "template",
      get label() {
        return m(msg("Start from template"));
      },
      icon: TemplateIcon,
    },
    {
      id: "upload",
      get label() {
        return m(msg("Upload file"));
      },
      icon: CloudUploadIcon,
    },
  ],
];

export function SpaceCreateMenu(props: {
  /** The element that opens the menu; it receives the trigger props. */
  trigger: ReactElement;
  onCreate: (action: SpaceCreateAction) => void;
  onLoadWelcome?: (() => void) | undefined;
  align?: "start" | "end";
  /** The folder new items go into, when the person is looking at one. */
  place?: string | undefined;
}) {
  return (
    <Menu>
      <MenuTrigger render={props.trigger} />
      <ComposerPickerMenuPopup align={props.align ?? "start"} className="w-56 min-w-56">
        {GROUPS.map((group, index) => (
          <div key={group[0]!.id}>
            {index > 0 ? <MenuSeparator /> : null}
            <MenuGroup>
              {index === 0 && props.place ? (
                <MenuGroupLabel className="truncate">
                  <T>
                    New in “<Var>{props.place}</Var>”
                  </T>
                </MenuGroupLabel>
              ) : null}
              {group.map((entry) => {
                const Icon = entry.icon;
                return (
                  <MenuItem
                    key={entry.id}
                    data-space-create={entry.id}
                    onClick={() => props.onCreate(entry.id)}
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    <span className="truncate">{entry.label}</span>
                    {entry.badge ? (
                      <Badge variant="secondary" size="sm" className="ml-auto shrink-0">
                        {entry.badge}
                      </Badge>
                    ) : null}
                  </MenuItem>
                );
              })}
            </MenuGroup>
          </div>
        ))}
        {props.onLoadWelcome ? (
          <div>
            <MenuSeparator />
            <MenuGroup>
              <MenuItem data-space-load-welcome onClick={props.onLoadWelcome}>
                <SparklesIcon aria-hidden className="size-4 shrink-0" />
                <span className="truncate">
                  <T>Load sample Space “Moss”</T>
                </span>
              </MenuItem>
            </MenuGroup>
          </div>
        ) : null}
      </ComposerPickerMenuPopup>
    </Menu>
  );
}
