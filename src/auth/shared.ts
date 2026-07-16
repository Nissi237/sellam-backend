// Shared auth helpers used by both the client and admin auth modules.

/** Normalize a users row to the camelCase shape the frontend expects. */
export function mapUser(r: any) {
  return {
    id: r.id,
    role: r.role,
    fullName: r.full_name,
    phone: r.phone,
    email: r.email,
    languagePref: r.language_pref,
    createdAt: r.created_at,
  };
}
