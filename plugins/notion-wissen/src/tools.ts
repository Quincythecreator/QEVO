import type { PluginTools } from "learnharness-plugin-api";
import { fuerModell } from "./markdown.ts";
import { fuerNaechsteKlausur, notionId, type Wissen, type WissenSeite } from "./notion.ts";

type Tool = ReturnType<PluginTools["create"]>[number];

/** Added to the system prompt of prober, teacher and practice while Notion is connected. */
export const instructions = `## Schulstoff aus Notion

Der Schulstoff des Lernenden steht in Notion, in der Datenbank „Wissen“: je Thema 1 Lernseite, je Fachwort 1 Fachwortseite, geordnet nach Fach. Notion ist die einzige Quelle für diesen Stoff.

Nennt der Lernende ein Schulfach oder eine Klausur, hol den Stoff, bevor du die erste Frage oder Aufgabe stellst:

1. \`notion_wissen_list\` mit dem Fach liefert die Seiten für die nächste Klausur: Name, Thema, Kernsatz, ID.
2. \`notion_wissen_read\` liefert den Inhalt. Lies jede Lernseite der Liste und dazu die Fachwortseiten, die deine nächste Frage braucht.

Stell Fragen und Aufgaben aus dem Inhalt dieser Seiten, in ihrem Wortlaut und im Aufgabenstil ihrer Abschnitte „Das musst du können“, „Beispiel“ und „Typische Fehler“: So fragt der Lehrer des Lernenden. Fett gesetzt ist, was in der Klausur sitzen muss. Die Seiten ändern sich zwischen den Sitzungen: Lies in jeder Sitzung neu.`;

/** One read stays small enough to reach the model directly: pages beyond this
 * are named, not sent. The claude-code provider moves a larger tool result into
 * a file the agent may not open (seen at 62,000 characters, not at 34,000). */
const ZEICHEN_JE_AUFRUF = 30_000;
const SEITEN_JE_AUFRUF = 12;
const GLEICHZEITIG = 3;

const anzahl = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const zaehlen = (seiten: WissenSeite[]) => {
	const lernseiten = seiten.filter(seite => seite.typ === "Lernseite").length;
	return `${anzahl(lernseiten, "Lernseite", "Lernseiten")} und ${anzahl(seiten.length - lernseiten, "Fachwortseite", "Fachwortseiten")}`;
};

function zeile(seite: WissenSeite): string {
	const kopf = [
		seite.name + (seite.andereNamen ? ` (auch: ${seite.andereNamen})` : ""),
		seite.thema && `Thema: ${seite.thema}`,
		seite.typ === "Lernseite" && seite.klausur && `Klausur: ${seite.klausur}`,
		`id: ${seite.id}`,
	].filter(Boolean).join(" · ");
	return seite.kurzGesagt ? `- ${kopf}\n  ${seite.kurzGesagt}` : `- ${kopf}`;
}

function liste(seiten: WissenSeite[]): string {
	const gruppe = (titel: string, typ: string) => {
		const zeilen = seiten.filter(seite => seite.typ === typ).map(zeile);
		return zeilen.length ? [`### ${titel}`, ...zeilen].join("\n") : "";
	};
	return [gruppe("Lernseiten", "Lernseite"), gruppe("Fachwortseiten", "Fachwort")].filter(Boolean).join("\n\n");
}

/** The Zentrale the learner means: exact name first, then the only one containing the words. */
function fachWaehlen(eingabe: string, zentralen: string[]): string {
	const gesucht = eingabe.trim().toLocaleLowerCase("de");
	const genau = zentralen.find(zentrale => zentrale.toLocaleLowerCase("de") === gesucht);
	if (genau) return genau;
	const aehnlich = zentralen.filter(zentrale => zentrale.toLocaleLowerCase("de").includes(gesucht));
	if (gesucht && aehnlich.length === 1) return aehnlich[0]!;
	throw new Error(`„${eingabe}“ ist kein Fach in Notion. Fächer: ${zentralen.join(", ")}.`);
}

export interface WissenTools {
	/** Per Fach: how many pages count for the next Klausur. Also the connection check. */
	uebersicht(signal?: AbortSignal): Promise<string>;
	tools(): Tool[];
}

export function createWissenTools(wissen: () => Wissen): WissenTools {
	/** Pages a list call has shown. Reading is limited to them, so the tools reach
	 * "Wissen" only, whatever else the Notion connection can open. */
	const gezeigt = new Map<string, WissenSeite>();
	const merken = (seiten: WissenSeite[]) => { for (const seite of seiten) gezeigt.set(seite.id, seite); return seiten; };

	async function uebersicht(signal?: AbortSignal): Promise<string> {
		const [zentralen, alle] = await Promise.all([wissen().zentralen(signal), wissen().seiten(undefined, signal)]);
		merken(alle);
		return zentralen.map(zentrale => {
			const seiten = alle.filter(seite => seite.zentrale === zentrale);
			const klausur = fuerNaechsteKlausur(seiten);
			const gesamt = `gesamt ${anzahl(seiten.length, "Seite", "Seiten")}`;
			return klausur.length
				? `- ${zentrale}: ${zaehlen(klausur)} für die nächste Klausur (${gesamt})`
				: `- ${zentrale}: keine Klausur steht an (${gesamt})`;
		}).join("\n");
	}

	async function auflisten(fach: string | undefined, umfang: string | undefined, signal?: AbortSignal): Promise<string> {
		if (!fach?.trim()) return `Fächer in Notion:\n${await uebersicht(signal)}`;
		const zentrale = fachWaehlen(fach, await wissen().zentralen(signal));
		const alle = merken(await wissen().seiten(zentrale, signal));
		if (umfang === "alle") return `${zentrale}, alle Seiten: ${zaehlen(alle)}.\n\n${liste(alle)}`;
		const klausur = fuerNaechsteKlausur(alle);
		if (!klausur.length) return `Für ${zentrale} steht keine Klausur an. Mit umfang „alle“ bekommst du alle ${anzahl(alle.length, "Seite", "Seiten")} des Fachs.`;
		return `${zentrale}, nächste Klausur: ${zaehlen(klausur)}.\n\n${liste(klausur)}`;
	}

	async function lesen(ids: string[], signal?: AbortSignal): Promise<{ text: string; gelesen: WissenSeite[] }> {
		const seiten = ids.map(eingabe => {
			const seite = gezeigt.get(notionId(eingabe) ?? "");
			if (!seite) throw new Error(`Unbekannte Seite „${eingabe}“. Ruf zuerst notion_wissen_list auf und nimm die IDs von dort.`);
			return seite;
		});
		const inhalte = new Array<string>(seiten.length);
		let naechste = 0;
		await Promise.all(Array.from({ length: Math.min(GLEICHZEITIG, seiten.length) }, async () => {
			for (let index = naechste++; index < seiten.length; index = naechste++) {
				const seite = seiten[index]!;
				inhalte[index] = `# ${seite.name} (${seite.typ}, ${seite.zentrale})\n\n${fuerModell(await wissen().inhalt(seite.id, signal))}`;
			}
		}));
		const teile: string[] = [], gelesen: WissenSeite[] = [], offen: WissenSeite[] = [];
		let zeichen = 0;
		seiten.forEach((seite, index) => {
			const inhalt = inhalte[index]!;
			if (teile.length && zeichen + inhalt.length > ZEICHEN_JE_AUFRUF) { offen.push(seite); return; }
			teile.push(inhalt); gelesen.push(seite); zeichen += inhalt.length;
		});
		if (offen.length) teile.push(`Zu lang für diesen Aufruf, lies sie mit einem eigenen Aufruf: ${offen.map(seite => `${seite.name} (id: ${seite.id})`).join(", ")}`);
		return { text: teile.join("\n\n---\n\n"), gelesen };
	}

	return {
		uebersicht,
		tools: () => [{
			name: "notion_wissen_list",
			label: "Notion-Wissen: Seiten",
			description: "Listet die Lernseiten und Fachwortseiten eines Schulfachs aus der Notion-Datenbank „Wissen“ mit Name, Thema, Kernsatz und ID. Ohne umfang nur die Seiten für die nächste Klausur. Ohne fach: alle Fächer mit ihrer Seitenzahl. Liest Notion bei jedem Aufruf neu.",
			parameters: {
				type: "object",
				properties: {
					fach: { type: "string", description: "Name des Fachs wie in Notion, z. B. „Rechnungswesen“." },
					umfang: { type: "string", enum: ["naechste_klausur", "alle"], description: "„naechste_klausur“ (Standard): Lernseiten, deren Klausur ansteht, und die Fachwortseiten ihrer Themen. „alle“: jede Seite des Fachs." },
				},
				additionalProperties: false,
			},
			execute: async (_toolCallId: string, input: { fach?: string; umfang?: string }, signal?: AbortSignal) => ({
				content: [{ type: "text" as const, text: await auflisten(input.fach, input.umfang, signal) }],
				details: { fach: input.fach ?? null, umfang: input.umfang ?? "naechste_klausur" },
			}),
		}, {
			name: "notion_wissen_read",
			label: "Notion-Wissen: Inhalt",
			description: `Liefert den Inhalt von Lernseiten und Fachwortseiten als Markdown. Nimmt die IDs aus notion_wissen_list, höchstens ${SEITEN_JE_AUFRUF} je Aufruf. Liest Notion bei jedem Aufruf neu.`,
			parameters: {
				type: "object",
				properties: {
					seiten: { type: "array", items: { type: "string" }, minItems: 1, maxItems: SEITEN_JE_AUFRUF, description: "IDs der Seiten aus notion_wissen_list." },
				},
				required: ["seiten"],
				additionalProperties: false,
			},
			execute: async (_toolCallId: string, input: { seiten: string[] }, signal?: AbortSignal) => {
				const { text, gelesen } = await lesen(input.seiten, signal);
				return {
					content: [{ type: "text" as const, text }],
					details: { seiten: gelesen.map(({ id, name, typ }) => ({ id, name, typ })) },
				};
			},
		}] as Tool[],
	};
}
