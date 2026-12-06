import { Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const frontendRoot = join(__dirname, '../../frontend');

@Injectable()
export class AppService {
  async getFrontend() {
    const html = await readFile(join(frontendRoot, 'index.html'), 'utf8');
    return html.replace(
      '<meta name="minuteboard-api" content="">',
      '<meta name="minuteboard-api" content="/api/v1">',
    );
  }
}
