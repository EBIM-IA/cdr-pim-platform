import { z } from 'zod';

/**
 * Business roles agreed with Casa del Rulimán.
 *
 * The three legacy values remain accepted while existing local environments and already
 * issued development tokens are migrated. They map to the equivalent business role in
 * the API's capability policy and must not be used for new identity-provider mappings.
 */
export const authRoleSchema = z.enum([
  'ADMINISTRADOR',
  'COMPRAS',
  'VENTAS',
  'ADMIN',
  'EDITOR',
  'VIEWER',
]);
export type AuthRole = z.infer<typeof authRoleSchema>;

/** Stable capabilities used by both route guards and menu visibility. */
export const authCapabilitySchema = z.enum([
  'identity:self:read',
  'menu:home:view',
  'menu:products:view',
  'menu:categories:view',
  'menu:templates:view',
  'menu:applications:view',
  'menu:equivalences:view',
  'menu:documents:view',
  'menu:catalogs:view',
  'menu:imports:view',
  'menu:ai-quality:view',
  'menu:publication:view',
  'menu:integrations:view',
  'menu:reports:view',
  'menu:administration:view',
  'catalog:read',
  'catalog:write',
  'technical-sheets:bulk',
  'product-catalogs:read',
  'product-catalogs:write',
  'product-catalogs:share',
  'attributes:read',
  'attributes:write',
  'attributes:sensitive:read',
  'applications:read',
  'applications:write',
  'equivalences:read',
  'equivalences:write',
  'imports:execute',
  'ai-quality:execute',
  'ai-document:extract',
  'publication:execute',
  'integrations:manage',
  'reports:read',
  'audit:read',
  'administration:manage',
  'operations:manage',
]);
export type AuthCapability = z.infer<typeof authCapabilitySchema>;

export const ECOMMERCE_QAS_ACTOR_ID = 'ecommerce-qas';

export const authenticatedActorSchema = z
  .object({
    id: z.string().min(1).max(120),
    email: z.string().email(),
    roles: z.array(authRoleSchema),
    /** Derived server-side from identity policy; clients use it to hide inaccessible UI actions. */
    capabilities: z.array(authCapabilitySchema).default([]),
  })
  .refine((actor) => actor.roles.length > 0 || actor.id === ECOMMERCE_QAS_ACTOR_ID, {
    path: ['roles'],
    message: 'Human accounts require at least one role',
  });
export type AuthenticatedActorDto = z.infer<typeof authenticatedActorSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(1_024),
  totpCode: z
    .string()
    .regex(/^\d{6}$/u)
    .optional(),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const loginResponseSchema = z.object({
  actor: authenticatedActorSchema,
  accessToken: z.string().min(1),
  /** Same duration notation accepted by the API configuration, for example `15m`. */
  expiresIn: z.string().regex(/^\d+(ms|s|m|h|d|w|y)$/),
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const authMeResponseSchema = z.object({
  actor: authenticatedActorSchema,
});
export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;

export const managedIdentityRoleSchema = z.enum(['ADMINISTRADOR', 'COMPRAS', 'VENTAS']);
export const identityUserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.email(),
  role: managedIdentityRoleSchema,
  active: z.boolean(),
  enrolled: z.boolean(),
});
export type IdentityUser = z.infer<typeof identityUserSchema>;
export const identityUsersSchema = z.object({
  mode: z.enum(['local', 'managed']),
  users: z.array(identityUserSchema),
});
export const createIdentityUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  role: managedIdentityRoleSchema,
});
export type CreateIdentityUser = z.infer<typeof createIdentityUserSchema>;
export const updateIdentityUserSchema = z.object({ active: z.boolean() });

const enrollmentCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/u);
export const identityEnrollmentReceiptSchema = z.object({
  user: identityUserSchema,
  expiresAt: z.iso.datetime(),
  delivery: z.enum(['manual', 'email']),
  code: enrollmentCodeSchema.nullable(),
});
export const identityEnrollmentRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  code: enrollmentCodeSchema,
});
export const identityEnrollmentDetailsSchema = z.object({
  authenticatorKey: z.string().regex(/^[A-Z2-7]{32}$/u),
});
export const identityEnrollmentCompleteSchema = identityEnrollmentRequestSchema.extend({
  password: z.string().min(15).max(1_024),
  totpCode: z.string().regex(/^\d{6}$/u),
});
export const identityEnrollmentResultSchema = z.object({ completed: z.literal(true) });
