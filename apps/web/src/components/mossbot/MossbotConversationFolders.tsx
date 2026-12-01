import { useState, type ReactNode } from "react";
import { useGT } from "gt-react";
import { RenameDialog } from "~/components/RenameDialog";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsiblePanel } from "~/components/ui/collapsible";
import {
  Menu,
  MenuItem,
  MenuTrigger,
  MenuSub,
  MenuSubTrigger,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "~/components/ui/menu";
import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "~/components/chat/ComposerPickerMenuPopup";
import { EllipsisIcon, FoldersIcon, PlusIcon, UsersIcon } from "~/lib/icons";
import {
  useMossbotPreferencesStore,
  UNGROUPED_CONVERSATIONS,
  type MossbotConversationKey,
  type MossbotConversationFolder,
} from "~/mossbotPreferencesStore";
import { ConversationSectionHeader } from "./openmaus/ConversationSectionHeader";

export function MossbotNewConversationMenu({
  onAssistant,
  onRoom,
  onFolder,
  disabled = false,
  sidebar = false,
}: {
  onAssistant: () => void;
  onRoom: () => void;
  onFolder: () => void;
  disabled?: boolean;
  sidebar?: boolean;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        disabled={disabled}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className={sidebar ? "sidebar-icon-button" : undefined}
            aria-label={sidebar ? gt("New group chat") : gt("New assistant or group")}
          />
        }
      >
        <PlusIcon />
      </MenuTrigger>
      <ComposerPickerMenuPopup align="end">
        {/* The sidebar's own 新建助手 row creates assistants; its header offers only the rest. */}
        {sidebar ? null : (
          <MenuItem onClick={onAssistant}>
            <PlusIcon />
            {gt("New assistant")}
          </MenuItem>
        )}
        <MenuItem onClick={onRoom}>
          <UsersIcon />
          {gt("New group chat")}
        </MenuItem>
        <MenuItem onClick={onFolder}>
          <FoldersIcon />
          {gt("New conversation group")}
        </MenuItem>
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

export function MossbotFolderDialog({
  folderId,
  conversationKey,
  onClose,
}: {
  folderId?: string | undefined;
  conversationKey?: MossbotConversationKey | undefined;
  onClose: () => void;
}) {
  const gt = useGT();
  const folders = useMossbotPreferencesStore((s) => s.folders);
  const folder = folders.find((f) => f.id === folderId);
  return (
    <RenameDialog
      open
      title={folder ? gt("Rename conversation group") : gt("New conversation group")}
      description={gt("Choose a unique name, up to 60 characters.")}
      initialValue={folder?.name ?? ""}
      saveLabel={folder ? gt("Save") : gt("Create conversation group")}
      cancelLabel={gt("Cancel")}
      savingLabel={gt("Saving…")}
      isValueValid={(name) =>
        name.length <= 60 &&
        !folders.some(
          (f) => f.id !== folderId && f.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
        )
      }
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onSave={(name) => {
        if (folderId) useMossbotPreferencesStore.getState().renameFolder(folderId, name);
        else useMossbotPreferencesStore.getState().createFolder(name, conversationKey);
      }}
    />
  );
}

/** Native submenu adapts OpenMAUS SectionPicker's assign / new / ungroup flow. */
export function MossbotMoveToFolderMenu({
  conversationKey,
  onCreate,
}: {
  conversationKey: MossbotConversationKey;
  onCreate: () => void;
}) {
  const gt = useGT();
  const folders = useMossbotPreferencesStore((s) => s.folders);
  const current = useMossbotPreferencesStore((s) => s.folderByConversation[conversationKey]);
  return (
    <MenuSub>
      <MenuSubTrigger>
        <FoldersIcon />
        {gt("Move to conversation group")}
      </MenuSubTrigger>
      <ComposerPickerMenuSubPopup>
        <MenuRadioGroup
          value={current ?? UNGROUPED_CONVERSATIONS}
          onValueChange={(id) =>
            useMossbotPreferencesStore
              .getState()
              .moveConversation(conversationKey, id === UNGROUPED_CONVERSATIONS ? null : id)
          }
        >
          <MenuRadioItem closeOnClick value={UNGROUPED_CONVERSATIONS}>
            {gt("Ungrouped")}
          </MenuRadioItem>
          {folders.map((f) => (
            <MenuRadioItem closeOnClick key={f.id} value={f.id}>
              {f.name}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem onClick={onCreate}>
          <PlusIcon />
          {gt("New conversation group")}
        </MenuItem>
      </ComposerPickerMenuSubPopup>
    </MenuSub>
  );
}

export function MossbotFolderSection({
  folder,
  count,
  searching,
  children,
}: {
  folder?: MossbotConversationFolder | undefined;
  count: number;
  searching: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const id = folder?.id ?? UNGROUPED_CONVERSATIONS;
  const collapsed = useMossbotPreferencesStore((s) => s.collapsedFolderIds.includes(id));
  const folders = useMossbotPreferencesStore((s) => s.folders);
  const [renaming, setRenaming] = useState(false);
  const open = searching || !collapsed;
  const move = (direction: -1 | 1) =>
    useMossbotPreferencesStore.getState().moveFolder(id, direction);
  return (
    <>
      <Collapsible
        open={open}
        onOpenChange={(next) => {
          if (!searching) useMossbotPreferencesStore.getState().setFolderCollapsed(id, !next);
        }}
        data-mossbot-folder={id}
      >
        <ConversationSectionHeader
          name={folder?.name ?? gt("Ungrouped")}
          count={count}
          open={open}
          onMove={folder ? move : undefined}
          menu={
            folder && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="text-muted-foreground"
                      aria-label={gt("Conversation group actions · {name}", { name: folder.name })}
                    />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <ComposerPickerMenuPopup align="end">
                  <MenuItem onClick={() => setRenaming(true)}>
                    {gt("Rename conversation group")}
                  </MenuItem>
                  <MenuItem disabled={folders[0]?.id === id} onClick={() => move(-1)}>
                    {gt("Move up")}
                  </MenuItem>
                  <MenuItem disabled={folders.at(-1)?.id === id} onClick={() => move(1)}>
                    {gt("Move down")}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem onClick={() => useMossbotPreferencesStore.getState().removeFolder(id)}>
                    {gt("Remove group, keep conversations")}
                  </MenuItem>
                </ComposerPickerMenuPopup>
              </Menu>
            )
          }
        />
        <CollapsiblePanel>
          <ul className="mossbot-assistant-list flex flex-col gap-px">{children}</ul>
        </CollapsiblePanel>
      </Collapsible>
      {renaming && <MossbotFolderDialog folderId={id} onClose={() => setRenaming(false)} />}
    </>
  );
}
