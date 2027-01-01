import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Color, ColorSpace } from '../../src/lib/common/color.ts';

describe('Color', () => {
	it('parses hex, rgb, hsl, and named colors', () => {
		const hex = Color.parse('#ff0080');
		assert.ok(hex);
		const rgbFromHex = hex.toColor(ColorSpace.Rgb);
		assert.equal(rgbFromHex.c1, 255);
		assert.equal(rgbFromHex.c2, 0);
		assert.equal(rgbFromHex.c3, 128);

		const shortHex = Color.parse('#0f0');
		assert.ok(shortHex);
		assert.equal(shortHex.toColor(ColorSpace.Rgb).c2, 255);

		const rgb = Color.parse('rgb(10, 20, 30)');
		assert.ok(rgb);
		assert.equal(rgb.c1, 10);
		assert.equal(rgb.c2, 20);
		assert.equal(rgb.c3, 30);

		const hsl = Color.parse('hsl(0, 100%, 50%)');
		assert.ok(hsl);
		assert.equal(hsl.toColor(ColorSpace.Rgb).c1, 255);
		assert.equal(hsl.toColor(ColorSpace.Rgb).c2, 0);

		const named = Color.parse('rebeccapurple');
		assert.ok(named);
		assert.equal(named.toColor(ColorSpace.Hex).toString().toLowerCase(), '#663399');
	});

	it('returns null for invalid color strings', () => {
		assert.equal(Color.parse('not-a-color'), null);
		assert.equal(Color.parse('#12345'), null);
		assert.equal(Color.parse(''), null);
	});
});
