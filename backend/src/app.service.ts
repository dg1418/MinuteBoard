import { Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const frontendRoot = join(__dirname, '../../frontend');

@Injectable()
export class AppService {
  getHome() {
    return readFile(join(frontendRoot, 'home.html'), 'utf8');
  }

  async getFrontend(metadata: object) {
    const html = await readFile(join(frontendRoot, 'index.html'), 'utf8');
    const encoded = encodeURIComponent(JSON.stringify(metadata));
    return html
      .replace(
        '<head>',
        '<head><meta name="minuteboard-project" content="' + encoded + '">',
      )
      .replace(/(href|src)="([\w/-]+\.(?:js|css))"/g, '$1="/$2"')
      .replace(
        '<meta name="minuteboard-api" content="">',
        '<meta name="minuteboard-api" content="/api/v1">',
      );
  }
}
