import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { workspaceRequest } from './workspaceApi';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { WorkspaceNotice } from './workspaceApi';

export interface NotificationEnableResult {
  permissionGranted: boolean;
  localEnabled: boolean;
  remotePushRegistered: boolean;
  reason?: string;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export async function enableNativeNotifications(base: string, userId?: string): Promise<NotificationEnableResult> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('inspection', {
      name: 'Inspection and repair',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    return {
      permissionGranted: false,
      localEnabled: false,
      remotePushRegistered: false,
      reason: 'permission_denied',
    };
  }
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) {
    return {
      permissionGranted: true,
      localEnabled: true,
      remotePushRegistered: false,
      reason: 'missing_project_id',
    };
  }
  try {
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    const response = await workspaceRequest<{ enabled: boolean }>(base, '/notifications/devices', {
      method: 'POST',
      body: JSON.stringify({ token: token.data }),
    });
    if (response.enabled && userId) {
      await AsyncStorage.setItem('@inspectai:push-active:' + base + ':' + userId, 'yes');
    }
    return {
      permissionGranted: true,
      localEnabled: true,
      remotePushRegistered: Boolean(response.enabled),
      ...(response.enabled ? {} : { reason: 'backend_push_disabled' }),
    };
  } catch (error) {
    return {
      permissionGranted: true,
      localEnabled: true,
      remotePushRegistered: false,
      reason: error instanceof Error ? error.message : 'push_registration_failed',
    };
  }
}

export async function showNewNativeNotices(namespace: string, notices: WorkspaceNotice[]) {
  const pushMarker = namespace.replace('@inspectai:workspace:', '@inspectai:push-active:');
  if (await AsyncStorage.getItem(pushMarker)) return;
  const permit = await Notifications.getPermissionsAsync();
  if (!permit.granted) return;
  const key = '@inspectai:notice-seen:' + namespace;
  const stored = await AsyncStorage.getItem(key);
  const seen = new Set<string>(stored ? JSON.parse(stored) : notices.map((n) => n.id));
  for (const notice of notices.slice().reverse()) {
    if (notice.readAt || seen.has(notice.id)) continue;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: notice.title,
        body: 'Open InspectAI to view the update.',
        data: { taskId: notice.taskId, workOrderId: notice.workOrderId },
      },
      trigger: null,
    });
    seen.add(notice.id);
  }
  await AsyncStorage.setItem(key, JSON.stringify([...seen].slice(-300)));
}

export function subscribeNotificationNavigation(onOpen: (data: { taskId?: string; workOrderId?: string }) => void) {
  let active = true;
  let lastHandledId: string | null = null;
  const dispatch = (response: Notifications.NotificationResponse | null) => {
    if (!active || !response) return;
    const responseId = response.notification.request.identifier;
    if (responseId && responseId === lastHandledId) return;
    lastHandledId = responseId || null;
    const value = response.notification.request.content.data;
    onOpen({
      taskId: typeof value.taskId === 'string' ? value.taskId : undefined,
      workOrderId: typeof value.workOrderId === 'string' ? value.workOrderId : undefined,
    });
  };
  void Notifications.getLastNotificationResponseAsync().then(dispatch).catch(() => {});
  const subscription = Notifications.addNotificationResponseReceivedListener(dispatch);
  return () => {
    active = false;
    subscription.remove();
  };
}
