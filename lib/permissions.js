export const ROLES = {
  ADMIN: 'ADMIN',
  ACCOUNTANT: 'ACCOUNTANT',
  STAFF3: 'STAFF3',
  STAFF4: 'STAFF4',
  STAFF5: 'STAFF5',
  STAFF6: 'STAFF6',
};

export const ROLE_LABEL = {
  ADMIN: 'مدیر مشاور املاک',
  ACCOUNTANT: 'حسابدار',
  STAFF3: 'کارمند ۱',
  STAFF4: 'کارمند ۲',
  STAFF5: 'کارمند ۳',
  STAFF6: 'کارمند ۴',
};

const STAFF_SET = new Set(['STAFF3','STAFF4','STAFF5','STAFF6']);

export function isStaff(role){ return STAFF_SET.has(role); }

export const PERMS = {
  PROPERTIES_VIEW: 'PROPERTIES_VIEW',
  PROPERTIES_CREATE: 'PROPERTIES_CREATE',
  PROPERTIES_EDIT: 'PROPERTIES_EDIT',
  PROPERTIES_DELETE: 'PROPERTIES_DELETE',

  CUSTOMERS_VIEW: 'CUSTOMERS_VIEW',
  CUSTOMERS_CREATE: 'CUSTOMERS_CREATE',
  CUSTOMERS_EDIT: 'CUSTOMERS_EDIT',

  FOLLOWUPS_CREATE: 'FOLLOWUPS_CREATE',

  USERS_MANAGE: 'USERS_MANAGE',
  ACTIVITY_VIEW: 'ACTIVITY_VIEW',

  BACKUP_EXPORT: 'BACKUP_EXPORT',
  BACKUP_IMPORT: 'BACKUP_IMPORT',
};

export function permissionsForRole(role){
  if (role === ROLES.ADMIN) {
    return new Set(Object.values(PERMS));
  }
  if (role === ROLES.ACCOUNTANT) {
    return new Set([
      PERMS.PROPERTIES_VIEW, PERMS.PROPERTIES_CREATE, PERMS.PROPERTIES_EDIT,
      PERMS.CUSTOMERS_VIEW, PERMS.CUSTOMERS_CREATE, PERMS.CUSTOMERS_EDIT,
      PERMS.FOLLOWUPS_CREATE,
    ]);
  }
  if (STAFF_SET.has(role)) {
    return new Set([
      PERMS.PROPERTIES_VIEW,
    ]);
  }
  return new Set([]);
}

export function can(user, perm){
  if (!user) return false;
  const set = permissionsForRole(user.role);
  return set.has(perm);
}
