// FILE: backgroundTasks.ts
// Purpose: Background tasks in a conversation's activities, as the desktop transcript reads
//          them: a "Moved to background" notice (`background_tasks_changed`) launches tasks,
//          and a later `task.completed` for one of them ends the response it belonged to and
//          wakes the agent into a new one, like a user message would. One source for the
//          desktop and the phone; plain functions, no DOM.
// Layer: Shared (desktop and phone)
// Exports: BackgroundTaskCompletion, findBackgroundTaskCompletions

/** The fields of an activity this reads; the server's activity rows are a superset. */
export interface BackgroundTaskActivity {
  readonly id: string;
  readonly kind: string;
  readonly createdAt: string;
  readonly turnId: string | null;
  readonly payload?: unknown;
}

export interface BackgroundTaskCompletion<
  A extends BackgroundTaskActivity = BackgroundTaskActivity,
> {
  /** The `task.completed` activity. */
  readonly activity: A;
  readonly taskId: string;
  readonly taskType: string | null;
  readonly description: string | null;
  /** The turn that launched the task (the completion may arrive in a later one). */
  readonly turnId: string | null;
  readonly outcome: "finished" | "failed" | "stopped";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/**
 * Completions of tasks a "Moved to background" notice announced, in order. `keepNotice`
 * lets a caller skip notices it does not show (the desktop's turn filter).
 */
export function findBackgroundTaskCompletions<A extends BackgroundTaskActivity>(
  ordered: ReadonlyArray<A>,
  keepNotice: (activity: A) => boolean = () => true,
): BackgroundTaskCompletion<A>[] {
  const launched = new Map<
    string,
    { taskType: string | null; description: string | null; turnId: string | null }
  >();
  const completions: BackgroundTaskCompletion<A>[] = [];
  for (const activity of ordered) {
    const payload = asRecord(activity.payload);
    if (
      activity.kind === "runtime.warning" &&
      payload?.nativeEventType === "background_tasks_changed"
    ) {
      if (!keepNotice(activity)) continue;
      const tasks = asRecord(payload.data)?.tasks;
      if (!Array.isArray(tasks)) continue;
      for (const task of tasks) {
        const record = asRecord(task);
        if (typeof record?.task_id !== "string") continue;
        launched.set(record.task_id, {
          taskType: typeof record.task_type === "string" ? record.task_type : null,
          description: typeof record.description === "string" ? record.description : null,
          turnId: activity.turnId,
        });
      }
      continue;
    }
    if (activity.kind !== "task.completed" || typeof payload?.taskId !== "string") continue;
    const task = launched.get(payload.taskId);
    if (!task) continue;
    launched.delete(payload.taskId);
    completions.push({
      activity,
      taskId: payload.taskId,
      taskType: task.taskType,
      description: task.description,
      turnId: task.turnId ?? activity.turnId,
      outcome:
        payload.status === "failed"
          ? "failed"
          : payload.status === "stopped"
            ? "stopped"
            : "finished",
    });
  }
  return completions;
}
