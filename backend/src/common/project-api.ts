import { BadRequestException } from '@nestjs/common';
import { workspace } from '../projects/workspace';

export const PROJECT_ROUTE = 'api/v1/projects/' + workspace.PROJECT;

export function versionOf(body: unknown) {
  const version = (body as { version?: unknown } | null)?.version;
  if (typeof version !== 'string' || !version.trim()) {
    throw new BadRequestException('저장된 버전을 입력해 주세요.');
  }
  return version;
}
