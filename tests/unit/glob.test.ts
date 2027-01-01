import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { globToRegex } from '../../src/lib/common/glob.ts';

describe('globToRegex', () => {
	it('matches literal text and escapes regex metacharacters', () => {
		const re = new RegExp(globToRegex('file.name+(1).txt'));
		assert.equal(re.test('file.name+(1).txt'), true);
		assert.equal(re.test('fileXname+(1).txt'), false);
	});

	it('handles single star wildcard without crossing slashes', () => {
		const re = new RegExp(globToRegex('*.ts'));
		assert.equal(re.test('index.ts'), true);
		assert.equal(re.test('src/index.ts'), false);
	});

	it('handles globstar ** across directories', () => {
		const re = new RegExp(globToRegex('src/**/*.ts'));
		assert.equal(re.test('src/index.ts'), true);
		assert.equal(re.test('src/lib/common/glob.ts'), true);
		assert.equal(re.test('tests/glob.ts'), false);
	});

	it('handles ? wildcard and character classes including negation', () => {
		const q = new RegExp(globToRegex('a?c'));
		assert.equal(q.test('abc'), true);
		assert.equal(q.test('a/c'), false);
		assert.equal(q.test('ac'), false);

		const cls = new RegExp(globToRegex('file[!0-9].txt'));
		assert.equal(cls.test('filea.txt'), true);
		assert.equal(cls.test('file3.txt'), false);
	});

	it('expands braces and combines multiple patterns', () => {
		const re = new RegExp(globToRegex('*.{js,ts}', 'README.md'));
		assert.equal(re.test('main.js'), true);
		assert.equal(re.test('main.ts'), true);
		assert.equal(re.test('README.md'), true);
		assert.equal(re.test('main.css'), false);
	});
});
