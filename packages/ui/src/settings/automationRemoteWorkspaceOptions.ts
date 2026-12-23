import {
  buildRemoteHostWorkspaceIdentity,
  remoteHostIdFromWorkspaceIdentity,
  type RemoteTarget,
} from "@raspberrycode/shared";
import {
  resolveAutomationWorkspaceSelectionKey,
  type AutomationWorkspaceOption,
} from "@/settings/automationWorkspaceOptions.js";

export interface RemoteAutomationProjectCandidate {
  id: string;
  hostId: string;
  name: string;
  deleted?: boolean;
  roots: ReadonlyArray<{ isPrimary?: boolean; rootPath: string }>;
  /** 目录可用性；false 表示当前离线，不进入新建候选。 */
  online?: boolean;
}

/**
 * 远程 workspace tab 的新建候选：只包含当前远程 Host 上可用的远程项目（含当前远程 workspace），
 * 不混入本地项目，避免把本地路径写进远端 tasks-index。
 */
export function resolveRemoteAutomationWorkspaceOptions(input: {
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  remoteTarget?: RemoteTarget;
  projects: readonly RemoteAutomationProjectCandidate[];
}): AutomationWorkspaceOption[] {
  if (!input.workspacePath) return [];
  const hostId = input.workspaceIdentity
    ? remoteHostIdFromWorkspaceIdentity(input.workspaceIdentity)
    : null;
  const options: AutomationWorkspaceOption[] = [];
  const seen = new Set<string>();
  const add = (option: AutomationWorkspaceOption) => {
    const key = resolveAutomationWorkspaceSelectionKey(option);
    if (seen.has(key)) return;
    seen.add(key);
    options.push(option);
  };
  const currentProject = input.projects.find((project) => {
    if (project.deleted || project.hostId === "local") return false;
    const root = project.roots.find((candidate) => candidate.isPrimary)?.rootPath;
    if (!root) return false;
    return (
      buildRemoteHostWorkspaceIdentity(project.hostId, root) === input.workspaceIdentity ||
      (project.hostId === hostId && root === input.workspacePath)
    );
  });
  add({
    workspacePath: input.workspacePath,
    workspaceIdentity: input.workspaceIdentity,
    projectId: currentProject?.id,
    hostId: currentProject?.hostId,
    remoteSessionId: input.remoteSessionId,
    remoteTarget: input.remoteTarget,
    label:
      currentProject?.name ??
      input.workspacePath.replace(/\\/g, "/").split("/").filter(Boolean).pop() ??
      input.workspacePath,
  });
  for (const project of input.projects) {
    if (project.deleted || project.hostId === "local") continue;
    if (hostId && project.hostId !== hostId) continue;
    if (project.online === false) continue;
    const root = project.roots.find((candidate) => candidate.isPrimary)?.rootPath;
    if (!root) continue;
    add({
      workspacePath: root,
      workspaceIdentity: buildRemoteHostWorkspaceIdentity(project.hostId, root),
      projectId: project.id,
      hostId: project.hostId,
      label: project.name,
    });
  }
  return options;
}
