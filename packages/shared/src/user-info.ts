/** 用户展示信息；登录体系移除后仅保留类型供 UI 兼容空用户态。 */
export interface UserInfo {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
}
