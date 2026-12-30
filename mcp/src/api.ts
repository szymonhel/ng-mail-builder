import { openAsBlob } from 'node:fs';
import { basename, extname, isAbsolute } from 'node:path';
import type { Container, EmailDoc } from './doc.ts';

export interface EmailMeta { id: string; name: string; createdAt?: string; updatedAt?: string }
export interface Email extends EmailMeta { doc: EmailDoc }
export interface Asset { name: string; url: string; contentType?: string; width?: number; height?: number }

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
};

export class Api {
  readonly #base: string;
  readonly #key: string;

  constructor(url: string | undefined, key: string | undefined) {
    if (!url || !key) throw new Error('Set MAIL_BUILDER_API_URL and MAIL_BUILDER_API_KEY.');
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) {
      throw new Error('MAIL_BUILDER_API_URL must use https, so the API key is not sent in the clear.');
    }
    this.#base = `${url.replace(/\/+$/, '')}/container`;
    this.#key = key;
  }

  async #request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const isForm = body instanceof FormData;
    const response = await fetch(this.#base + path, {
      method,
      headers: { 'X-Api-Key': this.#key, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
      body: isForm ? body : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    }).catch(err => {
      throw new Error(`Could not reach the mail builder API: ${err.cause?.message || err.cause?.code || err.message}`);
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error ?? `The mail builder API returned HTTP ${response.status}.`);
    return data as T;
  }

  container = () => this.#request<Container>('GET', '');
  updateContainer = (patch: Partial<Container>) => this.#request<Container>('PATCH', '', patch);
  emails = () => this.#request<{ emails: EmailMeta[] }>('GET', '/emails').then(r => r.emails);
  email = (id: string) => this.#request<Email>('GET', `/emails/${encodeURIComponent(id)}`);
  createEmail = (name: string, doc: EmailDoc) => this.#request<EmailMeta>('POST', '/emails', { name, doc });
  saveEmail = (email: Email) =>
    this.#request<EmailMeta>('PUT', `/emails/${encodeURIComponent(email.id)}`, { name: email.name, doc: email.doc, expectedUpdatedAt: email.updatedAt });
  preview = (id: string, variables: Record<string, string>) =>
    this.#request<{ html: string; errors: string[] }>('POST', `/emails/${encodeURIComponent(id)}/preview`, { variables });
  images = () => this.#request<{ assets: Asset[] }>('GET', '/assets').then(r => r.assets);

  async uploadImage(filePath: string): Promise<Asset> {
    if (!isAbsolute(filePath)) throw new Error('filePath must be absolute.');
    const type = IMAGE_TYPES[extname(filePath).toLowerCase()];
    if (!type) throw new Error('Unsupported image type. Use PNG, JPEG, GIF, WEBP or SVG.');
    const form = new FormData();
    form.append('file', await openAsBlob(filePath, { type }), basename(filePath));
    return this.#request<Asset>('POST', '/assets', form);
  }
}
