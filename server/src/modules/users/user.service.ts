import { prisma } from '../../lib/prisma';
import { AppError } from '../../middleware/errorHandler';
import { hashPassword } from '../../lib/password';
import { writeAuditLog } from '../../lib/audit';
import type { Actor } from '../../lib/actor';
import type { CreateUserInput } from './user.validation';

export async function listUsers() {
  return prisma.user.findMany({
    select: { id: true, email: true, fullName: true, role: true, isActive: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
}

export async function createUser(input: CreateUserInput, actor: Actor, req?: import('express').Request) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new AppError('An account with this email already exists', 409);

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: { email: input.email, fullName: input.fullName, role: input.role, passwordHash },
    select: { id: true, email: true, fullName: true, role: true, isActive: true, createdAt: true },
  });

  await writeAuditLog({
    action: 'ADMIN_USER_CREATED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'USER',
    targetId: user.id,
    metadata: { email: user.email, role: user.role },
    req,
  });

  return user;
}

/**
 * A Super Admin can't deactivate their own account (self-lockout), and the system refuses to
 * deactivate the last remaining active Super Admin — the platform must always retain at least one
 * account able to unlock a locked election (see prisma/seed.ts's own comment on this invariant).
 */
export async function setUserActive(userId: string, isActive: boolean, actor: Actor, req?: import('express').Request) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError('Account not found', 404);

  if (!isActive) {
    if (userId === actor.id) {
      throw new AppError('You cannot deactivate your own account.', 409);
    }
    if (user.role === 'SUPER_ADMIN') {
      const activeSuperAdmins = await prisma.user.count({ where: { role: 'SUPER_ADMIN', isActive: true } });
      if (activeSuperAdmins <= 1) {
        throw new AppError('Cannot deactivate the last active Super Admin account.', 409);
      }
    }
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { isActive },
    select: { id: true, email: true, fullName: true, role: true, isActive: true, createdAt: true },
  });

  await writeAuditLog({
    action: isActive ? 'ADMIN_USER_ACTIVATED' : 'ADMIN_USER_DEACTIVATED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'USER',
    targetId: userId,
    req,
  });

  return updated;
}

const USER_SELECT = { id: true, email: true, fullName: true, role: true, isActive: true, createdAt: true } as const;

/**
 * Changes the display name of any admin account, including your own. Only the label changes: sign-in
 * email, role and sessions are untouched, and past audit entries keep the name used at the time.
 */
export async function renameUser(userId: string, fullName: string, actor: Actor, req?: import('express').Request) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
  if (!user) throw new AppError('Account not found', 404);
  if (user.fullName === fullName) return user;

  const updated = await prisma.user.update({ where: { id: userId }, data: { fullName }, select: USER_SELECT });

  await writeAuditLog({
    action: 'ADMIN_USER_RENAMED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'USER',
    targetId: userId,
    metadata: { email: user.email, from: user.fullName, to: fullName },
    req,
  });

  return updated;
}

/**
 * Super Admin moves an Administrator <-> Election Committee. Super Admin accounts are never touched here
 * (neither promoted to nor demoted from), so the "at least one Super Admin" invariant can't be broken by this route.
 * The role is re-read from the database on every request, so the change applies on the person's next click.
 */
export async function changeUserRole(
  userId: string,
  role: 'ADMIN' | 'ELECTION_COMMITTEE',
  actor: Actor,
  req?: import('express').Request
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError('Account not found', 404);
  if (userId === actor.id) throw new AppError('You cannot change your own role.', 409);
  if (user.role === 'SUPER_ADMIN') throw new AppError('Super Admin accounts cannot be changed here.', 409);
  if (user.role === role) return prisma.user.findUniqueOrThrow({ where: { id: userId }, select: USER_SELECT });

  const updated = await prisma.user.update({ where: { id: userId }, data: { role }, select: USER_SELECT });

  await writeAuditLog({
    action: 'ADMIN_USER_ROLE_CHANGED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'USER',
    targetId: userId,
    metadata: { email: user.email, from: user.role, to: role },
    req,
  });

  return updated;
}

/**
 * Permanently removes an Administrator / Election Committee account and its sign-in sessions.
 * History is kept: audit rows carry the person's name and id as text, and records that pointed at the
 * account (who issued a link, who locked an election) simply lose the pointer.
 * Super Admin accounts and your own account can never be deleted here.
 */
export async function deleteUser(userId: string, actor: Actor, req?: import('express').Request) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError('Account not found', 404);
  if (userId === actor.id) throw new AppError('You cannot delete your own account.', 409);
  if (user.role === 'SUPER_ADMIN') throw new AppError('Super Admin accounts cannot be deleted here.', 409);

  await prisma.$transaction([prisma.session.deleteMany({ where: { userId } }), prisma.user.delete({ where: { id: userId } })]);

  await writeAuditLog({
    action: 'ADMIN_USER_DELETED',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'USER',
    targetId: userId,
    metadata: { email: user.email, fullName: user.fullName, role: user.role },
    req,
  });
}

/** Also invalidates all existing sessions for the account, mirroring auth.service.ts's own resetPassword — forces re-login with the new password. */
export async function resetUserPassword(userId: string, newPassword: string, actor: Actor, req?: import('express').Request) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new AppError('Account not found', 404);

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.session.deleteMany({ where: { userId } }),
  ]);

  await writeAuditLog({
    action: 'ADMIN_USER_PASSWORD_RESET',
    actorId: actor.id,
    actorRole: actor.role,
    actorName: actor.fullName,
    targetType: 'USER',
    targetId: userId,
    req,
  });
}
