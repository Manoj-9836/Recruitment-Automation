import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ConfirmOptions = {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
};

type PendingConfirmation = ConfirmOptions & { id: number };

export function useConfirmDialog() {
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const pendingRef = useRef<{
    id: number;
    resolve: (confirmed: boolean) => void;
  } | null>(null);
  const nextId = useRef(0);

  const finish = useCallback((id: number, confirmed: boolean) => {
    const active = pendingRef.current;
    if (!active || active.id !== id) return;
    pendingRef.current = null;
    setPending(null);
    active.resolve(confirmed);
  }, []);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        pendingRef.current?.resolve(false);
        const id = ++nextId.current;
        pendingRef.current = { id, resolve };
        setPending({ ...options, id });
      }),
    [],
  );

  useEffect(
    () => () => {
      pendingRef.current?.resolve(false);
      pendingRef.current = null;
    },
    [],
  );

  const dialog = (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && pending) finish(pending.id, false);
      }}
    >
      {pending && (
        <AlertDialogContent className="confirm-dialog">
          <AlertDialogHeader className="confirm-dialog__header">
            <span
              className="confirm-dialog__icon"
              data-tone={pending.tone ?? "danger"}
              aria-hidden="true"
            >
              <AlertTriangle size={20} />
            </span>
            <div>
              <AlertDialogTitle className="confirm-dialog__title">
                {pending.title}
              </AlertDialogTitle>
              <AlertDialogDescription className="confirm-dialog__description">
                {pending.description}
              </AlertDialogDescription>
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter className="confirm-dialog__footer">
            <button
              type="button"
              className="confirm-dialog__button confirm-dialog__cancel"
              onClick={() => finish(pending.id, false)}
            >
              {pending.cancelLabel ?? "Cancel"}
            </button>
            <button
              type="button"
              className="confirm-dialog__button confirm-dialog__confirm"
              data-tone={pending.tone ?? "danger"}
              onClick={() => finish(pending.id, true)}
            >
              {pending.confirmLabel ?? "Continue"}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );

  return { confirm, dialog };
}
