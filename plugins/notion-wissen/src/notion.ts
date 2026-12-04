/** Read-only access to the Notion data source "Wissen": which pages belong to a
 * Zentrale, which of them count for the next Klausur, and a page's content.
 * Every call reads Notion live; nothing is cached, so an edited page is current
 * on the next call. */

export const NOTION_VERSION = "2026-03-11";
const API = "https://api.notion.com/v1";

/** Column names of "Wissen" and the words its formula "Klausur" uses. */
const SPALTEN = { zentrale: "Zentrale", typ: "Typ", thema: "Thema", kurzGesagt: "Kurz gesagt", andereNamen: "Andere Namen", klausur: "Klausur" } as const;
const LERNSEITE = "Lernseite";
const FACHWORT = "Fachwort";
const KLAUSUR_STEHT_AN = "steht an";

export interface WissenSeite {
	id: string;
	name: string;
	typ: string;
	zentrale: string;
	thema: string;
	kurzGesagt: string;
	andereNamen: string;
	/** Text of the formula "Klausur", e.g. "📝 steht an · 08.12.2026 · noch 4 Tage". */
	klausur: string;
	geaendert: string;
}
export interface Wissen {
	/** Every Zentrale the data source offers, in Notion's order. */
	zentralen(signal?: AbortSignal): Promise<string[]>;
	/** Lernseiten and Fachwortseiten, Lernseiten first, each group by name. */
	seiten(zentrale?: string, signal?: AbortSignal): Promise<WissenSeite[]>;
	/** One page's content as Notion-flavored Markdown. */
	inhalt(id: string, signal?: AbortSignal): Promise<string>;
}
export interface WissenOptions {
	token: string;
	/** ID or link of the data source "Wissen" or of its database. */
	dataSource: string;
	fetch?: typeof fetch;
	/** Pause before a retry; replaced in tests. */
	wait?: (ms: number) => Promise<void>;
}

export class NotionError extends Error {
	constructor(message: string, readonly status?: number) { super(message); this.name = "NotionError"; }
}

/** The pages that count for the next Klausur: every Lernseite whose Klausur
 * "steht an", plus every Fachwortseite sharing a Thema with one of them.
 * Fachwortseiten carry no Termin of their own in Notion. */
export function fuerNaechsteKlausur(seiten: WissenSeite[]): WissenSeite[] {
	const lernseiten = seiten.filter(seite => seite.typ === LERNSEITE && seite.klausur.includes(KLAUSUR_STEHT_AN));
	const themen = new Set(lernseiten.map(seite => seite.thema).filter(Boolean));
	return [...lernseiten, ...seiten.filter(seite => seite.typ === FACHWORT && themen.has(seite.thema))];
}

/** The 32 hex digits of a Notion ID, taken from a bare ID or a link. */
export function notionId(input: string): string | undefined {
	const path = input.trim().split(/[?#]/)[0] ?? "";
	const match = /([0-9a-f]{32})$/i.exec(path.replace(/-/g, ""));
	return match?.[1]?.toLowerCase();
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const plain = (value: unknown): string => list(value).map(part => text(record(part).plain_text)).join("");

/** A property's value as plain text, whatever its Notion type. */
function wert(property: unknown): string {
	const value = record(property);
	switch (value.type) {
		case "title": return plain(value.title);
		case "rich_text": return plain(value.rich_text);
		case "select": return text(record(value.select).name);
		case "formula": {
			const formula = record(value.formula);
			return formula.type === "string" ? text(formula.string) : "";
		}
		default: return "";
	}
}

function seite(page: unknown): WissenSeite {
	const value = record(page), properties = record(value.properties);
	const title = Object.values(properties).find(property => record(property).type === "title");
	return {
		id: text(value.id).replace(/-/g, ""),
		name: wert(title),
		typ: wert(properties[SPALTEN.typ]),
		zentrale: wert(properties[SPALTEN.zentrale]),
		thema: wert(properties[SPALTEN.thema]),
		kurzGesagt: wert(properties[SPALTEN.kurzGesagt]),
		andereNamen: wert(properties[SPALTEN.andereNamen]),
		klausur: wert(properties[SPALTEN.klausur]),
		geaendert: text(value.last_edited_time),
	};
}

function fehler(status: number, body: unknown): NotionError {
	const detail = text(record(body).message);
	if (status === 401) return new NotionError("Notion lehnt den Schlüssel ab. Trag in den Einstellungen von Notion-Wissen den Schlüssel der Verbindung neu ein.", status);
	if (status === 403) return new NotionError("Die Notion-Verbindung darf keine Inhalte lesen. Gib ihr in Notion das Recht „Inhalte lesen“.", status);
	if (status === 404) return new NotionError("Notion findet die Seite oder Datenbank nicht. Gib der Verbindung in Notion Zugriff auf die Seite „IQ“ und prüf die ID der Datenbank „Wissen“.", status);
	return new NotionError(`Notion antwortet mit Fehler ${status}${detail ? `: ${detail}` : ""}.`, status);
}

export function createWissen(options: WissenOptions): Wissen {
	const send = options.fetch ?? fetch;
	const wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));

	const verbunden = () => {
		if (!options.token.trim()) throw new NotionError("Notion ist noch nicht verbunden. Trag in den Einstellungen von Notion-Wissen den Schlüssel der Verbindung ein.");
	};

	async function request(method: "GET" | "POST", path: string, body: Json | undefined, signal?: AbortSignal): Promise<Json> {
		verbunden();
		for (let attempt = 0; ; attempt++) {
			let response: Response;
			try {
				response = await send(`${API}${path}`, {
					method,
					signal,
					headers: {
						authorization: `Bearer ${options.token.trim()}`,
						"notion-version": NOTION_VERSION,
						...(body ? { "content-type": "application/json" } : {}),
					},
					...(body ? { body: JSON.stringify(body) } : {}),
				});
			} catch (error) {
				if (signal?.aborted) throw error;
				throw new NotionError(`Notion ist nicht erreichbar (${error instanceof Error ? error.message : String(error)}).`);
			}
			if (response.status === 429 && attempt < 3) {
				const seconds = Number(response.headers.get("retry-after"));
				await wait(Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 30) * 1000 : 1000);
				continue;
			}
			const parsed: unknown = await response.json().catch(() => undefined);
			if (!response.ok) throw fehler(response.status, parsed);
			return record(parsed);
		}
	}

	/** Resolved once per instance: the configured ID may name the data source
	 * itself or the database around it. */
	let quelle: Promise<Json> | undefined;
	function dataSource(signal?: AbortSignal): Promise<Json> {
		quelle ??= (async () => {
			verbunden();
			const id = notionId(options.dataSource);
			if (!id) throw new NotionError("Die ID der Datenbank „Wissen“ fehlt. Trag in den Einstellungen von Notion-Wissen ihren Link oder ihre ID ein.");
			try {
				return await request("GET", `/data_sources/${id}`, undefined, signal);
			} catch (error) {
				if (!(error instanceof NotionError) || error.status !== 404) throw error;
				const database = await request("GET", `/databases/${id}`, undefined, signal);
				const first = text(record(list(database.data_sources)[0]).id);
				if (!first) throw error;
				return request("GET", `/data_sources/${first}`, undefined, signal);
			}
		})();
		quelle.catch(() => { quelle = undefined; });
		return quelle;
	}

	return {
		async zentralen(signal) {
			const properties = record((await dataSource(signal)).properties);
			return list(record(record(properties[SPALTEN.zentrale]).select).options).map(option => text(record(option).name)).filter(Boolean);
		},
		async seiten(zentrale, signal) {
			const id = text((await dataSource(signal)).id);
			const arten = { or: [LERNSEITE, FACHWORT].map(art => ({ property: SPALTEN.typ, select: { equals: art } })) };
			const filter = zentrale ? { and: [{ property: SPALTEN.zentrale, select: { equals: zentrale } }, arten] } : arten;
			const found: WissenSeite[] = [];
			for (let cursor: string | undefined; ;) {
				const page = await request("POST", `/data_sources/${id}/query`, { filter, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }, signal);
				found.push(...list(page.results).map(seite));
				cursor = page.has_more ? text(page.next_cursor) : undefined;
				if (!cursor) break;
			}
			const rang = (art: string) => (art === LERNSEITE ? 0 : 1);
			return found.sort((a, b) => rang(a.typ) - rang(b.typ) || a.name.localeCompare(b.name, "de"));
		},
		async inhalt(id, signal) {
			const page = await request("GET", `/pages/${id}/markdown`, undefined, signal);
			const parts = [text(page.markdown)];
			// A long page arrives in parts: each left-out block is read by its own ID.
			for (const block of list(page.unknown_block_ids).map(text).filter(Boolean)) {
				parts.push(text((await request("GET", `/pages/${block}/markdown`, undefined, signal)).markdown));
			}
			return parts.join("\n\n");
		},
	};
}
