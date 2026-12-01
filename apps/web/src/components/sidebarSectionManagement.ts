// FILE: sidebarSectionManagement.ts
// Purpose: Pure labels and ordering helpers for authoritative custom-section controls.
// Layer: Sidebar UI logic

import type { SidebarSectionId } from "@moss/contracts";

import { msg } from "gt-react";

import { m } from "~/i18n/catalog";
import type { MossLocaleCode } from "../uiLocale";

export type SidebarSectionManagementCopy = Readonly<{
  optionsFor: (sectionName: string) => string;
  newSection: string;
  editSection: string;
  archiveAllChats: string;
  deleteSection: string;
  sectionName: string;
  groupDescription: string;
  createSection: string;
  cancel: string;
  saving: string;
  save: string;
  unableToUpdateSection: string;
  appServerUnavailable: string;
  sectionChangeRejected: string;
  unableToConfirmArchive: string;
  archiveConfirmationFailed: string;
  sectionNameRequired: string;
  sectionNameTooLong: string;
  reorder: (sectionName: string) => string;
}>;

/** Section-management labels in `locale`. */
export function sidebarSectionManagementCopy(locale: MossLocaleCode): SidebarSectionManagementCopy {
  return {
    optionsFor: (sectionName) =>
      m(msg("Options for {sectionName}", { $locale: locale, sectionName })),
    newSection: m(msg("New section", { $locale: locale })),
    editSection: m(msg("Edit section", { $locale: locale })),
    archiveAllChats: m(msg("Archive all chats", { $locale: locale })),
    deleteSection: m(msg("Delete section", { $locale: locale })),
    sectionName: m(msg("Section name", { $locale: locale })),
    groupDescription: m(msg("Group chats and projects however you like", { $locale: locale })),
    createSection: m(msg("Create section", { $locale: locale })),
    cancel: m(msg("Cancel", { $locale: locale })),
    saving: m(msg("Saving...", { $locale: locale })),
    save: m(msg("Save", { $locale: locale })),
    unableToUpdateSection: m(msg("Unable to update section", { $locale: locale })),
    appServerUnavailable: m(msg("The app server is unavailable.", { $locale: locale })),
    sectionChangeRejected: m(msg("The section change was rejected.", { $locale: locale })),
    unableToConfirmArchive: m(msg("Could not confirm archive", { $locale: locale })),
    archiveConfirmationFailed: m(msg("Unable to confirm the archive.", { $locale: locale })),
    sectionNameRequired: m(msg("Section name is required.", { $locale: locale })),
    sectionNameTooLong: m(msg("Section name is too long.", { $locale: locale })),
    reorder: (sectionName) => m(msg("Reorder {sectionName}", { $locale: locale, sectionName })),
  };
}

/**
 * Computes the next complete section order for a dnd-kit active/over pair.
 * Invalid or same-target pairs return null so callers dispatch no command.
 */
export function reorderSidebarSectionIds(
  sectionIds: ReadonlyArray<SidebarSectionId>,
  draggedSectionId: SidebarSectionId,
  targetSectionId: SidebarSectionId,
): SidebarSectionId[] | null {
  if (draggedSectionId === targetSectionId) return null;

  const uniqueIds = new Set(sectionIds);
  if (
    uniqueIds.size !== sectionIds.length ||
    !uniqueIds.has(draggedSectionId) ||
    !uniqueIds.has(targetSectionId)
  ) {
    return null;
  }

  const nextIds = [...sectionIds];
  const draggedIndex = nextIds.indexOf(draggedSectionId);
  const targetIndex = nextIds.indexOf(targetSectionId);
  if (draggedIndex < 0 || targetIndex < 0) return null;

  nextIds.splice(draggedIndex, 1);
  nextIds.splice(targetIndex, 0, draggedSectionId);
  return nextIds;
}
