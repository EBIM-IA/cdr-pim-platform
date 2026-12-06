import { z } from 'zod';

export const AX_ALERT_MAX_RECIPIENTS = 50;

export const axAlertRecipientsSchema = z
  .array(
    z
      .string()
      .trim()
      .pipe(z.email().max(254))
      .transform((email) => email.toLowerCase()),
  )
  .max(AX_ALERT_MAX_RECIPIENTS)
  .refine(
    (recipients) => new Set(recipients).size === recipients.length,
    'Elimina los correos duplicados.',
  );

export const saveAxAlertSettingsSchema = z
  .object({
    recipients: axAlertRecipientsSchema,
    expectedRevision: z.number().int().nonnegative(),
  })
  .strict();

export const axAlertSettingsSchema = z.object({
  recipients: axAlertRecipientsSchema,
  revision: z.number().int().nonnegative(),
  transportConfigured: z.boolean(),
  delivery: z.object({
    pending: z.number().int().nonnegative(),
    sent: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
});

export type AxAlertSettings = z.infer<typeof axAlertSettingsSchema>;
export type SaveAxAlertSettings = z.infer<typeof saveAxAlertSettingsSchema>;
