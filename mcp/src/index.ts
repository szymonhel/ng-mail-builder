// MCP server for setting up emails in one category container of the mail builder.
// The container is fixed by the API key; see README.md > "MCP server".
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Api, type Email } from './api.ts';
import {
  applyOperations, blockReference, buildRow, buttonDefaultsPatch, DEFAULT_SETTINGS, newDoc, newRow, operation, palette,
  patchNamed, settingsPatch, tokenName, uid, undefinedTokens, type Collection, type Operation,
} from './doc.ts';

const api = new Api(process.env.MAIL_BUILDER_API_URL, process.env.MAIL_BUILDER_API_KEY);

const server = new McpServer(
  { name: 'mail-builder', version: '1.0.0' },
  {
    instructions:
      'Creates and edits emails in one container of the mail builder. Start with get_container for its styles, palette and shared data. ' +
      'An email is rows > columns > blocks. Use {{name}} in texts, links and image URLs for variables, and define them with set_variables. ' +
      'Batch changes into one edit_content call, since each save creates a version. Check the result with preview_email. ' +
      'It cannot send, delete or move emails. Changing container styles or data affects every email that uses them, so do that only when the user wants it for all emails.',
  },
);

const readOnly = { readOnlyHint: true };
const additive = { destructiveHint: false };
const emailId = z.string().describe('Email id from list_emails');

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }] });

// Read, change, save. The API refuses the save if the email changed in between.
async function editEmail<T extends object>(id: string, change: (email: Email) => T | Promise<T>) {
  const email = await api.email(id);
  const result = await change(email);
  const saved = await api.saveEmail(email);
  return json({ id: saved.id, name: saved.name, updatedAt: saved.updatedAt, ...result });
}

const withIds = (colors: z.infer<typeof palette>) => colors.map(c => ({ id: uid(), ...c }));

server.registerTool('get_container', {
  description: "Get the container: default styles, color palette, button defaults and shared data ({{tokens}} usable in all its emails).",
  annotations: readOnly,
}, async () => json(await api.container()));

server.registerTool('update_container_style', {
  description: 'Change the container defaults. Affects EVERY email that inherits them; for one email use update_email. Button defaults only apply to buttons added later.',
  inputSchema: {
    settings: settingsPatch.optional().describe('Only the settings to change'),
    palette: palette.optional().describe('Replaces the whole palette offered in the color pickers. Does not recolor existing blocks'),
    buttonDefaults: buttonDefaultsPatch.optional(),
  },
}, async ({ settings, palette, buttonDefaults }) => {
  const current = await api.container();
  return json(await api.updateContainer({
    ...(settings && { settings: { ...DEFAULT_SETTINGS, ...current.settings, ...settings } }),
    ...(palette && { savedColors: withIds(palette) }),
    ...(buttonDefaults && { buttonDefaults: { bg: '#1a73e8', color: '#ffffff', borderRadius: 3, ...current.buttonDefaults, ...buttonDefaults } }),
  }));
});

server.registerTool('set_container_data', {
  description: 'Set or remove shared data such as companyName, usable as {{companyName}} in EVERY email of the container. An email variable with the same name wins.',
  inputSchema: {
    set: z.array(z.strictObject({ name: tokenName, value: z.string() })).default([]),
    remove: z.array(z.string()).default([]),
  },
}, async ({ set, remove }) => {
  const { globalData } = await api.container();
  const updated = await api.updateContainer({ globalData: patchNamed(globalData, set, remove) });
  return json(updated.globalData);
});

server.registerTool('list_emails', { description: 'List the emails in the container.', annotations: readOnly }, async () => json(await api.emails()));

server.registerTool('get_email', {
  description: 'Get an email with the ids of its rows, columns and blocks.',
  inputSchema: { emailId }, annotations: readOnly,
}, async ({ emailId }) => json(await api.email(emailId)));

server.registerTool('get_block_reference', {
  description: 'Block types with their props, defaults and required props. Read before adding blocks.',
  annotations: readOnly,
}, async () => json(blockReference()));

const variable = z.strictObject({ name: tokenName, defaultValue: z.string().describe('Used when a send does not provide the variable') });

server.registerTool('create_email', {
  description: 'Create an email in the container. It inherits the container styles.',
  inputSchema: { name: z.string().min(1), rows: z.array(newRow).default([]), variables: z.array(variable).default([]) },
  annotations: additive,
}, async ({ name, rows, variables }) => {
  const container = await api.container();
  const doc = newDoc(rows.map(r => buildRow(r, container.buttonDefaults)), container);
  doc.variables = patchNamed(doc.variables, variables, []);
  return json({ ...(await api.createEmail(name, doc)), undefinedTokens: undefinedTokens(doc, container) });
});

server.registerTool('duplicate_email', {
  description: 'Copy an email within the container, including variables and translations.',
  inputSchema: { emailId, name: z.string().min(1).describe('Name of the copy') },
  annotations: additive,
}, async ({ emailId, name }) => json(await api.createEmail(name, (await api.email(emailId)).doc)));

server.registerTool('update_email', {
  description:
    'Rename one email or change its own styles. Changing settings (including previewText) or palette detaches that part from the container, ' +
    'so later container changes no longer reach this email; the useContainer flags attach it again.',
  inputSchema: {
    emailId,
    name: z.string().min(1).optional(),
    settings: settingsPatch.optional().describe('Only the settings to change'),
    palette: palette.optional().describe('Replaces the palette offered for this email'),
    useContainerSettings: z.literal(true).optional().describe('Go back to the container settings'),
    useContainerPalette: z.literal(true).optional().describe('Go back to the container palette'),
  },
}, async input => {
  if ((input.settings && input.useContainerSettings) || (input.palette && input.useContainerPalette)) {
    throw new Error('Pass either own values or the matching useContainer flag, not both.');
  }
  const container = await api.container();
  return editEmail(input.emailId, email => {
    const { doc } = email;
    if (input.name) email.name = input.name;
    if (input.settings) {
      // Start from what the email renders with now, not its stale local copy.
      const current = doc.inheritSettings && container.settings ? container.settings : doc.settings;
      doc.settings = { ...DEFAULT_SETTINGS, ...current, ...input.settings };
      doc.inheritSettings = false;
    }
    if (input.palette) {
      doc.savedColors = withIds(input.palette);
      doc.inheritColors = false;
    }
    if (input.useContainerSettings) doc.inheritSettings = true;
    if (input.useContainerPalette) doc.inheritColors = true;
    return { inheritsSettings: !!doc.inheritSettings, inheritsPalette: !!doc.inheritColors };
  });
});

server.registerTool('edit_content', {
  description: 'Add, change, move or remove rows, columns and blocks of one email. Operations run in order and are saved together or not at all.',
  inputSchema: { emailId, operations: z.array(operation).min(1) },
}, async ({ emailId, operations }) => {
  const container = await api.container();
  return editEmail(emailId, email => {
    const { doc, created } = applyOperations(email.doc, operations, container.buttonDefaults);
    email.doc = doc;
    return { created, undefinedTokens: undefinedTokens(doc, container) };
  });
});

server.registerTool('set_variables', {
  description: 'Set or remove custom variables of one email, used as {{name}}.',
  inputSchema: { emailId, set: z.array(variable).default([]), remove: z.array(z.string()).default([]) },
}, async ({ emailId, set, remove }) => {
  const container = await api.container();
  return editEmail(emailId, ({ doc }) => {
    doc.variables = patchNamed(doc.variables, set, remove);
    return { variables: doc.variables, undefinedTokens: undefinedTokens(doc, container) };
  });
});

server.registerTool('set_collections', {
  description: 'Set or remove collections of one email: lists such as order items that a repeated row, table or accordion renders once per item as {{collection.field}}.',
  inputSchema: {
    emailId,
    set: z.array(z.strictObject({
      name: tokenName,
      fields: z.array(tokenName).min(1),
      sampleItems: z.array(z.record(z.string(), z.string())).default([]).describe('Preview data; never sent to recipients'),
    })).default([]),
    remove: z.array(z.string()).default([]),
  },
}, async ({ emailId, set, remove }) => editEmail(emailId, ({ doc }) => {
  doc.collections = patchNamed<Collection>(doc.collections ?? [], set, remove);
  return { collections: doc.collections };
}));

server.registerTool('list_images', { description: "List the container's uploaded images.", annotations: readOnly }, async () => json(await api.images()));

const filePath = z.string().describe('Absolute path of a PNG, JPEG, GIF, WEBP or SVG file, max 5 MB. Prefer PNG: many email clients do not show SVG or WEBP');

server.registerTool('upload_image', {
  description: 'Upload an image file to the container and get its URL. The URL is publicly readable, as email clients need.',
  inputSchema: { filePath }, annotations: additive,
}, async ({ filePath }) => json(await api.uploadImage(filePath)));

server.registerTool('set_logo', {
  description: 'Put a logo in one email from a local file or an image URL: replaces the image of blockId, or adds a new row at the top when blockId is omitted.',
  inputSchema: {
    emailId,
    filePath: filePath.optional(),
    imageUrl: z.string().optional().describe('An already hosted image, instead of filePath'),
    blockId: z.string().optional().describe('Existing image block (the current logo) to change'),
    alt: z.string().optional().describe('Usually the company name'),
    width: z.number().min(1).max(1200).optional().describe('Pixels; a new logo defaults to 160'),
    align: z.enum(['left', 'center', 'right']).optional(),
    href: z.string().optional().describe('Link when clicked'),
    padding: z.string().optional(),
  },
}, async ({ emailId, filePath, imageUrl, blockId, ...style }) => {
  if (!filePath === !imageUrl) throw new Error('Pass exactly one of filePath or imageUrl.');
  // Check the edit against the email before uploading, so a bad id leaves no stray file.
  const operationFor = (src: string): Operation => {
    const props = { src, ...Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined)) };
    return blockId
      ? { op: 'update_block', blockId, props }
      : { op: 'add_row', index: 0, row: { columns: [{ blocks: [{ type: 'image', props: { width: 160, alt: 'Logo', padding: '20px 25px', ...props } }] }] } };
  };
  return editEmail(emailId, async email => {
    applyOperations(email.doc, [operationFor(imageUrl ?? 'https://example.com/logo.png')], null);
    const src = imageUrl ?? (await api.uploadImage(filePath!)).url;
    const { doc, created } = applyOperations(email.doc, [operationFor(src)], null);
    email.doc = doc;
    return { src, created };
  });
});

server.registerTool('preview_email', {
  description: 'Render an email to an HTML file and report problems. Collections use their sample items. Unresolved tokens may be account-wide data, which this server cannot see.',
  inputSchema: { emailId, variables: z.record(z.string(), z.string()).default({}).describe('Values to try instead of the defaults') },
  annotations: readOnly,
}, async ({ emailId, variables }) => {
  const { html, errors } = await api.preview(emailId, variables);
  const unresolvedTokens = [...new Set([...html.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map(m => m[1]))];
  if (!html) return json({ errors });
  const dir = join(tmpdir(), 'mail-builder-preview');
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${emailId.replace(/[^\w-]/g, '')}.html`);
  await writeFile(file, html);
  return json({ file, errors, unresolvedTokens });
});

await server.connect(new StdioServerTransport());
