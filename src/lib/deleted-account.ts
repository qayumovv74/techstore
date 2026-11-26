/** Почта удалённого аккаунта: домен .invalid зарезервирован (RFC 2606), письмо туда уйти не может */
export const DELETED_EMAIL_DOMAIN = "deleted.invalid";
export const anonymizedEmail = (userId: string) => `deleted-${userId}@${DELETED_EMAIL_DOMAIN}`;
export const isDeletedEmail = (email: string) => email.endsWith(`@${DELETED_EMAIL_DOMAIN}`);
