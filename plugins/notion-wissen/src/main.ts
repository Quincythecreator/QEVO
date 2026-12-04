import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { Status } from "./backend.ts";

export function activate(ctx: PluginFrontendContext): () => void {
	return ctx.registerSettings(async (container, signal) => {
		let status = await ctx.call<Status>("status");
		if (signal.aborted) return;
		const fields = document.createElement("div"), actions = document.createElement("div"), result = document.createElement("pre");
		actions.style.cssText = "display:flex;gap:8px;margin-top:16px";
		result.style.cssText = "margin-top:12px;white-space:pre-wrap;font:inherit;font-size:0.8125rem;line-height:1.5;color:var(--foreground)";
		result.setAttribute("role", "status");
		container.append(fields, actions, result);

		const save = async (patch: Partial<{ token: string; dataSource: string }>) => {
			status = await ctx.call<Status>("save", patch);
			result.textContent = "";
			publish();
		};
		const rows = () => ({ rows: [{
			key: "token", type: "text" as const, label: "Notion-Schlüssel",
			description: status.connected
				? "Gespeichert. Ein neuer Schlüssel ersetzt ihn."
				: "Schlüssel der internen Notion-Verbindung (beginnt mit ntn_). Er bleibt auf diesem Gerät und geht nur an api.notion.com.",
			// The saved key is never shown again; the field only takes a new one.
			value: "",
			onChange: (value: string) => (value.trim() ? save({ token: value }) : undefined),
		}, {
			key: "dataSource", type: "text" as const, label: "Datenbank „Wissen“",
			description: "Link oder ID der Datenbank in Notion.",
			value: status.dataSource,
			onChange: (value: string) => save({ dataSource: value }),
		}] });
		const settings = ctx.ui.mountSettingsRows(fields, rows(), { signal });
		const check = ctx.ui.mountButton(actions, {
			label: "Verbindung prüfen", variant: "outline",
			onClick: async () => {
				result.textContent = "Notion wird gelesen …";
				try { result.textContent = (await ctx.call<{ text: string }>("check")).text || "Notion antwortet, aber „Wissen“ hat kein Fach."; }
				catch (error) { result.textContent = error instanceof Error ? error.message : String(error); }
			},
		}, { signal });
		const remove = ctx.ui.mountButton(actions, {
			label: "Schlüssel löschen", variant: "ghost", disabled: !status.connected,
			onClick: () => save({ token: "" }),
		}, { signal });
		function publish() {
			settings.update(rows());
			remove.update({ disabled: !status.connected });
		}
		return () => { settings.dispose(); check.dispose(); remove.dispose(); };
	});
}
