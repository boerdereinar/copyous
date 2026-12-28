import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import System from 'system';

import type CopyousExtension from '../../src/extension.js';
import type { FilePreviewVisibility } from '../../src/lib/common/settings.js';
import type { ClipboardEntry } from '../../src/lib/database/database.js';
import type { ClipboardScrollContainer } from '../../src/lib/ui/clipboardScrollContainer.js';
import type { ClipboardItem } from '../../src/lib/ui/items/clipboardItem.js';

const UUID = 'copyous@boerdereinar.dev';

// ExtensionState.ENABLED
const ENABLED = 1 as ExtensionState;

// FilePreviewVisibility.FileInfoOnly
const FILE_INFO_ONLY = 1 as FilePreviewVisibility;

export const METRICS = {
	copyousRetainedActors: {
		description: 'Item actors still in memory after being removed',
		units: 'actors',
		value: 0,
	},
};

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

async function collectGarbage() {
	for (let i = 0; i < 5; i++) {
		System.gc();
		// eslint-disable-next-line no-await-in-loop
		await Scripting.sleep(50);
	}
}

export async function run() {
	for (let i = 0; i < 100 && Main.extensionManager.lookup(UUID)?.state !== ENABLED; i++) {
		// eslint-disable-next-line no-await-in-loop
		await Scripting.sleep(100);
	}
	const extension = Main.extensionManager.lookup(UUID);
	assert(extension?.state === ENABLED, 'Extension is not enabled');
	await Scripting.sleep(500);

	// Import the installed modules, so that classes match those of the running extension
	const uri = extension.dir.get_uri();
	const { ClipboardEntry: Entry } = (await import(`${uri}/lib/database/database.js`)) as {
		ClipboardEntry: typeof ClipboardEntry;
	};
	const { ClipboardItem: Item } = (await import(`${uri}/lib/ui/items/clipboardItem.js`)) as {
		ClipboardItem: typeof ClipboardItem;
	};

	const ext = extension.stateObj as CopyousExtension;
	const dialog = ext.clipboardDialog!;
	const container: ClipboardScrollContainer = dialog['_scrollView']['_scrollContainer'];
	const items = () => container.get_children().filter((c) => c instanceof Item);

	let id = 1_000_000;
	const add = (type: string, content: string): ClipboardItem => {
		const datetime = GLib.DateTime.new_from_unix_utc(id);
		const entry = new Entry(id++, type as ClipboardEntry['type'], content, false, null, datetime);
		dialog.addEntry(entry);
		return items().find((i) => i.entry === entry)!;
	};

	// Removed items are destroyed and released
	const contents = {
		Text: 'text',
		Code: 'let a = 1;\nlet b = 2;',
		Image: 'file:///missing.png',
		File: 'file:///missing.txt',
		Files: 'file:///usr/bin\nfile:///usr/lib',
		Link: 'https://copyous.invalid',
		Character: 'a',
		Color: '#ff0000',
	};
	const actors: WeakRef<Clutter.Actor>[] = [];
	let destroyed = 0;
	const onDestroy = () => destroyed++;
	const populate = () => {
		for (const [type, content] of Object.entries(contents)) {
			const item = add(type, content);
			item.connect('destroy', onDestroy);
			actors.push(new WeakRef<Clutter.Actor>(item));
			// Nested label with its own external handlers
			if (type === 'Code') actors.push(new WeakRef<Clutter.Actor>(item['_content'].get_first_child()!));
		}
		assert(items().length === Object.keys(contents).length, 'Not all items were added');
	};

	populate();
	items().forEach((item) => item.entry.emit('delete'));
	populate();
	dialog.clearEntries();
	assert(items().length === 0, 'Items were not removed');
	await collectGarbage();
	METRICS.copyousRetainedActors.value = actors.filter((ref) => ref.deref()).length;
	assert(destroyed === Object.keys(contents).length * 2, `Only ${destroyed} removed items were destroyed`);
	assert(METRICS.copyousRetainedActors.value === 0, `${METRICS.copyousRetainedActors.value} actors were retained`);

	// Changes to the entry of a removed item do not add the item again
	const { entry } = add('Text', 'stale');
	dialog.clearEntries();
	entry.datetime = GLib.DateTime.new_now_utc();
	entry.content = 'changed';
	assert(items().length === 0, 'Removed item was added again');

	// Focus moves to the next item, the previous item and finally to the search entry
	dialog.open();
	await Scripting.sleep(300);
	const [last, middle, first] = [add('Text', '1'), add('Text', '2'), add('Text', '3')];
	container.focusChild(middle, false);
	middle.entry.emit('delete');
	assert(last.has_key_focus(), 'Next item was not focused');
	last.entry.emit('delete');
	assert(first.has_key_focus(), 'Previous item was not focused');
	first.entry.emit('delete');
	assert(global.stage.key_focus instanceof Clutter.Text, 'Search entry was not focused');

	// Remove an item while its menu is open
	const menu = dialog['_clipboardItemMenu'];
	const item = add('Text', 'menu');
	item.emit('open-menu', 100, 100, 0, 0);
	assert(menu.isOpen, 'Menu was not opened');
	item.entry.emit('delete');
	menu.close();
	assert(!menu.isOpen, 'Menu was not closed');

	// Remove an item while its media is being probed, a regression blocks the main loop
	const path = GLib.build_filenamev([GLib.get_user_cache_dir(), 'copyous-test.mp4']);
	GLib.file_set_contents(path, 'video');
	ext.settings.get_child('file-item').set_enum('file-preview-visibility', FILE_INFO_ONLY);
	const probe = ext.mediaProbe.probe.bind(ext.mediaProbe);
	const probed = new Promise<void>((resolve) => {
		ext.mediaProbe.probe = (...args) => {
			const result = probe(...args);
			resolve();
			return result;
		};
	});
	const file = add('File', GLib.filename_to_uri(path, null));
	await probed;
	file.entry.emit('delete');
	assert(items().length === 0, 'File item was not removed');

	dialog.close();
	await Scripting.sleep(500);
}
