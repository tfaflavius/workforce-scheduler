import { createApi } from '@reduxjs/toolkit/query/react';
import { createAuthBaseQuery } from './baseQuery';

export type NotificationType =
  | 'SCHEDULE_CREATED'
  | 'SCHEDULE_UPDATED'
  | 'SCHEDULE_APPROVED'
  | 'SCHEDULE_REJECTED'
  | 'SHIFT_REMINDER'
  | 'SHIFT_SWAP_REQUEST'
  | 'SHIFT_SWAP_RESPONSE'
  | 'SHIFT_SWAP_ACCEPTED'
  | 'SHIFT_SWAP_APPROVED'
  | 'SHIFT_SWAP_REJECTED'
  | 'EMPLOYEE_ABSENT'
  | 'GENERAL'
  | 'LEAVE_REQUEST_CREATED'
  | 'LEAVE_REQUEST_APPROVED'
  | 'LEAVE_REQUEST_REJECTED'
  | 'LEAVE_OVERLAP_WARNING'
  | 'PARKING_ISSUE_ASSIGNED'
  | 'PARKING_ISSUE_RESOLVED'
  | 'PARKING_DAMAGE_ASSIGNED'
  | 'PARKING_DAMAGE_RESOLVED'
  | 'HANDICAP_REQUEST_ASSIGNED'
  | 'HANDICAP_REQUEST_RESOLVED'
  | 'DOMICILIU_REQUEST_ASSIGNED'
  | 'DOMICILIU_REQUEST_RESOLVED'
  | 'DOMICILIU_REQUEST_DEADLINE_APPROACHING'
  | 'LEGITIMATION_ASSIGNED'
  | 'LEGITIMATION_RESOLVED'
  | 'CONTROL_SESIZARE_ASSIGNED'
  | 'CONTROL_SESIZARE_RESOLVED'
  | 'PV_SESSION_ASSIGNED'
  | 'PV_SESSION_UPDATED'
  | 'PV_SIGNING_ASSIGNED'
  | 'PV_SIGNING_UPDATED'
  | 'EDIT_REQUEST_CREATED'
  | 'EDIT_REQUEST_APPROVED'
  | 'EDIT_REQUEST_REJECTED'
  | 'DAILY_REPORT_SUBMITTED'
  | 'DAILY_REPORT_COMMENTED'
  | 'DAILY_REPORT_MISSING'
  | 'TIME_ENTRY_MISMATCH'
  | 'GPS_STATUS_ALERT'
  | 'DAILY_DIGEST'
  | 'HOLIDAY_CHAT_MESSAGE'
  | 'CHAT_MESSAGE'
  | 'DOMICILIU_SIGN_PLACEMENT'
  | 'ACCOUNT_UPDATED'
  | 'TEAM_ACTIVITY'
  | 'DAILY_SUMMARY'
  | 'SCHEDULE_TIME_REQUEST'
  | 'SCHEDULE_TIME_REQUEST_APPROVED'
  | 'SCHEDULE_TIME_REQUEST_REJECTED';

export interface NotificationData {
  periodId?: string;
  conversationId?: string;
  groupKey?: string;
  fullMessage?: boolean;
  scheduleId?: string;
  shiftSwapId?: string;
  leaveRequestId?: string;
  parkingIssueId?: string;
  parkingDamageId?: string;
  cashCollectionId?: string;
  editRequestId?: string;
  entityType?: 'PARKING_ISSUE' | 'PARKING_DAMAGE' | 'CASH_COLLECTION';
  [key: string]: any;
}

export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  data?: NotificationData;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface PushSubscriptionStatus {
  subscribed: boolean;
}

export interface VapidKeyResponse {
  publicKey: string;
}

export const notificationsApi = createApi({
  reducerPath: 'notificationsApi',
  // Date proaspete: reincarcare la revenirea in aplicatie / reconectare si la intrarea pe
  // o pagina daca datele au peste 30s; pastrate in memorie 5 min ca paginile sa apara imediat.
  refetchOnFocus: true,
  refetchOnReconnect: true,
  refetchOnMountOrArgChange: 30,
  keepUnusedDataFor: 300,
  baseQuery: createAuthBaseQuery(),
  tagTypes: ['Notification', 'UnreadCount', 'PushStatus'],
  endpoints: (builder) => ({
    // Livrare notificari (admin / manager)
    getPushOverview: builder.query<PushOverview, void>({
      query: () => '/notifications/admin/push-status',
    }),
    getDeliveryLog: builder.query<
      DeliveryLog,
      { days?: number; userId?: string; type?: string; search?: string }
    >({
      query: (params) => ({ url: '/notifications/admin/delivery', params }),
    }),
    // Queries
    getNotifications: builder.query<Notification[], { unreadOnly?: boolean; limit?: number } | void>({
      query: (params) => ({
        url: '/notifications',
        params: params ? {
          unreadOnly: params.unreadOnly,
          limit: params.limit,
        } : undefined,
      }),
      providesTags: (result) =>
        result
          ? [
              ...result.map(({ id }) => ({ type: 'Notification' as const, id })),
              { type: 'Notification', id: 'LIST' },
            ]
          : [{ type: 'Notification', id: 'LIST' }],
    }),

    getUnreadCount: builder.query<number, void>({
      query: () => '/notifications/unread-count',
      providesTags: ['UnreadCount'],
    }),

    getNotificationById: builder.query<Notification, string>({
      query: (id) => `/notifications/${id}`,
      providesTags: (_result, _error, id) => [{ type: 'Notification', id }],
    }),

    // Mutations
    markAsRead: builder.mutation<Notification, string>({
      query: (id) => ({
        url: `/notifications/${id}/read`,
        method: 'PATCH',
      }),
      invalidatesTags: (_result, _error, id) => [
        { type: 'Notification', id },
        { type: 'Notification', id: 'LIST' },
        'UnreadCount',
      ],
    }),

    broadcastNotification: builder.mutation<{ sent: number }, { title: string; message: string; url?: string; sendEmail?: boolean }>({
      query: (body) => ({ url: '/notifications/broadcast', method: 'POST', body }),
      invalidatesTags: [{ type: 'Notification', id: 'LIST' }, 'UnreadCount'],
    }),

    markAllAsRead: builder.mutation<void, void>({
      query: () => ({
        url: '/notifications/mark-all-read',
        method: 'POST',
      }),
      invalidatesTags: [{ type: 'Notification', id: 'LIST' }, 'UnreadCount'],
    }),

    deleteNotification: builder.mutation<void, string>({
      query: (id) => ({
        url: `/notifications/${id}`,
        method: 'DELETE',
      }),
      invalidatesTags: [{ type: 'Notification', id: 'LIST' }, 'UnreadCount'],
    }),

    deleteAllRead: builder.mutation<void, void>({
      query: () => ({
        url: '/notifications/read/all',
        method: 'DELETE',
      }),
      invalidatesTags: [{ type: 'Notification', id: 'LIST' }],
    }),

    // Push Notification Endpoints
    getVapidPublicKey: builder.query<VapidKeyResponse, void>({
      query: () => '/notifications/push/vapid-public-key',
      keepUnusedDataFor: 3600, // 1 hour — VAPID key never changes
    }),

    getPushStatus: builder.query<PushSubscriptionStatus, void>({
      query: () => '/notifications/push/status',
      providesTags: ['PushStatus'],
    }),

    subscribeToPush: builder.mutation<void, PushSubscriptionJSON>({
      query: (subscription) => ({
        url: '/notifications/push/subscribe',
        method: 'POST',
        body: subscription,
      }),
      invalidatesTags: ['PushStatus'],
    }),

    unsubscribeFromPush: builder.mutation<void, string>({
      query: (endpoint) => ({
        url: '/notifications/push/unsubscribe',
        method: 'POST',
        body: { endpoint },
      }),
      invalidatesTags: ['PushStatus'],
    }),

    testPushNotification: builder.mutation<{ success: boolean; message: string }, void>({
      query: () => ({
        url: '/notifications/push/test',
        method: 'POST',
      }),
    }),

    clearAllPushSubscriptions: builder.mutation<{ success: boolean; message: string }, void>({
      query: () => ({
        url: '/notifications/push/clear-all',
        method: 'DELETE',
      }),
      invalidatesTags: ['PushStatus'],
    }),
  }),
});

export interface PushOverviewUser {
  id: string;
  name: string;
  role: string;
  department: string | null;
  devices: number;
  lastSubscribedAt: string | null;
  lastDeliveredAt: string | null;
  lastError: string | null;
}
export interface PushOverview {
  total: number;
  withPush: number;
  users: PushOverviewUser[];
}
export type PushDeliveryStatus = 'SENT' | 'NO_DEVICE' | 'FAILED' | 'DISABLED' | 'OFF' | 'SKIPPED' | null;
export interface DeliveryRow {
  id: string;
  userId: string;
  userName: string;
  department: string | null;
  type: string;
  title: string;
  message: string;
  createdAt: string;
  pushStatus: PushDeliveryStatus;
  pushAt: string | null;
  isRead: boolean;
  readAt: string | null;
}
export interface DeliveryLog {
  summary: { total: number; pushed: number; noDevice: number; read: number };
  rows: DeliveryRow[];
}

export const {
  useGetPushOverviewQuery,
  useGetDeliveryLogQuery,
  useGetNotificationsQuery,
  useGetUnreadCountQuery,
  useGetNotificationByIdQuery,
  useMarkAsReadMutation,
  useMarkAllAsReadMutation,
  useBroadcastNotificationMutation,
  useDeleteNotificationMutation,
  useDeleteAllReadMutation,
  // Push hooks
  useGetVapidPublicKeyQuery,
  useGetPushStatusQuery,
  useSubscribeToPushMutation,
  useUnsubscribeFromPushMutation,
  useTestPushNotificationMutation,
  useClearAllPushSubscriptionsMutation,
} = notificationsApi;
