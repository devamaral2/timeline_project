"use client";

import { MODELS_TEXTS as TEXTS } from "@/lib/models-and-agents/texts";
import { ConfirmRemoveDialog } from "./confirm-remove-dialog";

/** A confirmação de remover uma chave. */
export function RemoveKeyDialog({ of, busy, failed, onConfirm, onCancel }: {
  of: string;
  busy: boolean;
  failed: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <ConfirmRemoveDialog
      texts={{ title: TEXTS.removeQuestion(of), note: TEXTS.removeNote, confirm: TEXTS.confirmRemove, busy: TEXTS.removing, failed: TEXTS.removeFailed, cancel: TEXTS.cancel }}
      busy={busy}
      failed={failed}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
