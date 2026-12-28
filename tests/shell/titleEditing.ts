import GLib from 'gi://GLib';

import { ExtensionState } from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

import type CopyousExtension from '../../src/extension.js';
import type { ClipboardEntry } from '../../src/lib/database/database.js';
import type { ClipboardScrollContainer } from '../../src/lib/ui/clipboardScrollContainer.js';
import type { ClipboardItem } from '../../src/lib/ui/items/clipboardItem.js';

const UUID = 'copyous@boerdereinar.dev';

// ExtensionState.ENABLED
const ENABLED = 1 as ExtensionState;

export const METRICS = {};

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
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

	const dialog = (extension.stateObj as CopyousExtension).clipboardDialog!;
	const container: ClipboardScrollContainer = dialog['_scrollView']['_scrollContainer'];

	const type = 'Text' as ClipboardEntry['type'];
	let id = 1_000_000;
	const add = (): ClipboardItem => {
		const datetime = GLib.DateTime.new_from_unix_utc(id);
		const entry = new Entry(id++, type, 'text', false, null, datetime);
		dialog.addEntry(entry);
		return container
			.get_children()
			.filter((c) => c instanceof Item)
			.find((c) => c.entry === entry)!;
	};
	const edit = async (): Promise<ClipboardItem> => {
		const item = add();
		container.focusChild(item, false);
		item['_header'].startEditing();
		item['_header']['_titleEntry']!.text = 'title';
		await Scripting.sleep(100);
		assert(item['_header'].isEditing, 'Title is not being edited');
		return item;
	};

	dialog.open();
	await Scripting.sleep(300);

	// Moving the focus saves the title
	const other = add();
	let item = await edit();
	other.grab_key_focus();
	assert(!item['_header'].isEditing, 'Editing was not finished');
	assert(item.entry.title === 'title', 'Title was not saved');

	// Each of these unmaps the item while its title is being edited, a regression crashes the shell
	item = await edit();
	item.entry.emit('delete');
	await Scripting.sleep(100);
	assert(!container.get_children().includes(item), 'Item was not removed');
	assert(!item['_header'].isEditing, 'Editing was not finished after removing the item');

	item = await edit();
	item.entry.emit('delete');
	item.destroy();
	await Scripting.sleep(100);

	item = await edit();
	item.destroy();
	await Scripting.sleep(100);

	item = await edit();
	item.entry.datetime = GLib.DateTime.new_from_unix_utc(1);
	await Scripting.sleep(100);
	assert(item.mapped, 'Item was not moved');
	assert(item.entry.title === 'title', 'Title was not saved after moving the item');
	assert(item.has_key_focus(), 'Item was not focused after moving it');

	item = await edit();
	item.hide();
	await Scripting.sleep(100);
	assert(item.entry.title === 'title', 'Title was not saved after hiding the item');

	await edit();
	dialog.clearEntries();
	await Scripting.sleep(100);

	item = await edit();
	dialog.close();
	await Scripting.sleep(500);
	assert(item.entry.title === 'title', 'Title was not saved after closing the dialog');
}
