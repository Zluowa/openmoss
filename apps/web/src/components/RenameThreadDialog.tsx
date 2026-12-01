import { RenameDialog } from "./RenameDialog";
import { useGT } from "gt-react";

interface RenameThreadDialogProps {
  open: boolean;
  currentTitle: string;
  onOpenChange: (open: boolean) => void;
  onSave: (newTitle: string) => Promise<void> | void;
}

export function RenameThreadDialog({
  open,
  currentTitle,
  onOpenChange,
  onSave,
}: RenameThreadDialogProps) {
  const gt = useGT();

  return (
    <RenameDialog
      open={open}
      title={gt("Rename chat")}
      description={gt("Keep it short and recognizable.")}
      initialValue={currentTitle}
      onOpenChange={onOpenChange}
      onSave={onSave}
    />
  );
}
