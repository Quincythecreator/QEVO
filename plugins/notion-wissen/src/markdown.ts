/** A Notion table (`<table>`, one `<tr>` per row, one `<td>` per cell) as a
 * Markdown pipe table, at the indentation the table had. */
function tabelle(indent: string, body: string): string {
	const rows = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(row =>
		[...row[1]!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(cell =>
			cell[1]!.split("\n").map(line => line.trim()).filter(Boolean).join("<br>").replace(/\|/g, "\\|")));
	const width = Math.max(0, ...rows.map(row => row.length));
	if (!width) return "";
	const line = (cells: string[]) => `${indent}| ${Array.from({ length: width }, (_, index) => cells[index] ?? "").join(" | ")} |`;
	return [line(rows[0]!), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n");
}

/** What stands for a picture the model cannot see: its caption, else its file name. */
function bild(caption: string, url: string): string {
	let name = caption.trim();
	if (!name) {
		try { name = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? ""); } catch { /* not a URL: no name */ }
	}
	return name ? `[Bild: ${name}]` : "[Bild]";
}

/** Turn Notion-flavored Markdown into plain Markdown for a model: keep the
 * wording, headings, lists, tables and emphasis; drop colours, layout tags,
 * picture addresses and links between Notion pages. Unknown markup passes
 * through unchanged. */
export function fuerModell(markdown: string): string {
	let text = markdown;
	// Inline colour: nested spans unwrap from the inside out.
	for (let previous = ""; previous !== text;) {
		previous = text;
		text = text.replace(/<span\b[^>]*>([^<]*(?:<(?!\/?span\b)[^<]*)*)<\/span>/g, "$1");
	}
	text = text
		// Underline marks what matters for the Klausur, like bold.
		.replace(/<\/?(?:b|strong|u)>/g, "**")
		.replace(/<\/?(?:i|em)>/g, "*")
		.replace(/<image\b[^>]*>\s*([^<]*?)\s*<\/image>/g, (_tag, caption: string) => (caption ? `[Bild: ${caption}]` : ""))
		.replace(/<image\b[^>]*\/>/g, "")
		// A picture's address is long, signed and useless to a model.
		.replace(/!\[([^\]]*)\]\(([^)\s]*)\)/g, (_image, caption: string, url: string) => bild(caption, url))
		.replace(/<mention-date\b[^>]*\bstart="([^"]*)"[^>]*\/>/g, "$1")
		.replace(/<mention(?:-[a-z]+)?\b[^>]*>([^<]*)<\/mention(?:-[a-z]+)?>/g, "$1")
		.replace(/<mention(?:-[a-z]+)?\b[^>]*\/>/g, "")
		.replace(/^[ \t]*<(?:database|page|empty-block)\b[^>]*>(?:\s*<\/(?:database|page)>)?[ \t]*$/gm, "")
		.replace(/^[ \t]*<\/?(?:quote|callout|toggle|details|columns|column)\b[^>]*>[ \t]*$/gm, "")
		.replace(/<\/?summary>/g, "")
		.replace(/[ \t]*\{(?:(?:color|toggle)="[^"]*"[ \t]*)+\}/g, "")
		// A link to another Notion page keeps its words only.
		.replace(/\[([^\]]*)\]\(https:\/\/(?:app\.notion\.com|www\.notion\.so|notion\.so)\/[^)\s]*\)/g, "$1")
		.replace(/^([ \t]*)<table\b[^>]*>\n([\s\S]*?)\n[ \t]*<\/table>/gm, (_table, indent: string, body: string) => tabelle(indent, body));
	// Adjacent emphasis left over from unwrapped links reads as one run.
	for (let previous = ""; previous !== text;) {
		previous = text;
		text = text.replace(/\*\*\*\*/g, "").replace(/\*\*([ \t]+)\*\*/g, "$1");
	}
	return text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}
