import type { CodeViewerSource } from "@/lib/codeViewer.js";
import {
  inferImageMediaType,
  inferMediaPreview,
  isPdfPreviewPath,
  isPptxPreviewPath,
} from "@/lib/codeViewer.js";
import { getOfficeFilePreviewKind } from "@/lib/officeFilePreview.js";

/**
 * 只有带磁盘路径的普通文件 source 可以进入编辑态。
 * Office/PDF/PPTX/图片/音视频和内存 text source 保持只读。
 */
export function isEditableFileSource(source: CodeViewerSource | null): boolean {
  if (!source || source.type !== "file" || !source.path) {
    return false;
  }
  if (isPdfPreviewPath(source.path) || isPptxPreviewPath(source.path)) {
    return false;
  }
  if (getOfficeFilePreviewKind(source.path)) {
    return false;
  }
  if (inferImageMediaType(source.path) || inferMediaPreview(source.path)) {
    return false;
  }
  return true;
}
