import type { WorkspaceNotice } from './workspaceApi';

export interface NotificationEnableResult {
  permissionGranted: boolean;
  localEnabled: boolean;
  remotePushRegistered: boolean;
  reason?: string;
}

export async function enableNativeNotifications(_base: string, _userId?: string): Promise<NotificationEnableResult> {
  return {
    permissionGranted: false,
    localEnabled: false,
    remotePushRegistered: false,
    reason: 'web_unsupported',
  };
}

export async function showNewNativeNotices(_namespace: string, _notices: WorkspaceNotice[]) {}

export function subscribeNotificationNavigation(_onOpen: (data: { taskId?: string; workOrderId?: string }) => void) {
  return () => {};
}
