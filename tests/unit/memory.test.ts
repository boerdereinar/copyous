import './gjs-mock.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import GLib from 'gi://GLib';

import { ItemType, Tag } from '../../src/lib/common/constants.ts';
import { ClipboardHistory } from '../../src/lib/common/settings.ts';
import { MemoryDatabase } from '../../src/lib/database/memory.ts';

describe('MemoryDatabase', () => {
	it('starts ids at 1 and orders entries in LIFO stack order on same timestamp', async () => {
		const db = new MemoryDatabase();
		const fixedTime = GLib.DateTime.new_from_unix_utc(1_700_000_000);

		const first = await db.insert(ItemType.Text, 'first');
		const second = await db.insert(ItemType.Text, 'second');
		const third = await db.insert(ItemType.Text, 'third');
		assert.ok(first && second && third);
		assert.equal(first.id, 1);
		assert.equal(second.id, 2);
		assert.equal(third.id, 3);

		first.datetime = fixedTime;
		second.datetime = fixedTime;
		third.datetime = fixedTime;

		const entries = await db.entries();
		assert.deepEqual(
			entries.map((e) => e.content),
			['third', 'second', 'first'],
		);
	});

	it('detects conflicts correctly without treating self-update as a conflict', async () => {
		const db = new MemoryDatabase();
		const a = await db.insert(ItemType.Text, 'alpha');
		const b = await db.insert(ItemType.Text, 'beta');
		assert.ok(a && b);

		// Same content on same entry is NOT a conflict
		assert.equal(await db.updateProperty(a, 'content'), -1);

		// Updating to another entry's content IS a conflict
		a.content = 'beta';
		assert.equal(await db.updateProperty(a, 'content'), b.id);

		// Type change updates key cleanly
		a.content = 'alpha';
		a.type = ItemType.Code;
		assert.equal(await db.updateProperty(a, 'type'), -1);
		assert.equal(await db.selectConflict({ type: ItemType.Code, content: 'alpha' }), a.id);
		assert.equal(await db.selectConflict({ type: ItemType.Text, content: 'alpha' }), null);
	});

	it('protects pinned and tagged items during clear and deleteOldest', async () => {
		const db = new MemoryDatabase();
		const e1 = await db.insert(ItemType.Text, 'one');
		const e2 = await db.insert(ItemType.Text, 'two');
		const e3 = await db.insert(ItemType.Text, 'three');
		assert.ok(e1 && e2 && e3);

		const old = GLib.DateTime.new_from_unix_utc(1_000);
		e1.datetime = old;
		e1.pinned = true;
		e2.datetime = old;
		e2.tag = Tag.Blue;
		e3.datetime = old;

		const deletedOldest = await db.deleteOldest(0, 60);
		assert.deepEqual(deletedOldest, [e3.id]);

		const deletedClear = await db.clear(ClipboardHistory.KeepPinnedAndTagged);
		assert.deepEqual(deletedClear, []);

		const remaining = await db.entries();
		assert.equal(remaining.length, 2);
	});
});
