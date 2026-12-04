/** Notion-Wissen plugin: the agents' two tools against a fake Notion API. The fake
 * answers the same four endpoints the plugin calls and evaluates the query filter,
 * so a wrong filter or a missing header fails here rather than against Notion. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { activate } from "../plugins/notion-wissen/src/backend.ts";
import { fuerModell } from "../plugins/notion-wissen/src/markdown.ts";
import { createWissen, NOTION_VERSION } from "../plugins/notion-wissen/src/notion.ts";
import { createWissenTools, instructions } from "../plugins/notion-wissen/src/tools.ts";

const DATA_SOURCE = "11111111-2222-3333-4444-555555555555";
const DATABASE = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const TOKEN = "ntn_test";

interface FakeSeite { nr: number; name: string; typ: string; zentrale: string; thema: string; kurz?: string; auch?: string; klausur?: string; markdown?: string }
const uuid = (nr: number) => `00000000-0000-0000-0000-${String(nr).padStart(12, "0")}`;
const id = (nr: number) => uuid(nr).replace(/-/g, "");

const STEHT_AN = "📝 steht an · 08.12.2026 · noch 4 Tage";
const GESCHRIEBEN = "✅ geschrieben · 01.10.2026";
const schule = (): FakeSeite[] => [
	{ nr: 1, name: "Kontenabschluss", typ: "Lernseite", zentrale: "Rechnungswesen", thema: "Kontenabschluss", kurz: "Am Jahresende schließt man jedes Konto ab.", klausur: STEHT_AN, markdown: "## Kurz gesagt\n\nAm Jahresende schließt man jedes Konto ab." },
	{ nr: 2, name: "Inventur", typ: "Lernseite", zentrale: "Rechnungswesen", thema: "Inventur", klausur: GESCHRIEBEN },
	{ nr: 3, name: "Saldo", typ: "Fachwort", zentrale: "Rechnungswesen", thema: "Kontenabschluss", kurz: "Der Unterschied beider Kontoseiten.", auch: "Endbestand", klausur: "noch kein Klausurtermin", markdown: "## Kurz gesagt\n\nDer Saldo ist der Unterschied beider Kontoseiten." },
	{ nr: 4, name: "Inventar", typ: "Fachwort", zentrale: "Rechnungswesen", thema: "Inventur" },
	{ nr: 5, name: "Steuertipps", typ: "Wissensseite", zentrale: "Rechnungswesen", thema: "Kontenabschluss" },
	{ nr: 6, name: "Güterarten", typ: "Lernseite", zentrale: "WAT", thema: "Güterarten", klausur: STEHT_AN },
	{ nr: 7, name: "Osmose", typ: "Lernseite", zentrale: "Biologie", thema: "Osmose", klausur: "noch kein Klausurtermin" },
];

type Filter = { and?: Filter[]; or?: Filter[]; property?: string; select?: { equals: string } };
function fakeNotion(options: { seiten?: FakeSeite[]; pageSize?: number; respond?: (url: URL, attempt: number) => Response | undefined } = {}) {
	const state = { seiten: options.seiten ?? schule(), requests: [] as { method: string; path: string; headers: Headers }[] };
	const select = (name: string) => ({ type: "select", select: name ? { name } : null });
	const richText = (text = "") => ({ type: "rich_text", rich_text: text ? [{ plain_text: text }] : [] });
	const page = (seite: FakeSeite) => ({
		object: "page", id: uuid(seite.nr), last_edited_time: "2026-12-04T09:00:00.000Z",
		properties: {
			Name: { type: "title", title: [{ plain_text: seite.name }] },
			Typ: select(seite.typ), Zentrale: select(seite.zentrale), Thema: select(seite.thema),
			"Kurz gesagt": richText(seite.kurz), "Andere Namen": richText(seite.auch),
			Klausur: { type: "formula", formula: { type: "string", string: seite.klausur ?? "" } },
		},
	});
	const matches = (seite: FakeSeite, filter: Filter): boolean => {
		if (filter.and) return filter.and.every(part => matches(seite, part));
		if (filter.or) return filter.or.some(part => matches(seite, part));
		const value = { Typ: seite.typ, Zentrale: seite.zentrale, Thema: seite.thema }[filter.property ?? ""];
		return value === filter.select?.equals;
	};
	const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
	const attempts = new Map<string, number>();
	const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input)), headers = new Headers(init?.headers), method = init?.method ?? "GET";
		const route = url.pathname.replace("/v1", "");
		state.requests.push({ method, path: route, headers });
		const attempt = (attempts.get(route) ?? 0) + 1;
		attempts.set(route, attempt);
		const override = options.respond?.(url, attempt);
		if (override) return override;
		if (headers.get("authorization") !== `Bearer ${TOKEN}`) return json({ message: "API token is invalid." }, 401);
		if (route === `/data_sources/${DATABASE.replace(/-/g, "")}`) return json({ message: "Could not find data source." }, 404);
		if (route === `/databases/${DATABASE.replace(/-/g, "")}`) return json({ data_sources: [{ id: DATA_SOURCE, name: "Wissen" }] });
		if (/^\/data_sources\/[0-9a-f-]+$/.test(route)) {
			return json({ id: DATA_SOURCE, properties: { Zentrale: { type: "select", select: { options: ["Rechnungswesen", "WAT", "Biologie"].map(name => ({ name })) } } } });
		}
		if (route === `/data_sources/${DATA_SOURCE}/query` && method === "POST") {
			const body = JSON.parse(String(init?.body)) as { filter: Filter; start_cursor?: string; page_size: number };
			const found = state.seiten.filter(seite => matches(seite, body.filter));
			const size = options.pageSize ?? body.page_size, start = Number(body.start_cursor ?? 0);
			const more = start + size < found.length;
			return json({ results: found.slice(start, start + size).map(page), has_more: more, next_cursor: more ? String(start + size) : null });
		}
		const markdown = /^\/pages\/([0-9a-f]{32})\/markdown$/.exec(route);
		const seite = markdown && state.seiten.find(candidate => id(candidate.nr) === markdown[1]);
		if (seite) return json({ object: "page_markdown", id: uuid(seite.nr), markdown: seite.markdown ?? `Inhalt von ${seite.name}`, truncated: false, unknown_block_ids: [] });
		return json({ message: "Could not find object." }, 404);
	}) as typeof globalThis.fetch;
	return { state, fetch };
}

function verbunden(notion = fakeNotion()) {
	const wissen = createWissen({ token: TOKEN, dataSource: DATA_SOURCE, fetch: notion.fetch, wait: async () => {} });
	const [list, read] = createWissenTools(() => wissen).tools();
	const run = async (tool: typeof list, input: unknown) => {
		const result = await tool!.execute("call", input as never);
		return (result.content[0] as { text: string }).text;
	};
	return { notion, list: (input: unknown = {}) => run(list, input), read: (input: unknown) => run(read, input) };
}

test("listing a Fach shows exactly the pages for its next Klausur", async () => {
	const text = await verbunden().list({ fach: "Rechnungswesen" });
	assert.match(text, /^Rechnungswesen, nächste Klausur: 1 Lernseite und 1 Fachwortseite\./);
	assert.ok(text.includes(`- Kontenabschluss · Thema: Kontenabschluss · Klausur: ${STEHT_AN} · id: ${id(1)}\n  Am Jahresende schließt man jedes Konto ab.`), text);
	assert.ok(text.includes(`- Saldo (auch: Endbestand) · Thema: Kontenabschluss · id: ${id(3)}\n  Der Unterschied beider Kontoseiten.`), text);
	// A written Klausur, a Fachwort of another Thema, a Wissensseite and other Fächer stay out.
	for (const absent of ["Inventur", "Inventar", "Steuertipps", "Güterarten", "Osmose"]) assert.ok(!text.includes(absent), absent);
});

test("umfang „alle“ lists every Lernseite and Fachwortseite of the Fach", async () => {
	const text = await verbunden().list({ fach: "Rechnungswesen", umfang: "alle" });
	assert.match(text, /^Rechnungswesen, alle Seiten: 2 Lernseiten und 2 Fachwortseiten\./);
	assert.ok(text.indexOf("### Lernseiten") < text.indexOf("Inventur") && text.indexOf("Inventur") < text.indexOf("### Fachwortseiten"));
	assert.ok(!text.includes("Steuertipps"));
});

test("a Fach without an upcoming Klausur says so and points at „alle“", async () => {
	assert.equal(await verbunden().list({ fach: "Biologie" }), "Für Biologie steht keine Klausur an. Mit umfang „alle“ bekommst du alle 1 Seite des Fachs.");
});

test("without a Fach the list is the overview of every Fach", async () => {
	assert.equal(await verbunden().list(), [
		"Fächer in Notion:",
		"- Rechnungswesen: 1 Lernseite und 1 Fachwortseite für die nächste Klausur (gesamt 4 Seiten)",
		"- WAT: 1 Lernseite und 0 Fachwortseiten für die nächste Klausur (gesamt 1 Seite)",
		"- Biologie: keine Klausur steht an (gesamt 1 Seite)",
	].join("\n"));
});

test("the Fach is matched without regard to case, and an unknown one names the Fächer", async () => {
	const { list } = verbunden();
	assert.match(await list({ fach: "rechnungswesen" }), /^Rechnungswesen, nächste Klausur/);
	assert.match(await list({ fach: "Rechnung" }), /^Rechnungswesen, nächste Klausur/);
	await assert.rejects(list({ fach: "Chemie" }), /„Chemie“ ist kein Fach in Notion\. Fächer: Rechnungswesen, WAT, Biologie\./);
});

test("pages added or edited in Notion arrive with the next call", async () => {
	const { notion, list, read } = verbunden();
	assert.ok(!(await list({ fach: "Rechnungswesen" })).includes("Buchungssatz"));
	notion.state.seiten.push({ nr: 8, name: "Buchungssatz", typ: "Fachwort", zentrale: "Rechnungswesen", thema: "Kontenabschluss", markdown: "Soll an Haben." });
	notion.state.seiten.find(seite => seite.nr === 3)!.markdown = "Der Saldo steht auf der kleineren Seite.";
	assert.ok((await list({ fach: "Rechnungswesen" })).includes("Buchungssatz"));
	const text = await read({ seiten: [id(3), id(8)] });
	assert.ok(text.includes("Der Saldo steht auf der kleineren Seite."));
	assert.ok(text.includes("# Buchungssatz (Fachwort, Rechnungswesen)\n\nSoll an Haben."));
});

test("reading returns each page under its name, in the order asked", async () => {
	const { list, read } = verbunden();
	await list({ fach: "Rechnungswesen" });
	assert.equal(await read({ seiten: [uuid(3), id(1)] }), [
		"# Saldo (Fachwort, Rechnungswesen)\n\n## Kurz gesagt\n\nDer Saldo ist der Unterschied beider Kontoseiten.",
		"# Kontenabschluss (Lernseite, Rechnungswesen)\n\n## Kurz gesagt\n\nAm Jahresende schließt man jedes Konto ab.",
	].join("\n\n---\n\n"));
});

test("reading is limited to pages a list call has shown", async () => {
	const { notion, read } = verbunden();
	await assert.rejects(read({ seiten: [id(1)] }), /Unbekannte Seite .* Ruf zuerst notion_wissen_list auf/);
	assert.ok(!notion.state.requests.some(request => request.path.endsWith("/markdown")));
});

test("pages too long for one read are named instead of sent", async () => {
	// 3 pages of 12,000 characters: 2 fit into one read, as much as the provider hands the model directly.
	const lang = "x".repeat(12_000);
	const { list, read } = verbunden(fakeNotion({ seiten: [1, 2, 3].map(nr => ({ nr, name: `Seite ${nr}`, typ: "Lernseite", zentrale: "WAT", thema: "T", klausur: STEHT_AN, markdown: lang })) }));
	await list({ fach: "WAT" });
	const text = await read({ seiten: [id(1), id(2), id(3)] });
	assert.ok(text.includes("# Seite 1 (") && text.includes("# Seite 2 (") && !text.includes("# Seite 3 ("));
	assert.ok(text.length < 30_000);
	assert.ok(text.endsWith(`Zu lang für diesen Aufruf, lies sie mit einem eigenen Aufruf: Seite 3 (id: ${id(3)})`));
	// A single page over the limit still arrives: there is no smaller unit to send.
	const gross = verbunden(fakeNotion({ seiten: [{ nr: 1, name: "Seite 1", typ: "Lernseite", zentrale: "WAT", thema: "T", klausur: STEHT_AN, markdown: "x".repeat(60_000) }] }));
	await gross.list({ fach: "WAT" });
	assert.ok((await gross.read({ seiten: [id(1)] })).length > 60_000);
});

test("every request carries the key and the Notion version; long results are paged", async () => {
	const { notion, list } = verbunden(fakeNotion({ pageSize: 1 }));
	assert.match(await list({ fach: "Rechnungswesen", umfang: "alle" }), /2 Lernseiten und 2 Fachwortseiten/);
	assert.equal(notion.state.requests.filter(request => request.path.endsWith("/query")).length, 4);
	for (const request of notion.state.requests) {
		assert.equal(request.headers.get("authorization"), `Bearer ${TOKEN}`);
		assert.equal(request.headers.get("notion-version"), NOTION_VERSION);
	}
});

test("the configured ID may be a link to the database around the data source", async () => {
	const notion = fakeNotion();
	const wissen = createWissen({ token: TOKEN, dataSource: `https://app.notion.com/p/${DATABASE.replace(/-/g, "")}?v=123`, fetch: notion.fetch });
	assert.deepEqual((await wissen.seiten("WAT")).map(seite => seite.name), ["Güterarten"]);
});

test("a rate limit is retried; a rejected key and a missing key explain what to do", async () => {
	const limited = fakeNotion({ respond: (url, attempt) => (url.pathname.endsWith("/query") && attempt === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "1" } }) : undefined) });
	const waits: number[] = [];
	const wissen = createWissen({ token: TOKEN, dataSource: DATA_SOURCE, fetch: limited.fetch, wait: async ms => { waits.push(ms); } });
	assert.equal((await wissen.seiten("WAT")).length, 1);
	assert.deepEqual(waits, [1000]);

	const notion = fakeNotion();
	await assert.rejects(createWissen({ token: "ntn_falsch", dataSource: DATA_SOURCE, fetch: notion.fetch }).zentralen(), /Notion lehnt den Schlüssel ab/);
	await assert.rejects(createWissen({ token: "", dataSource: DATA_SOURCE, fetch: notion.fetch }).zentralen(), /Notion ist noch nicht verbunden/);
	await assert.rejects(createWissen({ token: TOKEN, dataSource: "", fetch: notion.fetch }).zentralen(), /Die ID der Datenbank „Wissen“ fehlt/);
	// With nothing set up, the key comes first: it is the step the learner starts with.
	await assert.rejects(createWissen({ token: "", dataSource: "", fetch: notion.fetch }).zentralen(), /Notion ist noch nicht verbunden/);
});

test("page content reaches the model as plain Markdown", () => {
	const notion = [
		"## Kurz gesagt",
		"",
		"<quote color=\"blue_bg\">",
		"<b>Der Saldo ist der Unterschied beider Seiten eines</b> [<b><span color=\"blue\">Kontos</span></b>](https://app.notion.com/p/42b90c85b2c78103a572e74a8e50c74f)<b>.</b> Man schreibt ihn auf die kleinere Seite.",
		"</quote>",
		"",
		"<image source=\"notion-file-block://1/2?name=saldo.svg\">",
		"Saldo am Konto Kasse",
		"</image>",
		"",
		"Das ist der Saldo. Man trägt ihn auf der <span color=\"red\"><u>kleineren Seite</u></span> ein.",
		"",
		"| Kontenart | Saldo steht im |",
		"| --- | --- |",
		"| [<span color=\"blue\">Aktivkonto</span>](https://app.notion.com/p/42b90c85b2c7815ab025e217cadc6d12) | Haben |",
		"",
		"<callout icon=\"📎\" color=\"blue_bg\">",
		"<b>Aus dem Unterricht</b>",
		"",
		"- 24.11.2026 · <mention url=\"https://app.notion.com/p/42b9\">Arbeitsblatt Buchführung</mention>",
		"</callout>",
		"",
		"- Konto, Wikipedia, [de.wikipedia.org](https://de.wikipedia.org/wiki/Konto)",
	].join("\n");
	assert.equal(fuerModell(notion), [
		"## Kurz gesagt",
		"",
		"**Der Saldo ist der Unterschied beider Seiten eines Kontos.** Man schreibt ihn auf die kleinere Seite.",
		"",
		"[Bild: Saldo am Konto Kasse]",
		"",
		"Das ist der Saldo. Man trägt ihn auf der **kleineren Seite** ein.",
		"",
		"| Kontenart | Saldo steht im |",
		"| --- | --- |",
		"| Aktivkonto | Haben |",
		"",
		"**Aus dem Unterricht**",
		"",
		"- 24.11.2026 · Arbeitsblatt Buchführung",
		"",
		"- Konto, Wikipedia, [de.wikipedia.org](https://de.wikipedia.org/wiki/Konto)",
	].join("\n"));
});

test("tables, page mentions, toggle headings and pictures from the Notion API read as plain Markdown", () => {
	const notion = [
		"![](https://prod-files-secure.s3.us-west-2.amazonaws.com/a/b/wat-orange.svg?X-Amz-Security-Token=geheim&X-Amz-Signature=abc)",
		"",
		"3. Die Grenzen sind <span color=\"red\"><u>fließend</u></span>, siehe Tabelle.",
		"",
		"<table fit-page-width=\"true\" header-row=\"true\">",
		"<tr>",
		"<td>",
		"Bedürfnisart",
		"</td>",
		"<td>",
		"Beispiel",
		"</td>",
		"</tr>",
		"<tr color=\"gray_bg\">",
		"<td>",
		"[<span color=\"blue\">Existenzbedürfnis</span>](https://app.notion.com/p/42b90c85b2c7810a8f59eca7ab5917a6)",
		"</td>",
		"<td>",
		"Essen | Trinken",
		"Wohnung",
		"</td>",
		"</tr>",
		"</table>",
		"",
		"## Fachwörter {toggle=\"true\"}",
		"\t<table header-row=\"true\">",
		"\t<tr>",
		"\t<td>Fachwort</td>",
		"\t<td>Kurz gesagt</td>",
		"\t</tr>",
		"\t<tr>",
		"\t<td><b>Bedarf</b></td>",
		"\t</tr>",
		"\t</table>",
		"",
		"- <mention-page url=\"https://app.notion.com/p/42b90c85b2c78107b98be6bcaabf9228\">Güterarten</mention-page> – womit Bedürfnisse befriedigt werden.",
		"- Klausur am <mention-date start=\"2026-12-09\"/>",
		"",
		"![Die 5 Stufen](https://example.org/maslow.png)",
	].join("\n");
	const text = fuerModell(notion);
	assert.equal(text, [
		"[Bild: wat-orange.svg]",
		"",
		"3. Die Grenzen sind **fließend**, siehe Tabelle.",
		"",
		"| Bedürfnisart | Beispiel |",
		"| --- | --- |",
		"| Existenzbedürfnis | Essen \\| Trinken<br>Wohnung |",
		"",
		"## Fachwörter",
		"\t| Fachwort | Kurz gesagt |",
		"\t| --- | --- |",
		"\t| **Bedarf** |  |",
		"",
		"- Güterarten – womit Bedürfnisse befriedigt werden.",
		"- Klausur am 2026-12-09",
		"",
		"[Bild: Die 5 Stufen]",
	].join("\n"));
	assert.ok(!text.includes("X-Amz"), "a signed picture address never reaches the model");
});

test("the plugin offers its tools and instructions only while Notion is connected", async t => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "notion-wissen-"));
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	const registered = { instructions: [] as { agents: string[]; text: string }[], tools: [] as { agents: string[] }[] };
	const handlers = new Map<string, (input: unknown) => unknown>();
	const register = <T>(items: T[], item: T) => { items.push(item); return () => { items.splice(items.indexOf(item), 1); }; };
	const ctx = {
		dataDirectory: directory, signal: new AbortController().signal,
		registerInstructions: (item: { agents: string[]; text: string }) => register(registered.instructions, item),
		registerTools: (item: { agents: string[] }) => register(registered.tools, item),
		handle: (name: string, handler: (input: unknown) => unknown) => { handlers.set(name, handler); return () => { handlers.delete(name); }; },
	};
	const dispose = activate(ctx as never);
	assert.deepEqual(handlers.get("status")!(undefined), { connected: false, dataSource: "" });
	assert.equal(registered.tools.length, 0);

	assert.deepEqual(handlers.get("save")!({ token: ` ${TOKEN} `, dataSource: DATA_SOURCE }), { connected: true, dataSource: DATA_SOURCE });
	assert.deepEqual(registered.instructions, [{ agents: ["prober", "teacher", "practice"], text: instructions }]);
	assert.deepEqual(registered.tools.map(item => item.agents), [["prober", "teacher", "practice"]]);
	// The key is stored for its owner only and survives a restart.
	const file = path.join(directory, "config.json");
	assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).token, TOKEN);
	if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
	dispose();
	const again = activate(ctx as never);
	assert.equal(registered.tools.length, 1);

	assert.deepEqual(handlers.get("save")!({ token: "" }), { connected: false, dataSource: DATA_SOURCE });
	assert.equal(registered.tools.length + registered.instructions.length, 0);
	again();
});
