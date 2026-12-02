interface RootStartupGateState {
  isResolvingStartupAuthState: boolean;
  isResolvingProviderStartupState: boolean;
  isRestoring: boolean;
  isBootstrappingInitialWorkspace: boolean;
}

/**
 * 启动 logo 显示边长（px）。
 * HTML 启动壳（desktop renderer index.html）与 React 启动页共用同一常量：
 * 前者在 React 挂载前渲染，无法 import TS，由 Vite 构建期注入；后者直接 import。
 */
export const STARTUP_LOGO_SIZE_PX = 128;

interface RootStartupLoadingVisibilityState extends RootStartupGateState {
  isDesktop: boolean | undefined;
}

interface FallbackWorkspaceCreateState {
  isMounted: boolean;
  activeWorkspacePath: string | null;
}

interface ProviderStartupSyncState {
  providerFamilyDomainMigrationComplete: boolean;
  modelSelectionViewHydrated: boolean;
}

interface ProviderStartupResolutionState {
  providerStartupSyncPending: boolean;
}

export function shouldBlockRootRender(state: RootStartupGateState): boolean {
  return (
    state.isResolvingStartupAuthState ||
    state.isResolvingProviderStartupState ||
    state.isRestoring ||
    state.isBootstrappingInitialWorkspace
  );
}

export function shouldShowRootStartupLoading(
  state: RootStartupLoadingVisibilityState,
): boolean {
  // 登录入口已整体移除（specs/no-login-startup.md）：启动 loading 只反映
  // 与登录无关的就绪等待（provider 快照、workspace 恢复、初始 workspace 注入）。
  return Boolean(state.isDesktop) && shouldBlockRootRender(state);
}

export function shouldResolveProviderStartupState(
  state: ProviderStartupResolutionState,
): boolean {
  return state.providerStartupSyncPending;
}

export function shouldOpenFallbackWorkspaceAfterCreate(
  state: FallbackWorkspaceCreateState,
): boolean {
  return state.isMounted && !state.activeWorkspacePath;
}

export function isProviderStartupSyncPending(
  state: ProviderStartupSyncState,
): boolean {
  return (
    !state.providerFamilyDomainMigrationComplete ||
    !state.modelSelectionViewHydrated
  );
}
