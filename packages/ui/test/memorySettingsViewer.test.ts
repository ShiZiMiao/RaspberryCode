// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectMemoryWorkspaceSummary } from "@raspberrycode/services";
import {
  TID_SETTINGS_MEMORY_COUNT,
  TID_SETTINGS_MEMORY_FILE,
  TID_SETTINGS_MEMORY_SEARCH_INPUT,
  testId,
} from "@raspberrycode/shared/test-ids";

vi.mock("@/i18n/IntlProvider.js", () => ({
  useRaspberryCodeIntl: () => ({
    locale: "zh-CN",
    intl: {
      formatMessage: ({ id }: { id: string }, values?: Record<string, string | number>) =>
        values
          ? `${id}:${Object.entries(values)
              .map(([key, value]) => `${key}=${value}`)
              .join(",")}`
          : id,
    },
  }),
}));

vi.mock("@/ControlHintTooltip.js", () => ({
  ControlHintTooltip: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/WorkspaceEditorButtonGroup.js", () => ({
  WorkspaceEditorButtonGroup: ({ workspaceAbsPath }: { workspaceAbsPath: string }) =>
    createElement("button", {
      "data-testid": `memory-editor-${workspaceAbsPath}`,
      type: "button",
    }),
}));

vi.mock("@/settings/PluginScopeMenu.js", () => ({
  PluginScopeMenu: ({
    onScopeKeyChange,
    selectedScopeKey,
    triggerTestId,
    workspaceOptions,
  }: {
    onScopeKeyChange: (key: string) => void;
    selectedScopeKey: string;
    triggerTestId: string;
    workspaceOptions: Array<{ key: string; label: string }>;
  }) =>
    createElement(
      "div",
      null,
      createElement(
        "button",
        { "data-testid": triggerTestId, type: "button" },
        workspaceOptions.find((option) => option.key === selectedScopeKey)?.label,
      ),
      ...workspaceOptions.map((option) =>
        createElement(
          "button",
          {
            key: option.key,
            role: "menuitemradio",
            type: "button",
            onClick: () => onScopeKeyChange(option.key),
          },
          option.label,
        ),
      ),
    ),
}));

import { MemorySettingsViewer } from "@/settings/MemorySettingsViewer.js";

const globalWorkspace: ProjectMemoryWorkspaceSummary = {
  id: "global",
  label: "Global",
  updatedAt: 20,
  files: [
    {
      name: "MEMORY.md",
      path: "/global/MEMORY.md",
      kind: "index",
      size: 12,
      updatedAt: 20,
    },
    {
      name: "user-backend.md",
      path: "/global/user-backend.md",
      kind: "item",
      size: 10,
      updatedAt: 10,
    },
  ],
};

function renderViewer(input: {
  isGlobalScope?: boolean;
  workspaces?: ProjectMemoryWorkspaceSummary[];
  selectedWorkspace?: ProjectMemoryWorkspaceSummary | null;
  catalogState?: "idle" | "loading" | "ready" | "error";
  catalogError?: string | null;
  onDeleteFile?: (fileName: string) => Promise<void>;
  onVerifyFile?: (fileName: string) => Promise<void>;
  onClearAll?: () => Promise<void>;
}) {
  const onRefresh = vi.fn(async () => {});
  const onScopeKeyChange = vi.fn();
  render(
    createElement(MemorySettingsViewer, {
      catalogError: input.catalogError ?? null,
      catalogState: input.catalogState ?? "ready",
      isGlobalScope: input.isGlobalScope ?? false,
      selectedWorkspace:
        input.selectedWorkspace === null ? undefined : (input.selectedWorkspace ?? globalWorkspace),
      workspaces: input.workspaces ?? [globalWorkspace],
      onRefresh,
      onDeleteFile: input.onDeleteFile,
      onVerifyFile: input.onVerifyFile,
      onClearAll: input.onClearAll,
      onScopeKeyChange,
    }),
  );
  return { onRefresh, onScopeKeyChange };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("MemorySettingsViewer global scope", () => {
  it("shows verify, delete, and clear-all actions for global item files", async () => {
    const onDeleteFile = vi.fn(async () => {});
    const onVerifyFile = vi.fn(async () => {});
    const onClearAll = vi.fn(async () => {});
    renderViewer({
      isGlobalScope: true,
      onDeleteFile,
      onVerifyFile,
      onClearAll,
    });

    expect(screen.getByText("settings.memory.viewer.clearAll")).toBeTruthy();
    expect(screen.getByText("settings.memory.viewer.verify")).toBeTruthy();
    expect(screen.getByText("settings.memory.viewer.delete")).toBeTruthy();

    fireEvent.click(screen.getByText("settings.memory.viewer.verify"));
    fireEvent.click(screen.getByText("settings.memory.viewer.delete"));
    fireEvent.click(screen.getByText("settings.memory.viewer.clearAll"));

    expect(onVerifyFile).toHaveBeenCalledWith("user-backend.md");
    expect(onDeleteFile).toHaveBeenCalledWith("user-backend.md");
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });

  it("hides global-only actions outside the global scope", () => {
    renderViewer({ isGlobalScope: false });

    expect(screen.queryByText("settings.memory.viewer.clearAll")).toBeNull();
    expect(screen.queryByText("settings.memory.viewer.verify")).toBeNull();
    expect(screen.queryByText("settings.memory.viewer.delete")).toBeNull();
  });

  it("filters files by name and shows the search empty state", () => {
    renderViewer({ isGlobalScope: true });

    const search = screen.getByTestId(TID_SETTINGS_MEMORY_SEARCH_INPUT);
    fireEvent.change(search, { target: { value: "missing" } });

    expect(screen.getByText("settings.memory.viewer.searchEmpty")).toBeTruthy();
    expect(screen.queryByTestId(testId(TID_SETTINGS_MEMORY_FILE, "user-backend.md"))).toBeNull();
  });

  it("renders the file count and error/loading/empty states", () => {
    renderViewer({ isGlobalScope: true });
    expect(screen.getByTestId(TID_SETTINGS_MEMORY_COUNT).textContent).toContain("count=2");
    cleanup();

    renderViewer({ catalogError: "catalog failed" });
    expect(screen.getByText("catalog failed")).toBeTruthy();
    cleanup();

    renderViewer({ catalogState: "loading", workspaces: [] });
    expect(screen.getByText("settings.memory.viewer.loading")).toBeTruthy();
    cleanup();

    renderViewer({ selectedWorkspace: null, workspaces: [] });
    expect(screen.getByText("settings.memory.viewer.empty")).toBeTruthy();
  });
});
