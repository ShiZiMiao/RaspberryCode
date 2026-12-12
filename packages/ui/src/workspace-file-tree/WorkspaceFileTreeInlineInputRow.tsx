import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { TID_WORKSPACE_FILE_TREE_INLINE_INPUT } from "@raspberrycode/shared/test-ids";
import { cn } from "@/components/lib/utils.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { FileDisplayIcon, resolveFileDisplayDescriptor } from "@/lib/fileDisplay.js";
import type { WorkspaceFileTreeRow } from "@/workspace-file-tree/model.js";

/**
 * 文件树行内名称输入：新建文件/文件夹与重命名共用。
 * 扩展名固定展示且不可编辑；中文输入法组合态下的 Enter 只确认候选词。
 */
export function WorkspaceFileTreeInlineInputRow({
  layout = "absolute",
  row,
  style,
  error,
  pending,
  onSubmit,
  onCancel,
}: {
  layout?: "absolute" | "static";
  row: WorkspaceFileTreeRow;
  style: CSSProperties;
  error: string | null;
  pending: boolean;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const edit = row.inlineInput;
  const { intl } = useRaspberryCodeIntl();
  const [value, setValue] = useState(edit?.initialName ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const submittedRef = useRef(false);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    input.focus();
    input.select();
  }, []);

  useEffect(() => {
    // 不能用 onBlur 取消：Radix 菜单关闭后会把焦点还给触发元素，
    // 行内输入刚挂载就会被抢走焦点并误判成用户放弃。这里只响应输入框外的真实指针操作。
    const handlePointerDown = (event: PointerEvent) => {
      if (submittedRef.current || pendingRef.current) {
        return;
      }
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) {
        return;
      }
      onCancel();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [onCancel]);

  if (!edit) {
    return null;
  }

  const isDirectory = edit.kind === "create-directory" || edit.isDirectory === true;
  const fileIconSrc = isDirectory ? null : resolveFileDisplayDescriptor(row.path).fileIconSrc;
  const inputLabel = intl.formatMessage({
    id:
      edit.kind === "rename"
        ? "workspaceFileTree.rename"
        : edit.kind === "create-directory"
          ? "workspaceFileTree.newFolder"
          : "workspaceFileTree.newFile",
  });
  const rowStyle = {
    ...style,
    "--workspace-file-tree-depth": row.depth,
  } as CSSProperties;

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      submittedRef.current = true;
      onSubmit(value);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn(layout === "absolute" ? "absolute left-0 top-0 w-full px-1" : "w-full")}
      style={rowStyle}
    >
      <div
        className={cn(
          "flex h-7 w-full min-w-0 items-center gap-1.5 rounded-lg border py-1 pr-2 text-left text-ui-base text-foreground",
          "pl-[calc(var(--workspace-file-tree-depth)*0.75rem+0.5rem)]",
          error ? "border-warning" : "border-input-border-focused",
        )}
        title={error ?? undefined}
      >
        {isDirectory ? (
          <span className="flex size-4 shrink-0 items-center justify-center">
            <FileDisplayIcon
              src={resolveFileDisplayDescriptor(row.path, { kind: "directory" }).fileIconSrc}
              className="size-4"
            />
          </span>
        ) : fileIconSrc ? (
          <FileDisplayIcon src={fileIconSrc} className="size-4 shrink-0" />
        ) : null}
        <input
          ref={inputRef}
          value={value}
          disabled={pending}
          data-testid={TID_WORKSPACE_FILE_TREE_INLINE_INPUT}
          aria-invalid={error ? true : undefined}
          aria-label={inputLabel}
          className="min-w-0 flex-1 bg-transparent text-ui-base text-foreground outline-none disabled:opacity-60"
          onChange={(event) => {
            submittedRef.current = false;
            setValue(event.currentTarget.value);
          }}
          onKeyDown={handleKeyDown}
        />
        {edit.extension ? (
          <span className="shrink-0 text-ui-base text-foreground-subtle">{edit.extension}</span>
        ) : null}
      </div>
    </div>
  );
}
