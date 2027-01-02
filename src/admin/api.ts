// The admin console's calls: database functions from supabase/migrations/20261231_memberships.sql. Each one checks
// the admin role on the server and writes the audit log; the checks here only decide what to show.

import { getClient } from '../lib/cloud';
import type { Membership, Tier } from '../lib/membership';

export type PaidTier = Exclude<Tier, 'free'>;

export interface AdminUser {
  userId: string;
  email: string;
  playerNo: number | null;
  note: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  confirmed: boolean;
  tier: Tier;
  entitlementId: number | null;
  source: string | null;
  endsAt: string | null;
  maxDevices: number | null;
  devices: number;
  failedRedeems24h: number;
  aiCostMonth: number;
  aiRequests7d: number;
  aiBlocked: boolean;
}

export interface Entitlement {
  id: number;
  tier: PaidTier;
  source: 'redeem' | 'admin' | 'payment';
  starts_at: string;
  ends_at: string | null;
  status: 'active' | 'paused' | 'revoked';
  max_devices: number;
  note: string | null;
  created_at: string;
}

export interface UserDetail {
  membership: Membership;
  entitlements: Entitlement[];
  redemptions: { at: string; ok: boolean; reason: string | null; hint: string | null }[];
  unbinds: { at: string; label: string | null }[];
}

export interface LicenseKey {
  id: number;
  hint: string;
  tier: PaidTier;
  days: number | null;
  maxDevices: number;
  maxUses: number;
  uses: number;
  expiresAt: string | null;
  revoked: boolean;
  note: string | null;
  createdAt: string;
  redeemedBy: string[];
}

export interface AuditEntry {
  at: string;
  action: string;
  admin: string | null;
  target: string | null;
  targetPlayerNo: number | null;
  details: Record<string, unknown> | null;
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (await getClient()).rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** The signed-in account and whether its session carries the admin role. */
export async function whoAmI(): Promise<{ email: string; admin: boolean } | null> {
  const { data } = await (await getClient()).auth.getSession();
  const user = data.session?.user;
  if (!user) return null;
  return { email: user.email ?? '', admin: user.app_metadata?.role === 'admin' };
}

export const listUsers = () => rpc<AdminUser[]>('admin_list_users');
export const userDetail = (target: string) => rpc<UserDetail>('admin_user_detail', { target });
export const grant = (target: string, tier: PaidTier, days: number | null, maxDevices: number, note: string | null) =>
  rpc<number>('admin_grant', { target, tier, days, max_devices: maxDevices, note });
export const updateEntitlement = (
  id: number,
  change: { tier?: PaidTier; endsAt?: string; permanent?: boolean; status?: Entitlement['status']; maxDevices?: number },
) =>
  rpc<null>('admin_update_entitlement', {
    entitlement_id: id,
    new_tier: change.tier ?? null,
    new_ends_at: change.endsAt ?? null,
    clear_end: change.permanent ?? false,
    new_status: change.status ?? null,
    new_max_devices: change.maxDevices ?? null,
  });
export const resetDevices = (target: string, deviceId: number | null) => rpc<number>('admin_reset_devices', { target, device_id: deviceId });
export const renameDevice = (deviceId: number, label: string) => rpc<null>('admin_rename_device', { device_id: deviceId, new_label: label });
export const setNote = (target: string, note: string) => rpc<null>('admin_set_note', { target, note });
export const createKeys = (k: { count: number; tier: PaidTier; days: number | null; maxDevices: number; maxUses: number; expiresAt: string | null; note: string | null }) =>
  rpc<string[]>('admin_create_license_keys', {
    how_many: k.count,
    tier: k.tier,
    days: k.days,
    max_devices: k.maxDevices,
    max_uses: k.maxUses,
    expires_at: k.expiresAt,
    note: k.note,
  });
export const listKeys = () => rpc<LicenseKey[]>('admin_list_license_keys');
export const revokeKey = (id: number) => rpc<null>('admin_revoke_license_key', { key_id: id });
export const auditLog = (howMany = 200) => rpc<AuditEntry[]>('admin_audit_log_recent', { how_many: howMany });
export const restartPlayerNumbers = () => rpc<number>('admin_restart_player_numbers');

/** A CSV of freshly made codes, for handing them out. */
export function keysCsv(codes: string[], k: { tier: string; days: number | null; maxDevices: number; maxUses: number; expiresAt: string | null; note: string | null }) {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['code', 'tier', 'days', 'max_devices', 'max_uses', 'code_expires', 'note'];
  const rows = codes.map((c) => [c, k.tier, k.days ?? 'permanent', k.maxDevices, k.maxUses, k.expiresAt ?? '', k.note ?? ''].map(cell).join(','));
  return [head.join(','), ...rows].join('\n') + '\n';
}

// ─── Earth Online AI (20270101_hosted_ai.sql) ───────────────────────────────────────────────────────────────────

export interface TierLimits {
  checkin: number;
  quests: number;
  rules: number;
  chars: number;
  interval: number;
  concurrent: number;
  monthlyCost: number;
  maxOutput: number;
  model: string;
  fallback?: string;
}

export interface AiConfig {
  enabled: boolean;
  models: Record<string, { id: string; input: number; output: number; reasoning: string | null }>;
  tiers: Record<'guest' | 'free' | 'beta' | 'pro' | 'sponsor' | 'developer', TierLimits>;
  promptOverhead: number;
  ipPerDay: number;
  dailyNotifyUsd: number;
  dailyStopUsd: number;
}

export interface AiOverview {
  today: number;
  month: number;
  requestsToday: number;
  notifyAt: number;
  stopAt: number;
  sitePaused: boolean;
  enabled: boolean;
  /** Signed-out players using Earth Online AI (anonymous accounts), this month. */
  guests?: { accounts: number; month: number; requests: number };
  topUsers: { email: string; playerNo: number | null; cost: number; requests: number }[];
  alerts: { kind: string; email?: string; text: string }[];
  /** Warnings emailed to the owner today (UTC). */
  emailed?: { text: string; at: string }[];
}

export const aiOverview = () => rpc<AiOverview>('admin_ai_overview');
export const aiSettings = () => rpc<AiConfig>('admin_ai_settings');
export const setAiSettings = (config: AiConfig) => rpc<null>('admin_set_ai_settings', { config });
export const setAiBlocked = (target: string, blocked: boolean, reason: string | null) =>
  rpc<null>('admin_set_ai_blocked', { target, blocked, reason });

/** "$0.0123" for small amounts, "$1.23" otherwise. */
export const usd = (n: number | string) => {
  const v = Number(n);
  return `$${v < 0.1 && v > 0 ? v.toFixed(4) : v.toFixed(2)}`;
};
