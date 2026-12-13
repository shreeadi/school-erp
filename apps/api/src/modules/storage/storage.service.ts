import { GetObjectCommand, PutObjectCommand, DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, NotFoundException } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { loadConfig, type StorageConfig } from '../../config/env.js';

export interface SignedDownload { url: string; expiresAt: string }

interface DownloadClaims { k: string; n: string; t: string; e: number; i: 0 | 1 }

/**
 * Object storage behind one interface:
 *   - `s3`:    any S3-compatible store (AWS S3, MinIO, R2). Objects are private and
 *              encrypted at rest; downloads use pre-signed GET URLs.
 *   - `local`: a directory on disk for development and single-host installs.
 *              Downloads go through the API with an HMAC-signed, expiring link.
 *
 * Keys always begin with the school id, so a key can never point into another school.
 */
@Injectable()
export class StorageService {
  private readonly cfg: StorageConfig = loadConfig().storage;
  private s3?: S3Client;

  get driver() { return this.cfg.driver; }
  get maxFileBytes() { return this.cfg.maxFileBytes; }

  newKey(schoolId: string, ext: string) {
    const now = new Date();
    return `${schoolId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${ext ? `.${ext}` : ''}`;
  }

  async put(key: string, body: Buffer, contentType: string) {
    if (this.cfg.driver === 's3') {
      await this.client().send(new PutObjectCommand({
        Bucket: this.cfg.s3.bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: 'AES256',
      }));
      return;
    }
    const path = this.localPath(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body, { flag: 'wx', mode: 0o640 });
  }

  /** The whole object, for server-side processing (indexing study materials for the AI assistant). */
  async read(key: string): Promise<Buffer> {
    if (this.cfg.driver === 's3') {
      const res = await this.client().send(new GetObjectCommand({ Bucket: this.cfg.s3.bucket, Key: key }));
      if (!res.Body) throw new NotFoundException('File not found');
      return Buffer.from(await res.Body.transformToByteArray());
    }
    return readFile(this.localPath(key)).catch(() => { throw new NotFoundException('File not found'); });
  }

  async remove(key: string) {
    if (this.cfg.driver === 's3') {
      await this.client().send(new DeleteObjectCommand({ Bucket: this.cfg.s3.bucket, Key: key }));
      return;
    }
    await rm(this.localPath(key), { force: true });
  }

  /** A short-lived link to download (or view inline) one object. */
  async signedUrl(key: string, fileName: string, contentType: string, inline: boolean): Promise<SignedDownload> {
    const ttl = this.cfg.urlTtlSeconds;
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(fileName)}`;
    if (this.cfg.driver === 's3') {
      const url = await getSignedUrl(this.client(), new GetObjectCommand({
        Bucket: this.cfg.s3.bucket, Key: key, ResponseContentDisposition: disposition, ResponseContentType: contentType,
      }), { expiresIn: ttl });
      return { url, expiresAt };
    }
    const claims: DownloadClaims = { k: key, n: fileName, t: contentType, e: Math.floor(Date.now() / 1000) + ttl, i: inline ? 1 : 0 };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return { url: `/api/v1/files/download?token=${payload}.${this.sign(payload)}`, expiresAt };
  }

  /** Verifies a local download token. Returns null when it is forged, tampered with or expired. */
  verifyToken(token: string): DownloadClaims | null {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as DownloadClaims;
      if (typeof claims.e !== 'number' || claims.e < Math.floor(Date.now() / 1000)) return null;
      return claims;
    } catch {
      return null;
    }
  }

  async openLocal(key: string): Promise<{ stream: Readable; size: number }> {
    const path = this.localPath(key);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new NotFoundException('File not found');
    return { stream: createReadStream(path), size: info.size };
  }

  private sign(payload: string) {
    return createHmac('sha256', this.cfg.signingSecret).update(`file-download:${payload}`).digest('base64url');
  }

  private localPath(key: string) {
    const root = resolve(this.cfg.localDir);
    const path = resolve(join(root, key));
    if (!path.startsWith(root + sep)) throw new NotFoundException('File not found');
    return path;
  }

  private client() {
    if (!this.s3) {
      const { region, endpoint, forcePathStyle, accessKeyId, secretAccessKey } = this.cfg.s3;
      this.s3 = new S3Client({
        region, endpoint, forcePathStyle,
        credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
      });
    }
    return this.s3;
  }
}
