import type { MossAccountNotification } from "@moss/contracts";
import {
  isSubscriptionsRelease,
  isUnsupportedEndpointError,
  selectActiveRenewalReminder,
} from "@moss/shared/mossSubscriptionPlans";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { toastManager } from "~/components/ui/toast";
import { useTranslation } from "~/localization";

import {
  serverMossPayCatalogQueryOptions,
  serverMossPayDismissNotificationMutationOptions,
  serverMossPaySubscriptionQueryOptions,
} from "./mossServerReactQuery";
import { subscriptionText } from "./mossSubscriptionCopy";
import { useMossPayQuotaQuery } from "./useMossPayQuotaQuery";

export const MOSS_RENEWAL_REMINDER_TOAST_ID = "moss-renewal-reminder";

const MARK_READ_RETRY_DELAYS_MS = [5_000, 15_000, 45_000] as const;

const sessionDismissedReminderIds = new Set<string>();

export function resetSessionDismissedRenewalReminders(): void {
  sessionDismissedReminderIds.clear();
}

function mergeAccountNotifications(
  ...lists: ReadonlyArray<ReadonlyArray<MossAccountNotification> | undefined>
): ReadonlyArray<MossAccountNotification> {
  const seen = new Set<string>();
  const merged: MossAccountNotification[] = [];
  for (const list of lists) {
    if (!list?.length) continue;
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function MossRenewalReminderNotice() {
  const { locale } = useTranslation();
  const queryClient = useQueryClient();
  const { accountIdentity, quota } = useMossPayQuotaQuery();
  const catalogQuery = useQuery(
    serverMossPayCatalogQueryOptions({
      enabled: accountIdentity !== null,
    }),
  );
  const subscriptionsMode = isSubscriptionsRelease({
    releaseMode: catalogQuery.data?.releaseMode ?? null,
  });
  const subscriptionQuery = useQuery(
    serverMossPaySubscriptionQueryOptions({
      enabled: accountIdentity !== null && subscriptionsMode,
      accountIdentity,
    }),
  );
  const dismissMutation = useMutation(
    serverMossPayDismissNotificationMutationOptions({ queryClient }),
  );
  const mutateDismissAsync = dismissMutation.mutateAsync;

  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(
    () => new Set(sessionDismissedReminderIds),
  );
  const shownReminderKeyRef = useRef<string | null>(null);
  const retryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const timers = retryTimersRef.current;
    return () => {
      mountedRef.current = false;
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const attemptQuietMarkRead = useCallback(
    (notificationId: string, attempt = 0) => {
      void mutateDismissAsync({ notificationId }).catch((error) => {
        if (!mountedRef.current) return;
        if (isUnsupportedEndpointError(error)) return;
        const delayMs = MARK_READ_RETRY_DELAYS_MS[attempt];
        if (delayMs === undefined) return;
        const existing = retryTimersRef.current.get(notificationId);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          retryTimersRef.current.delete(notificationId);
          if (!mountedRef.current) return;
          attemptQuietMarkRead(notificationId, attempt + 1);
        }, delayMs);
        retryTimersRef.current.set(notificationId, timer);
      });
    },
    [mutateDismissAsync],
  );

  const notifications = useMemo(
    () =>
      mergeAccountNotifications(
        subscriptionQuery.data?.accountNotifications,
        catalogQuery.data?.accountNotifications,
        quota?.accountNotifications,
      ).filter((item) => !sessionDismissedReminderIds.has(item.id) && !dismissedIds.has(item.id)),
    [
      catalogQuery.data?.accountNotifications,
      dismissedIds,
      quota?.accountNotifications,
      subscriptionQuery.data?.accountNotifications,
    ],
  );

  const reminder = useMemo(() => {
    if (accountIdentity === null || !subscriptionsMode) {
      return null;
    }
    return selectActiveRenewalReminder({
      notifications,
      subscription: subscriptionQuery.data?.subscription ?? null,
      surface: "global",
    });
  }, [accountIdentity, notifications, subscriptionQuery.data?.subscription, subscriptionsMode]);

  const reminderTitle = reminder ? subscriptionText(reminder.text, locale) : null;

  useEffect(() => {
    if (!reminder || !reminderTitle) {
      if (shownReminderKeyRef.current !== null) {
        shownReminderKeyRef.current = null;
        toastManager.close(MOSS_RENEWAL_REMINDER_TOAST_ID);
      }
      return;
    }
    const reminderKey = `${reminder.id}:${reminderTitle}`;
    if (shownReminderKeyRef.current === reminderKey) return;
    shownReminderKeyRef.current = reminderKey;

    const handleDismiss = () => {
      if (sessionDismissedReminderIds.has(reminder.id)) return;
      sessionDismissedReminderIds.add(reminder.id);
      shownReminderKeyRef.current = null;
      setDismissedIds((prev) => {
        if (prev.has(reminder.id)) return prev;
        const next = new Set(prev);
        next.add(reminder.id);
        return next;
      });
      attemptQuietMarkRead(reminder.id, 0);
    };

    toastManager.add({
      id: MOSS_RENEWAL_REMINDER_TOAST_ID,
      type: "info",
      title: reminderTitle,
      timeout: 0,
      onClose: handleDismiss,
      data: {
        allowCrossThreadVisibility: true,
        onClose: handleDismiss,
      },
    });
  }, [attemptQuietMarkRead, reminder, reminderTitle]);

  return null;
}
