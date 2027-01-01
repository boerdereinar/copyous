import './gjs-mock.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decodeHtml, isHttpUrl } from '../../src/lib/misc/link.ts';

describe('decodeHtml', () => {
	it('decodes named HTML entities', () => {
		assert.equal(decodeHtml('&lt;div&gt;&quot;hi&quot; &amp; &apos;bye&apos;&lt;/div&gt;'), '<div>"hi" & \'bye\'</div>');
		assert.equal(decodeHtml('a &mdash; b &ndash; c&nbsp;d'), 'a — b – c\u00a0d');
	});

	it('decodes decimal and hexadecimal numeric entities', () => {
		assert.equal(decodeHtml('it&#39;s &#8211; cool'), "it's – cool");
		assert.equal(decodeHtml('it&#x27;s &#x1F600;'), "it's 😀");
	});

	it('does not double-decode &amp; entities', () => {
		assert.equal(decodeHtml('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
		assert.equal(decodeHtml('&amp;#39;'), '&#39;');
	});

	it('preserves unknown entities and out-of-range code points', () => {
		assert.equal(decodeHtml('&notanentity; &#x99999999;'), '&notanentity; &#x99999999;');
	});
});

describe('isHttpUrl', () => {
	it('accepts http and https URLs only', () => {
		assert.equal(isHttpUrl('https://example.com/page'), true);
		assert.equal(isHttpUrl('http://example.com'), true);
		assert.equal(isHttpUrl('file:///etc/passwd'), false);
		assert.equal(isHttpUrl('javascript:alert(1)'), false);
		assert.equal(isHttpUrl('httpfoo://example.com'), false);
		assert.equal(isHttpUrl('not a url'), false);
	});
});
