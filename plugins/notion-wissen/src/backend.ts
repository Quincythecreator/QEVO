import type { PluginBackendContext } from "learnharness-plugin-api";
import { loadConfig, saveConfig, type Config } from "./config.ts";
import { createWissen, type Wissen } from "./notion.ts";
import { createWissenTools, instructions } from "./tools.ts";

/** What the settings page may know: never the key itself. */
export interface Status { connected: boolean; dataSource: string }

const AGENTS = ["prober", "teacher", "practice"] as const;

export function activate(ctx: PluginBackendContext): () => void {
	let config = loadConfig(ctx.dataDirectory);
	let wissen: Wissen | undefined;
	const tools = createWissenTools(() => wissen ??= createWissen(config));
	const status = (): Status => ({ connected: Boolean(config.token), dataSource: config.dataSource });

	/** Instructions and tools exist only while Notion is connected, so an
	 * unconnected plugin costs the agents no prompt text. */
	let registered: Array<() => void> = [];
	const apply = () => {
		wissen = undefined;
		for (const unregister of registered.splice(0)) unregister();
		if (!config.token || !config.dataSource) return;
		registered = [
			ctx.registerInstructions({ agents: [...AGENTS], text: instructions }),
			ctx.registerTools({ agents: [...AGENTS], create: () => tools.tools() }),
		];
	};
	apply();

	const handlers = [
		ctx.handle("status", status),
		ctx.handle("save", input => {
			const patch = (input && typeof input === "object" ? input : {}) as Partial<Record<keyof Config, unknown>>;
			const next = { ...config };
			for (const key of ["token", "dataSource"] as const) {
				if (patch[key] === undefined) continue;
				if (typeof patch[key] !== "string") throw new Error(`${key} must be a string.`);
				next[key] = patch[key].trim();
			}
			saveConfig(ctx.dataDirectory, next);
			config = next;
			apply();
			return status();
		}),
		ctx.handle("check", async () => ({ text: await tools.uebersicht(ctx.signal) })),
	];
	return () => { for (const unregister of [...registered.splice(0), ...handlers]) unregister(); };
}
