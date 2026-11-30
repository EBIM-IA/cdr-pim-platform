import type { IncomingMessage } from 'node:http';

import { API_PREFIX, AX_MAX_BODY_BYTES, AX_SYNC_PATH } from '@cdr/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Shared by production bootstrap and tests so they enforce the same request-body ceilings. */
export function configureBodyParsers(app: NestExpressApplication): void {
  app.useBodyParser('json', {
    limit: '32mb',
    type: (request) => isJson(request) && isPdfDesign(request),
  });
  app.useBodyParser('json', {
    limit: '1mb',
    type: (request) => isJson(request) && isCatalogParameter(request),
  });
  app.useBodyParser('json', { limit: '2mb', type: isImportPreviewJson });
  app.useBodyParser('json', {
    limit: '4mb',
    type: (request) => isJson(request) && isCatalogHome(request),
  });
  app.useBodyParser('json', {
    limit: AX_MAX_BODY_BYTES,
    type: (request) => isJson(request) && isAxSync(request),
  });
  app.useBodyParser('json', {
    limit: '100kb',
    type: (request) =>
      isJson(request) &&
      !isImportPreview(request) &&
      !isCatalogHome(request) &&
      !isPdfDesign(request) &&
      !isCatalogParameter(request) &&
      !isAxSync(request),
  });
  app.useBodyParser('urlencoded', { extended: true, limit: '100kb' });
}

function isAxSync(request: IncomingMessage): boolean {
  // Match the POST route's default Express behavior for case and trailing slashes.
  const path = request.url?.split('?', 1)[0]?.replace(/\/$/, '').toLowerCase();
  return request.method === 'POST' && path === `${API_PREFIX}${AX_SYNC_PATH}`;
}

function isImportPreviewJson(request: IncomingMessage): boolean {
  return isJson(request) && isImportPreview(request);
}

function isImportPreview(request: IncomingMessage): boolean {
  return request.url?.split('?', 1)[0] === `${API_PREFIX}/imports/preview`;
}

function isJson(request: IncomingMessage): boolean {
  return (request.headers['content-type'] ?? '').toLowerCase().startsWith('application/json');
}

function isCatalogHome(request: IncomingMessage): boolean {
  return request.url?.split('?', 1)[0] === `${API_PREFIX}/catalog/home`;
}

function isPdfDesign(request: IncomingMessage): boolean {
  return request.url?.split('?', 1)[0] === `${API_PREFIX}/catalog/admin/pdf-design`;
}

function isCatalogParameter(request: IncomingMessage): boolean {
  return request.url?.split('?', 1)[0] === `${API_PREFIX}/catalog/admin/parameters`;
}
