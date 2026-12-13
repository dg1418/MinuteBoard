import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException } from '@nestjs/common';
import { Accounts } from '../accounts';
import { workspace } from '../projects/workspace';

export type ProjectAccess = {
  projectId: string;
  user?: { id: string; displayName: string };
  manager: boolean;
};

export const projectAccess = new AsyncLocalStorage<ProjectAccess>();

export async function accessProject(
  accounts: Accounts,
  projectId: string,
  cookie?: string,
): Promise<ProjectAccess> {
  if (projectId === workspace.PROJECT) return { projectId, manager: true };
  const user = await accounts.requireUser(cookie);
  return accessMemberProject(accounts, projectId, user);
}

export async function accessMemberProject(
  accounts: Accounts,
  projectId: string,
  user: NonNullable<ProjectAccess['user']>,
): Promise<ProjectAccess> {
  const membership = await accounts.db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: user.id } },
    include: { project: { select: { workspaceId: true } } },
  });
  if (!membership)
    throw new ForbiddenException('프로젝트에 접근할 권한이 없습니다.');
  const workspaceId = membership.project.workspaceId;
  if (
    workspaceId &&
    !(await accounts.db.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
    }))
  )
    throw new ForbiddenException('워크스페이스에 접근할 권한이 없습니다.');
  return { projectId, user, manager: membership.role !== 'MEMBER' };
}
