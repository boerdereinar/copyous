import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

// Polyfill GJS Math.clamp helper when running under Node
if (typeof (Math as { clamp?: unknown }).clamp !== 'function') {
	(Math as { clamp: (value: number, min: number, max: number) => number }).clamp = (value, min, max) =>
		Math.min(Math.max(value, min), max);
}

const MOCK_MODULES: Record<string, string> = {
	'gi://GLib': `
		export class DateTime {
			constructor(ms) {
				this._ms = ms;
			}
			static new_now_utc() {
				return new DateTime(Date.now());
			}
			static new_from_unix_utc(sec) {
				return new DateTime(sec * 1000);
			}
			static new_from_iso8601(str) {
				return new DateTime(Date.parse(str));
			}
			add_minutes(minutes) {
				return new DateTime(this._ms + minutes * 60_000);
			}
			compare(other) {
				return Math.sign(this._ms - other._ms);
			}
			equal(other) {
				return this._ms === other._ms;
			}
			to_utc() {
				return this;
			}
			format_iso8601() {
				return new Date(this._ms).toISOString();
			}
		}
		export const PRIORITY_DEFAULT = 0;
		export const UriFlags = { NONE: 0 };
		export const ChecksumType = { MD5: 0 };
		export default {
			DateTime,
			PRIORITY_DEFAULT,
			UriFlags,
			ChecksumType,
			get_environ: () => [],
			environ_getenv: () => null,
			compute_checksum_for_string: () => 'mock-checksum',
			uri_parse: (url) => {
				const parsed = new URL(url);
				return {
					get_scheme: () => parsed.protocol.slice(0, -1),
					parse_relative: (rel) => ({ to_string: () => new URL(rel, url).toString() }),
				};
			},
		};
	`,
	'gi://GObject': `
		export class Object {
			constructor() {}
			connect() { return 0; }
			connectObject() {}
			disconnect() {}
			disconnectObject() {}
			emit() {}
			notify() {}
		}
		export const ParamFlags = { READABLE: 1, WRITABLE: 2, READWRITE: 3 };
		export const ParamSpec = {
			int: () => ({}),
			string: () => ({}),
			boolean: () => ({}),
			boxed: () => ({}),
			jsobject: () => ({}),
		};
		export const TYPE_STRING = 'string';
		export const TYPE_INT = 'int';
		export const TYPE_JSOBJECT = 'jsobject';
		export function registerClass(_options, cls) {
			return cls ?? _options;
		}
		export default {
			Object,
			ParamFlags,
			ParamSpec,
			TYPE_STRING,
			TYPE_INT,
			TYPE_JSOBJECT,
			registerClass,
		};
	`,
	'gi://Gio': `
		export class File {
			prototype = {};
			static new_for_path(p) { return new File(p); }
			constructor(p = '') { this.path = p; }
			query_exists() { return false; }
			get_parent() { return new File(''); }
			make_directory_with_parents() {}
			replace_contents() {}
			async load_contents_async() { return [new Uint8Array(), null]; }
			async replace_async() { return { splice_async: async () => {} }; }
			async replace_contents_async() {}
		}
		export class InputStream {
			read_bytes_async() {}
			close() {}
		}
		export class OutputStream {}
		export const OutputStreamSpliceFlags = { CLOSE_SOURCE: 1, CLOSE_TARGET: 2 };
		export const FileCreateFlags = { REPLACE_DESTINATION: 1 };
		export const SettingsBindFlags = { DEFAULT: 0 };
		export default {
			File,
			InputStream,
			OutputStream,
			OutputStreamSpliceFlags,
			FileCreateFlags,
			SettingsBindFlags,
			_promisify: () => {},
			content_type_is_a: () => false,
		};
	`,
	'gi://Soup': `
		export class Session {
			abort() {}
			async send_async() { return null; }
			async send_and_read_async() { return null; }
		}
		export class Message {
			static new_from_uri() {
				return {
					request_headers: { append: () => {} },
					response_headers: { get_content_type: () => [null] },
				};
			}
		}
		export default { Session, Message };
	`,
};

function adaptTsForStripOnly(source: string): string {
	let out = source;

	// Strip GJS @registerClass(...) decorators
	if (out.includes('@registerClass(')) {
		out = out.replace(/@registerClass\((?:[\s\S]*?)\)\s*(?=export\s+class|class)/g, '');
	}

	// Convert TypeScript `import Alias = Namespace.Member;` to `const Alias = Namespace.Member;`
	out = out.replace(/^import\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$.]*);/gm, 'const $1 = $2;');

	// Convert constructor parameter properties (`public|private|protected [readonly] name: Type`)
	out = out.replace(
		/((?:public|private|protected)\s+)?constructor\s*\(([^)]*)\)\s*\{/g,
		(match, mod: string | undefined, rawParams: string) => {
			const assigns: string[] = [];
			const cleaned = rawParams.replace(
				/(?:public|private|protected)\s+(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*:/g,
				(_m, name: string) => {
					assigns.push(`this.${name} = ${name};`);
					return `${name}:`;
				},
			);
			if (assigns.length === 0) return match;
			return `${mod ?? ''}constructor(${cleaned}) {`;
		},
	);

	// Insert parameter property assignments right after super() if present, else at start of constructor body
	if (source !== out) {
		const ctorRegex = /constructor\s*\(([^)]*)\)\s*\{/g;
		const originalCtors = [...source.matchAll(ctorRegex)];
		let idx = 0;
		out = out.replace(/constructor\s*\(([^)]*)\)\s*\{(\s*(?:super\([^)]*\);)?)/g, (m, _params, after: string) => {
			const origParams = originalCtors[idx++]?.[1] ?? '';
			const names: string[] = [];
			for (const p of origParams.matchAll(/(?:public|private|protected)\s+(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*:/g)) {
				names.push(p[1]!);
			}
			if (names.length === 0) return m;
			return `${m} ${names.map((n) => `this.${n} = ${n};`).join(' ')}`;
		});
	}

	return out;
}

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier in MOCK_MODULES) {
			return { url: `gjs-mock:${specifier}`, shortCircuit: true };
		}
		if (specifier.startsWith('resource://')) {
			return { url: 'gjs-mock:resource', shortCircuit: true };
		}
		// Rewrite .js imports to .ts when targeting src/
		if (specifier.endsWith('.js') && context.parentURL?.includes('/src/')) {
			try {
				return nextResolve(specifier.replace(/\.js$/, '.ts'), context);
			} catch {
				// Fallback to default resolution
			}
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url === 'gjs-mock:resource') {
			return {
				format: 'module',
				source: 'export class Extension {} export const gettext = (s) => s; export default {};',
				shortCircuit: true,
			};
		}
		if (url.startsWith('gjs-mock:')) {
			const key = url.slice('gjs-mock:'.length);
			return { format: 'module', source: MOCK_MODULES[key] ?? 'export default {};', shortCircuit: true };
		}
		if (url.startsWith('file://') && url.endsWith('.ts') && url.includes('/src/')) {
			const source = readFileSync(fileURLToPath(url), 'utf8');
			const adapted = adaptTsForStripOnly(source);
			if (adapted !== source) {
				return { format: 'module-typescript', source: adapted, shortCircuit: true };
			}
		}
		return nextLoad(url, context);
	},
});
