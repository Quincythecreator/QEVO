import * as fs from "node:fs";
import * as path from "node:path";

/** What the learner sets once: the Notion connection's key and where "Wissen" is. */
export interface Config {
	token: string;
	/** ID or link of the data source "Wissen" or of its database. */
	dataSource: string;
}

const file = (directory: string) => path.join(directory, "config.json");
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function loadConfig(directory: string): Config {
	let saved: Record<string, unknown> = {};
	try { saved = JSON.parse(fs.readFileSync(file(directory), "utf8")) as Record<string, unknown>; }
	catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
	return { token: text(saved.token), dataSource: text(saved.dataSource) };
}

/** Atomic replace; the key is plaintext like the app's own API keys, so the file
 * is readable by its owner only. */
export function saveConfig(directory: string, config: Config): void {
	fs.mkdirSync(directory, { recursive: true });
	const temporary = `${file(directory)}.${process.pid}.tmp`;
	fs.writeFileSync(temporary, `${JSON.stringify(config, null, "\t")}\n`, { mode: 0o600 });
	fs.renameSync(temporary, file(directory));
}
