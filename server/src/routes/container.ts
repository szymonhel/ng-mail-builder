import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';
import mjml2html from 'mjml';
import { imageSize } from 'image-size';
import { getAssetsContainer } from '../lib/azureBlob';
import { getCategoriesTable, getTemplatesTable } from '../lib/azureTables';
import { applyVariables, CollectionItems, defaultVariableValues, docToMjml, EmailDoc } from '../lib/emailRender';
import { listVersions, recordVersion } from '../lib/templateVersions';
import { blobUrl, categoryPrefix, storeAsset, upload, uploadErrorHandler } from './assets';
import { fromEntity as categoryFromEntity, toEntity as categoryToEntity } from './categories';
import { docFromEntity, metaFromEntity, toEntity as templateToEntity } from './templates';

// Everything an edit key may do, confined to the key's own category: the category id
// always comes from the key, never from the request. Deliberately absent: sending,
// deleting, moving emails between categories, and account-level settings.

const router = Router();

type Category = ReturnType<typeof categoryFromEntity>;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const sub = (req: Request) => req.auth!.payload.sub!;
const categoryOf = (res: Response) => res.locals.category as Category;

// Forwards rejections to the error handler at the bottom (Express 4 doesn't).
function route(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

// Loading the category up front means a key whose category was deleted stops working.
router.use((req, res, next) => {
  (async () => {
    const table = await getCategoriesTable();
    const entity = await table.getEntity(sub(req), req.apiKeyCategoryId!).catch((err: any) => {
      if (err?.statusCode === 404) throw new HttpError(404, "This API key's container no longer exists.");
      throw err;
    });
    res.locals.category = categoryFromEntity(entity as Record<string, unknown>);
    res.locals.categoryEtag = entity.etag;
  })().then(() => next(), next);
});

// Emails outside the category are reported as missing, not forbidden, so a key can't
// probe for ids elsewhere in the account.
async function loadEmail(req: Request) {
  const table = await getTemplatesTable();
  const entity = await table.getEntity(sub(req), req.params.id as string).catch((err: any) => {
    if (err?.statusCode === 404) return null;
    throw err;
  });
  if (!entity || entity.categoryId !== req.apiKeyCategoryId) throw new HttpError(404, 'Email not found in this container.');
  return { table, entity: entity as Record<string, unknown> & { etag: string } };
}

function parseName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '"name" is required.');
  return value.trim();
}

// Structure the editor and renderer rely on; block props are the caller's concern.
function parseDoc(value: unknown): EmailDoc {
  const doc = value as any;
  const ok =
    doc && typeof doc === 'object' && doc.settings && typeof doc.settings === 'object' &&
    Array.isArray(doc.variables) && Array.isArray(doc.locales) &&
    Array.isArray(doc.rows) && doc.rows.every((r: any) =>
      typeof r?.id === 'string' && Array.isArray(r.columns) && r.columns.every((c: any) =>
        typeof c?.id === 'string' && Array.isArray(c.blocks) && c.blocks.every((b: any) =>
          typeof b?.id === 'string' && typeof b.type === 'string' && b.props && typeof b.props === 'object')));
  if (!ok) throw new HttpError(400, 'Invalid "doc".');
  return doc;
}

async function render(doc: EmailDoc, category: Category, variables: Record<string, string> = {}) {
  const globals: Record<string, string> = {};
  for (const d of category.globalData as any[]) if (d?.name?.trim()) globals[d.name.trim()] = d.value ?? '';
  const values = { ...globals, ...defaultVariableValues(doc.variables), ...variables };
  const samples: CollectionItems = {};
  for (const c of doc.collections ?? []) samples[c.name] = c.sampleItems ?? [];
  const effective = doc.inheritSettings && category.settings ? { ...doc, settings: category.settings as EmailDoc['settings'] } : doc;
  try {
    const { html, errors } = await mjml2html(applyVariables(docToMjml(effective, values, samples), values), { validationLevel: 'soft' });
    return { html, errors: errors.map((e: any) => String(e.message ?? e.formattedMessage)) };
  } catch (err: any) {
    // MJML throws, rather than reporting, when the markup can't be parsed at all.
    return { html: '', errors: [String(err?.message ?? err)] };
  }
}

async function saveVersion(req: Request, id: string, name: string, doc: unknown, comment: string): Promise<void> {
  try {
    await recordVersion(sub(req), id, name, doc, comment);
  } catch (err: any) {
    console.error('Template version write error:', err?.message ?? err);
  }
}

const versionComment = (req: Request) => `Edited via API key "${req.apiKeyName}"`;

router.get('/', route(async (_req, res) => {
  res.json(categoryOf(res));
}));

// Partial update: only the listed defaults can change, everything else is kept.
router.patch('/', route(async (req, res) => {
  const category = categoryOf(res);
  const { settings, savedColors, buttonDefaults, globalData } = req.body ?? {};
  const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (
    (settings !== undefined && !isObject(settings)) ||
    (buttonDefaults !== undefined && !isObject(buttonDefaults)) ||
    (savedColors !== undefined && !Array.isArray(savedColors)) ||
    (globalData !== undefined && !Array.isArray(globalData))
  ) {
    throw new HttpError(400, 'Invalid container defaults.');
  }
  const payload = {
    settings: settings ?? category.settings,
    savedColors: savedColors ?? category.savedColors,
    buttonDefaults: buttonDefaults ?? category.buttonDefaults,
    globalData: globalData ?? category.globalData,
    fromName: category.fromName,
    fromEmail: category.fromEmail,
  };
  const entity = categoryToEntity(sub(req), category.id, category.name, payload, category.createdAt ?? new Date().toISOString());
  const table = await getCategoriesTable();
  await table.updateEntity(entity as any, 'Replace', { etag: res.locals.categoryEtag });
  res.json(categoryFromEntity(entity));
}));

router.get('/emails', route(async (req, res) => {
  const table = await getTemplatesTable();
  const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const emails = [];
  const iter = table.listEntities({
    queryOptions: {
      filter: `PartitionKey eq ${quote(sub(req))} and categoryId eq ${quote(req.apiKeyCategoryId!)}`,
      select: ['RowKey', 'name', 'categoryId', 'createdAt', 'updatedAt'],
    },
  });
  for await (const entity of iter) emails.push(metaFromEntity(entity as Record<string, unknown>));
  emails.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  res.json({ emails });
}));

router.get('/emails/:id', route(async (req, res) => {
  const { entity } = await loadEmail(req);
  res.json({ ...metaFromEntity(entity), doc: docFromEntity(entity) });
}));

router.post('/emails', route(async (req, res) => {
  const name = parseName(req.body?.name);
  const doc = parseDoc(req.body?.doc);
  const { errors } = await render(doc, categoryOf(res));
  if (errors.length) throw new HttpError(400, `Email does not render: ${errors.join('; ')}`);
  const id = randomUUID();
  const entity = templateToEntity(sub(req), id, name, doc, new Date().toISOString(), req.apiKeyCategoryId!);
  const table = await getTemplatesTable();
  await table.createEntity(entity as any);
  await saveVersion(req, id, name, doc, versionComment(req));
  res.status(201).json(metaFromEntity(entity));
}));

router.put('/emails/:id', route(async (req, res) => {
  const name = parseName(req.body?.name);
  const doc = parseDoc(req.body?.doc);
  const { table, entity: existing } = await loadEmail(req);
  if (req.body?.expectedUpdatedAt !== existing.updatedAt) {
    throw new HttpError(409, 'The email changed since it was read. Read it again and retry.');
  }
  const { errors } = await render(doc, categoryOf(res));
  if (errors.length) {
    // An email that already had problems must stay editable; only refuse new ones.
    const before = await render(docFromEntity(existing) as EmailDoc, categoryOf(res));
    if (errors.length > before.errors.length) throw new HttpError(400, `Email does not render: ${errors.join('; ')}`);
  }
  const id = existing.rowKey as string;
  const pk = sub(req);
  // Emails last saved before version history existed get a baseline to go back to.
  const versions = await listVersions(pk, id, 1).catch(() => null);
  if (versions?.length === 0) await saveVersion(req, id, existing.name as string, docFromEntity(existing), 'Before API edits');

  const entity = templateToEntity(pk, id, name, doc, existing.createdAt as string, req.apiKeyCategoryId!);
  // The etag closes the gap between the read above and this write.
  await table.updateEntity(entity as any, 'Replace', { etag: existing.etag });
  await saveVersion(req, id, name, doc, versionComment(req));
  res.json(metaFromEntity(entity));
}));

// Renders with sample collection items; account-level global data is out of the key's
// reach, so those tokens stay unresolved here.
router.post('/emails/:id/preview', route(async (req, res) => {
  const { entity } = await loadEmail(req);
  const variables: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.body?.variables ?? {})) variables[k] = String(v);
  res.json(await render(docFromEntity(entity) as EmailDoc, categoryOf(res), variables));
}));

router.get('/assets', route(async (req, res) => {
  const container = await getAssetsContainer();
  const assets = [];
  for await (const blob of container.listBlobsFlat({ prefix: categoryPrefix(req, req.apiKeyCategoryId!), includeMetadata: true })) {
    assets.push({
      name: blob.name.split('/').pop(),
      url: blobUrl(container.url, blob.name),
      contentType: blob.properties.contentType,
      lastModified: blob.properties.lastModified?.toISOString(),
      width: blob.metadata?.width ? Number(blob.metadata.width) : undefined,
      height: blob.metadata?.height ? Number(blob.metadata.height) : undefined,
    });
  }
  assets.sort((a, b) => (b.lastModified ?? '').localeCompare(a.lastModified ?? ''));
  res.json({ assets });
}));

router.post('/assets', upload.single('file'), route(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Missing "file" upload.');
  // Uploads become public, so make sure the bytes really are an image.
  const isSvg = req.file.mimetype === 'image/svg+xml';
  try {
    if (isSvg ? !/<svg[\s>]/i.test(req.file.buffer.toString('utf8')) : !imageSize(req.file.buffer).width) throw new Error();
  } catch {
    throw new HttpError(400, 'The file is not a valid image.');
  }
  res.status(201).json(await storeAsset(categoryPrefix(req, req.apiKeyCategoryId!), req.file));
}));

router.use(uploadErrorHandler);
router.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError || err?.status === 413) {
    res.status(err.status).json({ error: err.message });
  } else if (err?.statusCode === 412) {
    res.status(409).json({ error: 'It was changed by someone else at the same moment. Read it again and retry.' });
  } else {
    console.error('Container API error:', err?.message ?? err);
    res.status(502).json({ error: 'Storage request failed.' });
  }
});

export default router;
