// FILE: confirmDialogStore.ts
// Purpose: The one confirmation request, kept outside React so plain code can ask. The question
//          is the first line of the message, the rest one line of detail; ConfirmDialogHost draws it.
// Layer: UI state helper
// Exports: requestConfirm, settleConfirm, subscribeConfirm, readConfirm, registerConfirmHost

export interface ConfirmRequest {
  readonly title: string;
  readonly description: string;
}

interface PendingConfirm extends ConfirmRequest {
  readonly resolve: (confirmed: boolean) => void;
}

let current: PendingConfirm | null = null;
let hosts = 0;
let detachedHostRequested = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeConfirm(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readConfirm(): ConfirmRequest | null {
  return current;
}

/** A mounted host counts itself, so a request knows whether something will draw it. */
export function registerConfirmHost(): () => void {
  hosts += 1;
  return () => {
    hosts -= 1;
  };
}

export function requestConfirm(message: string): Promise<boolean> {
  const lines = message.split("\n");
  const title = lines[0] ?? message;
  const description = lines.slice(1).join("\n").trim();
  return new Promise<boolean>((resolve) => {
    current?.resolve(false);
    current = { title, description, resolve };
    emit();
    // A surface without the app shell (a guest page, a component test) mounts its own host once.
    if (hosts === 0 && !detachedHostRequested) {
      detachedHostRequested = true;
      void import("./components/ConfirmDialogHost").then((module) =>
        module.mountDetachedConfirmDialogHost(),
      );
    }
  });
}

export function settleConfirm(confirmed: boolean): void {
  const request = current;
  if (!request) return;
  current = null;
  emit();
  request.resolve(confirmed);
}
