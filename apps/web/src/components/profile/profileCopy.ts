// FILE: profileCopy.ts
// Purpose: UI copy for the Profile page, inline display-name / @handle editors, avatar
//          picker, and Settings → Account.
// Layer: Web profile feature (pure copy dictionary, no I/O)

import type { MossProfileHandleStatus } from "@moss/contracts";
import type { MossLocaleCode } from "~/appSettings";
import type { ProfileAvatarPresetCategory } from "./profileAvatarPresets";
import type { ProfileDisplayNameError, ProfileErrorKind } from "./profileValidation";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface ProfileCopy {
  readonly title: string;
  readonly backToMoss: string;
  readonly openAccountSettings: string;
  readonly openSettings: string;
  readonly share: string;
  readonly editProfile: string;
  readonly changeAvatar: string;
  readonly editNameAria: string;
  readonly editHandleAria: string;
  readonly namePlaceholder: string;
  readonly handlePlaceholder: string;
  readonly setHandlePrompt: string;
  readonly save: string;
  readonly saving: string;
  readonly cancel: string;
  readonly signIn: string;
  readonly signedOutTitle: string;
  readonly signedOutLocalHint: string;
  readonly offlineNotice: string;
  readonly retrySync: string;
  readonly loadStatsError: string;
  readonly tryAgain: string;
  readonly planManageHint: string;
  readonly stats: {
    readonly lifetimeTokens: string;
    readonly peakDay: string;
    readonly longestTask: string;
    readonly longestStreak: string;
    readonly currentStreak: string;
  };
  readonly heatmap: {
    readonly title: string;
    readonly daily: string;
    readonly weekly: string;
    readonly cumulative: string;
    readonly claudeNote: string;
  };
  readonly sections: {
    readonly recentWork: string;
    readonly topProject: string;
    readonly topProjectMeta: (prompts: number, threads: number, days: number) => string;
    readonly noRecentWork: string;
    readonly popularPlugins: string;
    readonly noPlugins: string;
    readonly runs: (count: string) => string;
    readonly activityInsights: string;
    readonly mostUsedProvider: string;
    readonly mostUsedReasoning: string;
    readonly mostActiveHour: string;
    readonly skillsExplored: string;
    readonly totalPrompts: string;
    readonly totalThreads: string;
    readonly modelUsage: string;
    readonly shareOfTokens: string;
    readonly shareOfTurns: string;
    readonly noModelActivity: string;
    readonly providerShareOfTokens: (percent: number) => string;
    readonly providerShareOfTurns: (percent: number) => string;
  };
  readonly avatarPicker: {
    readonly title: string;
    readonly description: string;
    readonly tabPresets: string;
    readonly tabUpload: string;
    readonly tabInitials: string;
    readonly categoryAll: string;
    readonly categories: Readonly<Record<ProfileAvatarPresetCategory, string>>;
    readonly uploadPrompt: string;
    readonly uploadHint: string;
    readonly chooseImage: string;
    readonly replaceImage: string;
    readonly zoomLabel: string;
    readonly initialsHint: string;
    readonly accentColorLabel: string;
    readonly saveAvatar: string;
    readonly uploading: string;
    readonly processing: string;
  };
  readonly handleStatus: Readonly<Record<MossProfileHandleStatus, string>>;
  readonly handleChecking: string;
  readonly nameErrors: Readonly<Record<ProfileDisplayNameError, string>>;
  readonly errors: Readonly<Record<ProfileErrorKind, string>>;
  readonly accountSettings: {
    readonly openProfile: string;
    readonly signedOutTitle: string;
    readonly backToPhoneAccount: string;
    readonly googleAccountsTitle: string;
    readonly addAccount: string;
    readonly noSavedAccounts: string;
    readonly current: string;
    readonly ready: string;
    readonly signInAgain: string;
    readonly use: string;
    readonly switching: string;
    readonly remove: string;
    readonly removing: string;
    readonly usageAndCreditsTitle: string;
    readonly openUsage: string;
    readonly signOut: string;
    readonly signingOut: string;
    readonly sessionExpires: (formatted: string) => string;
    readonly actionFailed: string;
    readonly loadFailedTitle: string;
    readonly retry: string;
    readonly signInUnavailable: string;
    readonly loading: string;
    readonly verified: string;
    readonly verificationNeeded: string;
    readonly signedIn: string;
  };
}

export function getProfileCopy(locale: MossLocaleCode): ProfileCopy {
  return {
    title: m(msg("Profile", { $locale: locale })),
    backToMoss: m(msg("Back to Moss", { $locale: locale })),
    openAccountSettings: m(msg("Account", { $locale: locale })),
    openSettings: m(msg("Settings", { $locale: locale })),
    share: m(msg("Share", { $locale: locale })),
    editProfile: m(msg("Edit profile", { $locale: locale })),
    changeAvatar: m(msg("Change avatar", { $locale: locale })),
    editNameAria: m(msg("Edit display name", { $locale: locale })),
    editHandleAria: m(msg("Edit @handle", { $locale: locale })),
    namePlaceholder: m(msg("Your display name", { $locale: locale })),
    handlePlaceholder: m(msg("3–20 lowercase letters, digits, or _", { $locale: locale })),
    setHandlePrompt: m(msg("Set @handle", { $locale: locale })),
    save: m(msg("Save", { $locale: locale })),
    saving: m(msg("Saving…", { $locale: locale })),
    cancel: m(msg("Cancel", { $locale: locale })),
    signIn: m(msg("Sign in", { $locale: locale })),
    signedOutTitle: m(msg("Not signed in", { $locale: locale })),
    signedOutLocalHint: m(
      msg("Saved on this computer. Sign in to sync with your Moss account.", { $locale: locale }),
    ),
    offlineNotice: m(
      msg("Can’t reach Moss account service. Showing cached copy; editing resumes online.", {
        $locale: locale,
      }),
    ),
    retrySync: m(msg("Retry sync", { $locale: locale })),
    loadStatsError: m(msg("Couldn’t load your local stats.", { $locale: locale })),
    tryAgain: m(msg("Try again", { $locale: locale })),
    planManageHint: m(msg("Manage account & plan", { $locale: locale })),
    stats: {
      lifetimeTokens: m(msg("Lifetime tokens", { $locale: locale })),
      peakDay: m(msg("Peak usage day", { $locale: locale })),
      longestTask: m(msg("Longest task", { $locale: locale })),
      longestStreak: m(msg("Longest streak", { $locale: locale })),
      currentStreak: m(msg("Current streak", { $locale: locale })),
    },
    heatmap: {
      title: m(msg("Token activity", { $locale: locale })),
      daily: m(msg("Daily", { $locale: locale })),
      weekly: m(msg("Weekly", { $locale: locale })),
      cumulative: m(msg("Cumulative", { $locale: locale })),
      claudeNote: m(
        msg(
          "Claude token totals use verifiable records. Older history and unfinished turns may be incomplete.",
          { $locale: locale },
        ),
      ),
    },
    sections: {
      recentWork: m(msg("Recent project & overview", { $locale: locale })),
      topProject: m(msg("Most worked project", { $locale: locale })),
      topProjectMeta: (prompts, threads, days) =>
        m(
          msg(
            "{prompts, plural, one {# prompt} other {# prompts}} · {threads, plural, one {# thread} other {# threads}} · {days, plural, one {# active day} other {# active days}}",
            { $locale: locale, prompts, threads, days },
          ),
        ),
      noRecentWork: m(
        msg("No project activity yet. Start a chat in Moss to see highlights here.", {
          $locale: locale,
        }),
      ),
      popularPlugins: m(msg("Most used plugins", { $locale: locale })),
      noPlugins: m(msg("No skills or agents used yet.", { $locale: locale })),
      runs: (count) => m(msg("{count} runs", { $locale: locale, count })),
      activityInsights: m(msg("Activity insights", { $locale: locale })),
      mostUsedProvider: m(msg("Most used provider", { $locale: locale })),
      mostUsedReasoning: m(msg("Most used reasoning", { $locale: locale })),
      mostActiveHour: m(msg("Most active hour", { $locale: locale })),
      skillsExplored: m(msg("Skills explored", { $locale: locale })),
      totalPrompts: m(msg("Total prompts", { $locale: locale })),
      totalThreads: m(msg("Total threads", { $locale: locale })),
      modelUsage: m(msg("Model usage", { $locale: locale })),
      shareOfTokens: m(msg("Share of tracked tokens.", { $locale: locale })),
      shareOfTurns: m(msg("Share of turns.", { $locale: locale })),
      noModelActivity: m(msg("No model activity yet.", { $locale: locale })),
      providerShareOfTokens: (percent) =>
        m(msg(" · {percent}% of tracked tokens", { $locale: locale, percent })),
      providerShareOfTurns: (percent) =>
        m(msg(" · {percent}% of turns", { $locale: locale, percent })),
    },
    avatarPicker: {
      title: m(msg("Choose avatar", { $locale: locale })),
      description: m(
        msg("Pick a minimal Moss preset or upload your own photo.", { $locale: locale }),
      ),
      tabPresets: m(msg("Preset avatars", { $locale: locale })),
      tabUpload: m(msg("Upload image", { $locale: locale })),
      tabInitials: m(msg("Initials", { $locale: locale })),
      categoryAll: m(msg("All", { $locale: locale })),
      categories: {
        moss: m(msg("Moss originals", { $locale: locale })),
        people: m(msg("Minimal faces", { $locale: locale })),
        friends: m(msg("Cute companions", { $locale: locale })),
      },
      uploadPrompt: m(msg("Choose a photo to crop into a circle", { $locale: locale })),
      uploadHint: m(msg("PNG, JPEG, or WebP up to 1 MB.", { $locale: locale })),
      chooseImage: m(msg("Upload image", { $locale: locale })),
      replaceImage: m(msg("Choose another", { $locale: locale })),
      zoomLabel: m(msg("Zoom", { $locale: locale })),
      initialsHint: m(
        msg("Show a clean initials badge from your display name.", { $locale: locale }),
      ),
      accentColorLabel: m(msg("Background", { $locale: locale })),
      saveAvatar: m(msg("Save avatar", { $locale: locale })),
      uploading: m(msg("Uploading…", { $locale: locale })),
      processing: m(msg("Processing…", { $locale: locale })),
    },
    handleStatus: {
      available: m(msg("This handle is available", { $locale: locale })),
      current: m(msg("Current handle", { $locale: locale })),
      taken: m(msg("This handle is already taken", { $locale: locale })),
      reserved: m(msg("This handle is reserved", { $locale: locale })),
      too_short: m(msg("Must be at least 3 characters", { $locale: locale })),
      too_long: m(msg("Must be 20 characters or fewer", { $locale: locale })),
      invalid_characters: m(
        msg("Use lowercase letters, digits, and underscores only", { $locale: locale }),
      ),
      unverified: m(
        msg("Can’t check uniqueness right now; will verify on save", { $locale: locale }),
      ),
    },
    handleChecking: m(msg("Checking availability…", { $locale: locale })),
    nameErrors: {
      empty: m(msg("Display name can’t be empty", { $locale: locale })),
      too_long: m(msg("Display name must be 32 characters or fewer", { $locale: locale })),
      invalid_characters: m(
        msg("Display name can’t include line breaks or control characters", { $locale: locale }),
      ),
    },
    errors: {
      offline: m(
        msg("Can’t reach Moss account service right now. Try again later.", { $locale: locale }),
      ),
      handleTaken: m(msg("This handle is already taken.", { $locale: locale })),
      invalid: m(
        msg("Profile details are invalid. Please check and try again.", { $locale: locale }),
      ),
      avatarInvalid: m(
        msg("Avatar must be a PNG, JPEG, or WebP image under 1 MB.", { $locale: locale }),
      ),
      unknown: m(msg("Couldn’t save changes. Please try again.", { $locale: locale })),
    },
    accountSettings: {
      openProfile: m(msg("Open profile", { $locale: locale })),
      signedOutTitle: m(msg("Not signed in to a Moss account", { $locale: locale })),
      backToPhoneAccount: m(msg("Back to phone account", { $locale: locale })),
      googleAccountsTitle: m(msg("Saved accounts", { $locale: locale })),
      addAccount: m(msg("Add account", { $locale: locale })),
      noSavedAccounts: m(msg("No saved accounts yet.", { $locale: locale })),
      current: m(msg("Current", { $locale: locale })),
      ready: m(msg("Ready to use", { $locale: locale })),
      signInAgain: m(msg("Sign in again", { $locale: locale })),
      use: m(msg("Switch", { $locale: locale })),
      switching: m(msg("Switching…", { $locale: locale })),
      remove: m(msg("Remove", { $locale: locale })),
      removing: m(msg("Removing…", { $locale: locale })),
      usageAndCreditsTitle: m(msg("Usage and plan", { $locale: locale })),
      openUsage: m(msg("Open Usage", { $locale: locale })),
      signOut: m(msg("Sign out", { $locale: locale })),
      signingOut: m(msg("Signing out…", { $locale: locale })),
      sessionExpires: (formatted) =>
        m(msg("Session expires {formatted}", { $locale: locale, formatted })),
      actionFailed: m(msg("Account action failed", { $locale: locale })),
      loadFailedTitle: m(msg("Couldn’t connect to Moss", { $locale: locale })),
      retry: m(msg("Try again", { $locale: locale })),
      signInUnavailable: m(
        msg("Moss account sign-in isn’t available right now.", { $locale: locale }),
      ),
      loading: m(msg("Loading your Moss account…", { $locale: locale })),
      verified: m(msg("Verified", { $locale: locale })),
      verificationNeeded: m(msg("Verification needed", { $locale: locale })),
      signedIn: m(msg("Signed in", { $locale: locale })),
    },
  };
}
