import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog.js";
import {
  TID_WORKSPACE_FILE_CONFLICT_CANCEL,
  TID_WORKSPACE_FILE_CONFLICT_DIALOG,
  TID_WORKSPACE_FILE_CONFLICT_RELOAD,
  TID_WORKSPACE_FILE_CONFLICT_SAVE_AS,
  TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER,
  TID_WORKSPACE_FILE_EXTERNAL_CHANGE_KEEP,
  TID_WORKSPACE_FILE_EXTERNAL_CHANGE_RELOAD,
  TID_WORKSPACE_FILE_READONLY_NOTICE,
} from "@raspberrycode/shared/test-ids";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import type { WorkspaceFileEditorReadOnlyReason } from "./contract.js";

export function WorkspaceFileConflictDialog({
  open,
  onReload,
  onSaveAs,
  onCancel,
}: {
  open: boolean;
  onReload(): void;
  onSaveAs(): void;
  onCancel(): void;
}) {
  const { intl } = useRaspberryCodeIntl();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
        }
      }}
    >
      <DialogContent data-testid={TID_WORKSPACE_FILE_CONFLICT_DIALOG} className="sm:max-w-md">
        <DialogTitle>
          {intl.formatMessage({ id: "workspaceFileEditor.conflict.title" })}
        </DialogTitle>
        <DialogDescription>
          {intl.formatMessage({ id: "workspaceFileEditor.conflict.description" })}
        </DialogDescription>
        <DialogFooter>
          <Button
            variant="secondary"
            data-testid={TID_WORKSPACE_FILE_CONFLICT_CANCEL}
            onClick={onCancel}
          >
            {intl.formatMessage({ id: "common.cancel" })}
          </Button>
          <Button
            variant="secondary"
            data-testid={TID_WORKSPACE_FILE_CONFLICT_SAVE_AS}
            onClick={onSaveAs}
          >
            {intl.formatMessage({ id: "workspaceFileEditor.conflict.saveAs" })}
          </Button>
          <Button data-testid={TID_WORKSPACE_FILE_CONFLICT_RELOAD} onClick={onReload}>
            {intl.formatMessage({ id: "workspaceFileEditor.conflict.reload" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WorkspaceFileExternalChangeBanner({
  onReload,
  onKeep,
}: {
  onReload(): void;
  onKeep(): void;
}) {
  const { intl } = useRaspberryCodeIntl();
  return (
    <div
      data-testid={TID_WORKSPACE_FILE_EXTERNAL_CHANGE_BANNER}
      className="flex shrink-0 items-center gap-2 border-b border-border bg-warning/10 px-3 py-2 text-ui-base text-foreground"
    >
      <span className="min-w-0 flex-1">
        {intl.formatMessage({ id: "workspaceFileEditor.externalChange.message" })}
      </span>
      <Button
        size="sm"
        variant="secondary"
        data-testid={TID_WORKSPACE_FILE_EXTERNAL_CHANGE_KEEP}
        onClick={onKeep}
      >
        {intl.formatMessage({ id: "workspaceFileEditor.externalChange.keep" })}
      </Button>
      <Button size="sm" data-testid={TID_WORKSPACE_FILE_EXTERNAL_CHANGE_RELOAD} onClick={onReload}>
        {intl.formatMessage({ id: "workspaceFileEditor.externalChange.reload" })}
      </Button>
    </div>
  );
}

export function WorkspaceFileReadOnlyNotice({
  reason,
}: {
  reason?: WorkspaceFileEditorReadOnlyReason;
}) {
  const { intl } = useRaspberryCodeIntl();
  const messageId = reason
    ? `workspaceFileEditor.readOnly.${reason}`
    : "workspaceFileEditor.readOnly.default";
  return (
    <div
      data-testid={TID_WORKSPACE_FILE_READONLY_NOTICE}
      className="p-3 text-ui-base text-foreground-subtle"
    >
      {intl.formatMessage({ id: messageId })}
    </div>
  );
}
