import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../extension.js';
import { UserAgent, getCachePath } from '../common/constants.js';
import type { LinkMetadata } from '../database/database.js';

Gio._promisify(Soup.Session.prototype, 'send_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_async');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 64 * 1024;

export function isHttpUrl(url: string): boolean {
	try {
		const uri = GLib.uri_parse(url, GLib.UriFlags.NONE);
		const scheme = uri.get_scheme().toLowerCase();
		return scheme === 'http' || scheme === 'https';
	} catch {
		return false;
	}
}

function readStreamWithLimit(
	stream: Gio.InputStream,
	maxBytes: number,
	cancellable: Gio.Cancellable,
): Promise<Uint8Array | null> {
	const chunks: Uint8Array[] = [];
	let total = 0;

	const finish = (value: Uint8Array | null): Uint8Array | null => {
		try {
			stream.close(null);
		} catch {
			// Ignore close errors
		}
		return value;
	};

	const readNext = (): Promise<Uint8Array | null> => {
		const size = Math.min(STREAM_CHUNK_BYTES, maxBytes - total + 1);
		return stream.read_bytes_async(size, GLib.PRIORITY_DEFAULT, cancellable).then((bytes) => {
			if (bytes.get_size() === 0) {
				const out = new Uint8Array(total);
				let offset = 0;
				for (const chunk of chunks) {
					out.set(chunk, offset);
					offset += chunk.byteLength;
				}
				return finish(out);
			}

			const data = bytes.toArray();
			total += data.byteLength;
			if (total > maxBytes) {
				return finish(null);
			}

			chunks.push(data);
			return readNext();
		});
	};

	return readNext().catch((err: unknown) => {
		finish(null);
		throw err;
	});
}

export async function tryGetMetadata(
	ext: CopyousExtension,
	url: string,
	cancellable: Gio.Cancellable,
): Promise<LinkMetadata> {
	const empty: LinkMetadata = { title: null, description: null, image: null };

	let session: Soup.Session | null = null;
	try {
		if (!isHttpUrl(url)) return empty;

		const uri = GLib.uri_parse(url, GLib.UriFlags.NONE);

		// Create request
		session = new Soup.Session({ user_agent: UserAgent, idle_timeout: 5 });
		const message = Soup.Message.new_from_uri('GET', uri);
		// https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Accept
		message.request_headers.append('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');

		// Send request
		const response = await session.send_async(message, GLib.PRIORITY_DEFAULT, cancellable);
		if (response == null) return empty;

		// Check if the response is an image
		const [contentType] = message.response_headers.get_content_type();
		if (contentType && Gio.content_type_is_a(contentType, 'image/*')) {
			// Since the response has already been received, write image to cache
			const imagePath = getLinkImagePath(ext, url);
			if (imagePath == null) return empty;

			if (!imagePath.query_exists(cancellable)) {
				const imageData = await readStreamWithLimit(response, MAX_IMAGE_BYTES, cancellable);
				if (imageData == null) return empty;

				await imagePath.replace_contents_async(
					imageData,
					null,
					false,
					Gio.FileCreateFlags.REPLACE_DESTINATION,
					cancellable,
				);
			}

			return { title: null, description: null, image: url };
		}

		// Download page
		if (!contentType || !Gio.content_type_is_a(contentType, 'text/html')) return empty;

		const data = await readStreamWithLimit(response, MAX_HTML_BYTES, cancellable);
		if (data == null) return empty;

		// Extract metadata
		const text = new TextDecoder().decode(data);

		// This regex is enough for most cases without having to resort to using a HTML parser
		const metaRegex = /<meta\s+(?:property|name)="([^"]*?)"\s+content="([^"]*?)"/gm;
		const reverseMetaRegex = /<meta\s+content="([^"]*?)"\s+(?:property|name)="([^"]*?)"/gm;
		const meta: Record<string, string> = {};
		for (const match of text.matchAll(metaRegex)) meta[match[1]!] = match[2]!;
		for (const match of text.matchAll(reverseMetaRegex)) meta[match[2]!] = match[1]!;

		// Title
		let title = meta['title'] ?? meta['og:title'] ?? meta['twitter:title'] ?? null;
		if (title == null) {
			const titleRegex = /<title>\s*(.*?)\s*<\/title>/s;
			const titleMatch = text.match(titleRegex);
			title = titleMatch ? titleMatch[1]! : null;
		}

		// Description
		let description = meta['description'] ?? meta['og:description'] ?? meta['twitter:description'] ?? null;

		// Image
		let image =
			meta['image'] ??
			meta['og:image'] ??
			meta['og:image:url'] ??
			meta['og:image:secure_url'] ??
			meta['twitter:image'] ??
			null;
		if (image) {
			try {
				// Resolve relative image paths
				const resolved = uri.parse_relative(image, GLib.UriFlags.NONE).to_string();
				image = isHttpUrl(resolved) ? resolved : null;
			} catch {
				image = null;
			}
		}

		// Escape
		title = title ? decodeHtml(title).trim() : null;
		description = description ? decodeHtml(description).trim() : null;

		return { title: title, description: description, image: image };
	} catch (err) {
		if (!cancellable.is_cancelled()) ext.logger.error('Failed to get metadata', err);
	} finally {
		session?.abort();
	}

	return empty;
}

const HtmlEntities: Record<string, string> = {
	lt: '<',
	gt: '>',
	amp: '&',
	quot: '"',
	apos: "'",
	nbsp: '\u00a0',
	mdash: '—',
	ndash: '–',
};

export function decodeHtml(html: string): string {
	return html.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
		if (entity.startsWith('#x')) {
			const codePoint = Number.parseInt(entity.slice(2), 16);
			return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
		}
		if (entity.startsWith('#')) {
			const codePoint = Number.parseInt(entity.slice(1), 10);
			return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
		}
		return HtmlEntities[entity] ?? match;
	});
}

export function getLinkImagePath(ext: Extension, url: string): Gio.File | null {
	const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, url, url.length);
	if (checksum == null) return null;

	const cacheDir = getCachePath(ext);
	if (!cacheDir.query_exists(null)) cacheDir.make_directory_with_parents(null);

	return cacheDir.get_child(checksum);
}

export async function tryGetLinkImage(
	ext: CopyousExtension,
	url: string,
	cancellable: Gio.Cancellable,
): Promise<Gio.File | null> {
	let session: Soup.Session | null = null;
	try {
		if (!isHttpUrl(url)) return null;

		const uri = GLib.uri_parse(url, GLib.UriFlags.NONE);

		// Check if image is already cached
		const imagePath = getLinkImagePath(ext, url);
		if (imagePath == null) return null;
		if (imagePath.query_exists(cancellable)) return imagePath;

		// Otherwise download image
		session = new Soup.Session({ user_agent: UserAgent, idle_timeout: 5 });
		const message = Soup.Message.new_from_uri('GET', uri);

		// https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Accept
		message.request_headers.append(
			'Accept',
			'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5',
		);

		// Send request
		const response = await session.send_async(message, GLib.PRIORITY_DEFAULT, cancellable);
		if (response == null) return null;

		// Check if the response is an image before reading body
		const [contentType] = message.response_headers.get_content_type();
		if (contentType == null || !contentType.startsWith('image/')) {
			response.close(null);
			return null;
		}

		const data = await readStreamWithLimit(response, MAX_IMAGE_BYTES, cancellable);
		if (data == null) return null;

		// Write to cache
		await imagePath.replace_contents_async(data, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable);
		return imagePath;
	} catch {
		if (!cancellable.is_cancelled()) ext.logger.error('Failed to get link image');
	} finally {
		session?.abort();
	}

	return null;
}
