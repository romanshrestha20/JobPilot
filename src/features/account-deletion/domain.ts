export const ACCOUNT_DELETION_QUEUE_NAME = "account-deletion.purge";
export const ACCOUNT_DELETION_HOLD_DAYS = 14;
export const ACCOUNT_DELETION_RETRY_LIMIT = 4;
export const ACCOUNT_DELETION_RETRY_DELAY_SECONDS = 30;
export const ACCOUNT_DELETION_RETRY_DELAY_MAX_SECONDS = 900;

export function purgeAtOf(now: Date): Date {
  return new Date(now.getTime() + ACCOUNT_DELETION_HOLD_DAYS * 24 * 60 * 60 * 1000);
}
