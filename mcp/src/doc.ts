// Pure edits on an EmailDoc. Mirrors the doc structure and block defaults of the
// Angular app (src/app/models/email-doc.model.ts, BLOCK_DEFAULTS in
// src/app/store/editor.store.ts); if a block type or prop changes there, change it here.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const uid = () => randomUUID().slice(0, 8);

const TOKEN = String.raw`\{\{\s*[\w.]+\s*\}\}`;
// These strings are placed inside double-quoted MJML attributes.
const attr = z.string().refine(s => !/["<>]/.test(s), 'must not contain ", < or > (use &quot; &lt; &gt;)');
export const color = z
  .string()
  .regex(new RegExp(`^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|transparent|${TOKEN})$`), 'use a hex color such as "#1a73e8"');
const cssPadding = z.string().regex(/^\d+(px)?( \d+(px)?){0,3}$/, 'use CSS padding such as "10px 25px"');
const px = z.number().min(0).max(2000);
const cssPx = z.string().regex(/^\d+px$/, 'use pixels such as "400px"');
const align = z.enum(['left', 'center', 'right']);
const id = z.string().optional();
export const tokenName = z.string().regex(/^[a-zA-Z0-9_]+$/, 'use only letters, digits and _');
const repeat = z.strictObject({ collectionName: tokenName }).nullable();
const condition = z
  .strictObject({
    variableName: z.string().regex(/^[a-zA-Z0-9_.]+$/),
    operator: z.enum(['isSet', 'isNotSet', 'equals', 'notEquals']),
    value: z.string().optional(),
  })
  .nullable();

const PROPS = {
  text: z.strictObject({ html: z.string(), align, fontSize: px, color, padding: cssPadding }),
  heading: z.strictObject({ text: z.string(), level: z.literal([1, 2, 3]), align, color, padding: cssPadding }),
  image: z.strictObject({ src: attr, alt: attr, width: px, align, href: attr, padding: cssPadding }),
  button: z.strictObject({ label: z.string(), href: attr, bg: color, color, align, borderRadius: px, padding: cssPadding }),
  divider: z.strictObject({ borderColor: color, borderWidth: px, padding: cssPadding }),
  spacer: z.strictObject({ height: px }),
  social: z.strictObject({
    links: z.array(z.strictObject({
      id,
      platform: z.enum(['facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok', 'pinterest', 'github', 'discord', 'reddit', 'whatsapp', 'telegram']),
      href: attr,
      iconUrl: attr.optional(),
    })),
    align, iconSize: px, padding: cssPadding,
  }),
  video: z.strictObject({ thumbnailUrl: attr, videoUrl: attr, alt: attr, width: px, align, padding: cssPadding }),
  html: z.strictObject({ html: z.string(), padding: cssPadding }),
  hero: z.strictObject({
    backgroundUrl: attr, backgroundColor: color, backgroundWidth: cssPx, backgroundHeight: cssPx, height: cssPx,
    verticalAlign: z.enum(['top', 'middle', 'bottom']),
    title: z.string(), titleColor: color, titleSize: px, subtitle: z.string(), subtitleColor: color,
    buttonLabel: z.string(), buttonHref: attr, buttonBg: color, buttonColor: color, buttonBorderRadius: px, padding: cssPadding,
  }),
  table: z.strictObject({
    rows: z.array(z.strictObject({ id, cells: z.array(z.string()) })),
    hasHeader: z.boolean(), align, color, fontSize: px, borderColor: color, padding: cssPadding, repeat,
  }),
  accordion: z.strictObject({
    items: z.array(z.strictObject({ id, title: z.string(), content: z.string() })),
    borderColor: color, titleBg: color, titleColor: color, padding: cssPadding, repeat,
  }),
  navbar: z.strictObject({
    links: z.array(z.strictObject({ id, label: z.string(), href: attr })),
    align, backgroundColor: color, color, fontSize: px, padding: cssPadding,
  }),
  carousel: z.strictObject({
    images: z.array(z.strictObject({ id, src: attr, alt: attr, href: attr })),
    thumbnailWidth: px, padding: cssPadding,
  }),
};

export type BlockType = keyof typeof PROPS;
const BLOCK_TYPES = Object.keys(PROPS) as [BlockType, ...BlockType[]];

// New blocks start from these. Unlike in the app, lists and links start empty so no
// demo content ends up in an email unnoticed.
export const BLOCK_DEFAULTS: Record<BlockType, Record<string, unknown>> = {
  text: { html: '', align: 'left', fontSize: 14, color: '#333333', padding: '10px 25px' },
  heading: { text: '', level: 2, align: 'center', color: '#222222', padding: '20px 25px 10px' },
  image: { src: '', alt: '', width: 600, align: 'center', href: '', padding: '10px 25px' },
  button: { label: '', href: '#', bg: '#1a73e8', color: '#ffffff', align: 'center', borderRadius: 3, padding: '10px 25px' },
  divider: { borderColor: '#dddddd', borderWidth: 1, padding: '10px 25px' },
  spacer: { height: 20 },
  social: { links: [], align: 'center', iconSize: 32, padding: '10px 25px' },
  video: { thumbnailUrl: '', videoUrl: '', alt: '', width: 600, align: 'center', padding: '10px 25px' },
  html: { html: '', padding: '10px 25px' },
  hero: {
    backgroundUrl: '', backgroundColor: '#1a1a2e', backgroundWidth: '600px', backgroundHeight: '400px', height: '400px',
    verticalAlign: 'middle', title: '', titleColor: '#ffffff', titleSize: 32, subtitle: '', subtitleColor: '#eeeeee',
    buttonLabel: '', buttonHref: '#', buttonBg: '#1a73e8', buttonColor: '#ffffff', buttonBorderRadius: 3, padding: '40px 25px',
  },
  table: { rows: [], hasHeader: true, align: 'center', color: '#333333', fontSize: 14, borderColor: '#dddddd', padding: '10px 25px' },
  accordion: { items: [], borderColor: '#dddddd', titleBg: '#f5f5f5', titleColor: '#333333', padding: '10px 25px' },
  navbar: { links: [], align: 'center', backgroundColor: '#ffffff', color: '#333333', fontSize: 14, padding: '10px 25px' },
  carousel: { images: [], thumbnailWidth: 100, padding: '0px' },
};

// Without these a new block would render as a gap or a broken image.
const REQUIRED: Partial<Record<BlockType, string[]>> = {
  text: ['html'], heading: ['text'], image: ['src'], button: ['label', 'href'], html: ['html'], hero: ['title'],
  video: ['thumbnailUrl', 'videoUrl'], social: ['links'], table: ['rows'], accordion: ['items'], navbar: ['links'], carousel: ['images'],
};

export function blockReference() {
  return BLOCK_TYPES.map(type => ({
    type,
    required: REQUIRED[type] ?? [],
    defaults: BLOCK_DEFAULTS[type],
    props: (z.toJSONSchema(PROPS[type]) as any).properties,
  }));
}

export interface ButtonDefaults { bg: string; color: string; borderRadius: number }
export interface Settings {
  contentWidth: number; backgroundColor: string; bodyColor: string; bodyBorderWidth: number; bodyBorderColor: string;
  bodyBorderStyle: string; fontFamily: string; previewText: string; googleFontName: string; googleFontUrl: string;
}
export interface SavedColor { id: string; name: string; value: string }
export interface Container {
  id: string; name: string; settings: Settings | null; savedColors: SavedColor[];
  buttonDefaults: ButtonDefaults | null; globalData: { id: string; name: string; value: string }[];
  fromName: string | null; fromEmail: string | null;
}
export interface Block { id: string; type: BlockType; props: any; condition?: unknown }
export interface Column { id: string; backgroundColor?: string | null; blocks: Block[] }
export interface Row { id: string; backgroundColor: string | null; padding: string; condition?: unknown; repeat?: unknown; columns: Column[] }
export interface Collection { id: string; name: string; fields: string[]; sampleItems: Record<string, string>[] }
export interface EmailDoc {
  version: number; settings: Settings; variables: { id: string; name: string; defaultValue: string }[];
  collections?: Collection[]; rows: Row[]; locales: { id: string; code: string; label: string }[];
  translations: Record<string, Record<string, string>>; inheritSettings?: boolean; inheritColors?: boolean; savedColors?: SavedColor[];
}

export const DEFAULT_SETTINGS: Settings = {
  contentWidth: 600, backgroundColor: '#f4f4f4', bodyColor: '#ffffff', bodyBorderWidth: 0, bodyBorderColor: '#dddddd',
  bodyBorderStyle: 'solid', fontFamily: 'Arial, sans-serif', previewText: '', googleFontName: '', googleFontUrl: '',
};

export const settingsPatch = z.strictObject({
  contentWidth: z.number().min(320).max(1200),
  backgroundColor: color.describe('Page background around the email'),
  bodyColor: color.describe('Background of the email body'),
  bodyBorderWidth: px, bodyBorderColor: color, bodyBorderStyle: z.enum(['solid', 'dashed', 'dotted']),
  fontFamily: attr.describe('CSS font stack. For a Google font also set googleFontName and googleFontUrl'),
  previewText: z.string().describe('Inbox preview line'),
  googleFontName: attr, googleFontUrl: attr,
}).partial();

export const palette = z.array(z.strictObject({ name: z.string(), value: color }));
export const buttonDefaultsPatch = z.strictObject({ bg: color, color, borderRadius: px }).partial();

const newBlock = z.strictObject({
  type: z.enum(BLOCK_TYPES),
  props: z.record(z.string(), z.unknown()).describe('See get_block_reference. Omitted props use defaults'),
  condition: condition.optional().describe('Only render when the condition holds'),
});
const rowProps = {
  backgroundColor: color.nullable().optional().describe('null = body background'),
  padding: cssPadding.optional(),
  condition: condition.optional(),
  repeat: repeat.optional().describe('Render once per collection item; use {{collection.field}} inside'),
};
const newColumn = z.strictObject({ backgroundColor: color.nullable().optional(), blocks: z.array(newBlock) });
export const newRow = z.strictObject({ ...rowProps, columns: z.array(newColumn).min(1).max(4).describe('Side-by-side columns; usually one') });
const index = z.number().int().min(0).optional().describe('0-based position; omit for the end');

export const operation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add_row'), row: newRow, index }),
  z.strictObject({ op: z.literal('update_row'), rowId: z.string(), ...rowProps }),
  z.strictObject({ op: z.literal('move_row'), rowId: z.string(), index }),
  z.strictObject({ op: z.literal('remove_row'), rowId: z.string() }),
  z.strictObject({ op: z.literal('add_column'), rowId: z.string(), column: newColumn, index }),
  z.strictObject({ op: z.literal('update_column'), columnId: z.string(), backgroundColor: color.nullable() }),
  z.strictObject({ op: z.literal('remove_column'), columnId: z.string() }),
  z.strictObject({ op: z.literal('add_block'), columnId: z.string(), block: newBlock, index }),
  z.strictObject({
    op: z.literal('update_block'), blockId: z.string(),
    props: z.record(z.string(), z.unknown()).optional().describe('Only the props to change. Lists are replaced whole; keep item ids so translations stay attached'),
    condition: condition.optional(),
  }),
  z.strictObject({ op: z.literal('move_block'), blockId: z.string(), columnId: z.string(), index }),
  z.strictObject({ op: z.literal('remove_block'), blockId: z.string() }),
]);
export type Operation = z.infer<typeof operation>;

function checkProps(type: BlockType, props: Record<string, unknown>): Record<string, unknown> {
  const result = (PROPS[type].partial() as z.ZodType<Record<string, unknown>>).safeParse(props);
  if (!result.success) throw new Error(`Invalid ${type} props:\n${z.prettifyError(result.error)}`);
  const out = { ...result.data };
  for (const field of ['links', 'rows', 'items', 'images']) {
    if (Array.isArray(out[field])) out[field] = out[field].map((item: any) => ({ ...item, id: item.id ?? uid() }));
  }
  return out;
}

export function buildBlock(input: z.infer<typeof newBlock>, buttons: ButtonDefaults | null): Block {
  const { type } = input;
  const missing = (REQUIRED[type] ?? []).filter(p => {
    const v = input.props[p];
    return v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
  });
  if (missing.length) throw new Error(`A ${type} block needs: ${missing.join(', ')}.`);
  const themed =
    buttons && type === 'button' ? { bg: buttons.bg, color: buttons.color, borderRadius: buttons.borderRadius }
    : buttons && type === 'hero' ? { buttonBg: buttons.bg, buttonColor: buttons.color, buttonBorderRadius: buttons.borderRadius }
    : {};
  return {
    id: uid(), type,
    props: { ...structuredClone(BLOCK_DEFAULTS[type]), ...themed, ...checkProps(type, input.props) },
    condition: input.condition ?? null,
  };
}

function buildColumn(input: z.infer<typeof newColumn>, buttons: ButtonDefaults | null): Column {
  return { id: uid(), backgroundColor: input.backgroundColor ?? null, blocks: input.blocks.map(b => buildBlock(b, buttons)) };
}

export function buildRow(input: z.infer<typeof newRow>, buttons: ButtonDefaults | null): Row {
  return {
    id: uid(), backgroundColor: input.backgroundColor ?? null, padding: input.padding ?? '0px',
    condition: input.condition ?? null, repeat: input.repeat ?? null,
    columns: input.columns.map(c => buildColumn(c, buttons)),
  };
}

export function newDoc(rows: Row[], container: Container): EmailDoc {
  return {
    version: 2, settings: { ...DEFAULT_SETTINGS, ...container.settings }, variables: [], collections: [], locales: [], translations: {},
    inheritSettings: true, inheritColors: true, rows,
  };
}

function locate<T extends { id: string }>(lists: T[][], wanted: string, what: string): { list: T[]; at: number } {
  for (const list of lists) {
    const at = list.findIndex(x => x.id === wanted);
    if (at >= 0) return { list, at };
  }
  throw new Error(`No ${what} with id "${wanted}". Read the email again for current ids.`);
}

const insert = <T>(list: T[], item: T, at?: number) => void list.splice(at ?? list.length, 0, item);

// Applies the operations in order to a copy, so a failing one leaves nothing half-done.
export function applyOperations(source: EmailDoc, operations: Operation[], buttons: ButtonDefaults | null): { doc: EmailDoc; created: object[] } {
  const doc = structuredClone(source);
  const created: object[] = [];
  const row = (rowId: string) => locate([doc.rows], rowId, 'row');
  const column = (columnId: string) => locate(doc.rows.map(r => r.columns), columnId, 'column');
  const block = (blockId: string) => locate(doc.rows.flatMap(r => r.columns.map(c => c.blocks)), blockId, 'block');
  const describe = (c: Column) => ({ columnId: c.id, blocks: c.blocks.map(b => ({ blockId: b.id, type: b.type })) });

  operations.forEach((op, i) => {
    try {
      switch (op.op) {
        case 'add_row': {
          const added = buildRow(op.row, buttons);
          insert(doc.rows, added, op.index);
          created.push({ rowId: added.id, columns: added.columns.map(describe) });
          break;
        }
        case 'update_row': {
          const { op: _, rowId, ...changes } = op;
          const { list, at } = row(rowId);
          Object.assign(list[at], changes);
          break;
        }
        case 'move_row': {
          const { list, at } = row(op.rowId);
          insert(list, list.splice(at, 1)[0], op.index);
          break;
        }
        case 'remove_row': {
          const { list, at } = row(op.rowId);
          list.splice(at, 1);
          break;
        }
        case 'add_column': {
          const { list, at } = row(op.rowId);
          if (list[at].columns.length >= 4) throw new Error('A row can have at most 4 columns.');
          const added = buildColumn(op.column, buttons);
          insert(list[at].columns, added, op.index);
          created.push(describe(added));
          break;
        }
        case 'update_column': {
          const { list, at } = column(op.columnId);
          list[at].backgroundColor = op.backgroundColor;
          break;
        }
        case 'remove_column': {
          const { list, at } = column(op.columnId);
          if (list.length === 1) throw new Error('This is the only column in its row; remove the row instead.');
          list.splice(at, 1);
          break;
        }
        case 'add_block': {
          const { list, at } = column(op.columnId);
          const added = buildBlock(op.block, buttons);
          insert(list[at].blocks, added, op.index);
          created.push({ blockId: added.id, type: added.type });
          break;
        }
        case 'update_block': {
          const { list, at } = block(op.blockId);
          const target = list[at];
          if (op.props) target.props = { ...target.props, ...checkProps(target.type, op.props) };
          if (op.condition !== undefined) target.condition = op.condition;
          break;
        }
        case 'move_block': {
          const from = block(op.blockId);
          const to = column(op.columnId);
          const [moved] = from.list.splice(from.at, 1);
          insert(to.list[to.at].blocks, moved, op.index);
          break;
        }
        case 'remove_block': {
          const { list, at } = block(op.blockId);
          list.splice(at, 1);
          break;
        }
      }
    } catch (err) {
      throw new Error(`Operation ${i + 1} (${op.op}) failed, nothing was saved. ${(err as Error).message}`);
    }
  });
  return { doc, created };
}

// Sets and removes entries of a named list ({ id, name, ... }), keeping existing ids.
export function patchNamed<T extends { id: string; name: string }>(
  list: T[], set: Omit<T, 'id'>[], remove: string[],
): T[] {
  const unknown = remove.filter(n => !list.some(x => x.name === n));
  if (unknown.length) throw new Error(`Not found: ${unknown.join(', ')}.`);
  const next = list.filter(x => !remove.includes(x.name));
  for (const item of set) {
    const at = next.findIndex(x => x.name === item.name);
    if (at >= 0) next[at] = { ...next[at], ...item };
    else next.push({ id: uid(), ...item } as T);
  }
  return next;
}

// {{tokens}} the email uses that neither it nor its container defines.
export function undefinedTokens(doc: EmailDoc, container: Container): string[] {
  const known = new Set([...doc.variables.map(v => v.name), ...container.globalData.map(d => d.name)]);
  for (const c of doc.collections ?? []) for (const f of c.fields) known.add(`${c.name}.${f}`);
  const settings = doc.inheritSettings && container.settings ? container.settings : doc.settings;
  const text = JSON.stringify([doc.rows, doc.translations, settings]);
  const used = [...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map(m => m[1]);
  return [...new Set(used)].filter(name => !known.has(name));
}
