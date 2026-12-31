import './gjs-mock.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import GLib from 'gi://GLib';

import {
	ActionOutput,
	countDifference,
	defaultConfig,
	findActionById,
	findDefaultAction,
	mergeConfig,
	testAction,
} from '../../src/lib/common/actions.ts';
import type { ActionConfig, CommandAction } from '../../src/lib/common/actions.ts';
import { ItemType } from '../../src/lib/common/constants.ts';
import { ClipboardEntry } from '../../src/lib/database/database.ts';

const mockExt = { gettext: (s: string) => s } as never;

function makeEntry(type: ItemType, content: string): ClipboardEntry {
	return new ClipboardEntry(1, type, content, false, null, GLib.DateTime.new_now_utc());
}

describe('actions', () => {
	it('quotes positional argument and uses line-delimited xargs in defaultConfig', () => {
		const config = defaultConfig(mockExt);
		const openFiles = findActionById(config, 'open-with-files') as CommandAction | undefined;
		const openDefault = findActionById(config, 'open-with-default') as CommandAction | undefined;
		const openBrowser = findActionById(config, 'open-with-browser') as CommandAction | undefined;

		assert.equal(openFiles?.command, 'nautilus -s "$1"');
		assert.equal(openDefault?.command, "xargs -r -d '\\n' xdg-open");
		assert.equal(openBrowser?.command, "xargs -r -d '\\n' xdg-open");
	});

	it('filters actions by item type and regex pattern', () => {
		const action: CommandAction = {
			kind: 'command',
			id: 'match-url',
			name: 'URL',
			types: [ItemType.Text, ItemType.Link],
			pattern: '^https://',
			command: 'echo "$1"',
			output: ActionOutput.Copy,
		};

		assert.equal(testAction(makeEntry(ItemType.Link, 'https://example.com'), action), true);
		assert.equal(testAction(makeEntry(ItemType.Link, 'http://example.com'), action), false);
		assert.equal(testAction(makeEntry(ItemType.Image, 'https://example.com'), action), false);
	});

	it('finds default actions and safely merges configs without duplicating ids', () => {
		const base: ActionConfig = {
			actions: [
				{
					name: 'Open',
					actions: [
						{
							kind: 'command',
							id: 'a',
							name: 'A',
							command: 'echo a',
							output: ActionOutput.Ignore,
						} as CommandAction,
					],
				},
			],
			defaults: { [ItemType.Text]: 'a' },
		};
		const extra: ActionConfig = {
			actions: [
				{
					name: 'Open',
					actions: [
						{
							kind: 'command',
							id: 'a',
							name: 'A duplicate',
							command: 'echo dup',
							output: ActionOutput.Ignore,
						} as CommandAction,
						{
							kind: 'command',
							id: 'b',
							name: 'B',
							command: 'echo b',
							output: ActionOutput.Copy,
						} as CommandAction,
					],
				},
			],
		};

		assert.equal(countDifference(base, extra), 1);
		assert.equal(findDefaultAction(base, makeEntry(ItemType.Text, 'hi'))?.id, 'a');

		const merged = mergeConfig(base, extra);
		assert.ok(findActionById(merged, 'a'));
		assert.ok(findActionById(merged, 'b'));
		assert.equal(merged.actions.length, 1);
	});
});
