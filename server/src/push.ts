import webpush from 'web-push';
import type { Database } from './db.js';
import type { AppConfig } from './config.js';
import { logger } from './logger.js';

export interface PushService {
  isConfigured: boolean;
  publicKey: string | null;
  notifyWicket(matchId: string, title: string, body: string): Promise<void>;
}

export function createPushService(db: Database, config: AppConfig): PushService {
  const isConfigured = Boolean(config.vapidPublicKey && config.vapidPrivateKey);

  if (isConfigured && config.vapidPublicKey && config.vapidPrivateKey) {
    webpush.setVapidDetails(
      config.vapidSubject,
      config.vapidPublicKey,
      config.vapidPrivateKey
    );
    logger.info('Web Push VAPID configured');
  }

  return {
    isConfigured,
    publicKey: config.vapidPublicKey || null,
    async notifyWicket(matchId: string, title: string, body: string) {
      if (!isConfigured) return;
      try {
        const subs = await db.query<{
          id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
        }>('SELECT id, endpoint, p256dh, auth FROM push_subscriptions');

        const payload = JSON.stringify({ title, body, matchId, tag: `wicket-${matchId}` });

        await Promise.allSettled(
          subs.rows.map(async (sub) => {
            try {
              await webpush.sendNotification(
                {
                  endpoint: sub.endpoint,
                  keys: { p256dh: sub.p256dh, auth: sub.auth },
                },
                payload
              );
            } catch (err: unknown) {
              const status = (err as { statusCode?: number })?.statusCode;
              if (status === 404 || status === 410) {
                await db.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
              }
            }
          })
        );
      } catch (err) {
        logger.warn('Failed to send wicket push notifications', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
}
