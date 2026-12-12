import { createRoot } from "react-dom/client";
import type { IPlatformService, Locale } from "@raspberrycode/shared";
import { RaspberryCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { PlatformProvider } from "@/hooks/usePlatform.js";
import { PreviewPaneEditorContent } from "@/workspace-file-editor/index.js";
import type {
  WorkspaceFileEditorFilePort,
  WorkspaceFileEditorWatcherPort,
} from "@/workspace-file-editor/contract.js";
import "@/styles.css";

// 浏览器验收夹具：用内存文件端口渲染真实编辑器，覆盖只读原因、冲突弹窗、
// 外部修改横幅和 Markdown 模式条；不连接 Host，也不写真实磁盘。
const params = new URLSearchParams(location.search);
const locale = (params.get("locale") ?? "zh-CN") as Locale;
const mode = params.get("mode") ?? "editable";
const sourcePath = mode === "markdown" ? "/repo/note.md" : "/repo/note.txt";
localStorage.setItem("raspberrycode-locale-preference", locale);
document.documentElement.className =
  params.get("theme") === "light" ? "theme-light" : "theme-dark dark";

type WatcherListener = (event: { dirPath: string; changedPath?: string }) => void;
const watcherListeners = new Set<WatcherListener>();
const fixture = {
  readCalls: 0,
  writeCalls: [] as { path: string; content: string }[],
  saveFileCalls: [] as { suggestedName: string; content: string }[],
  emitExternalChange() {
    for (const listener of watcherListeners) {
      listener({ dirPath: "/repo", changedPath: sourcePath });
    }
  },
};
(window as unknown as { __fixture: typeof fixture }).__fixture = fixture;

const fileService: WorkspaceFileEditorFilePort = {
  async getWriteCapabilities() {
    if (mode === "remote-unsupported") {
      return null as never;
    }
    if (mode === "mobile") {
      return {
        writeTextFile: false,
        createFile: false,
        createDirectory: false,
        renamePath: false,
        deletePath: false,
        writeFileBytes: false,
      };
    }
    return {
      writeTextFile: true,
      createFile: true,
      createDirectory: true,
      renamePath: true,
      deletePath: true,
      writeFileBytes: true,
    };
  },
  async readTextFileFull() {
    fixture.readCalls += 1;
    if (mode === "too-large") {
      throw new Error(`File is too large to edit: ${sourcePath}`);
    }
    if (mode === "binary") {
      return {
        path: sourcePath,
        content: "",
        offset: 0,
        bytesRead: 4,
        totalBytes: 4,
        truncated: false,
        isBinary: true,
        revision: { sizeBytes: 4 },
      };
    }
    return {
      path: sourcePath,
      content: "hello\n",
      offset: 0,
      bytesRead: 6,
      totalBytes: 6,
      truncated: false,
      isBinary: false,
      revision: { sizeBytes: 6 },
    };
  },
  async writeTextFile({ path, content }) {
    fixture.writeCalls.push({ path, content });
    if (mode === "conflict") {
      return { path, revision: { sizeBytes: 6 }, written: false, conflict: true };
    }
    return { path, revision: { sizeBytes: content.length }, written: true };
  },
};

const watcherService: WorkspaceFileEditorWatcherPort = {
  async watch() {
    return { id: "fixture-watcher" };
  },
  async unwatch() {},
  onDynamicChange() {
    return (listener) => {
      watcherListeners.add(listener);
      return { dispose: () => watcherListeners.delete(listener) };
    };
  },
};

const platform = {
  canOpenLocalFiles: true,
  saveFile: async ({ data, suggestedName }: { data: ArrayBuffer; suggestedName: string }) => {
    fixture.saveFileCalls.push({
      suggestedName,
      content: new TextDecoder().decode(data),
    });
    return { success: true, canceled: false };
  },
} as unknown as IPlatformService;

function Fixture() {
  return (
    <RaspberryCodeIntlProvider initialLocale={locale}>
      <PlatformProvider platform={platform}>
        <div className="h-[640px] w-[760px] bg-background text-foreground">
          <PreviewPaneEditorContent
            tabId="fixture-tab"
            source={{
              path: sourcePath,
              title: sourcePath.split("/").pop() ?? "note.txt",
              workspacePath: "/repo",
            }}
            fileService={fileService}
            fileWatcherService={watcherService}
          />
        </div>
      </PlatformProvider>
    </RaspberryCodeIntlProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
